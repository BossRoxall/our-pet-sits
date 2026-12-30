// Fills a new store from a PetSits folder: the move (plan 2) builds on it, and tests and development use it. Nothing
// may be lost or changed on the way: what the folder reader shows comes back from the store (read.ts), what it leaves
// out (list lines that aren't entries, unused places, details of missing photos) is kept as well, and every file
// that isn't a picture is kept byte for byte in kept/.
//
// The folder is read as the folder reader reads it. What the reader puts up with, such as a list file that can't be
// parsed, a pet joined to one that isn't there or two lines naming one folder, is carried over as it is and noticed,
// never refused. Only a file whose bytes can't be read stops the import, and `inventory` finds every such file first.
// Files are copied first, then every row is written in one transaction, then, only when asked, the store is marked
// ready in a transaction of its own.
import type fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readDetails } from '../../shared/details.ts';
import { folderName } from '../../shared/names.ts';
import type { EntryType, MediaItem, Noticed, OwnedEntry, PetRecord, Point } from '../../shared/types.ts';
import * as C from '../csv.ts';
import type { Loaded } from '../data/backend.ts';
import * as D from '../details.ts';
import * as L from '../library.ts';
import { MARK, papers } from '../light.ts';
import { freeNames, LINKS, type Linked, linkedIn, PHOTOS, smallOf } from '../links.ts';
import type { Db, Param } from './db.ts';
import { clearIncoming, putFile, sameBytes } from './files.ts';
import { FILES, openStore, SMALL, storeState } from './paths.ts';
import { sha1 } from './read.ts';
import { inTransaction } from './runner.ts';

/** List columns that have a column of their own in `sits`. Every other one goes in `extra`. */
const MAPPED = new Set([
  'Type',
  'Start',
  'End',
  'Place',
  'Country',
  'Pets',
  'Host',
  'Arrived by',
  'Just for us',
  'Status',
  'Latitude',
  'Longitude',
  'Folder',
]);
/** Where the store keeps the folder's own files. */
const KEPT = 'kept';
/** Folders at the root whose files are the app's own copies of what is kept elsewhere. */
const LEFT = new Set(['Backups', 'Trash']);
/** Read a megabyte at a time. */
const CHUNK = 1024 * 1024;
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const nfc = (s: string) => s.normalize('NFC');
const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
/** An error about one file, which it names in `file`. */
const unreadable = (file: string, why: string) =>
  Object.assign(
    new Error(`“${path.basename(file)}” in “${path.basename(path.dirname(file))}” can’t be imported: ${why}`),
    { file },
  );
/** Two finite numbers that are a place on the map. */
const onMap = (p: unknown): p is Point =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(p[0]) <= 90 &&
  Math.abs(p[1]) <= 180;

/**
 * One link from two keys for one photo. The one with a cloud id is the one matched to Photos, so its fields win;
 * with no cloud id on either, the NFC-keyed one's do. Its cloud id, size or place, where it has none, comes from the
 * other. The folder shows the photo when either key isn't out, so the joined one is out only when both are. None is
 * the winner's alone: someone decided it about the photo that one was matched to.
 */
function joinLinks(a: [key: string, link: Linked], b: [key: string, link: Linked]): Linked {
  const isNfc = (k: string) => k === nfc(k);
  const [win, other] = a[1].cloud ? [a, b] : b[1].cloud ? [b, a] : isNfc(b[0]) && !isNfc(a[0]) ? [b, a] : [a, b];
  const { out: _out, none: _none, ...gaps } = other[1];
  const { out, ...won } = win[1];
  return { ...gaps, ...won, ...(out && other[1].out && { out: true }) };
}
/**
 * Whether two links for one photo are odd to her: not when they agree, by their cloud id or in full, nor when they
 * are as makeLight left them before it kept one key, one matched to Photos and the other only the file's own size
 * and place. Folders made then still have them.
 */
function oddPair(a: Linked, b: Linked): boolean {
  if (isDeepStrictEqual(a, b) || (a.cloud && a.cloud === b.cloud)) return false;
  const factsOnly = (l: Linked) => !l.cloud && !l.out && !l.none;
  return !((a.cloud && factsOnly(b)) || (b.cloud && factsOnly(a)));
}

/** A photo as the import will write it. */
export interface PhotoPlan {
  id: number;
  /** NFC. */
  name: string;
  kind: 'photo' | 'video';
  link?: Linked;
  /** Sources: the All images file, the Selected images file, the small picture. */
  all?: string;
  selected?: string;
  small?: string;
  own: string | null;
  copy: string | null;
  smallAs: string | null;
  record?: Record<string, unknown>;
}
/** An entry as the import will write it. */
export interface SitPlan {
  id: number;
  key: string;
  listed: boolean;
  entry: L.Read['entries'][number];
  extra: Record<string, string>;
  /** The stored text: only a leading byte order mark goes, and every line break becomes \n. */
  story: string | null;
  photos: PhotoPlan[];
  odd: [name: string, record: unknown][];
  pets: { id: string; type: string; name: string }[];
  /** Link keys that clashed with another in Unicode form, and the name each was given. */
  renamed: { key: string; name: string; out: boolean }[];
  /** NFC names listed under two keys that are one photo, their links joined. */
  merged: string[];
}
/** A file of the folder kept as it is. */
export interface Kept {
  /** The file in the folder. */
  from: string;
  /** Its path from the folder's root, with '/' between parts. */
  path: string;
  kind: 'list' | 'paper' | 'other';
  size: number;
  /** Where the store keeps it: kept/<id><ext>, the id being its place in `kept`, from 1. */
  file: string;
}
/** Every file the import reads or keeps, as it was just before it was read. */
export type Manifest = { path: string; size: number; mtimeMs: number; ino: number }[];

/** A `sits` row as the import writes it: every column but `id`. */
export interface SitColumns {
  key: string;
  listed: number;
  type: EntryType;
  start_day: string;
  end_day: string;
  place: string;
  country: string;
  pets_raw: string;
  host: string;
  arrived: string;
  lat: number | null;
  lng: number | null;
  ours: number;
  status: OwnedEntry['status'];
  status_on: string;
  /** The list's other columns, as the JSON text that is stored. */
  extra: string;
  version: number;
}
/** A `photos` row as the import writes it: every column but `id` and `sit_id`. */
export interface PhotoColumns {
  name: string;
  kind: 'photo' | 'video';
  linked: number;
  cloud: string | null;
  local: string | null;
  local_for: string | null;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
  own: string | null;
  copy: string | null;
  small: string | null;
  small_for: string | null;
  shared: number;
  is_out: number;
  is_none: number;
  caption: string | null;
  print: string | null;
  sum: string | null;
  token: string | null;
  app_only: number;
}
/** What the store should hold for one entry. */
export interface ExpectedSit {
  row: SitColumns;
  /** The exact `stories.body`, or null for none. */
  story: string | null;
  /** By NFC photo name. `from` names the folder's file that `own`, `copy` and `small` are each a copy of. */
  photos: Record<
    string,
    { row: PhotoColumns; from: { own: string | null; copy: string | null; small: string | null } }
  >;
}

export interface FolderPlan {
  sits: SitPlan[];
  pets: PetRecord[];
  places: [string, Point][];
  oddRows: [pos: number, raw: string][];
  /** The picture files: [the folder's file, where the store keeps it]. */
  copies: [from: string, as: string][];
  kept: Kept[];
  noticed: Noticed[];
  /** Every byte the import writes as files: `copies` and `kept`. */
  bytes: number;
  /**
   * What `readStore` gives for this folder: `readLibrary(root)` with the importer's substitutions, in the store's
   * own form (its row tokens, story hashes and keys). Compare `readStore` with it without `rows`. `rows` is what the
   * import writes, by sit key.
   */
  expected: Loaded & { rows: Record<string, ExpectedSit> };
}

/** What was noticed, each with its file as a path from the root. */
function notesFor(root: string) {
  const list: Noticed[] = [];
  const rel = (file: string) => path.relative(root, file).split(path.sep).join('/');
  return {
    list,
    rel,
    add: (file: string, what: string) => void list.push({ file: rel(file), what }),
    /** A list file that is there but can't be parsed: the folder reader skips it too. */
    unparsed: (file: string) =>
      void list.push({
        file: rel(file),
        what: `${rel(file)} couldn’t be read, so what it says isn’t shown. It is kept as it was.`,
      }),
  };
}
type Notes = ReturnType<typeof notesFor>;

/** A list file. One that can't be parsed is noticed and read as empty; one whose bytes can't be read stops. */
async function openList(file: string, notes: Notes): Promise<D.Opened> {
  try {
    return await D.open(file);
  } catch (e) {
    if (code(e)) throw unreadable(file, (e as Error).message);
    notes.unparsed(file);
    return { file, before: null, data: {} };
  }
}

/** places.json's points, or none if there is none. A point that isn't on the map is left out. */
async function readPlaces(root: string, notes: Notes): Promise<[string, Point][]> {
  const file = path.join(root, 'places.json');
  let buf: Buffer;
  try {
    buf = await fsp.readFile(file);
  } catch (e) {
    if (code(e) === 'ENOENT') return [];
    throw unreadable(file, (e as Error).message);
  }
  let data: unknown;
  try {
    data = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    data = null;
  }
  if (!object(data)) {
    notes.unparsed(file);
    return [];
  }
  return Object.entries(data).flatMap(([name, p]): [string, Point][] => {
    if (onMap(p)) return [[name, p]];
    notes.add(file, `The point for “${name}” in places.json isn’t a place on the map, so it is left out.`);
    return [];
  });
}

/** Pets.json's records, as the store keeps them: each id once, each "same as" naming a record, and text as text. */
function readPets(o: D.Opened, notes: Notes): PetRecord[] {
  const said = (what: string) => notes.add(o.file, what);
  const out: PetRecord[] = [];
  const label = (name: unknown) => (typeof name === 'string' && name ? `The pet ${name}` : 'A pet in the list');
  for (const r of Array.isArray(o.data.pets) ? o.data.pets : []) {
    if (!object(r) || typeof r.id !== 'string') {
      said('A pet in the list has no id, so it isn’t shown. It is kept in the list as it was.');
      continue;
    }
    const first = out.find((p) => p.id === r.id);
    if (first) {
      said(`${first.name ? label(first.name) : 'A pet with no name'} is in the list twice, so the first one is used.`);
      continue;
    }
    const [noName, noKind] = [typeof r.name !== 'string', typeof r.type !== 'string'];
    const p: PetRecord = {
      id: r.id,
      type: noKind ? 'Pet' : (r.type as string),
      name: noName ? '' : (r.name as string),
    };
    if (noName && noKind) said('A pet in the list has no name or kind, so it is kept as a pet with no name.');
    else if (noName) said('A pet in the list has no name, so it is kept without one.');
    else if (noKind) said(`${label(p.name)} has no kind, so it is kept as a pet.`);
    let lost = false;
    if (typeof r.breed === 'string') p.breed = r.breed;
    else lost ||= r.breed !== undefined;
    if (r.notSameAs !== undefined) {
      const ids = strings(r.notSameAs);
      if (ids.length) p.notSameAs = ids;
      lost ||= !Array.isArray(r.notSameAs) || ids.length !== r.notSameAs.length;
    }
    if (lost)
      said(
        `Part of what is known about ${label(p.name).replace(/^./, (c) => c.toLowerCase())} can’t be read, so that part is left out.`,
      );
    if (typeof r.sameAs === 'string') p.sameAs = r.sameAs;
    else if (r.sameAs !== undefined)
      said(`${label(p.name)} was joined to one that isn’t in the list, so they are kept apart.`);
    out.push(p);
  }
  const ids = new Set(out.map((p) => p.id));
  for (const p of out)
    if (p.sameAs !== undefined && !ids.has(p.sameAs)) {
      delete p.sameAs;
      said(`${label(p.name)} was joined to one that isn’t in the list, so they are kept apart.`);
    }
  return out;
}

/** Whether a file is there. Only one that isn't is no; one that can't be looked at stops the import. */
const exists = (p: string) =>
  fsp.access(p).then(
    () => true,
    (e) => {
      if (code(e) === 'ENOENT') return false;
      throw unreadable(p, (e as Error).message);
    },
  );

/** One row per NFC name: its files, its link and its details. */
async function photosOf(dir: string, next: () => number, notes: Notes) {
  const folder = path.basename(dir);
  const linksAt = path.join(dir, LINKS);
  const linksFile = await openList(linksAt, notes);
  const links = linkedIn(linksFile);
  for (const name of Object.keys(D.photosIn(linksFile)))
    if (!links.has(name) || !L.mediaKind(name))
      notes.add(
        linksAt,
        `“${name}” in the list of photos for “${folder}” isn’t a photo the app can keep, so it is left out.`,
      );
  const details = await openList(path.join(dir, D.DETAILS), notes);

  const physical = await L.listPhysical(dir);
  const photos = new Map<string, PhotoPlan & { names: string[] }>();
  const photo = (name: string) => {
    let p = photos.get(nfc(name));
    if (!p) {
      p = { id: 0, name: nfc(name), kind: L.mediaKind(name)!, own: null, copy: null, smallAs: null, names: [] };
      photos.set(nfc(name), p);
    }
    p.names.push(name);
    return p;
  };
  const twice = (name: string) => unreadable(path.join(dir, name), 'there are two of it, under one name');
  for (const m of physical) {
    if (m.from === PHOTOS) continue; // its link is below
    const p = photo(m.name);
    if (m.from === L.ALL) {
      if (p.all) throw twice(m.name);
      p.all = path.join(dir, L.ALL, m.name);
    }
    if (m.selected) {
      if (p.selected) throw twice(m.name);
      p.selected = path.join(dir, L.SELECTED, m.name);
    }
  }
  // Two keys that differ only in how their letters are written are one photo, unless both are matched to Photos and
  // to different photos there: then the second gets a name of its own, as adding a photo under a name that is taken
  // does. They can only come from keys, as the disk takes both for one file.
  const renamed: SitPlan['renamed'] = [];
  const merged: string[] = [];
  const told = new Set<string>();
  const keyOf = new Map<PhotoPlan, string>();
  const taken = new Set([...photos.keys(), ...[...links.keys()].map(nfc)]);
  for (const [name, link] of links) {
    if (!L.mediaKind(name)) continue;
    let p = photos.get(nfc(name));
    if (p?.link && !(p.link.cloud && link.cloud && p.link.cloud !== link.cloud)) {
      const odd = oddPair(p.link, link);
      p.link = joinLinks([keyOf.get(p)!, p.link], [name, link]);
      if (!merged.includes(p.name)) merged.push(p.name);
      p.names.push(name);
      if (odd && !told.has(p.name)) {
        told.add(p.name);
        notes.add(linksAt, `“${p.name}” is listed twice in the list of photos for “${folder}”, so it is kept once.`);
      }
      continue;
    }
    if (p?.link) {
      const [free] = freeNames(taken, [nfc(name)]);
      taken.add(free);
      renamed.push({ key: name, name: free, out: !!link.out });
      notes.add(
        linksAt,
        `Two photos in “${folder}” have the same name, “${nfc(name)}”, written in two ways, so the second is called “${free}”.`,
      );
      p = photo(free);
    } else p = photo(name);
    p.link = link;
    keyOf.set(p, name);
  }
  const list = [...photos.values()].sort(byName);
  for (const p of list) {
    p.id = next();
    const ext = path.extname(p.name).toLowerCase();
    if (p.all) p.own = `${FILES}/${p.id}${ext}`;
    if (p.selected && !(p.all && (await sameBytes(p.all, p.selected)))) p.copy = `${FILES}/${p.id}-shared${ext}`;
    for (const n of new Set([...p.names, p.name])) {
      const small = smallOf(dir, n);
      if (await exists(small)) {
        p.small = small;
        p.smallAs = `${SMALL}/${p.id}.jpg`;
        break;
      }
    }
  }

  // Details go to the photos the folder reader shows them on, so a renamed file is found as it is there.
  const odd: [string, unknown][] = [];
  if (details.before) {
    const records = D.photosIn(details);
    const shown: MediaItem[] = L.joinLive(physical.map((m) => ({ ...m })));
    const found = await D.match(details, shown, (m) => path.join(dir, m.from, m.name));
    const used = new Set<string>();
    for (const [name, key] of found) {
      const r = records[key];
      if (!object(r)) continue;
      photos.get(nfc(name))!.record = r;
      used.add(key);
    }
    for (const [key, r] of Object.entries(records)) if (!used.has(key)) odd.push([key, r]);
  }
  return {
    photos: list.map(({ names: _, ...p }) => p),
    odd,
    pets: D.linksIn(details).map(({ id, type, name }) => ({ id, type, name })),
    renamed,
    merged,
  };
}

/** A name in All images or Selected images that the folder reader takes for a photo's file. */
const pictureName = (rel: string) => {
  const parts = rel.split('/');
  return parts.length > 1 && (parts.at(-2) === L.ALL || parts.at(-2) === L.SELECTED) && !!L.mediaKind(parts.at(-1)!);
};

/**
 * Every file under the root that the import reads or keeps, in name order: all but dotfiles and the app's own
 * Backups and Trash. A folder that can't be listed goes to `failed`; a link to no file, or anything else that isn't
 * a file, to `odd`. So does a folder with a photo's name in All images or Selected images, which isn't looked in.
 * `dirs` hears of each folder listed, the root as ''.
 */
async function filesUnder(
  root: string,
  failed: (rel: string, e: Error) => void,
  odd: (rel: string) => void = () => {},
  dirs: (rel: string, dir: string) => void = () => {},
): Promise<{ file: string; rel: string }[]> {
  const out: { file: string; rel: string }[] = [];
  const visit = async (dir: string, rel: string) => {
    let list: fs.Dirent[];
    try {
      list = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      failed(rel || '.', e as Error);
      return;
    }
    dirs(rel, dir);
    for (const d of list.sort(byName)) {
      if (d.name.startsWith('.') || (!rel && LEFT.has(d.name) && d.isDirectory())) continue;
      const file = path.join(dir, d.name);
      const at = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory() && !pictureName(at)) await visit(file, at);
      else if (
        d.isFile() ||
        (d.isSymbolicLink() &&
          (await fsp.stat(file).then(
            (s) => s.isFile(),
            () => false,
          )))
      )
        out.push({ file, rel: at });
      else odd(at);
    }
  };
  await visit(root, '');
  return out;
}

/** What isn't a file: links to folders, and photo names that aren't files. Anything else is left behind. */
async function sortOdd(root: string, odd: string[]) {
  const links: string[] = [];
  const pictures: string[] = [];
  for (const rel of odd) {
    const file = path.join(root, ...rel.split('/'));
    const isLink = await fsp.lstat(file).then(
      (s) => s.isSymbolicLink(),
      () => false,
    );
    const toDir =
      isLink &&
      (await fsp.stat(file).then(
        (s) => s.isDirectory(),
        () => false,
      ));
    if (toDir) links.push(rel);
    else if (pictureName(rel)) pictures.push(rel);
  }
  return { links, pictures };
}

/** A folder in the manifest: only that it is there, and which it is. */
async function dirEntry(rel: string, dir: string): Promise<Manifest[number]> {
  const st = await fsp.lstat(dir).catch(() => null);
  return { path: rel ? `${rel}/` : './', size: 0, mtimeMs: 0, ino: st ? st.ino : -1 };
}

/**
 * Reads every file the import reads or keeps from start to end, and says which can't be read: all of them, not
 * only the first. A photo's name in All images or Selected images that isn't a file (a link to nothing, a folder)
 * can't be read either, as the copy would stop on it. Each file's size, time and inode go in the manifest before it
 * is read, so a plan made after this is bound to it; every folder goes in `dirs`, by its inode. `links` are the
 * links to folders, which the move doesn't follow. `heard` is waited for. `signal` stops it between two files with
 * an AbortError. `failRead` is for tests: an error it gives stops the read of that file at `at` bytes.
 */
export async function inventory(
  root: string,
  heard?: (done: number, of: number) => unknown,
  seams: { failRead?: (file: string, at: number) => Error | null; signal?: AbortSignal } = {},
): Promise<{ files: Manifest; dirs: Manifest; links: string[]; unreadable: { file: string; why: string }[] }> {
  const bad: { file: string; why: string }[] = [];
  const odd: string[] = [];
  const folders: [string, string][] = [];
  const found = await filesUnder(
    root,
    (file, e) => bad.push({ file, why: e.message }),
    (rel) => void odd.push(rel),
    (rel, dir) => void folders.push([rel, dir]),
  );
  const { links, pictures } = await sortOdd(root, odd);
  for (const rel of pictures) bad.push({ file: rel, why: 'it has the name of a photo, but it isn’t a file' });
  const dirs: Manifest = [];
  for (const [rel, dir] of folders) dirs.push(await dirEntry(rel, dir));
  const files: Manifest = [];
  const buf = Buffer.alloc(CHUNK);
  for (const [i, { file, rel }] of found.entries()) {
    if (seams.signal?.aborted) throw stopped();
    try {
      const st = await fsp.stat(file);
      files.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino });
      const h = await fsp.open(file);
      try {
        for (let at = 0; ; ) {
          const e = seams.failRead?.(rel, at);
          if (e) throw e;
          const { bytesRead } = await h.read(buf, 0, buf.length, at);
          if (!bytesRead) break;
          at += bytesRead;
        }
      } finally {
        await h.close();
      }
    } catch (e) {
      bad.push({ file: rel, why: (e as Error).message });
    }
    await heard?.(i + 1, found.length);
  }
  return { files, dirs, links, unreadable: bad };
}

/**
 * The manifest of the folder as it is now, without reading any file: what the move compares with the one made
 * when it was planned, `inventory`'s files and then its folders. What `inventory` would stop at (a folder that can't
 * be listed, a link to a folder, a photo's name that isn't a file) is given as a path of its own, so it never
 * matches; anything else that isn't a file isn't moved, and isn't listed. `signal` stops it between two files.
 */
export async function listFolder(root: string, signal?: AbortSignal): Promise<Manifest> {
  const never = (rel: string) => ({ path: rel, size: -1, mtimeMs: -1, ino: -1 });
  const odd: string[] = [];
  const folders: [string, string][] = [];
  const unlisted: Manifest = [];
  const found = await filesUnder(
    root,
    (rel) => void unlisted.push(never(`${rel}/`)),
    (rel) => void odd.push(rel),
    (rel, dir) => void folders.push([rel, dir]),
  );
  const { links, pictures } = await sortOdd(root, odd);
  const files: Manifest = [...unlisted, ...[...links, ...pictures].map(never)];
  for (const { file, rel } of found) {
    if (signal?.aborted) throw stopped();
    try {
      const st = await fsp.stat(file);
      files.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs, ino: st.ino });
    } catch {
      files.push(never(rel));
    }
  }
  for (const [rel, dir] of folders) files.push(await dirEntry(rel, dir));
  return files;
}

const sitColumns = (s: SitPlan): SitColumns => {
  const e = s.entry;
  return {
    key: s.key,
    listed: s.listed ? 1 : 0,
    type: e.type,
    start_day: e.start,
    end_day: e.end,
    place: e.place,
    country: e.country,
    pets_raw: e.petsRaw,
    host: e.host,
    arrived: e.arrived,
    lat: e.at ? e.at[0] : null,
    lng: e.at ? e.at[1] : null,
    ours: e.ours ? 1 : 0,
    status: e.status,
    status_on: e.statusOn,
    extra: JSON.stringify(s.extra),
    version: 1,
  };
};
const photoColumns = (p: PhotoPlan): PhotoColumns => {
  const l = p.link;
  const r = p.record || {};
  return {
    name: p.name,
    kind: p.kind,
    linked: l ? 1 : 0,
    cloud: l?.cloud ?? null,
    local: null,
    local_for: null,
    width: l?.size?.[0] ?? null,
    height: l?.size?.[1] ?? null,
    lat: l?.at?.[0] ?? null,
    lng: l?.at?.[1] ?? null,
    own: p.own,
    copy: p.copy,
    small: p.smallAs,
    small_for: null,
    shared: p.selected ? 1 : 0,
    is_out: l?.out ? 1 : 0,
    is_none: l?.none ? 1 : 0,
    caption: typeof r.caption === 'string' ? r.caption : null,
    print: typeof r.file === 'string' ? r.file : null,
    // Made when it is first looked for in Photos.
    sum: null,
    token: null,
    app_only: 0,
  };
};

/**
 * The entry the store will give: the folder reader's, in the store's form, with the importer's substitutions. Its
 * key is its id and folder, its row is the store's, and its hash is of the stored text. Photo names are NFC, a link
 * renamed for a clash is shown under its new name, one listed twice is shown once, and the pets are followed through the pets the store keeps.
 */
function expectedEntry(s: SitPlan, known: Map<string, PetRecord>): OwnedEntry {
  const e = structuredClone(s.entry);
  e.id = s.key;
  e.folder = s.key;
  e.row = s.listed ? { i: s.id, raw: '1' } : null;
  e.storyHash = s.story === null ? null : sha1(s.story);
  const planned = new Map(s.photos.map((p) => [p.name, p]));
  const clashed = new Set(s.renamed.map((r) => r.key));
  const joined = new Set(s.merged);
  const media = e.media
    .filter((m) => !(m.from === PHOTOS && (clashed.has(m.name) || joined.has(nfc(m.name)))))
    .map((m): MediaItem => ({ ...m, name: nfc(m.name), ...(m.clip && { clip: nfc(m.clip) }) }));
  for (const r of s.renamed) if (!r.out) media.push(L.mediaItem(r.name, false, PHOTOS));
  // A photo listed under two keys is shown once, from its joined link, unless it has a file here to show it.
  for (const n of joined) {
    const p = planned.get(n)!;
    if (!p.all && !p.selected && !p.link?.out)
      media.push({ ...L.mediaItem(n, false, PHOTOS), ...readDetails(p.record) });
  }
  // As written: withPets follows them below, as both readers do.
  for (const m of media) {
    const d = readDetails(planned.get(m.name)?.record);
    for (const k of ['pets', 'cardFor'] as const)
      if (d[k]) m[k] = d[k];
      else delete m[k];
  }
  e.media = media.sort(byName);
  e.who = [];
  L.withPets(e, s.pets, known);
  return e;
}

/** What importing the folder at `root` will do, and what the store should give afterwards. Writes nothing. */
export async function readFolder(root: string): Promise<FolderPlan> {
  const notes = notesFor(root);
  const pets = readPets(await openList(path.join(root, D.PETS), notes), notes);
  const places = await readPlaces(root, notes);
  // Its problems are the list files it couldn't read: each is opened again here, so a parse is noticed and a read stops.
  const read = await L.readLibrary(root);
  if (!read) throw new Error(`There is no Timeline folder in “${root}”.`);
  const { library } = read;
  const csv = L.csvPath(library);
  const table = csv ? (await L.readList(await fsp.readFile(csv))).table : null;
  const used = new Set(read.entries.flatMap((e) => (e.row ? [e.row.i] : [])));
  const oddRows: [number, string][] = table
    ? table.records.flatMap((rec, i) => (i > 0 && !C.blank(rec) && !used.has(i) ? [[i, C.rawOf(table, rec)]] : []))
    : [];

  // A point from places.json that isn't on the map is left out of the entries too.
  for (const e of read.entries) if (e.at && !onMap(e.at)) e.at = null;
  // Two lines naming one folder: the first in the list has it, and the second is an entry with none.
  const owners = new Set<string>();
  for (const e of read.entries.filter((e) => e.row && e.folder).sort((a, b) => a.row!.i - b.row!.i)) {
    if (!owners.has(e.folder!)) {
      owners.add(e.folder!);
      continue;
    }
    Object.assign(e, { folder: null, media: [], story: '', storyHash: null });
    notes.add(
      csv!,
      'Two lines of the list name the same folder, so the second is kept as an entry of its own without photos.',
    );
  }

  // Every entry has a key: its folder, or for one with none the name its folder would have.
  const keys = new Set(read.entries.flatMap((e) => (e.folder ? [e.folder] : [])));
  const keyOf = (e: (typeof read.entries)[number]) => {
    if (e.folder) return e.folder;
    const base = folderName(e);
    let key = base;
    for (let n = 2; keys.has(key); n++) key = `${base} (${n})`;
    keys.add(key);
    return key;
  };
  let photoIds = 0;
  const sits: SitPlan[] = [];
  for (const [i, entry] of read.entries.entries()) {
    const values = table && entry.row ? C.values(table, table.records[entry.row.i]) : {};
    const extra = Object.fromEntries(
      Object.entries(values).filter(([h, v]) => !MAPPED.has(h) || (h === 'Folder' && v && !entry.folder)),
    );
    const sit: SitPlan = {
      id: i + 1,
      key: keyOf(entry),
      listed: !!entry.row,
      entry,
      extra,
      story: null,
      photos: [],
      odd: [],
      pets: [],
      renamed: [],
      merged: [],
    };
    if (entry.folder) {
      const dir = path.join(library.timeline, entry.folder);
      Object.assign(sit, await photosOf(dir, () => ++photoIds, notes));
      try {
        // Only a leading byte order mark goes, and every line break becomes \n. Nothing is trimmed.
        sit.story = L.decode(await fsp.readFile(path.join(dir, L.STORY))).replace(/\r\n?/g, '\n');
      } catch (e) {
        if (code(e) !== 'ENOENT') throw e;
      }
    }
    sits.push(sit);
  }
  const copies: [string, string][] = sits.flatMap((s) =>
    s.photos.flatMap((p) => [
      ...(p.own ? [[p.all!, p.own] as [string, string]] : []),
      ...(p.copy ? [[p.selected!, p.copy] as [string, string]] : []),
      ...(p.smallAs ? [[p.small!, p.smallAs] as [string, string]] : []),
    ]),
  );

  // Every other file is kept as it is: the pictures of photos are in files/ and small/ already.
  const pictures = new Set(
    sits.flatMap((s) => s.photos.flatMap((p) => [p.all, p.selected, p.small].filter((f) => f !== undefined).map(nfc))),
  );
  const lists = new Set(
    [
      ...['timeline.csv', 'places.json', D.PETS, MARK].map((n) => path.join(root, n)),
      path.join(library.timeline, 'timeline.csv'),
      ...sits.flatMap((s) =>
        s.entry.folder ? [D.DETAILS, LINKS].map((n) => path.join(library.timeline, s.entry.folder!, n)) : [],
      ),
    ].map(nfc),
  );
  const paper = new Set((await papers(library)).map((p) => nfc(p.file)));
  const found = await filesUnder(
    root,
    (rel, e) => {
      throw unreadable(path.join(root, rel), e.message);
    },
    (rel) => notes.add(path.join(root, rel), `${rel} isn’t a file, so it isn’t moved. It stays in the PetSits folder.`),
  );
  const kept: Kept[] = [];
  for (const { file, rel } of found) {
    if (pictures.has(nfc(file))) continue;
    const ext = path.extname(file).toLowerCase();
    kept.push({
      from: file,
      path: rel,
      kind: lists.has(nfc(file)) ? 'list' : paper.has(nfc(file)) ? 'paper' : 'other',
      size: (await fsp.stat(file)).size,
      file: `${KEPT}/${kept.length + 1}${/^\.[a-z0-9]{1,16}$/.test(ext) ? ext : ''}`,
    });
  }
  let bytes = kept.reduce((n, k) => n + k.size, 0);
  for (const [from] of copies) bytes += (await fsp.stat(from)).size;

  const known = new Map(pets.map((p) => [p.id, p]));
  const rows = Object.fromEntries(
    sits.map((s): [string, ExpectedSit] => [
      s.key,
      {
        row: sitColumns(s),
        story: s.story,
        photos: Object.fromEntries(
          s.photos.map((p) => [
            p.name,
            {
              row: photoColumns(p),
              from: { own: p.own && p.all!, copy: p.copy && p.selected!, small: p.smallAs && p.small! },
            },
          ]),
        ),
      },
    ]),
  );
  const expected = {
    entries: sits.map((s) => expectedEntry(s, known)),
    pets: structuredClone(pets),
    problems: [],
    rows,
  };
  return { sits, pets, places, oddRows, copies, kept, noticed: notes.list, bytes, expected };
}

/** Writes one row, its columns named by the object's keys. */
function insert(db: Db, table: string, row: Record<string, Param>) {
  const cols = Object.keys(row);
  db.run(`INSERT INTO ${table}(${cols.join(', ')}) VALUES(${cols.map(() => '?').join(', ')})`, Object.values(row));
}

function writeRows(db: Db, plan: FolderPlan) {
  for (const p of plan.pets)
    db.run('INSERT INTO pets(id, type, name, breed, same_as, not_same_as) VALUES(?, ?, ?, ?, ?, ?)', [
      p.id,
      p.type,
      p.name,
      p.breed ?? null,
      p.sameAs ?? null,
      JSON.stringify(p.notSameAs ?? []),
    ]);
  for (const [name, [lat, lng]] of plan.places)
    db.run('INSERT INTO places(name, lat, lng) VALUES(?, ?, ?)', [name, lat, lng]);
  for (const [pos, raw] of plan.oddRows) db.run('INSERT INTO odd_rows(pos, raw) VALUES(?, ?)', [pos, raw]);
  for (const s of plan.sits) {
    insert(db, 'sits', { id: s.id, ...sitColumns(s) });
    if (s.story !== null) db.run('INSERT INTO stories(sit_id, body) VALUES(?, ?)', [s.id, s.story]);
    for (const [pos, l] of s.pets.entries())
      db.run('INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(?, ?, ?, ?, ?)', [
        s.id,
        pos,
        l.id,
        l.type,
        l.name,
      ]);
    for (const [name, record] of s.odd)
      db.run('INSERT INTO odd_details(sit_id, name, record) VALUES(?, ?, ?)', [s.id, name, JSON.stringify(record)]);
    for (const p of s.photos) {
      insert(db, 'photos', { id: p.id, sit_id: s.id, ...photoColumns(p) });
      const r = p.record || {};
      // As written: the folder reader's tidying (trimming, one of each tag) is done again when they are read.
      for (const [pos, tag] of strings(r.tags).entries())
        db.run('INSERT INTO photo_tags(photo_id, pos, tag) VALUES(?, ?, ?)', [p.id, pos, tag]);
      for (const [card, ids] of [strings(r.pets), strings(r.cardFor)].entries())
        for (const [pos, id] of ids.entries())
          db.run('INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(?, ?, ?, ?)', [p.id, pos, id, card]);
    }
  }
  for (const [i, k] of plan.kept.entries())
    db.run('INSERT INTO kept(id, path, file, size, kind) VALUES(?, ?, ?, ?, ?)', [
      i + 1,
      k.path,
      k.file,
      k.size,
      k.kind,
    ]);
}

const stopped = () => new DOMException('The import was stopped.', 'AbortError');

/**
 * Fills a new store in `dir` from the PetSits folder at `root`. Refuses a `dir` that already has a store, even an
 * unfinished one. `ready` marks it as the one to use, once everything is in. `plan` is one `readFolder` made
 * already. `heard` hears of each file copied, and is waited for. `signal` stops the import between two copies with an
 * AbortError. `afterRows` is for tests: it runs between the rows and the mark.
 */
export async function importFolder(
  root: string,
  dir: string,
  opts: {
    ready?: boolean;
    afterRows?: () => void;
    heard?: (done: number, of: number) => unknown;
    signal?: AbortSignal;
    plan?: FolderPlan;
  } = {},
): Promise<{ sits: number; photos: number; files: number; kept: number; noticed: Noticed[] }> {
  if (storeState(dir) !== 'absent') throw new Error(`There is already a store in “${dir}”, so nothing was imported.`);
  const db = openStore(dir);
  try {
    clearIncoming(dir);
    const plan = opts.plan ?? (await readFolder(root));
    const files = [...plan.copies, ...plan.kept.map((k): [string, string] => [k.from, k.file])];
    for (const [i, [from, as]] of files.entries()) {
      if (opts.signal?.aborted) throw stopped();
      await putFile(dir, from, as);
      await opts.heard?.(i + 1, files.length);
    }
    if (opts.signal?.aborted) throw stopped();
    inTransaction(db, () => writeRows(db, plan));
    opts.afterRows?.();
    if (opts.ready) inTransaction(db, () => void db.run("INSERT INTO meta(key, value) VALUES('ready', '1')"));
    return {
      sits: plan.sits.length,
      photos: plan.sits.reduce((n, s) => n + s.photos.length, 0),
      files: plan.copies.length,
      kept: plan.kept.length,
      noticed: plan.noticed,
    };
  } finally {
    db.close();
  }
}
