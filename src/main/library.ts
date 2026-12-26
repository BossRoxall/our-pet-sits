// Reads the PetSits folder. The only thing here that changes files is
// setSelected(), which adds to or tidies the "Selected images" folders.
// Everything else that writes lives in save.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dateReader, parseFolder } from '../shared/names.ts';
import { readStatus } from '../shared/status.ts';
import type { EntryType, MediaFolder, MediaItem, OwnedEntry, PetRecord, Point } from '../shared/types.ts';
import { follow, identify, type Link } from '../shared/who.ts';
import * as C from './csv.ts';
import * as D from './details.ts';
import { LINKS, type Linked, PHOTOS, readLinks } from './links.ts';
import { exists } from './safely.ts';

export { exists };

export interface Library {
  root: string;
  timeline: string;
}

export const ALL: MediaFolder = 'All images';
export const SELECTED: MediaFolder = 'Selected images';
export const STORY = 'Our story.txt';
/** What a light folder is called, unless someone calls it something else. */
export const LIGHT = 'OurPetSits';
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif']);
const VIDEO_EXT = new Set(['.mov', '.mp4', '.m4v']);
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;

/** Find the timeline folder from either PetSits itself or the Timeline folder inside it. */
export function findTimeline(root: string): string | null {
  for (const dir of [path.join(root, 'Timeline'), root]) {
    try {
      if (fs.readdirSync(dir).some((n) => parseFolder(n))) return dir;
    } catch (e) {
      if (code(e) === 'EPERM' || code(e) === 'EACCES') throw e;
    }
  }
  return null;
}

/** The PetSits folder, from what someone picked: that, the Timeline inside it, or the drive or folder it is in. */
export function findRoot(picked: string): string | null {
  if (path.basename(picked) === 'Timeline' && findTimeline(picked)) return path.dirname(picked);
  return [picked, path.join(picked, 'PetSits'), path.join(picked, LIGHT)].find(findTimeline) || null;
}
/** The drive a path is on, if it is one that isn't connected. */
export function missingDrive(root: string): string | undefined {
  const [, name] = /^\/Volumes\/([^/]+)/.exec(root) || [];
  return name && !fs.existsSync(`/Volumes/${name}`) ? name : undefined;
}

/**
 * Whether the folder is on a drive other than this Mac's own. Links are followed first, so a home folder that
 * points at a drive counts as on it, and the Mac's own disk seen through /Volumes doesn't.
 */
export function onOtherDrive(root: string, real: (p: string) => string = fs.realpathSync): boolean {
  let at = root;
  try {
    at = real(root);
  } catch {} // a drive that isn't connected: what was asked for is all there is to go on
  return /^\/Volumes\/[^/]+/.test(at);
}

/** Text files may be re-saved by TextEdit, Notepad or Word in other encodings. */
export function decode(buf: Uint8Array): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Stray symbols, or a capital inside a word, give away the wrong one of these two.
    const mac = new TextDecoder('macintosh').decode(buf);
    const win = new TextDecoder('windows-1252').decode(buf);
    const odd = (s: string) => (s.match(/[^\p{L}\p{N}\s!-~‘’“”–—…£€°½¼·•]|\p{Ll}(?![A-Z])\p{Lu}/gu) || []).length;
    return odd(win) < odd(mac) ? win : mac;
  }
}
/** A story as the window shows it: no byte order marks, \n for each line break, and no space around it. */
export const plainText = (text: string) =>
  text
    .replace(/\uFEFF/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
export const decodeText = (buf: Uint8Array) => plainText(decode(buf));

export const mediaKind = (name: string) => {
  if (name.startsWith('.')) return null;
  const ext = path.extname(name).toLowerCase();
  return PHOTO_EXT.has(ext) ? 'photo' : VIDEO_EXT.has(ext) ? 'video' : null;
};
export const hash = (buf: Uint8Array) => crypto.createHash('sha1').update(buf).digest('hex');

/** Where the list lives: inside Timeline if someone put it there, else beside it. */
export function csvPath({ root, timeline }: Library): string | null {
  return [path.join(timeline, 'timeline.csv'), path.join(root, 'timeline.csv')].find((p) => fs.existsSync(p)) || null;
}

export async function readList(buf: Uint8Array) {
  // Keep a UTF-8 mark at the front so that the file can be written back unchanged.
  const mark = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? '\uFEFF' : '';
  const table = C.parse(mark + decode(buf).replace(/^\uFEFF/, ''));
  const all = table.records
    .map((rec, i) => ({ i, rec, raw: C.rawOf(table, rec), v: C.values(table, rec), start: '', end: '' }))
    .slice(1)
    .filter((r) => !C.blank(r.rec));
  const date = dateReader(all.map((r) => r.v));
  for (const r of all) {
    r.start = date(r.v.Start);
    r.end = date(r.v.End) || r.start;
  }
  return { table, rows: all.filter((r) => r.start && r.v.Place) };
}

async function listMedia(dir: string) {
  try {
    return (await fsp.readdir(dir)).filter(mediaKind);
  } catch (e) {
    if (code(e) === 'ENOENT') return [];
    throw e;
  }
}

const STAMP = /^(\d{4}-\d\d-\d\d) (\d\d)\.(\d\d)\.(\d\d) /;
/** A name only a phone's camera gives: a photo and a video that share one are a Live Photo. */
const CAMERA = /^(?:IMG|MVIMG|PXL)_?[\w-]*\d{3}[\w-]*$/i;
const cameraName = (name: string) => {
  const stem = name.replace(STAMP, '').replace(/\.\w+$/, '');
  return CAMERA.test(stem) ? stem.toLowerCase() : null;
};
const seconds = (name: string) => {
  const t = STAMP.exec(name);
  return t && Date.parse(`${t[1]}T${t[2]}:${t[3]}:${t[4]}Z`) / 1000;
};
/** Taken together. The two can be written in different time zones, so whole half hours between them don't count. */
function together(a: string, b: string): boolean {
  const [x, y] = [seconds(a), seconds(b)];
  if (x === null || y === null) return x === y;
  const apart = Math.abs(x - y);
  const over = apart % 1800;
  return apart <= 26 * 3600 && Math.min(over, 1800 - over) <= 5;
}
/** Puts the moving part of each Live Photo with its picture. One that someone selected stays a video of its own. */
export function joinLive(list: MediaItem[]): MediaItem[] {
  const photos = new Map<string, MediaItem[]>();
  for (const m of list) {
    const c = m.kind === 'photo' && cameraName(m.name);
    if (c) photos.set(c, [...(photos.get(c) || []), m]);
  }
  return list.filter((m) => {
    if (m.kind !== 'video' || m.selected) return true;
    const own = photos.get(cameraName(m.name) || '')?.filter((p) => together(p.name, m.name));
    for (const p of own || []) p.clip = m.name;
    return !own?.length;
  });
}

/** A photo or video by its name, with the day and time the name gives. */
export function mediaItem(name: string, selected: boolean, from: MediaFolder): MediaItem {
  const t = /^(\d{4}-\d\d-\d\d) (\d\d)\.(\d\d)\.\d\d /.exec(name);
  return {
    name,
    kind: mediaKind(name)!,
    day: t ? t[1] : null,
    time: t ? `${t[2]}:${t[3]}` : null,
    selected,
    from,
  };
}

/** Every file of an entry, and every link that has none, in name order. Live Photos are not joined yet. */
export async function listPhysical(dir: string): Promise<MediaItem[]> {
  const [all, selected, linked] = await Promise.all([
    listMedia(path.join(dir, ALL)),
    listMedia(path.join(dir, SELECTED)),
    // One that can't be read is reported by readLibrary.
    readLinks(dir).catch(() => new Map<string, Linked>()),
  ]);
  const chosen = new Set(selected);
  const inAll = new Set(all);
  const here = new Set([...all, ...selected].map((n) => n.normalize('NFC')));
  const away = [...linked].flatMap(([n, l]) => (!l.out && mediaKind(n) && !here.has(n.normalize('NFC')) ? [n] : []));
  return [...all, ...selected.filter((n) => !inAll.has(n)), ...away]
    .sort()
    .map((name) => mediaItem(name, chosen.has(name), inAll.has(name) ? ALL : chosen.has(name) ? SELECTED : PHOTOS));
}

export const readMedia = async (dir: string): Promise<MediaItem[]> => joinLive(await listPhysical(dir));

export const petsText = (raw: string) => (/^(none|house only)/i.test(raw) ? 'House only, no pets' : raw);

/**
 * Gives an entry's pets their ids, from the links kept with it, following "the same as" for them and for the
 * pets in its photos. An entry with no folder has no links, and its pets are only where they are.
 */
export function withPets(entry: OwnedEntry, sitLinks: Link[], known: Map<string, PetRecord>): void {
  if (!entry.folder) {
    entry.who = identify(entry.petsRaw, [], entry.id);
    return;
  }
  const same = (ids: string[]) => [...new Set(ids.map((id) => follow(id, known)))];
  entry.who = identify(entry.petsRaw, sitLinks, entry.id).map((h) => ({ ...h, id: follow(h.id, known) }));
  for (const m of entry.media) {
    if (m.pets) m.pets = same(m.pets);
    if (m.cardFor) m.cardFor = same(m.cardFor);
  }
}

/** Anything but a clear no keeps the entry out of what is shared, however it was typed. */
export const justForUs = (v?: string) => !!v && !/^(no|n|false|0)$/i.test(v);

/** Two decimal places is about a kilometre: the town, not the house. */
export function point(lat?: string | number, lng?: string | number): Point | null {
  if (lat === undefined || lng === undefined || lat === '' || lng === '') return null;
  const [a, b] = [lat, lng].map((v) => Math.round(Number(v) * 100) / 100);
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
}

/**
 * Points for places whose rows don't have one yet: { "Place name": [lat, lng] }.
 * An optional file beside timeline.csv; saving an entry copies its point into the list.
 */
export async function readPlaces(root: string): Promise<Record<string, Point>> {
  try {
    return JSON.parse(await fsp.readFile(path.join(root, 'places.json'), 'utf8'));
  } catch {
    return {};
  }
}

export interface Read {
  library: Library;
  entries: OwnedEntry[];
  pets: PetRecord[];
  /** Files that couldn't be read. Everything else still is. */
  problems: string[];
}
export async function readLibrary(root: string): Promise<Read | null> {
  const timeline = findTimeline(root);
  if (!timeline) return null;
  const library = { root, timeline };
  const folders = (await fsp.readdir(timeline, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && parseFolder(d.name))
    .map((d) => d.name);
  const byName = new Map(folders.map((f) => [f.normalize('NFC'), f]));

  const file = csvPath(library);
  const rows = file ? (await readList(await fsp.readFile(file))).rows : [];
  // If someone tidied a folder's name, its dates still identify it. Not if it is another row's,
  // or if two have those dates: then its story could end up under the wrong row, and be shared.
  const named = new Set(rows.map(({ v }) => byName.get((v.Folder || '').normalize('NFC'))));
  const byDates = (dates: string) => {
    const some = folders.filter((f) => f.slice(0, 24) === dates && !named.has(f));
    return some.length === 1 ? some[0] : null;
  };
  const places = await readPlaces(root);
  const used = new Set<string>();
  type Listed = Omit<OwnedEntry, 'id' | 'story' | 'storyHash' | 'media' | 'who'>;
  const listed: Listed[] = rows.map(({ i, raw, v, start, end }) => {
    const { status, on: statusOn } = readStatus(v.Status || '');
    const folder = v.Folder ? byName.get(v.Folder.normalize('NFC')) || byDates(`${start} to ${end}`) : null;
    if (folder) used.add(folder);
    return {
      type: (['Sit', 'Between', 'Home'].includes(v.Type) ? v.Type : 'Between') as EntryType,
      start,
      end,
      place: v.Place,
      country: v.Country || '',
      pets: petsText(v.Pets || ''),
      petsRaw: v.Pets || '',
      host: v.Host || '',
      arrived: v['Arrived by'] || '',
      ours: justForUs(v['Just for us']),
      status,
      statusOn,
      at: point(v.Latitude, v.Longitude) || places[v.Place] || null,
      folder,
      row: { i, raw },
    };
  });
  // Folders added by hand appear without touching the list.
  for (const f of folders) {
    const named = parseFolder(f)!;
    if (!used.has(f))
      listed.push({
        ...named,
        pets: '',
        petsRaw: '',
        host: '',
        arrived: '',
        ours: false,
        status: 'pending',
        statusOn: '',
        at: places[named.place] || null,
        folder: f,
        row: null,
      });
  }
  listed.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));

  const problems: string[] = [];
  const opened = async (at: string) =>
    D.open(at).catch((e: Error) => {
      problems.push(e.message);
      return null;
    });
  const petsFile = await opened(path.join(root, D.PETS));
  const pets = petsFile ? D.recordsIn(petsFile) : [];
  const known = new Map(pets.map((p) => [p.id, p]));

  const entries = await Promise.all(
    listed.map(async (c): Promise<OwnedEntry> => {
      const entry: OwnedEntry = {
        ...c,
        id: c.folder || `${c.start} ${c.place}`,
        story: '',
        storyHash: null,
        media: [],
        who: [],
      };
      if (!c.folder) {
        withPets(entry, [], known);
        return entry;
      }
      const dir = path.join(timeline, c.folder);
      entry.media = await readMedia(dir);
      await opened(path.join(dir, LINKS));
      const details = await opened(path.join(dir, D.DETAILS));
      if (details) await D.apply(details, entry.media, (m) => path.join(dir, m.from, m.name));
      withPets(entry, details ? D.linksIn(details) : [], known);
      try {
        const buf = await fsp.readFile(path.join(dir, STORY));
        entry.story = decodeText(buf);
        entry.storyHash = hash(buf);
      } catch (e) {
        if (code(e) !== 'ENOENT') throw e;
      }
      return entry;
    }),
  );
  return { library, entries, pets, problems };
}

const stillLinked = async (dir: string, name: string) => {
  const l = (await readLinks(dir)).get(name);
  return !!l && !l.out;
};

/** Resolve a folder in the timeline, refusing anything that would leave it. */
export function entryDir({ timeline }: Library, folder: string): string {
  if (!parseFolder(folder) || folder !== path.basename(folder) || folder.includes('\\'))
    throw new Error('Unknown entry');
  return path.join(timeline, folder);
}
export function mediaPath(library: Library, folder: string, sub: string, name: string): string {
  const dir = entryDir(library, folder);
  if (sub !== ALL && sub !== SELECTED) throw new Error('Unknown folder');
  if (name !== path.basename(name) || !mediaKind(name)) throw new Error('Unknown photo');
  return path.join(dir, sub, name);
}

/** `fetched` is a copy, from Photos, of a photo that has no file here. */
export async function setSelected(
  library: Library,
  folder: string,
  name: string,
  on: boolean,
  fetched?: string,
): Promise<void> {
  const original = mediaPath(library, folder, ALL, name);
  const chosen = mediaPath(library, folder, SELECTED, name);
  if (on) {
    if (await exists(chosen)) return;
    const here = await exists(original);
    // Fetched before its turn came, so it may have been taken out of the entry meanwhile.
    if (!here && !(fetched && (await stillLinked(entryDir(library, folder), name))))
      throw new Error(
        'It moved, or was taken out of this entry, before it could be shared. Press Share again if it should be.',
      );
    await fsp.mkdir(path.dirname(chosen), { recursive: true });
    // FICLONE: where the disk allows it, the copy shares its storage with the original.
    const from = here ? original : fetched!;
    // Under another name until all of it is there: a copy from the cache may be on another disk.
    const making = path.join(path.dirname(chosen), `.${name}.${process.pid}.tmp`);
    try {
      await fsp.copyFile(from, making, fs.constants.COPYFILE_FICLONE);
      if (!(await exists(chosen))) await fsp.rename(making, chosen);
    } finally {
      await fsp.rm(making, { force: true });
    }
    return;
  }
  if (!(await exists(chosen))) return;
  if (!(await exists(original))) {
    // Only copy there is (someone dropped it straight in): keep it.
    await fsp.mkdir(path.dirname(original), { recursive: true });
    await fsp.rename(chosen, original);
    return;
  }
  const [a, b] = await Promise.all([fsp.readFile(original), fsp.readFile(chosen)]);
  if (!a.equals(b))
    throw new Error(
      'The shared copy was edited, so it was left in place. Remove it from the folder if you no longer want it.',
    );
  await fsp.unlink(chosen);
}
