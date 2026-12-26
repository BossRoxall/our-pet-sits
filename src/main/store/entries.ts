// Saving an entry, its status, and deleting it, in the store. Each does what save.ts does to the folder, where the
// two overlap. An entry's key never changes, so new dates or a new place keep everything that hangs off it.
//
// A request carries the entry as it was drawn: its key, and its row's id and version. Ids are never reused, so a
// request from before a deletion can't reach an entry made since under the same key. Nothing here may import electron.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as N from '../../shared/names.ts';
import { readStatus, type Status, statusCell } from '../../shared/status.ts';
import type { Conflict, Fields, Point, RowKey, SaveRequest, SaveResult, Was } from '../../shared/types.ts';
import type { Link } from '../../shared/who.ts';
import { linkNow } from '../change-details.ts';
import type { Trash } from '../data/backend.ts';
import * as L from '../library.ts';
import { SMALL as SMALL_PICTURES } from '../links.ts';
import { oneAtATime } from '../safely.ts';
import type { Db } from './db.ts';
import { flush, inside, sameBytes } from './files.ts';
import { INCOMING } from './paths.ts';
import { type SitRow, sha1 } from './read.ts';
import { inTransaction } from './runner.ts';

const NAMING = ['type', 'start', 'end', 'place', 'country'] as const;

const sitOf = (db: Db, key: string | null) =>
  key === null ? undefined : db.get<SitRow>('SELECT * FROM sits WHERE key = ?', [key]);
const storyOf = (db: Db, sit: number) =>
  db.get<{ body: string }>('SELECT body FROM stories WHERE sit_id = ?', [sit])?.body;
const rowKey = (sit: SitRow): RowKey => ({ i: sit.id, raw: String(sit.version) });
const named = (sit: SitRow): N.Named => ({
  type: sit.type,
  start: sit.start_day,
  end: sit.end_day,
  place: sit.place,
  country: sit.country,
});
/** Whether `sit` is the entry the request was drawn from. One drawn with no row was one the list didn't have. */
const same = (sit: SitRow, row: RowKey | null) => (row ? sit.id === row.i : !sit.listed);
/** Whether it is that entry, unchanged since. */
const unchanged = (sit: SitRow, row: RowKey | null) => same(sit, row) && (!row || String(sit.version) === row.raw);
/**
 * Refuses a request for an entry that was deleted, when another has been made under its key since. A conflict would
 * offer to keep what was typed, and that would write the old form into the new entry.
 */
function stillThere(sit: SitRow | undefined, row: RowKey | null) {
  if (sit && row && sit.id !== row.i)
    throw new Error('This entry was removed since it was opened, so nothing was saved.');
}

function valuesOf(sit: SitRow): Required<Fields> {
  return {
    type: sit.type,
    start: sit.start_day,
    end: sit.end_day,
    place: sit.place,
    country: sit.country,
    pets: sit.pets_raw,
    arrived: sit.arrived,
    lat: sit.lat === null ? '' : String(sit.lat),
    lng: sit.lng === null ? '' : String(sit.lng),
    ours: sit.ours ? 'Yes' : '',
  };
}

/** The point the entry ends up with: the one sent, rounded, or the one it had, or else its place's. */
function pointOf(db: Db, fields: Fields, sit: SitRow | undefined, place: string): Point | null {
  let at: Point | null = sit && sit.lat !== null && sit.lng !== null ? [sit.lat, sit.lng] : null;
  if (fields.lat || fields.lng) {
    at = L.point(fields.lat, fields.lng);
    if (!at) throw new Error('That point isn’t on the map. Move the pin and try again.');
  } else if (fields.lat !== undefined || fields.lng !== undefined) at = null;
  if (at) return at;
  const known = db.get<{ lat: number; lng: number }>('SELECT lat, lng FROM places WHERE name = ?', [place]);
  return known ? L.point(known.lat, known.lng) : null;
}

/** Saves one entry, or returns what is in the store now if the same things were changed since the form opened. */
async function saveOne(db: Db, { was, fields, story }: SaveRequest): Promise<SaveResult> {
  return inTransaction(db, (): SaveResult => {
    const sit = was ? sitOf(db, was.folder) : undefined;
    if (was && !sit)
      throw new Error(
        'This entry is no longer in the list, so nothing was saved. Copy anything you typed, go back, and open the entry again.',
      );
    stillThere(sit, was?.row ?? null);
    const body = sit ? storyOf(db, sit.id) : undefined;
    const hash = body === undefined ? null : sha1(body);

    // Has anything been changed since the form was opened? Each part is checked only when it is being saved,
    // except whether this is the same entry at all: one drawn with no row that is listed now may have been.
    const conflict: Conflict = {};
    const touched = Object.keys(fields).length > 0;
    if (was && story !== undefined && hash !== was.storyHash)
      conflict.story = { text: body === undefined ? '' : L.plainText(body), hash };
    if (sit && (!same(sit, was!.row) || (touched && !unchanged(sit, was!.row))))
      conflict.details = { row: rowKey(sit), values: valuesOf(sit) };
    if (conflict.story || conflict.details) return { conflict };

    const now: N.Named = sit ? named(sit) : { type: 'Sit', start: '', end: '', place: '', country: '' };
    const next = { ...now };
    for (const k of NAMING)
      if (fields[k] !== undefined) Object.assign(next, { [k]: fields[k].trim().normalize('NFC') });
    if (!sit || NAMING.some((k) => next[k] !== now[k])) {
      const wrong = N.check(next);
      if (wrong) throw new Error(wrong);
    }

    let id: number;
    let key: string;
    if (!sit || touched) {
      const at = pointOf(db, fields, sit, next.place);
      const cols = {
        type: next.type,
        start_day: next.start,
        end_day: next.end,
        place: next.place,
        country: next.country,
        pets_raw: fields.pets ?? sit?.pets_raw ?? '',
        arrived: fields.arrived ?? sit?.arrived ?? '',
        lat: at ? at[0] : null,
        lng: at ? at[1] : null,
        ours: fields.ours === undefined ? (sit?.ours ?? 0) : L.justForUs(fields.ours) ? 1 : 0,
      };
      const names = Object.keys(cols);
      const values = Object.values(cols);
      if (!sit) {
        const base = N.folderName(next);
        key = base;
        for (let n = 2; sitOf(db, key); n++) key = `${base} (${n})`;
        id = db.run(`INSERT INTO sits(key, ${names.join(', ')}) VALUES(?, ${names.map(() => '?').join(', ')})`, [
          key,
          ...values,
        ]).lastInsertRowid;
      } else {
        ({ id, key } = sit);
        // Saving lists an entry that wasn't, as the folder adds its line; its version goes up only for a change.
        const changed = names.some((n, i) => sit[n as keyof SitRow] !== values[i]);
        if (changed || !sit.listed)
          db.run(
            `UPDATE sits SET ${names.map((n) => `${n} = ?`).join(', ')}, listed = 1,
               version = version + ? WHERE id = ?`,
            [...values, changed ? 1 : 0, id],
          );
      }
      // A pet whose name was put right keeps its links, and so its photos.
      if (sit && fields.pets !== undefined) {
        const links = db.all<Link & { pos: number }>(
          'SELECT pos, pet_id AS id, type, name FROM sit_pets WHERE sit_id = ? ORDER BY pos',
          [id],
        );
        for (const [i, l] of links.map(linkNow(links, cols.pets_raw, key)).entries())
          if (l.type !== links[i].type || l.name !== links[i].name)
            db.run('UPDATE sit_pets SET type = ?, name = ? WHERE sit_id = ? AND pos = ?', [l.type, l.name, id, l.pos]);
      }
    } else ({ id, key } = sit);

    // The text as sent, with only its line breaks made one kind. The window is shown it as the folder shows it, so
    // the text it was shown, sent back, is no change: what the store keeps beyond that stays.
    const text = story?.replace(/\r\n?/g, '\n');
    const edited = body === undefined ? !!text?.trim() : text !== body && text !== L.plainText(body);
    if (text !== undefined && edited)
      db.run('INSERT INTO stories(sit_id, body) VALUES(?, ?) ON CONFLICT(sit_id) DO UPDATE SET body = excluded.body', [
        id,
        text,
      ]);
    return { folder: key };
  });
}

/** Marks an entry done, skipped or still to do, and returns its row's new key. */
async function setStatusOne(
  db: Db,
  was: { folder: string | null; row: RowKey | null },
  status: Status,
  on: string,
): Promise<RowKey> {
  if (!['pending', 'done', 'skipped'].includes(status)) throw new Error('That isn’t a status.');
  if (on !== '' && !/^\d{4}-\d\d-\d\d$/.test(on)) throw new Error('That isn’t a day.');
  return inTransaction(db, () => {
    const sit = sitOf(db, was.folder);
    stillThere(sit, was.row);
    // One that isn't in the list can't be given a status, as in the folder.
    if (!sit || !was.row || !sit.listed || !unchanged(sit, was.row))
      throw new Error('This entry was changed somewhere else, so its status wasn’t saved.');
    const want = readStatus(statusCell(status, on));
    if (sit.status === want.status && sit.status_on === want.on) return rowKey(sit);
    db.run('UPDATE sits SET status = ?, status_on = ?, version = version + 1 WHERE id = ?', [
      want.status,
      want.on,
      sit.id,
    ]);
    return { i: sit.id, raw: String(sit.version + 1) };
  });
}

// ---------- deleting an entry ----------
interface PhotoFiles {
  id: number;
  name: string;
  own: string | null;
  copy: string | null;
  small: string | null;
  shared: number;
}
/** A photo's own name, unless it couldn't be a file's: then one that can. */
export const plainName = (name: string) =>
  name === path.basename(name) && !name.includes('\\') && name !== '.' && name !== '..' ? name : N.fileName(name);

/** Everything the store holds about one entry, as rows. */
function rowsOf(db: Db, sit: SitRow) {
  const of = (sql: string) => db.all<Record<string, unknown>>(sql, [sit.id]);
  return {
    format: 1,
    key: sit.key,
    sits: [sit],
    stories: of('SELECT * FROM stories WHERE sit_id = ?'),
    photos: of('SELECT * FROM photos WHERE sit_id = ? ORDER BY id'),
    photo_tags: of(
      'SELECT t.* FROM photo_tags t JOIN photos p ON p.id = t.photo_id WHERE p.sit_id = ? ORDER BY t.photo_id, t.pos',
    ),
    sit_pets: of('SELECT * FROM sit_pets WHERE sit_id = ? ORDER BY pos'),
    photo_pets: of(
      'SELECT x.* FROM photo_pets x JOIN photos p ON p.id = x.photo_id WHERE p.sit_id = ? ORDER BY x.photo_id, x.card, x.pos',
    ),
    odd_details: of('SELECT * FROM odd_details WHERE sit_id = ? ORDER BY name'),
  };
}

/** Writes a new file and flushes it. */
async function writeNew(file: string, data: string | Uint8Array) {
  await fsp.writeFile(file, data, { flag: 'wx' });
  await flush(file);
}

/**
 * Makes, in `to`, the folder the entry would have had: its story, entry.json, and its files under their own names
 * in All images, Selected images and Small pictures. Each file is a clone of the store's, checked byte for byte.
 */
async function buildFolder(db: Db, dir: string, sit: SitRow, to: string) {
  await fsp.mkdir(to);
  const rows = rowsOf(db, sit);
  const body = storyOf(db, sit.id);
  // With a mark at the front, as the app writes a story, so every editor reads it as UTF-8.
  if (body !== undefined) await writeNew(path.join(to, L.STORY), `\uFEFF${body}`);
  await writeNew(path.join(to, 'entry.json'), `${JSON.stringify(rows, null, 2)}\n`);
  const photos = db.all<PhotoFiles>(
    'SELECT id, name, own, copy, small, shared FROM photos WHERE sit_id = ? ORDER BY id',
    [sit.id],
  );
  const copies: [from: string, sub: string, name: string][] = photos.flatMap((p) => {
    const name = plainName(p.name);
    // Every file the store will let go of goes with it, so a copy goes even if it is no longer shared.
    const shared = p.copy ?? (p.shared ? p.own : null);
    return [
      ...(p.own ? [[p.own, L.ALL, name] as [string, string, string]] : []),
      ...(shared ? [[shared, L.SELECTED, name] as [string, string, string]] : []),
      ...(p.small ? [[p.small, SMALL_PICTURES, `${name}.jpg`] as [string, string, string]] : []),
    ];
  });
  const subs = new Set<string>();
  for (const [from, sub, name] of copies) {
    const source = inside(dir, from);
    const at = path.join(to, sub);
    if (!subs.has(sub)) await fsp.mkdir(at);
    subs.add(sub);
    const file = path.join(at, name);
    await fsp.copyFile(source, file, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    if (!(await sameBytes(source, file))) throw new Error(`The copy of “${name}” isn’t the same as the store’s.`);
    await flush(file);
  }
  for (const sub of subs) await flush(path.join(to, sub));
  await flush(to);
  return photos.flatMap((x) => [x.own, x.copy, x.small].filter((f): f is string => !!f));
}

/**
 * Sends the whole entry to the Trash as one folder, then takes it out of the store. A crash at any point leaves
 * the whole entry in the store or the whole entry in the Trash: the folder is whole before it is sent, and the
 * rows go only once it is there.
 */
async function removeOne(db: Db, dir: string, was: Was, trash: Trash): Promise<void> {
  const sit = sitOf(db, was.folder);
  stillThere(sit, was.row);
  if (!sit || !unchanged(sit, was.row))
    throw new Error('This entry was changed somewhere else, so nothing was deleted.');
  const incoming = path.join(dir, INCOMING);
  // Never a name made from the key, which could hold anything, until it is a name that is safe.
  const making = path.join(incoming, `deleted-${crypto.randomBytes(8).toString('hex')}`);
  const base = N.fileName(N.folderName(named(sit)));
  let out = making;
  let files: string[];
  try {
    await fsp.mkdir(incoming, { recursive: true });
    files = await buildFolder(db, dir, sit, making);
    let readable = path.join(incoming, base);
    for (let n = 2; fs.existsSync(readable); n++) readable = path.join(incoming, `${base} (${n})`);
    if (path.dirname(readable) !== incoming) throw new Error('That entry’s name can’t be a folder’s.');
    await fsp.rename(making, readable);
    out = readable;
    await flush(incoming);
  } catch (e) {
    await fsp.rm(out, { recursive: true, force: true }); // only the copy made just above, in .incoming
    throw new Error(
      `Nothing was deleted, because the entry couldn’t be copied out of the store. ${(e as Error).message}`,
    );
  }
  try {
    await trash(out);
  } catch (e) {
    await fsp.rm(out, { recursive: true, force: true }); // only the copy made just above, if the Trash left it
    throw new Error(`Nothing was deleted, because the folder couldn’t be moved to the Trash. ${(e as Error).message}`);
  }
  inTransaction(db, () => void db.run('DELETE FROM sits WHERE id = ?', [sit.id]));
  // Their copies are in the Trash, and no row names them now. One left behind is harmless.
  for (const f of files)
    try {
      await fsp.rm(inside(dir, f), { force: true });
    } catch {}
}

export const saveEntry = oneAtATime(saveOne);
export const setStatus = oneAtATime(setStatusOne);
export const removeEntry = oneAtATime(removeOne);
