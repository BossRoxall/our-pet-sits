// Restoring a safety copy. The copy is put together in a staging folder beside the store, by links from a copy on
// this Mac or from iCloud Drive's pool once each file is fetched, and checked there, before anything else changes.
// The swap happens at the next launch, before the store opens. applyRestore moves a record the app keeps on from
// one phase to the next, saving it before each step, so a stop anywhere is carried on from. The old store is kept
// aside until the restored one opens, and goes back if it doesn't.
// Nothing here may import electron.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Trash } from '../data/backend.ts';
import { cloudNeed, type Fetch, leftOut, poolFile } from './cloud-copies.ts';
import {
  type Copy,
  type CopyNote,
  checkCopy,
  checkPaths,
  keepNewest,
  linkOrCopy,
  makeCopy,
  NOTE,
  storeFiles,
} from './copies.ts';
import { type Db, openDb, openReadOnly } from './db.ts';
import { flush, inside, sumOf } from './files.ts';
import { MIGRATIONS } from './migrations/index.ts';
import { DB, realOf } from './paths.ts';
import { checkCompatible, inTransaction, NewerDatabaseError } from './runner.ts';

/** The marker in staging: { id, pid, time, from, checked }. It comes into the store with the swap. */
export const RESTORING = '.restoring';
/** The store's photo_adds rows, carried into the restored store. */
export const ADDS = 'adds-kept.json';
export const NEWER =
  'This safety copy was made by a newer version of Our Pet Sits. Please update the app, then try again.';
export const NOT_WHOLE = 'This safety copy didn’t pass its check, so nothing has changed.';
export const NOT_FETCHED =
  'Part of this safety copy is still in iCloud Drive and couldn’t be fetched, so nothing has changed. Please try again later.';
export const NO_ROOM = 'There isn’t enough room on this Mac to restore this copy, so nothing has changed.';
export const NOT_NOW = 'The app couldn’t make a safety copy of how things are now, so nothing has changed.';
export const NOT_OPENED = 'The app couldn’t open the restored copy, so everything is as it was.';

export type Source = { where: 'here'; copy: Copy } | { where: 'icloud'; copy: Copy; drive: string; fetch: Fetch };
export type RestoreStep = { step: 'fetching' | 'copying' | 'checking'; done: number; of: number };
export interface Pending {
  id: string;
  /** realOf the store. */
  store: string;
  staging: string;
  aside: string;
  failed: string;
  /** The copy's name. */
  from: string;
  /** When the copy was made, as an ISO time. */
  made: string;
  /** `opened`: the restored store has opened, so it is hers now and is never undone. Only endRestore is left. */
  phase: 'prepared' | 'copied' | 'swapping' | 'swapped' | 'opened' | 'undoing';
}
export type Outcome =
  | { did: 'none' }
  /** Open the store next; then endRestore, or undoRestore if it won't open. */
  | { did: 'swapped' }
  | { did: 'refused' | 'put back'; why: string; from: string };
/** A photo_adds row. */
export interface AddRow {
  sum: string;
  started: number;
  outcome: 'made' | 'unknown' | null;
  local: string | null;
  cloud: string | null;
}
type Save = (p: Pending | undefined) => Promise<void>;
interface Marker {
  id: string;
  pid: number;
  time: number;
  from: string;
  checked: boolean;
}

/** A file of an iCloud copy that couldn't be fetched. */
class NotFetched extends Error {
  name = 'NotFetched';
}

const there = (p: string) => fs.existsSync(p);
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const has = (db: Db, table: string) =>
  !!db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);

/** The marker in a folder, or null when it has none that can be read. */
async function markerOf(dir: string): Promise<Marker | null> {
  try {
    const m = JSON.parse(await fsp.readFile(path.join(dir, RESTORING), 'utf8'));
    return m && typeof m === 'object' ? m : null;
  } catch {
    return null;
  }
}

/** What a failed restore says: a full disk, a file iCloud didn't give, a newer app's copy, or a copy not whole. */
function refusal(e: unknown): string {
  if (e instanceof NewerDatabaseError) return NEWER;
  if (e instanceof NotFetched) return NOT_FETCHED;
  const x = e as { code?: string; errcode?: number } | null;
  // SQLITE_FULL is 13.
  if (x?.code === 'ENOSPC' || (typeof x?.errcode === 'number' && (x.errcode & 0xff) === 13)) return NO_ROOM;
  return NOT_WHOLE;
}

/**
 * Puts a copy together in a staging folder beside the store and checks it, changing nothing else. The note and the
 * database are checked before anything is made. One that fails part way, or is stopped, leaves no staging folder.
 */
export async function prepareRestore(
  store: string,
  from: Source,
  o: {
    heard?: (p: RestoreStep) => void;
    signal?: AbortSignal;
    /** Tests only: fsp.link by default. */
    link?: typeof fsp.link;
  } = {},
): Promise<{ pending: Pending } | { refused: string }> {
  const real = realOf(store);
  const id = crypto.randomUUID();
  const staging = `${real}.restoring-${id}`;
  const cloud = from.where === 'icloud' ? from : null;
  const dir = from.copy.dir;
  /** Gets an iCloud file onto this Mac. */
  const fetch = async (file: string) => {
    if (cloud)
      try {
        await cloud.fetch(file);
      } catch (e) {
        throw new NotFetched(`${path.basename(file)} wasn’t fetched: ${errorOf(e)}`);
      }
  };
  /** Runs `fn` on an iCloud file, where one that isn't there wasn't fetched. */
  const fetched = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (cloud && (e as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFetched(errorOf(e));
      throw e;
    }
  };
  let made = false;
  try {
    // 1, 2. The note and the database, before anything is made.
    await fetch(path.join(dir, NOTE));
    const note = await fetched(async () => JSON.parse(await fsp.readFile(path.join(dir, NOTE), 'utf8')) as CopyNote);
    const db = path.join(dir, DB);
    await fetch(db);
    if ((await fetched(() => sumOf(db))) !== note.dbSum) throw new Error('pets.db isn’t what the note says');
    checkCompatible(db, MIGRATIONS, 'node', { immutable: true });
    const ro = openReadOnly(db, 'node', { immutable: true });
    let need: string[];
    try {
      need = cloud ? cloudNeed(ro) : storeFiles(ro);
    } finally {
      ro.close();
    }
    const wrong = checkPaths(note, need);
    if (wrong) throw new Error(wrong);
    const files = note.files.map((f) => ({
      at: cloud ? poolFile(cloud.drive, f) : inside(dir, f.path),
      to: inside(staging, f.path),
    }));
    o.signal?.throwIfAborted();

    // 3. The staging folder, marked as ours and not yet checked.
    await fsp.mkdir(staging);
    made = true;
    const marker: Marker = { id, pid: process.pid, time: Date.now(), from: from.copy.name, checked: false };
    await fsp.writeFile(path.join(staging, RESTORING), JSON.stringify(marker), { flag: 'wx' });
    await flush(path.join(staging, RESTORING));
    await flush(staging);
    await flush(path.dirname(real));

    // 4. pets.db is copied, never linked: the store writes to it.
    const to = path.join(staging, DB);
    await fetched(() => fsp.copyFile(db, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE));
    await flush(to);

    // 5. Each file: a link from a copy here, or a copy of the pool's once it is fetched.
    const step = cloud ? 'fetching' : 'copying';
    const copied: string[] = [];
    const dirs = new Set<string>();
    for (const [i, f] of files.entries()) {
      o.heard?.({ step, done: i, of: files.length });
      o.signal?.throwIfAborted();
      if (!dirs.has(path.dirname(f.to))) {
        await fsp.mkdir(path.dirname(f.to), { recursive: true });
        dirs.add(path.dirname(f.to));
      }
      if (cloud) {
        await fetch(f.at);
        await fetched(() => fsp.copyFile(f.at, f.to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE));
        copied.push(f.to);
      } else if (await linkOrCopy(f.at, f.to, o.link)) copied.push(f.to);
    }
    o.heard?.({ step, done: files.length, of: files.length });
    o.signal?.throwIfAborted();

    // 6. From iCloud, the small pictures it left out are let go of, for Photos to give again.
    let checked = note;
    if (cloud) {
      if ((await sumOf(to)) !== note.dbSum) throw new Error('pets.db changed on its way from iCloud Drive');
      const rw = openDb(to);
      try {
        const out = leftOut(rw);
        inTransaction(rw, () => {
          for (const small of out) rw.run('UPDATE photos SET small = NULL, small_for = NULL WHERE small = ?', [small]);
        });
        rw.exec('PRAGMA journal_mode = DELETE');
      } finally {
        rw.close();
      }
      if (there(`${to}-wal`)) throw new Error('pets.db kept a -wal');
      await flush(to);
      checked = { ...note, dbSum: await sumOf(to) };
    }

    // 7. The check, reading every file.
    const failed = await checkCopy(staging, checked, {
      sums: true,
      heard: (done, of) => o.heard?.({ step: 'checking', done, of }),
    });
    if (failed) throw new Error(`the copy didn’t pass its check: ${failed}`);

    // 8. Everything flushed, then marked as checked.
    for (const f of copied) await flush(f);
    for (const d of dirs) await flush(d);
    await flush(staging);
    const next = path.join(staging, `${RESTORING}.new`);
    await fsp.writeFile(next, JSON.stringify({ ...marker, checked: true }), { flag: 'wx' });
    await flush(next);
    await fsp.rename(next, path.join(staging, RESTORING));
    await flush(staging);
    return {
      pending: {
        id,
        store: real,
        staging,
        aside: `${real}.aside-${id}`,
        failed: `${real}.failed-${id}`,
        from: from.copy.name,
        made: note.made,
        phase: 'prepared',
      },
    };
  } catch (e) {
    if (made) await fsp.rm(staging, { recursive: true, force: true }).catch(() => {}); // only the folder made above
    if ((e as Error)?.name === 'AbortError') throw e;
    console.info(`restore: ${from.copy.name} refused:`, errorOf(e));
    return { refused: refusal(e) };
  }
}

/** Writes the store's photo_adds rows into staging, flushed, so the restored store keeps them. */
async function carryAdds(store: string, staging: string) {
  const db = openReadOnly(path.join(store, DB));
  let rows: AddRow[];
  try {
    if (!has(db, 'photo_adds')) return;
    rows = db.all<AddRow>('SELECT sum, started, outcome, local, cloud FROM photo_adds ORDER BY sum');
  } finally {
    db.close();
  }
  const file = path.join(staging, ADDS);
  await fsp.writeFile(file, JSON.stringify(rows));
  await flush(file);
  await flush(staging);
}

/**
 * Moves a restore on from where its record says it is, at a launch before the store opens. It acts only on the
 * store the record names, and on nothing but the record's own folders. `save` writes the record before each step.
 */
export async function applyRestore(
  store: string,
  p: Pending,
  o: {
    copies: string;
    app: string;
    save: Save;
    trash: Trash;
    /** Tests only: just after the swap's first rename, to stop there. */
    afterFirstRename?: () => Promise<void>;
  },
): Promise<Outcome> {
  if (p.store !== realOf(store)) return { did: 'none' };
  let at = p;
  const next = async (phase: Pending['phase']) => {
    at = { ...at, phase };
    await o.save(at);
  };
  /** Clears the record and says `why`, with `reason` in the log. */
  const refuse = async (why: string, reason: string): Promise<Outcome> => {
    console.info(`restore: ${at.from} refused:`, reason);
    await o.save(undefined);
    return { did: 'refused', why, from: at.from };
  };
  if (at.phase === 'undoing') return undoRestore(store, at, o);
  if (at.phase === 'swapped') return { did: 'swapped' };
  if (at.phase === 'opened') {
    // What endRestore does is tried again at each launch until it is done. It never stops the store opening.
    await endRestore(at, o).catch((e) => console.info('restore: not ended yet,', errorOf(e)));
    return { did: 'none' };
  }

  if (at.phase === 'prepared' || at.phase === 'copied') {
    const m = await markerOf(at.staging);
    if (!m) return refuse(NOT_WHOLE, 'the staging folder has no marker');
    if (m.id !== at.id) return refuse(NOT_WHOLE, 'the staging folder is another restore’s');
    if (m.checked !== true) return refuse(NOT_WHOLE, 'the staging folder wasn’t checked');
  }
  if (at.phase === 'prepared') {
    try {
      await makeCopy(at.store, o.copies, { app: o.app, why: 'before restore', pin: (fn) => fn() });
    } catch (e) {
      console.info('restore: no copy of the store as it is now:', errorOf(e));
      await fsp.rm(at.staging, { recursive: true, force: true }).catch(() => {});
      return refuse(NOT_NOW, 'no copy of the store as it is now');
    }
    await next('copied');
  }
  if (at.phase === 'copied') {
    await carryAdds(at.store, at.staging);
    await next('swapping');
  }
  if (at.phase === 'swapping') {
    if ((await markerOf(at.store))?.id === at.id) {
      // Already swapped.
    } else if (there(at.store) && there(at.staging)) {
      await fsp.rename(at.store, at.aside);
      await o.afterFirstRename?.();
      await fsp.rename(at.staging, at.store);
    } else if (there(at.aside) && there(at.staging)) await fsp.rename(at.staging, at.store);
    else if (!there(at.store) && there(at.aside))
      return undoRestore(store, at, o); // the staging folder has gone: the old store goes back
    else if (there(at.store) && there(at.aside) && !there(path.join(at.store, RESTORING))) {
      // The staging folder became the store, and the store has opened, which took its marker: it is hers now, as
      // in the opened phase, and is never refused or undone.
      await next('opened');
      await endRestore(at, o).catch((e) => console.info('restore: not ended yet,', errorOf(e)));
      return { did: 'none' };
    } else return refuse(NOT_WHOLE, 'the store and the staging folder aren’t where the record says');
    await flush(path.dirname(at.store));
    await next('swapped');
    return { did: 'swapped' };
  }
  return { did: 'none' };
}

/**
 * Once the restored store has opened: the old one goes to the Trash, the copies are kept to their number, and the
 * record is cleared.
 */
export async function endRestore(p: Pending, o: { copies: string; save: Save; trash: Trash }): Promise<void> {
  if (there(p.aside)) await o.trash(p.aside);
  await keepNewest(o.copies);
  await o.save(undefined);
}

/**
 * Puts the old store back when the restored one won't open, or finishes doing so after a stop. The restored one goes
 * to the Trash. One that has opened is hers, and is never undone.
 */
export async function undoRestore(store: string, p: Pending, o: { save: Save; trash: Trash }): Promise<Outcome> {
  if (p.store !== realOf(store) || p.phase === 'opened') return { did: 'none' };
  const at: Pending = { ...p, phase: 'undoing' };
  await o.save(at);
  if (there(at.store) && there(at.aside)) await fsp.rename(at.store, at.failed);
  if (there(at.aside)) await fsp.rename(at.aside, at.store);
  // Every time, as a run stopped just after the rename back may not have flushed it.
  await flush(path.dirname(at.store));
  if (there(at.failed)) await o.trash(at.failed);
  await o.save(undefined);
  return { did: 'put back', why: NOT_OPENED, from: at.from };
}

/**
 * Removes the staging folders beside the store that an ended run left: each named as ours, with our marker of the
 * same id and another run's pid. `keep` is never removed.
 */
export async function clearStaging(store: string, keep?: string): Promise<void> {
  const real = realOf(store);
  const parent = path.dirname(real);
  const named = `${path.basename(real)}.restoring-`;
  const kept = keep ? realOf(keep) : null;
  for (const name of await fsp.readdir(parent).catch(() => [])) {
    if (!name.startsWith(named)) continue;
    const dir = path.join(parent, name);
    if (dir === kept) continue;
    const m = await markerOf(dir);
    if (m?.id !== name.slice(named.length) || !Number.isInteger(m.pid) || m.pid === process.pid) continue;
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

const RANK = { made: 2, unknown: 1 } as const;
const rank = (outcome: AddRow['outcome']) => (outcome ? RANK[outcome] : 0);

/** Merges photo_adds rows into a store's: an outcome beats none, and 'made' beats 'unknown'. For a transaction. */
export function mergeAdds(db: Db, rows: AddRow[]): void {
  for (const r of rows) {
    const had = db.get<{ outcome: AddRow['outcome'] }>('SELECT outcome FROM photo_adds WHERE sum = ?', [r.sum]);
    if (had && rank(had.outcome) >= rank(r.outcome)) continue;
    db.run('INSERT OR REPLACE INTO photo_adds(sum, started, outcome, local, cloud) VALUES(?, ?, ?, ?, ?)', [
      r.sum,
      r.started,
      r.outcome,
      r.local,
      r.cloud,
    ]);
  }
}
