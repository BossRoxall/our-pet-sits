// Which backend a launch uses: the store when it is ready, else the folder. Once a store has been active, a store
// that can't be opened is a problem to show, never a reason to go back to the folder, which would hide every edit
// made since. A light folder with no store is offered the move, and a truly first launch with nothing anywhere gets
// an empty store. Pure: everything it needs is passed in, so nothing here imports electron or settings.ts.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { flush } from '../store/files.ts';
import { alive, removeStaging } from '../store/move.ts';
import { MOVING, openStore, realOf, storeState } from '../store/paths.ts';
import { inTransaction, NewerDatabaseError } from '../store/runner.ts';
import type { Backend } from './backend.ts';

export interface StoreProblem {
  /** `unrestored`: a restore couldn't be carried on, so the store isn't opened until it is. */
  problem: 'newer' | 'damaged' | 'missing' | 'busy' | 'unrestored';
  message: string;
}

export interface Choosing {
  /** Where the store is. */
  store: string;
  /** A store has been opened here before. */
  active: boolean;
  /** The PetSits folder, only asked for when the store isn't ready: a ready store never looks at the folder. */
  root: () => string;
  open: (dir: string) => Backend;
  folder: (root: string) => Backend | null;
  /** The folder at `root` is there and is a light folder. */
  light: (root: string) => boolean;
  /** There were no settings when this launch began, or an empty store was being made when the last one ended. */
  first: boolean;
  /** Anything is there, at `root` or anywhere else the app would look for a folder. */
  found: (root: string) => boolean;
  /**
   * The move's staging folder, when settings say a handoff was under way: from then on, a store that isn't there is
   * a problem unless the staging folder still is, which means the rename never happened.
   */
  handoff?: string;
}
/** What a launch starts with: a backend, a problem with the store, the move, an empty store, or no folder (null). */
export type Chosen = Backend | StoreProblem | { move: string } | { fresh: true } | null;

export const isProblem = (c: Chosen): c is StoreProblem => !!c && 'problem' in c;
export const isMove = (c: Chosen): c is { move: string } => !!c && 'move' in c;
export const isFresh = (c: Chosen): c is { fresh: true } => !!c && 'fresh' in c;

/** The problem of a first launch that finds something other than an empty folder where the store goes. */
export const OCCUPIED = 'Something is already where the app keeps its data. Please ask for help.';
/** Whether anything is at `p`. Only a path that plainly isn't there counts as nothing: one that can't be looked at may be. */
export const present = (p: string) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
};
/** Something other than an empty folder is where the store goes, with no database in it. */
function occupied(store: string) {
  if (!present(store)) return false;
  try {
    return !fs.lstatSync(store).isDirectory() || fs.readdirSync(store).length > 0;
  } catch {
    return true;
  }
}
/** Whether what a first launch found where the store goes, something that isn't a store, is still there. */
export const stillOccupied = (store: string) => storeState(store) === 'absent' && occupied(store);
const notSaved = (e: unknown): StoreProblem => ({
  problem: 'damaged',
  message: `The app’s settings couldn’t be saved, so its data wasn’t opened: ${(e as Error).message || String(e)}`,
});

/** SQLite's busy error, from node:sqlite (errcode 5, or an extended code on it) or better-sqlite3. */
function isBusy(e: unknown) {
  const { errcode, code } = (e ?? {}) as { errcode?: unknown; code?: unknown };
  return (typeof errcode === 'number' && (errcode & 0xff) === 5) || /^SQLITE_BUSY/.test(String(code));
}

export function chooseBackend(o: Choosing): Chosen {
  const state = storeState(o.store);
  if (state === 'newer')
    return { problem: 'newer', message: 'The app’s data was saved by a newer version of Our Pet Sits.' };
  if (state === 'damaged') return { problem: 'damaged', message: 'The app’s data can’t be read.' };
  if (state === 'ready') {
    try {
      return o.open(o.store);
    } catch (e) {
      const message = (e as Error).message || String(e);
      if (e instanceof NewerDatabaseError) return { problem: 'newer', message };
      return { problem: isBusy(e) ? 'busy' : 'damaged', message };
    }
  }
  const missing: StoreProblem = { problem: 'missing', message: `The app’s data isn’t in “${o.store}”.` };
  if (o.active) return missing;
  // A handoff was under way. Unless the rename never happened, her data is in the store, never the folder.
  if (o.handoff && !present(o.handoff)) return missing;
  const root = o.root();
  // Any earlier launch may have had a folder, perhaps one renamed or on a drive that isn't plugged in, so only a
  // first launch that finds nothing at all gets an empty store. Anything else gets today's folder pages.
  if (state === 'absent' && o.first && !o.found(root))
    return occupied(o.store) ? { problem: 'damaged', message: OCCUPIED } : { fresh: true };
  if (o.light(root)) return { move: root };
  return o.folder(root);
}

/**
 * The staging folders of empty stores that were being made when the app was stopped, and removes them. Only a folder
 * named `<store>.fresh-<pid>-<time>`, beside the store, a folder and not a link, whose `.moving` marker names this
 * store's real path, its own real path and that pid and time, and whose pid has ended, is the app's own: it holds only
 * an empty store. Nothing else is touched.
 */
export async function clearAbandonedFresh(store: string) {
  const at = path.resolve(store);
  const parent = path.dirname(at);
  const named = new RegExp(`^${path.basename(at).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.fresh-(\\d+)-(\\d+)$`);
  let names: string[];
  try {
    names = await fsp.readdir(parent);
  } catch {
    return;
  }
  const realStore = realOf(at);
  for (const name of names) {
    const m = named.exec(name);
    if (!m) continue;
    const dir = path.join(parent, name);
    try {
      const st = await fsp.lstat(dir);
      if (!st.isDirectory()) continue;
      const markerFile = path.join(dir, MOVING);
      if (!(await fsp.lstat(markerFile)).isFile()) continue;
      const marker = JSON.parse(await fsp.readFile(markerFile, 'utf8')) as Record<string, unknown> | null;
      if (!marker || typeof marker !== 'object') continue;
      const { pid, time } = marker;
      if (marker.store !== realStore || marker.dir !== realOf(dir)) continue;
      if (pid !== Number(m[1]) || time !== Number(m[2]) || !Number.isSafeInteger(pid) || (pid as number) <= 0) continue;
      if (alive(pid as number)) continue;
      await removeStaging(dir, st.ino);
    } catch (e) {
      console.info('empty store: an old staging folder was left:', (e as Error).message);
    }
  }
}

/**
 * Makes an empty store at `store` for a first launch: built and marked ready beside it, then renamed into place, so a
 * stop part way never leaves a store that isn't ready. The staging folder of one stopped before is removed first.
 * `hold` is a test seam, waited for just before the rename.
 */
export async function makeEmptyStore(store: string, o: { hold?: (at: 'before-rename') => Promise<void> } = {}) {
  const at = path.resolve(store);
  if (storeState(at) !== 'absent') throw new Error(`There is already something at “${at}”, so no store was made.`);
  const parent = path.dirname(at);
  await fsp.mkdir(parent, { recursive: true });
  await clearAbandonedFresh(at);
  const time = Date.now();
  const dir = path.join(parent, `${path.basename(at)}.fresh-${process.pid}-${time}`);
  await fsp.mkdir(dir);
  const ino = (await fsp.lstat(dir)).ino;
  // Until the rename, the folder holds only the empty store made here, so on any failure it goes.
  let made = false;
  try {
    const marker = { store: realOf(at), dir: realOf(dir), pid: process.pid, time };
    await fsp.writeFile(path.join(dir, MOVING), `${JSON.stringify(marker, null, 2)}\n`, { flag: 'wx' });
    await flush(path.join(dir, MOVING), 'r+');
    await flush(dir);
    const db = openStore(dir);
    try {
      inTransaction(db, () => void db.run("INSERT INTO meta(key, value) VALUES('ready', '1')"));
    } finally {
      db.close();
    }
    await flush(dir);
    await o.hold?.('before-rename');
    if (storeState(at) !== 'absent') throw new Error(`There is already something at “${at}”, so no store was made.`);
    // An empty folder in its place is taken over by the rename; one with anything in it makes the rename fail.
    await fsp.rename(dir, at);
    made = true;
  } finally {
    if (!made) await removeStaging(dir, ino).catch(() => {});
  }
  // The marker came with the rename. Opening the store removes one left here too.
  for (const [what, step] of [
    ['the folder it is in wasn’t flushed', () => flush(parent)],
    ['its marker wasn’t removed', () => fsp.rm(path.join(at, MOVING), { force: true })],
  ] as const)
    try {
      await step();
    } catch (e) {
      console.info(`empty store: ${what}:`, (e as Error).message);
    }
}

/**
 * A store that opened is used only once the app's settings say it is the one in use, written and flushed, so that
 * losing it later is a problem and never the folder. If they can't be saved, it isn't used, and is closed: edits
 * made in it would be hidden by the folder on the next launch.
 */
export async function startStore(
  b: Backend,
  active: boolean,
  mark: () => Promise<void>,
): Promise<Backend | StoreProblem> {
  if (active) return b;
  try {
    await mark();
    return b;
  } catch (e) {
    b.close?.();
    return notSaved(e);
  }
}

/**
 * A first launch writes down what it found, before anything else writes settings, so that no later launch is taken
 * for a first one: `fresh` when it makes an empty store, else `seen`. If that can't be saved, nothing is used or
 * made: a store that was opened is closed, and the store's problem page says why.
 */
export async function recordFirst(
  c: Chosen,
  save: (part: { fresh: true } | { seen: true }) => Promise<void>,
): Promise<StoreProblem | null> {
  try {
    await save(isFresh(c) ? { fresh: true } : { seen: true });
    return null;
  } catch (e) {
    if (c && 'kind' in c) c.close?.();
    return notSaved(e);
  }
}

/** After someone chooses another PetSits folder: a backend for it. Only in folder mode; a store is never swapped. */
export function chooseFolder(now: Backend | null, root: string, folder: (root: string) => Backend | null) {
  if (now?.kind === 'store') throw new Error('The app keeps its own data, so there is no PetSits folder to choose.');
  return folder(root);
}

/**
 * A first launch's choice, written down before anything else. A choice that throws, such as when the Mac won't let
 * the app look in Documents, is written down as `seen`: what can't be looked at may be a folder, so it is never
 * taken for nothing at all. `chosen` is undefined then, and load() shows its usual page.
 */
export async function chooseFirst(
  choose: () => Chosen,
  save: (part: { fresh: true } | { seen: true }) => Promise<void>,
): Promise<{ chosen: Chosen | undefined; failed: StoreProblem | null }> {
  let chosen: Chosen | undefined;
  try {
    chosen = choose();
  } catch (e) {
    console.info('choosing:', (e as Error).message);
  }
  return { chosen, failed: await recordFirst(chosen ?? null, save) };
}

/**
 * A handoff written down whose rename never happened is over once the folder or the move is chosen, and `clear`
 * unwrites it. If that can't be saved, nothing is used: a backend that was opened is closed, and the store's problem
 * page says the settings couldn't be saved. Its Try again chooses again, and so clears it again.
 */
export async function endHandoff(
  c: Chosen,
  handoff: string | undefined,
  clear: () => Promise<void>,
): Promise<StoreProblem | null> {
  if (!handoff || isProblem(c) || (c && 'kind' in c && c.kind === 'store')) return null;
  try {
    await clear();
    return null;
  } catch (e) {
    if (c && 'kind' in c) c.close?.();
    return notSaved(e);
  }
}
