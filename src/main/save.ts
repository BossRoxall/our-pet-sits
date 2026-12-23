// Everything that changes the family's folder. Each change is written to a
// temporary file and moved into place, and the version before it is kept in
// "Backups". Nothing here deletes a file for good.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as N from '../shared/names.ts';
import type {
  Comparison,
  Conflict,
  Failure,
  FieldName,
  FileInfo,
  SaveRequest,
  SaveResult,
  Was,
} from '../shared/types.ts';
import * as D from './change-details.ts';
import * as C from './csv.ts';
import type { Library } from './library.ts';
import * as L from './library.ts';
import { putLinksNow, readLinks } from './links.ts';
import { backup, oneAtATime, read, two, writeSafely } from './safely.ts';

export const COLUMNS = [
  'Order',
  'Type',
  'Start',
  'End',
  'Place',
  'Country',
  'Pets',
  'Host',
  'Sit number',
  'Has text',
  'Notes',
  'Folder',
];
const EXTRA = ['Latitude', 'Longitude', 'Arrived by'];
const OURS = 'Just for us';
const COLUMN: Record<FieldName, string> = {
  type: 'Type',
  start: 'Start',
  end: 'End',
  place: 'Place',
  country: 'Country',
  pets: 'Pets',
  arrived: 'Arrived by',
  lat: 'Latitude',
  lng: 'Longitude',
  ours: OURS,
};

const sameFile = async (a: string, b: string) => {
  const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b).catch(() => null)]);
  return !!y && x.ino === y.ino && x.dev === y.dev;
};

/** New story text, written the way the old file was (its mark at the front and its line endings). */
export function encodeStory(text: string, old: Uint8Array | null) {
  const was = old ? L.decode(old) : '';
  const eol = (was.match(/\r\n/g) || []).length * 2 > (was.match(/\n/g) || []).length ? '\r\n' : '\n';
  const mark = !old || (old[0] === 0xef && old[1] === 0xbb) || was.includes('\uFEFF') || old[0] >= 0xfe ? '\uFEFF' : '';
  return Buffer.from(mark + text.replace(/\r\n?/g, '\n').trim().replace(/\n/g, eol) + eol, 'utf8');
}

/**
 * Saves one entry, or returns what is on disk now if the same things were
 * changed there since the form was opened.
 */
async function saveOne(library: Library, { was, fields, story, needsFolder }: SaveRequest): Promise<SaveResult> {
  const { root, timeline } = library;
  const file = L.csvPath(library);
  const before = file ? await fsp.readFile(file) : null;
  const list = before ? await L.readList(before) : null;
  const table = list ? list.table : C.parse(`\uFEFF${COLUMNS.join(',')}\r\n`);
  if (file && !['Type', 'Start', 'End', 'Place', 'Folder'].every((c) => C.head(table).includes(c)))
    throw new Error(
      'timeline.csv is missing some of its columns, so nothing was saved. The copies in the Backups folder can replace it.',
    );

  const oldDir = was?.folder ? path.join(timeline, was.folder) : null;
  if (oldDir && !(await L.exists(oldDir)))
    throw new Error(
      'This entry’s folder was moved or renamed, so nothing was saved. Copy anything you typed, go back, and open the entry again.',
    );
  const oldStory = oldDir ? await read(path.join(oldDir, L.STORY)) : null;

  // Has anyone else changed the same things since the form was opened?
  const conflict: Conflict = {};
  if (was && story !== undefined && (oldStory ? L.hash(oldStory) : null) !== was.storyHash)
    conflict.story = { text: oldStory ? L.decodeText(oldStory) : '', hash: oldStory ? L.hash(oldStory) : null };
  const touched = Object.keys(fields).length > 0;
  type Row = NonNullable<typeof list>['rows'][number];
  let row: Row | undefined;
  if (was?.row) {
    const key = was.row;
    row = list?.rows.find((r) => r.i === key.i && r.raw === key.raw) || list?.rows.find((r) => r.raw === key.raw);
    if (!row && touched) {
      const folderCell = (was.folder || '').normalize('NFC');
      const now =
        (folderCell && list?.rows.find((r) => r.v.Folder.normalize('NFC') === folderCell)) ||
        list?.rows.find((r) => r.i === key.i && r.v.Folder === (was.folder || ''));
      if (!now)
        throw new Error(
          'This entry is no longer in timeline.csv, so nothing was saved. Copy anything you typed, go back, and open the entry again.',
        );
      const at = L.point(now.v.Latitude, now.v.Longitude);
      conflict.details = {
        row: { i: now.i, raw: now.raw },
        values: {
          type: now.v.Type,
          start: now.start,
          end: now.end,
          place: now.v.Place,
          country: now.v.Country || '',
          pets: now.v.Pets || '',
          arrived: now.v['Arrived by'] || '',
          lat: at ? String(at[0]) : '',
          lng: at ? String(at[1]) : '',
          ours: L.justForUs(now.v[OURS]) ? 'Yes' : '',
        },
      };
    }
  }
  if (conflict.story || conflict.details) return { conflict };

  const empty: N.Named = { type: 'Sit', start: '', end: '', place: '', country: '' };
  const now: N.Named = row
    ? {
        type: row.v.Type as N.Named['type'],
        start: row.start,
        end: row.end,
        place: row.v.Place,
        country: row.v.Country || '',
      }
    : (was?.folder && N.parseFolder(was.folder)) || empty;
  const naming = ['type', 'start', 'end', 'place', 'country'] as const;
  const next = { ...now };
  for (const k of naming) if (fields[k] !== undefined) Object.assign(next, { [k]: fields[k].trim().normalize('NFC') });
  const moves = !was || naming.some((k) => next[k] !== now[k]);
  if (moves) {
    const wrong = N.check(next);
    if (wrong) throw new Error(wrong);
  }

  // Time at home needs a folder only once it has a story or photos.
  const wantsFolder = oldDir || next.type !== 'Home' || story?.trim() || needsFolder;
  let folder = was?.folder || null;
  if (wantsFolder && (moves || !oldDir)) folder = N.folderName(next);
  const dir = folder ? path.join(timeline, folder) : null;
  if (dir && dir !== oldDir && (await L.exists(dir)) && !(oldDir && (await sameFile(oldDir, dir))))
    throw new Error(
      `There is already an entry called “${folder}”. Change the dates or the place, or edit that one instead.`,
    );

  // Work out the new list before touching any file.
  const changesRow =
    touched ||
    !was ||
    folder !== (was.folder || null) ||
    (story !== undefined && row && 'Has text' in row.v && row.v['Has text'] !== (story.trim() ? 'Yes' : 'No'));
  if (changesRow) {
    // A point that so far was only in places.json moves into the list.
    const known = (await L.readPlaces(root))[next.place];
    if (known && fields.lat === undefined && !row?.v.Latitude)
      fields = { ...fields, lat: String(known[0]), lng: String(known[1]) };
    if (fields.lat || fields.lng) {
      const at = L.point(fields.lat, fields.lng);
      if (!at) throw new Error('That point isn’t on the map. Move the pin and try again.');
      fields = { ...fields, lat: String(at[0]), lng: String(at[1]) };
    }
    const need = [...EXTRA, OURS].filter((c) =>
      Object.entries(COLUMN).some(([k, col]) => col === c && fields[k as FieldName]),
    );
    // The first three are added together, so that the list always has them in one order.
    const first = need.some((c) => c !== OURS) && !C.head(table).some((c) => EXTRA.includes(c));
    if (need.length) C.addColumns(table, first ? [...new Set([...EXTRA, ...need])] : need);
    let rec = row?.rec;
    const fresh = !rec;
    if (!rec) {
      const later = list?.rows.find((r) => r.start > next.start);
      rec = C.insert(table, later ? later.i : undefined);
      const orders = (list?.rows || []).map((r) => parseInt(r.v.Order, 10)).filter(Number.isFinite);
      C.set(table, rec, 'Order', Math.max(0, ...orders) + 1);
    }
    for (const [k, v] of Object.entries(
      fresh ? { ...fields, ...next } : { ...fields, ...pick(next, Object.keys(fields)) },
    ))
      C.set(table, rec, COLUMN[k as FieldName], v);
    if (folder && (fresh || folder !== was?.folder)) C.set(table, rec, 'Folder', folder);
    if (story !== undefined || fresh)
      C.set(table, rec, 'Has text', (story ?? (oldStory ? L.decodeText(oldStory) : '')).trim() ? 'Yes' : 'No');
  }
  const text = C.serialize(table);
  const listChanged = !before || text !== L.decode(before).replace(/^\uFEFF?/, table.bom);
  const storyData = story !== undefined && dir && (story.trim() || oldStory) ? encodeStory(story, oldStory) : null;
  if (!listChanged && !storyData && dir === oldDir) return { folder };

  await backup(root, [
    ...(before ? [['timeline.csv', before] as [string, Buffer]] : []),
    ...(oldStory && (storyData || dir !== oldDir)
      ? [[`${was!.folder} - ${L.STORY}`, oldStory] as [string, Buffer]]
      : []),
  ]);

  // Folder, then story, then the list. If a step fails, undo the ones before it.
  const undo: (() => Promise<unknown>)[] = [];
  try {
    if (dir && !oldDir) {
      await fsp.mkdir(dir);
      undo.push(() => fsp.rmdir(dir));
    } else if (dir && oldDir && dir !== oldDir) {
      await fsp.rename(oldDir, dir);
      undo.push(() => fsp.rename(dir, oldDir));
    }
    if (storyData && dir) {
      const at = path.join(dir, L.STORY);
      const seen = await read(at);
      if ((seen ? L.hash(seen) : null) !== (oldStory ? L.hash(oldStory) : null))
        throw new Error(
          'The story was changed somewhere else while saving, so nothing was saved. Press Save again to compare them.',
        );
      await writeSafely(at, storyData);
      undo.push(() => (oldStory ? writeSafely(at, oldStory) : fsp.rm(at)));
    }
    if (listChanged) {
      if (file && before && !before.equals(await fsp.readFile(file)))
        throw new Error(
          'timeline.csv was changed somewhere else while saving, so nothing was saved. Press Save again.',
        );
      await writeSafely(file || path.join(root, 'timeline.csv'), text);
    }
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    const stuck: unknown[] = [];
    for (const step of undo.reverse()) await step().catch((x) => stuck.push(x));
    if (stuck.length)
      e.message += ' Part of the change could not be undone. The version from before is in the Backups folder.';
    else if (e.code) e.message = `Nothing was saved, because the PetSits folder couldn’t be written to (${e.code}).`;
    throw e;
  }
  if (dir && !oldDir) await fsp.mkdir(path.join(dir, L.ALL), { recursive: true });
  // The entry is saved by now, so a pet's link that can't be brought up to date isn't a reason to say it isn't.
  if (folder && fields.pets !== undefined) await D.relink(library, folder, fields.pets).catch(() => {});
  return { folder };
}

// ---------- deleting an entry ----------
/** Takes the row out of the list, after a backup, and moves the folder to the Trash. */
async function removeOne(library: Library, was: Was, trash: (file: string) => Promise<void>) {
  const dir = was.folder ? L.entryDir(library, was.folder) : null;
  if (dir && !(await L.exists(dir)))
    throw new Error('This entry’s folder was moved or renamed, so nothing was deleted.');
  const file = L.csvPath(library);
  const before = file ? await fsp.readFile(file) : null;
  let text: string | null = null;
  if (was.row && before) {
    const key = was.row;
    const { table, rows } = await L.readList(before);
    const row = rows.find((r) => r.i === key.i && r.raw === key.raw) || rows.find((r) => r.raw === key.raw);
    if (!row) throw new Error('This entry’s line in timeline.csv was changed somewhere else, so nothing was deleted.');
    C.remove(table, row.rec);
    text = C.serialize(table);
  }
  const story = dir ? await read(path.join(dir, L.STORY)) : null;
  await backup(library.root, [
    ...(before ? [['timeline.csv', before] as [string, Buffer]] : []),
    ...(story ? [[`${was.folder} - ${L.STORY}`, story] as [string, Buffer]] : []),
  ]);
  if (text !== null) await writeSafely(file!, text);
  try {
    if (dir) await trash(dir);
  } catch (e) {
    if (text !== null) await writeSafely(file!, before!);
    throw new Error(`Nothing was deleted, because the folder couldn’t be moved to the Trash. ${(e as Error).message}`);
  }
}

// ---------- photos ----------
function jpegSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 < buf.length; ) {
    if (buf[p] !== 0xff) return null;
    const m = buf[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m))
      return { h: buf.readUInt16BE(p + 5), w: buf.readUInt16BE(p + 7) };
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return null;
}

/** The size of a HEIC as it is shown. It is saved in tiles, so the largest size in there is the whole photo. */
function heicSize(buf: Buffer): { w: number; h: number } | null {
  let best: { w: number; h: number } | null = null;
  const head = buf.subarray(0, 512 * 1024);
  if (head.toString('latin1', 4, 8) !== 'ftyp') return null;
  for (let p = head.indexOf('ispe'); p > 0 && p + 16 <= head.length; p = head.indexOf('ispe', p + 4)) {
    const size = { w: head.readUInt32BE(p + 8), h: head.readUInt32BE(p + 12) };
    if (!best || size.w * size.h > best.w * best.h) best = size;
  }
  const turn = head.indexOf('irot');
  return best && turn > 0 && head[turn + 4] & 1 ? { w: best.h, h: best.w } : best;
}
const pixels = async (file: string) => {
  if (/\.jpe?g$/i.test(file)) return jpegSize(await headAndTail(file));
  return /\.hei[cf]$/i.test(file) ? heicSize(await headAndTail(file)) : null;
};

/** The "date taken" tag, or the plain date tag if there isn't one. */
function exifTaken(buf: Buffer): string {
  // A HEIC has the same word earlier on as well, in its list of contents.
  let base = 0;
  for (let p = buf.indexOf('Exif\0\0', 0, 'latin1'); p >= 0 && !base; p = buf.indexOf('Exif\0\0', p + 6, 'latin1'))
    if (/^(II|MM)$/.test(buf.toString('latin1', p + 6, p + 8))) base = p + 6;
  if (!base) return '';
  const little = buf.toString('latin1', base, base + 2) === 'II';
  const u16 = (p: number) => (little ? buf.readUInt16LE(base + p) : buf.readUInt16BE(base + p));
  const u32 = (p: number) => (little ? buf.readUInt32LE(base + p) : buf.readUInt32BE(base + p));
  const find = (ifd: number, tag: number) => {
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return u32(ifd + 2 + i * 12 + 8);
    return 0;
  };
  try {
    const more = find(u32(4), 0x8769);
    const at = (more && (find(more, 0x9003) || find(more, 0x9004))) || find(u32(4), 0x0132);
    return at ? buf.toString('latin1', base + at, base + at + 19) : '';
  } catch {
    return ''; // tags cut short or damaged
  }
}

/** When a photo or video was taken, as "2019-02-02 10.58.21", from its own tags. */
export function takenAt(buf: Buffer, name: string): string | null {
  const s = buf.toString('latin1');
  const good = (m: RegExpExecArray | null) =>
    m && m[1] > '1990' && N.isDate(`${m[1]}-${m[2]}-${m[3]}`) && m[4] < '24'
      ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}.${m[5]}.${m[6]}`
      : null;
  if (/\.(mov|mp4|m4v)$/i.test(name)) {
    const local = good(/(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)[+-]\d\d:?\d\d/.exec(s));
    if (local) return local;
    const at = s.indexOf('mvhd');
    if (at < 0) return null;
    const secs = buf[at + 4] === 1 ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 8);
    const d = new Date((secs - 2082844800) * 1000);
    return d.getFullYear() > 1990
      ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
      : null;
  }
  return good(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(exifTaken(buf)));
}

async function headAndTail(file: string) {
  const h = await fsp.open(file);
  try {
    const { size } = await h.stat();
    const n = Math.min(size, 512 * 1024);
    const a = Buffer.alloc(n),
      b = Buffer.alloc(size > n ? Math.min(size - n, 4 * 1024 * 1024) : 0);
    await h.read(a, 0, a.length, 0);
    if (b.length && !/\.jpe?g$/i.test(file)) await h.read(b, 0, b.length, size - b.length);
    return Buffer.concat([a, b]);
  } finally {
    await h.close();
  }
}

/** Copies chosen files into "All images". Originals stay where they are. */
async function addAll(library: Library, folder: string, files: string[]) {
  const dir = path.join(L.entryDir(library, folder), L.ALL);
  if (!(await L.exists(path.dirname(dir)))) throw new Error('This entry’s folder could not be found.');
  await fsp.mkdir(dir, { recursive: true });
  const added: string[] = [],
    failed: Failure[] = [],
    names: (string | null)[] = [];
  for (const file of files) {
    const original = path.basename(file);
    try {
      if (!L.mediaKind(original) || !(await fsp.stat(file)).isFile()) throw new Error('not a photo or video');
      const clean = N.fileName(original);
      const when = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d /.test(clean) ? null : takenAt(await headAndTail(file), original);
      const base = when ? `${when} ${clean}` : clean;
      const dot = base.lastIndexOf('.');
      for (let n = 1; ; n++) {
        const name = n === 1 ? base : `${base.slice(0, dot)} (${n})${base.slice(dot)}`;
        try {
          await fsp.copyFile(file, path.join(dir, name), fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
          added.push(name);
          names.push(name);
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        }
      }
    } catch (e) {
      failed.push({ name: original, why: (e as Error).message });
      names.push(null);
    }
  }
  return { added, failed, names };
}

/** Moves photos, with any selected copy, to the Trash. `keeper` takes over a selection. */
async function trashAll(
  library: Library,
  folder: string,
  names: string[],
  trash: (file: string) => Promise<void>,
  keeper?: string,
) {
  const done: string[] = [],
    failed: Failure[] = [];
  const dir = L.entryDir(library, folder);
  const before = await L.readMedia(dir);
  const links = await readLinks(dir);
  for (const name of names) {
    try {
      if (keeper === name) throw new Error('This is the one to keep.');
      const all = L.mediaPath(library, folder, L.ALL, name);
      const chosen = L.mediaPath(library, folder, L.SELECTED, name);
      const isChosen = await L.exists(chosen);
      if (keeper && isChosen) await L.setSelected(library, folder, keeper, true);
      if (keeper) await D.joinPhotos(library, folder, keeper, name);
      if (await L.exists(all)) await trash(all);
      if (isChosen) await trash(chosen);
      // Or it would be back at once, from Photos.
      if (links.has(name)) await putLinksNow(library.root, dir, new Map([[name, { out: true }]]));
      done.push(name);
    } catch (e) {
      failed.push({ name, why: (e as Error).message });
    }
  }
  // The moving part of a Live Photo goes with the last picture it belongs to.
  const left = before.filter((m) => !done.includes(m.name));
  for (const clip of new Set(before.filter((m) => done.includes(m.name) && m.clip).map((m) => m.clip!)))
    if (!left.some((m) => m.clip === clip || m.name === clip))
      await trash(L.mediaPath(library, folder, L.ALL, clip)).catch((e: Error) =>
        failed.push({ name: clip, why: e.message }),
      );
  return { done, failed };
}

/** Sizes, and groups of files whose contents are exactly the same. */
/** How many pixels each photo has, where that can be read without opening it. */
export async function photoSizes(library: Library, folder: string) {
  const dir = L.entryDir(library, folder);
  const sizes: Record<string, { w: number; h: number }> = {};
  for (const n of await fsp.readdir(path.join(dir, L.SELECTED)).catch((): string[] => [])) {
    if (L.mediaKind(n) !== 'photo') continue;
    const size = await pixels(path.join(dir, L.SELECTED, n)).catch(() => null);
    if (size) sizes[n] = size;
  }
  return sizes;
}
export async function compareFiles(library: Library, folder: string): Promise<Comparison> {
  const dir = L.entryDir(library, folder);
  const where: Record<string, string> = {};
  for (const sub of [L.SELECTED, L.ALL])
    for (const n of await fsp.readdir(path.join(dir, sub)).catch((): string[] => []))
      if (L.mediaKind(n)) where[n] = path.join(dir, sub, n);
  const info: Record<string, FileInfo> = {};
  const bySize = new Map<number, string[]>();
  for (const [name, file] of Object.entries(where)) {
    const { size } = await fsp.stat(file);
    info[name] = { size };
    Object.assign(info[name], await pixels(file).catch(() => null));
    bySize.set(size, [...(bySize.get(size) || []), name]);
  }
  const exact: string[][] = [];
  for (const names of bySize.values()) {
    if (names.length < 2) continue;
    const byHash = new Map<string, string[]>();
    for (const n of names) {
      const h = L.hash(await fsp.readFile(where[n]));
      byHash.set(h, [...(byHash.get(h) || []), n]);
    }
    exact.push(...[...byHash.values()].filter((g) => g.length > 1));
  }
  return { info, exact };
}

const pick = (from: object, keys: string[]) =>
  Object.fromEntries(Object.entries(from).filter(([k]) => keys.includes(k)));
/** Copies points from places.json into rows that have none. See scripts/migrate-places.ts. */
export async function fillPoints(root: string, write: boolean) {
  const timeline = L.findTimeline(root);
  const file = timeline && L.csvPath({ root, timeline });
  if (!file) throw new Error(`There is no timeline.csv in ${root}`);
  const before = await fsp.readFile(file);
  const { table, rows } = await L.readList(before);
  const places = await L.readPlaces(root);
  const out = { filled: 0, had: 0, missing: [] as string[], backup: '' };
  C.addColumns(table, ['Latitude', 'Longitude']);
  for (const { rec, v } of rows) {
    const at = places[v.Place];
    if (v.Latitude) out.had++;
    else if (!at) out.missing.push(v.Place);
    else {
      C.set(table, rec, 'Latitude', at[0]);
      C.set(table, rec, 'Longitude', at[1]);
      out.filled++;
    }
  }
  if (write && out.filled) {
    out.backup = await backup(root, [[path.basename(file), before]]);
    await writeSafely(file, C.serialize(table));
  }
  return out;
}

export const saveEntry = oneAtATime(saveOne);
export const removeEntry = oneAtATime(removeOne);
export const addPhotos = oneAtATime(addAll);
export const trashPhotos = oneAtATime(trashAll);
