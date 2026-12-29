// Safety copies in iCloud Drive. A copy there is a folder holding pets.db and copy.json, and every file it names
// is in a pool shared by all the copies, by sum, so a file that hasn't changed goes up once. Only finished local
// copies go there, never the live store. The small pictures Photos can give again are left out: they would put
// about 3 GB in her iCloud Drive.
// Nothing here may import electron.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  type Copy,
  type CopyFile,
  type CopyNote,
  checkPaths,
  KEEP,
  MAKING,
  makeDir,
  NOTE,
  storeFiles,
} from './copies.ts';
import { type Db, openReadOnly } from './db.ts';
import { flush, inside, sumOf } from './files.ts';
import { DB } from './paths.ts';

export const CLOUD_FOLDER = 'Our Pet Sits safety copies';
export const POOL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
/** Resolves only once the file is on this Mac, and throws if it can't be. */
export type Fetch = (file: string) => Promise<void>;

let begun = 0;
const SUM = /^[0-9a-f]{64}$/;
const POOL_NAME = /^[0-9a-f]{64}(\.[^/]*)?$/;
const PATH = /^(files|small|kept)\/[^/]+$/;
const CLOUD_COPY = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(\d+\))? ?[0-9a-f]{0,8}$/;

export const iCloudDrive = (home: string) =>
  process.env.PETSITS_ICLOUD || path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');

const copiesIn = (drive: string) => path.join(drive, CLOUD_FOLDER, 'copies');
const poolIn = (drive: string) => path.join(drive, CLOUD_FOLDER, 'pool');

/**
 * The small pictures an iCloud copy leaves out: those `missingSmalls` would fetch again, which Photos has given
 * before. A picture a row that doesn't qualify also names stays in.
 */
export function leftOut(db: Db): Set<string> {
  const misses = db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'link_misses'")
    ? 'AND NOT EXISTS (SELECT 1 FROM link_misses m WHERE m.photo_id = p.id)'
    : '';
  const out = db.all<{ small: string }>(
    `SELECT p.small FROM photos p
     WHERE p.linked = 1 AND p.cloud IS NOT NULL AND p.is_out = 0 AND p.own IS NULL AND p.copy IS NULL
       AND p.small IS NOT NULL AND p.small_for = p.cloud ${misses}`,
  );
  const set = new Set(out.map((r) => r.small));
  const kept = db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kept'")
    ? 'UNION SELECT file FROM kept'
    : '';
  const stays = db.all<{ f: string }>(
    `SELECT p.small AS f FROM photos p WHERE p.small IS NOT NULL AND NOT (
       p.linked = 1 AND p.cloud IS NOT NULL AND p.is_out = 0 AND p.own IS NULL AND p.copy IS NULL
       AND p.small_for = p.cloud ${misses})
     ${kept}`,
  );
  for (const r of stays) set.delete(r.f);
  return set;
}

/** The files an iCloud copy holds: all the store names, less what is left out. */
export const cloudNeed = (db: Db): string[] => {
  const out = leftOut(db);
  return storeFiles(db).filter((f) => !out.has(f));
};

export const cloudName = (c: Copy) => `${c.name} ${c.note.store.slice(0, 8)}`;

/** Where a file is in the pool: its sum, and the extension of its path. */
export function poolFile(drive: string, f: CopyFile): string {
  if (!SUM.test(f.sum)) throw new Error(`not a sum: ${f.sum}`);
  return path.join(poolIn(drive), `${f.sum}${path.extname(f.path)}`);
}

/**
 * Puts a copy of `from` at `to`, whole or not at all: under a temporary name, flushed, checked against `sum`, then
 * renamed, and its folder flushed.
 */
async function place(from: string, to: string, sum: string, beforeRename?: (tmp: string) => Promise<void>) {
  const tmp = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}.tmp`);
  try {
    await fsp.copyFile(from, tmp, fs.constants.COPYFILE_FICLONE);
    await flush(tmp);
    await beforeRename?.(tmp);
    if ((await sumOf(tmp)) !== sum) throw new Error(`${path.basename(from)} changed on its way to iCloud Drive`);
    await fsp.rename(tmp, to);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
  await flush(path.dirname(to));
}

/**
 * Puts a finished local copy in iCloud Drive, reading only the local copy. Each file goes in the pool unless one of
 * its size is there already, then pets.db, and copy.json last. One that fails leaves no note.
 */
export async function putInCloud(
  c: Copy,
  drive: string,
  o: { beforeRename?: (tmp: string) => Promise<void>; beforeNote?: (work: string) => Promise<void> } = {},
): Promise<Copy> {
  if (!(await fsp.stat(drive).catch(() => null))?.isDirectory()) throw new Error('iCloud Drive isn’t there');
  const db = openReadOnly(path.join(c.dir, DB), 'node', { immutable: true });
  let need: string[];
  try {
    need = cloudNeed(db);
  } finally {
    db.close();
  }
  const files = c.note.files.filter((f) => need.includes(f.path)).map(({ ino: _, ...f }) => f);
  const note: CopyNote = { ...c.note, files };
  const wrong = checkPaths(note, need);
  if (wrong) throw new Error(`The safety copy can’t go to iCloud Drive: ${wrong}`);

  const folder = path.join(copiesIn(drive), cloudName(c));
  await makeDir(poolIn(drive));
  await makeDir(copiesIn(drive));
  // Built under a hidden name with a marker, and renamed once whole, so a stop part way leaves no copy with no note.
  const work = path.join(copiesIn(drive), `.${cloudName(c)}-${process.pid}-${++begun}`);
  await fsp.mkdir(work);
  try {
    await fsp.writeFile(path.join(work, MAKING), JSON.stringify({ pid: process.pid, time: Date.now() }));
    await flush(path.join(work, MAKING));
    await flush(work);
    await flush(copiesIn(drive));
    for (const f of files) {
      const to = poolFile(drive, f);
      const have = await fsp.stat(to).catch(() => null);
      if (have?.isFile() && have.size === f.size) continue;
      await place(inside(c.dir, f.path), to, f.sum, o.beforeRename);
    }
    await place(path.join(c.dir, DB), path.join(work, DB), c.note.dbSum);
    await o.beforeNote?.(work);
    await fsp.writeFile(path.join(work, NOTE), JSON.stringify(note, null, 2));
    await flush(path.join(work, NOTE));
    await fsp.rm(path.join(work, MAKING));
    await flush(work);
    if (!(await readNote(folder))) {
      await fsp.rm(folder, { recursive: true, force: true });
      await fsp.rename(work, folder);
    } else await fsp.rm(work, { recursive: true, force: true }); // already there, whole
    await flush(copiesIn(drive));
  } catch (e) {
    await fsp.rm(work, { recursive: true, force: true });
    throw e;
  }
  return { dir: folder, name: cloudName(c), note };
}

const isNote = (n: CopyNote | undefined): n is CopyNote =>
  n?.v === 1 &&
  typeof n.store === 'string' &&
  typeof n.made === 'string' &&
  Object.hasOwn(KEEP, n.why) &&
  Array.isArray(n.files) &&
  n.files.every((f) => PATH.test(f?.path) && SUM.test(f.sum) && Number.isInteger(f.size));

/** The note of a copy folder, or null when it has none that can be read. */
async function readNote(dir: string): Promise<CopyNote | null> {
  try {
    const note = JSON.parse(await fsp.readFile(path.join(dir, NOTE), 'utf8')) as CopyNote;
    return isNote(note) ? note : null;
  } catch {
    return null;
  }
}

/** The pid in a folder's marker, or null when it has none that can be read. */
async function markerPid(dir: string): Promise<number | null> {
  try {
    const pid = JSON.parse(await fsp.readFile(path.join(dir, MAKING), 'utf8'))?.pid;
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** The copies in iCloud Drive, newest first, and how many folders there had no note that could be read. */
export async function listCloud(drive: string, fetch: Fetch): Promise<{ copies: Copy[]; unread: number }> {
  const dir = copiesIn(drive);
  let found: fs.Dirent[];
  try {
    found = await fsp.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { copies: [], unread: 0 };
    throw e;
  }
  const copies: Copy[] = [];
  let unread = 0;
  for (const d of found) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue; // a hidden one is being made or removed
    const at = path.join(dir, d.name);
    try {
      await fetch(path.join(at, NOTE));
      const note = JSON.parse(await fsp.readFile(path.join(at, NOTE), 'utf8')) as CopyNote;
      if (!isNote(note)) throw new Error('not a note this app knows');
      copies.push({ dir: at, name: d.name, note });
    } catch {
      unread++;
    }
  }
  copies.sort((a, b) => b.note.made.localeCompare(a.note.made) || b.name.localeCompare(a.name));
  return { copies, unread };
}

/** Removes hidden folders and pool temporary files that a run which has ended left behind. */
async function clearEnded(drive: string) {
  const copies = copiesIn(drive);
  for (const name of await fsp.readdir(copies).catch(() => [])) {
    if (!name.startsWith('.')) continue;
    const dir = path.join(copies, name);
    const pid = await markerPid(dir);
    if (pid !== null && pid !== process.pid) await fsp.rm(dir, { recursive: true, force: true });
  }
  const pool = poolIn(drive);
  for (const name of await fsp.readdir(pool).catch(() => [])) {
    const pid = /^\.[0-9a-f]{64}(\.[^/]*)?\.(\d+)\.tmp$/.exec(name)?.[2];
    if (pid && Number(pid) !== process.pid) await fsp.rm(path.join(pool, name), { force: true });
  }
}

/**
 * Keeps the newest copies of this store, as local copies are kept, and lets go of a pool file when no note names it
 * and it is more than POOL_GRACE_MS old. Another store's copies are never touched. When any note can't be read,
 * nothing is removed, for a pool file may be one of its.
 */
export async function keepNewestInCloud(drive: string, store: string, fetch: Fetch, now = Date.now()): Promise<void> {
  await clearEnded(drive);
  const { copies, unread } = await listCloud(drive, fetch);
  if (unread) return;
  const left = new Map<string, number>();
  const kept: Copy[] = [];
  for (const c of copies) {
    const mine = c.note.store === store;
    const n = (left.get(c.note.why) ?? 0) + (mine ? 1 : 0);
    left.set(c.note.why, n);
    if (!mine || n <= KEEP[c.note.why] || !CLOUD_COPY.test(c.name)) {
      kept.push(c);
      continue;
    }
    // Marked and renamed first, so a stop part way leaves a folder an ended run's marker lets us remove.
    const gone = path.join(copiesIn(drive), `.${c.name}-gone-${process.pid}`);
    await fsp.writeFile(path.join(c.dir, MAKING), JSON.stringify({ pid: process.pid, time: Date.now() }));
    await fsp.rename(c.dir, gone);
    await fsp.rm(gone, { recursive: true, force: true });
  }
  await flush(copiesIn(drive));

  const named = new Set(kept.flatMap((c) => c.note.files.map((f) => path.basename(poolFile(drive, f)))));
  const pool = poolIn(drive);
  for (const name of await fsp.readdir(pool).catch(() => [])) {
    if (!POOL_NAME.test(name) || named.has(name)) continue;
    const st = await fsp.stat(path.join(pool, name));
    if (st.isFile() && now - st.mtimeMs > POOL_GRACE_MS) await fsp.rm(path.join(pool, name));
  }
}
