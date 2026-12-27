// Photos in the store: adding them, sharing and unsharing them, removing them, and the files behind them. Each does
// what save.ts and library.ts do to the folder, where the two overlap.
//
// A picture file is put in place (putFile) before the row that names it is committed. A file the store lets go of
// goes to the Trash first, as a copy under the photo's own name, and the store's own file is removed only after the
// commit that stops naming it. So a row never names a file that is missing or short, and nothing goes for good.
// Unsharing never loses the only full copy of a photo: one Photos can't give back keeps its copy as its own file.
// Nothing here may import electron.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { join } from '../../shared/details.ts';
import * as N from '../../shared/names.ts';
import { type Comparison, type Failure, type MediaFolder, type MediaItem, SHARED_NOW } from '../../shared/types.ts';
import type { Fetched, Trash } from '../data/backend.ts';
import { headAndTail, takenAt } from '../facts.ts';
import * as L from '../library.ts';
import { PHOTOS } from '../links.ts';
import { oneAtATime } from '../safely.ts';
import { compareOf, sizesOf } from '../save.ts';
import type { Db } from './db.ts';
import { plainName } from './entries.ts';
import { flush, inside, newSmall, putFile, sameBytes, sumOf } from './files.ts';
import { FILES, INCOMING, SMALL } from './paths.ts';
import { detailsOf, type PhotoRow, photoRow, setDetails } from './rows.ts';
import { inTransaction } from './runner.ts';

/** The store, and what it is given by the app. */
export interface Store {
  db: Db;
  dir: string;
  /** Makes a 560 px small picture of a file, or null when it can't. */
  thumb?: (file: string) => Promise<string | null>;
  /** Whether Photos on this Mac has the photo with this cloud id now. */
  resolves?: (cloud: string) => Promise<boolean>;
  /** Where a copy the store lets go of is sent, when unsharing. */
  trash?: Trash;
}

const MISSING = 'This entry’s folder could not be found.';
const MOVED = 'It moved, or was taken out of this entry, before it could be shared. Press Share again if it should be.';
const EDITED =
  'The shared copy was edited, so it was left in place. Remove it from the folder if you no longer want it.';
const STAMP = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d /;

const sitOf = (db: Db, key: string) => db.get<{ id: number }>('SELECT id FROM sits WHERE key = ?', [key]);
const extOf = (name: string) => path.extname(name).toLowerCase();
/** Two names that would be one file on this Mac's disk are one name here too. */
const fold = (name: string) => name.normalize('NFC').toLowerCase();
const listed = (dir: string) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * Hands out photo ids that no row has and no file is named by, so a file left behind by a failure is never written
 * over by a new photo's.
 */
export function freshIds(s: Pick<Store, 'db' | 'dir'>) {
  let top = s.db.get<{ n: number | null }>('SELECT MAX(id) AS n FROM photos')?.n ?? 0;
  for (const sub of [FILES, SMALL])
    for (const n of listed(path.join(s.dir, sub))) {
      const id = Number(/^\d+/.exec(n)?.[0]);
      if (id > top) top = id;
    }
  return () => ++top;
}

/**
 * Sends a copy of each file to the Trash, under the photo's own name. Each copy is made in a folder of its own in
 * .incoming, so two of one name never meet, and is checked byte for byte first. The store's files stay as they are.
 */
export async function toTrash(dir: string, files: [rel: string, name: string][], trash: Trash) {
  for (const [rel, name] of files) {
    const box = path.join(dir, INCOMING, `trash-${crypto.randomBytes(8).toString('hex')}`);
    try {
      await fsp.mkdir(box, { recursive: true });
      const source = inside(dir, rel);
      const file = path.join(box, plainName(name));
      await fsp.copyFile(source, file, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      if (!(await sameBytes(source, file))) throw new Error(`The copy of “${name}” isn’t the same as the store’s.`);
      await flush(file);
      await trash(file);
    } finally {
      await fsp.rm(box, { recursive: true, force: true }); // only the folder made just above, in .incoming
    }
  }
}

/** Removes store files that no row names now. One left behind is harmless. */
export async function letGo(dir: string, files: (string | null)[]) {
  for (const f of files)
    if (f)
      try {
        await fsp.rm(inside(dir, f), { force: true });
      } catch {}
}

/** Where load() shows a photo from, as read.ts says. One that has gone is said to be in All images. */
const fromOf = (r: PhotoRow | undefined): MediaFolder =>
  !r || r.own ? L.ALL : r.shared && r.copy ? L.SELECTED : PHOTOS;

/** What the window is shown of an entry's photos, as read.ts gives it, with Live Photos joined. */
export function shownOf(db: Db, sit: number): MediaItem[] {
  const rows = db
    .all<PhotoRow>('SELECT * FROM photos WHERE sit_id = ?', [sit])
    .filter((r) => !(r.is_out && !r.own && !r.copy))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return L.joinLive(rows.map((r) => L.mediaItem(r.name, !!r.shared, fromOf(r))));
}

// ---------- adding ----------
/** Copies chosen files into the store, named as addAll names them. Originals stay where they are. */
async function addAll(s: Store, folder: string, files: string[]) {
  const sit = sitOf(s.db, folder);
  if (!sit) throw new Error(MISSING);
  const added: string[] = [],
    failed: Failure[] = [],
    names: (string | null)[] = [];
  // Every name the entry has, files and links alike, out or not.
  const taken = new Set(
    s.db.all<{ name: string }>('SELECT name FROM photos WHERE sit_id = ?', [sit.id]).map((r) => fold(r.name)),
  );
  const next = freshIds(s);
  for (const file of files) {
    const original = path.basename(file);
    try {
      if (!L.mediaKind(original) || !(await fsp.stat(file)).isFile()) throw new Error('not a photo or video');
      const clean = N.fileName(original);
      const when = STAMP.test(clean) ? null : takenAt(await headAndTail(file), original);
      const base = (when ? `${when} ${clean}` : clean).normalize('NFC');
      const dot = base.lastIndexOf('.');
      let name = base;
      for (let n = 2; taken.has(fold(name)); n++) name = `${base.slice(0, dot)} (${n})${base.slice(dot)}`;
      const id = next();
      const own = `${FILES}/${id}${extOf(name)}`;
      await putFile(s.dir, file, own);
      // The sum of the store's own copy, which is what is looked for in Photos later (uploads.ts).
      const sum = await sumOf(inside(s.dir, own));
      inTransaction(
        s.db,
        () =>
          void s.db.run('INSERT INTO photos(id, sit_id, name, kind, own, sum, token) VALUES(?, ?, ?, ?, ?, ?, ?)', [
            id,
            sit.id,
            name,
            L.mediaKind(name)!,
            own,
            sum,
            crypto.randomUUID(),
          ]),
      );
      taken.add(fold(name));
      added.push(name);
      names.push(name);
    } catch (e) {
      failed.push({ name: original, why: (e as Error).message });
      names.push(null);
    }
  }
  return { added, failed, names };
}

// ---------- sharing ----------
/** What was found out before the change took its turn: a fetched copy, and whether Photos has the photo now. */
interface Before {
  noted?: { id: number; cloud: string | null };
  fetched?: Fetched;
  resolvable: boolean;
}

async function shareOne(s: Store, r: PhotoRow | undefined, before: Before, unchanged: boolean) {
  if (!r || (r.is_out && !r.own && !r.copy)) throw new Error(MOVED);
  if (r.own || r.copy) {
    if (!r.shared) inTransaction(s.db, () => void s.db.run('UPDATE photos SET shared = 1 WHERE id = ?', [r.id]));
    return;
  }
  // Only in Photos, and fetched before its turn came: it may have been put to another photo meanwhile, and a fetch
  // already on its way when it was may be for the one it was before.
  if (!before.fetched) throw new Error(MOVED);
  if (!unchanged || before.fetched.cloud !== r.cloud)
    throw new Error(
      'This photo changed while it was being fetched, so it wasn’t shared. Press Share again if it should be.',
    );
  const copy = `${FILES}/${r.id}-shared${extOf(r.name)}`;
  await putFile(s.dir, before.fetched.file, copy);
  inTransaction(s.db, () => void s.db.run('UPDATE photos SET copy = ?, shared = 1 WHERE id = ?', [copy, r.id]));
}

/** A small picture of a file, put in the store, or null when none can be made. */
async function smallOf(s: Store, r: PhotoRow, file: string): Promise<string | null> {
  if (r.small) return r.small;
  let made: string | null = null;
  try {
    made = (await s.thumb?.(file)) ?? null;
  } catch {}
  if (!made) return null;
  // Under a name of its own: one let go of earlier may still be at small/<id>.jpg, unreferenced.
  const small = newSmall(s.dir, r.id);
  await putFile(s.dir, made, small);
  return small;
}

async function unshareOne(s: Store, r: PhotoRow | undefined, resolvable: boolean) {
  if (!r || !r.shared) return;
  const { db, dir } = s;
  if (r.own && r.copy) {
    if (!(await sameBytes(inside(dir, r.own), inside(dir, r.copy)))) throw new Error(EDITED);
    // The same as its own file, so only the share goes, as the folder unlinks it.
    inTransaction(db, () => void db.run('UPDATE photos SET shared = 0, copy = NULL WHERE id = ?', [r.id]));
    await letGo(dir, [r.copy]);
    return;
  }
  if (r.own || !r.copy) {
    inTransaction(db, () => void db.run('UPDATE photos SET shared = 0 WHERE id = ?', [r.id]));
    return;
  }
  // The shared copy is its only full file. It goes only if Photos can give the photo back, with a small picture to
  // show until then.
  const copy = r.copy;
  const small = resolvable && s.trash ? await smallOf(s, r, inside(dir, copy)) : null;
  if (small && s.trash) {
    let sent = false;
    try {
      await toTrash(dir, [[copy, r.name]], s.trash);
      sent = true;
    } catch {} // then it is kept, below
    if (sent) {
      inTransaction(
        db,
        () => void db.run('UPDATE photos SET shared = 0, copy = NULL, small = ? WHERE id = ?', [small, r.id]),
      );
      await letGo(dir, [copy]);
      return;
    }
  }
  // Kept where it is, as its own file: nothing is renamed, so the row always names a file that is there.
  inTransaction(
    db,
    () =>
      void db.run('UPDATE photos SET own = copy, copy = NULL, shared = 0, small = ? WHERE id = ?', [
        small ?? r.small,
        r.id,
      ]),
  );
}

/** Shares or unshares, and says where the photo's picture is shown from now. */
async function selectOne(s: Store, folder: string, name: string, on: boolean, before: Before): Promise<MediaFolder> {
  const r = photoRow(s.db, folder, name);
  const unchanged = !!r && !!before.noted && r.id === before.noted.id && r.cloud === before.noted.cloud;
  if (on) await shareOne(s, r, before, unchanged);
  else await unshareOne(s, r, before.resolvable && unchanged);
  return fromOf(photoRow(s.db, folder, name));
}
const putSelected = oneAtATime(selectOne);

/**
 * A photo that is only in Photos is fetched first, outside the queue, so nothing else waits for iCloud; so is the
 * question of whether Photos has one that is being unshared. Only the change itself takes its turn, and by then the
 * photo may have been taken out of the entry, or put to another photo in Photos.
 */
export async function setSelected(
  s: Store,
  folder: string,
  name: string,
  on: boolean,
  fetch?: () => Promise<Fetched>,
): Promise<MediaFolder> {
  const r = photoRow(s.db, folder, name);
  const before: Before = { noted: r && { id: r.id, cloud: r.cloud }, resolvable: false };
  if (on && fetch && r && !r.own && !r.copy && !r.is_out) before.fetched = await fetch();
  if (!on && r?.shared && r.copy && !r.own && r.cloud && s.resolves) {
    const cloud = r.cloud;
    const ask = s.resolves;
    before.resolvable = await Promise.resolve()
      .then(() => ask(cloud))
      .then(
        (yes) => yes === true,
        () => false,
      );
  }
  return putSelected(s, folder, name, on, before);
}

// ---------- removing ----------
/**
 * Takes photos out of the entry, all or none of them: the still of a Live Photo and its clip go together. Every
 * file goes to the Trash first, then in one transaction each row goes, or for a linked one is marked out so it
 * doesn't come back from Photos at once. `also` runs in the same transaction.
 */
async function removeAll(s: Store, rows: PhotoRow[], trash: Trash, also?: () => void) {
  const filesOf = (r: PhotoRow) => [r.own, r.copy].filter((f): f is string => !!f);
  await toTrash(
    s.dir,
    rows.flatMap((r) => filesOf(r).map((f): [string, string] => [f, r.name])),
    trash,
  );
  inTransaction(s.db, () => {
    also?.();
    for (const r of rows)
      if (r.linked) s.db.run('UPDATE photos SET is_out = 1, own = NULL, copy = NULL, shared = 0 WHERE id = ?', [r.id]);
      else s.db.run('DELETE FROM photos WHERE id = ?', [r.id]);
  });
  // A linked one keeps its small picture, as the folder keeps it, to show it if it is put back.
  await letGo(
    s.dir,
    rows.flatMap((r) => (r.linked ? filesOf(r) : [...filesOf(r), r.small])),
  );
}

/**
 * Moves photos, with any shared copy, to the Trash. `keeper` takes over a share and what was said about each.
 * With `keepShared`, one that is shared is left alone instead.
 */
async function trashAll(
  s: Store,
  folder: string,
  names: string[],
  trash: Trash,
  keeper?: string,
  keepShared?: boolean,
) {
  const { db } = s;
  const sit = sitOf(db, folder);
  if (!sit) throw new Error(MISSING);
  const done: string[] = [],
    failed: Failure[] = [];
  const before = shownOf(db, sit.id);
  /** The moving part of a Live Photo, when `name` is the last picture left that it belongs to. */
  const clipLeft = (name: string) => {
    const clip = before.find((m) => m.name === name)?.clip;
    if (!clip) return undefined;
    const left = before.filter((m) => m.name !== name && !done.includes(m.name));
    return left.some((m) => m.clip === clip || m.name === clip) ? undefined : photoRow(db, folder, clip);
  };
  for (const name of names) {
    try {
      if (keeper === name) throw new Error('This is the one to keep.');
      const r = photoRow(db, folder, name);
      if (!r) {
        done.push(name); // already gone
        continue;
      }
      // It may have been shared since it was marked.
      if (keepShared && r.shared) throw new Error(SHARED_NOW);
      const k = keeper === undefined ? undefined : photoRow(db, folder, keeper);
      if (keeper !== undefined && r.shared && !(k?.own || k?.copy)) throw new Error(MOVED);
      // The moving part of a Live Photo goes with the last picture it belongs to, in the same commit, so a quit or
      // a Trash that refuses it never leaves the clip on its own as a video.
      const clip = clipLeft(name);
      await removeAll(s, clip ? [r, clip] : [r], trash, () => {
        if (!k) return;
        if (r.shared) db.run('UPDATE photos SET shared = 1 WHERE id = ?', [k.id]);
        const theirs = detailsOf(db, r.id);
        if (Object.keys(theirs).length) setDetails(db, k.id, join(detailsOf(db, k.id), theirs));
        // Its own details stay with a linked one, in case it is put back. It can't still be the card.
        db.run('DELETE FROM photo_pets WHERE photo_id = ? AND card = 1', [r.id]);
      });
      done.push(name);
    } catch (e) {
      failed.push({ name, why: (e as Error).message });
    }
  }
  return { done, failed };
}

// ---------- reading files ----------
/** The shared photos' sizes. */
async function sizes(s: Store, folder: string) {
  const sit = sitOf(s.db, folder);
  const files: Record<string, string> = {};
  for (const r of sit
    ? s.db.all<PhotoRow>("SELECT * FROM photos WHERE sit_id = ? AND shared = 1 AND kind = 'photo'", [sit.id])
    : []) {
    const f = r.copy ?? r.own;
    if (f) files[r.name] = inside(s.dir, f);
  }
  return sizesOf(files);
}

/** Sizes, and groups of files whose contents are exactly the same: each photo's own file, or else its copy. */
async function compare(s: Store, folder: string): Promise<Comparison> {
  const sit = sitOf(s.db, folder);
  const where: Record<string, string> = {};
  for (const r of sit ? s.db.all<PhotoRow>('SELECT * FROM photos WHERE sit_id = ?', [sit.id]) : []) {
    const f = r.own ?? r.copy;
    if (f) where[r.name] = inside(s.dir, f);
  }
  return compareOf(where);
}

/**
 * The file to serve for a photo: 'All images' is its own file, 'Selected images' its shared copy or else its own,
 * and 'Photos' none. Throws for a photo the entry doesn't have, or a file it doesn't have.
 */
export function mediaFile(s: Store, folder: string, from: MediaFolder, name: string): string | null {
  if (from === PHOTOS) return null;
  if (from !== L.ALL && from !== L.SELECTED) throw new Error('Unknown folder');
  const r = photoRow(s.db, folder, name);
  const file = r && (from === L.ALL ? r.own : (r.copy ?? r.own));
  if (!file) throw new Error('Unknown photo');
  return inside(s.dir, file);
}

export const addPhotos = oneAtATime(addAll);
export const trashPhotos = oneAtATime(trashAll);
export const photoSizes = oneAtATime(sizes);
export const compareFiles = oneAtATime(compare);
