// Safety copies in the running app: the hourly run, iCloud Drive, and what the window asks about copies and about
// restoring one. What it needs of the rest of the app comes in through `CopyDeps`.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, type BrowserWindow, ipcMain, shell } from 'electron';
import type { CopiesState, CopyListed, RestoreResult } from '../shared/types.ts';
import type { Photos } from './photos.ts';
import { oneAtATime } from './safely.ts';
import * as settings from './settings.ts';
import type { StoreBackend } from './store/backend.ts';
import {
  CLOUD_FOLDER,
  cloudName,
  type Fetch,
  iCloudDrive,
  keepNewestInCloud,
  listCloud,
  putInCloud,
} from './store/cloud-copies.ts';
import { type Copy, copiesStopped, dailyCopy, KEEP, lastDaily, listCopies } from './store/copies.ts';
import { copiesDir, realOf } from './store/paths.ts';
import { endRestore, prepareRestore, type Source as RestoreSource, type RestoreStep } from './store/restore.ts';

/** What the copies need of the rest of the app, each asked for when it is needed. */
export interface CopyDeps {
  /** Where the store is. */
  storeAt: () => string;
  /** The store, when it is open and is the app's data. */
  store: () => StoreBackend | null;
  /** The Photos helper, which fetches files in iCloud Drive, if there is one. */
  photos: () => Photos | null;
  /** Why a restore can't restart the app now, or null. */
  busy: () => string | null;
  /** The window, told how far a restore has come. */
  window: () => BrowserWindow | null;
  /** Finishes a delete waiting for Undo. */
  finishDelete: () => Promise<void>;
  /** Waits until this launch has carried a restore on and opened the store. */
  settled: () => Promise<unknown>;
}
let deps: CopyDeps;

/** Tests: how soon after the store opens copies are first looked at, and how often after that. */
const COPY_SOON_MS = Number((!app.isPackaged && process.env.PETSITS_COPY_SOON_MS) || 120_000);
const COPY_EVERY_MS = Number((!app.isPackaged && process.env.PETSITS_COPY_EVERY_MS) || 3600_000);
/** Tests: each daily copy sees the clock this much later than the one before. */
const NOW_STEP_MS = Number((!app.isPackaged && process.env.PETSITS_NOW_STEP_MS) || 0);
/** Tests: PETSITS_RESTART=exit quits once a restore is ready, rather than opening again, and the test launches. */
const RESTART_EXITS = !app.isPackaged && process.env.PETSITS_RESTART === 'exit';
export const copiesAt = () => copiesDir(app.getPath('userData'));
export const toTrash = (f: string) => shell.trashItem(f);
const driveAt = () => iCloudDrive(app.getPath('home'));
const isDir = (p: string) =>
  fsp.stat(p).then(
    (s) => s.isDirectory(),
    () => false,
  );
/**
 * Work on the copies, one at a time on a chain of its own: the hourly run, putting them in iCloud Drive when that is
 * turned on, and putting a restore together. Only a copy's snapshot takes a turn of the store's queue.
 */
let copyWork: Promise<unknown> = Promise.resolve();
export function inCopyWork<T>(fn: () => Promise<T>): Promise<T> {
  const run = copyWork.then(fn);
  copyWork = run.catch(() => {});
  return run;
}
/**
 * Gets a file in iCloud Drive onto this Mac: the helper is asked every 400 ms until it surely is, for 2 minutes, or
 * until `signal` says to stop.
 */
const fetchFromCloud: Fetch = async (file, signal) => {
  const photos = deps.photos();
  if (!photos) throw new Error('This Mac can’t fetch files from iCloud Drive.');
  for (const by = Date.now() + 120_000; !(await photos.fetchedSurely(file)); ) {
    signal?.throwIfAborted();
    if (Date.now() > by) throw new Error(`${path.basename(file)} wasn’t fetched from iCloud Drive in time`);
    await new Promise((ok) => setTimeout(ok, 400));
  }
};
/** How long the list to restore from waits for each note in iCloud Drive. One not here by then isn't listed. */
const NOTE_WAIT_MS = 10_000;
/** The names of the copies in iCloud Drive, read without opening any of them, so nothing there is fetched. */
async function namesInCloud(drive: string) {
  const names = await fsp.readdir(path.join(drive, CLOUD_FOLDER, 'copies')).catch(() => [] as string[]);
  return new Set(names.filter((n) => !n.startsWith('.')));
}
/**
 * Puts every copy here that iCloud Drive doesn't have yet in it, oldest first, so an outage loses none. Then the
 * newest are kept there, counting the copies of the store the newest copy here is of.
 */
async function putAllInCloud() {
  const drive = driveAt();
  const here = await listCopies(copiesAt());
  const there = await namesInCloud(drive);
  for (const c of here.toReversed()) {
    if (there.has(cloudName(c))) continue;
    await putInCloud(c, drive);
    console.info(`copies: ${c.name} put in iCloud Drive`);
  }
  if (here[0]) await keepNewestInCloud(drive, here[0].note.store, fetchFromCloud);
}
let stepped = 0;
/** A daily copy when one is due, then every copy iCloud Drive doesn't have yet, when that is turned on. */
const copyRun = () =>
  inCopyWork(async () => {
    try {
      const now = new Date(Date.now() + NOW_STEP_MS * stepped++);
      await dailyCopy(deps.storeAt(), copiesAt(), { app: app.getVersion(), pin: (fn) => oneAtATime(fn)(), now });
      if (settings.cloudCopies()) await putAllInCloud();
    } catch (e) {
      console.info(`copies: ${(e as Error).message}`);
    }
  });
let copying = false;
/** Once a store is in use, its copies are looked at soon, and every hour after. */
export function startCopies() {
  if (copying) return;
  copying = true;
  const next = (ms: number) => setTimeout(() => copyRun().finally(() => next(COPY_EVERY_MS)), ms);
  next(COPY_SOON_MS);
}
/** The last copy made, the last one in iCloud Drive (of those here), whether they go there, and if they've stopped. */
async function copiesState(): Promise<CopiesState> {
  const here = await listCopies(copiesAt());
  const drive = driveAt();
  const there = (await isDir(drive)) ? await namesInCloud(drive) : null;
  const newest = lastDaily(here, Date.now());
  const last = newest?.note.made ?? null;
  const begun = deps.store()?.begun() ?? null;
  return {
    last,
    missing: newest?.note.missing?.length ?? 0,
    cloudLast: (there && here.find((c) => there.has(cloudName(c)))?.note.made) ?? null,
    keep: KEEP.daily,
    cloud: !there ? 'no-drive' : settings.cloudCopies() ? 'on' : 'off',
    stale: copiesStopped(last, begun, Date.now()),
  };
}
/**
 * The copies in iCloud Drive, when there is a helper to fetch their notes with, whether or not copies go there now:
 * on a new Mac they are the way back. A note not here within NOTE_WAIT_MS isn't listed, and the last listing is kept
 * for the restore chosen from it.
 */
let inCloudListed: Copy[] = [];
async function listInCloud() {
  const drive = driveAt();
  const found =
    deps.photos() && (await isDir(drive))
      ? await listCloud(drive, fetchFromCloud, { within: NOTE_WAIT_MS })
      : { copies: [] as Copy[], unread: 0 };
  inCloudListed = found.copies;
  return found;
}
const listedAs = (c: Copy, where: CopyListed['where']): CopyListed => ({
  name: c.name,
  where,
  made: c.note.made,
  why: c.note.why,
  sits: c.note.sits,
  photos: c.note.photos,
});
const UNFINISHED = 'The last restore hasn’t finished yet. Please restart the app, then try again.';
/** Set just before the restart after a restore, so closing the window asks nothing that could stop it. */
let restarting = false;
export const isRestarting = () => restarting;
let toldAt = 0;
/** Tells the window how far a restore has come, at most ten times a second except at the start and end of a step. */
function tellRestore(p: RestoreStep) {
  if (p.done && p.done < p.of && Date.now() - toldAt < 100) return;
  toldAt = Date.now();
  deps.window()?.webContents.send('restore-progress', p);
}
/**
 * Puts a copy together beside the store and checks it, then writes the restore down and restarts: the swap is made
 * at the next launch, before the store opens, so nothing is running then. A delete waiting for Undo is finished
 * first, against the store as it is now, so the copy of it made at the swap has it.
 */
async function restoreCopy(name: unknown, where: unknown): Promise<RestoreResult> {
  if (!deps.store()) throw new Error('The app’s data isn’t open yet.');
  // A restore before this one that opened has only its ending left, which this one would write over. Any other is
  // carried on at a launch, before the store opens. One for another store is never acted on, so it goes.
  let before = settings.pendingRestore();
  if (before && before.store !== realOf(deps.storeAt())) {
    console.info(`restore: a record for ${before.store}, not this store, let go`);
    await settings.setPendingRestore(undefined);
    before = undefined;
  }
  if (before?.phase === 'opened')
    await inCopyWork(() =>
      endRestore(before, { copies: copiesAt(), save: settings.setPendingRestore, trash: toTrash }),
    ).catch((e) => console.info('restore: the last one not ended,', (e as Error).message));
  else if (before) return { ok: false, why: UNFINISHED };
  const named = (all: Copy[]) => all.find((c) => c.name === name);
  const copy =
    where === 'here'
      ? named(await listCopies(copiesAt()))
      : where === 'icloud'
        ? (named(inCloudListed) ?? named((await listInCloud()).copies))
        : undefined;
  if (!copy) throw new Error('There is no safety copy of that name.');
  const busy = deps.busy();
  if (busy) return { ok: false, why: busy };
  const from: RestoreSource =
    where === 'icloud' ? { where: 'icloud', copy, drive: driveAt(), fetch: fetchFromCloud } : { where: 'here', copy };
  const r = await inCopyWork(() => prepareRestore(deps.storeAt(), from, { heard: tellRestore }));
  if ('refused' in r) return { ok: false, why: r.refused };
  await deps.finishDelete();
  // Anything begun while it was put together would be cut short by the restart, or would stop it.
  const since = deps.busy();
  if (since) {
    await fsp.rm(r.pending.staging, { recursive: true, force: true }); // only the staging folder made just above
    return { ok: false, why: since };
  }
  try {
    await settings.setPendingRestore(r.pending);
  } catch (e) {
    await fsp.rm(r.pending.staging, { recursive: true, force: true }); // only the staging folder made just above
    throw e;
  }
  console.info(`restore: ${copy.name} is ready, restarting`);
  setTimeout(() => {
    restarting = true;
    if (!RESTART_EXITS) app.relaunch();
    app.quit();
  }, 300);
  return { ok: true };
}

/** Answers the window's asks about copies and restoring, from now on. */
export function handleCopies(d: CopyDeps) {
  deps = d;
  ipcMain.handle('copies-state', () => copiesState());
  ipcMain.handle('copies-cloud', async (_e, on: unknown) => {
    if (on === true && !(await isDir(driveAt()))) throw new Error('iCloud Drive isn’t turned on on this Mac.');
    await settings.setCloudCopies(on === true);
    if (on === true) inCopyWork(putAllInCloud).catch((e) => console.info(`copies: ${(e as Error).message}`));
    return copiesState();
  });
  ipcMain.handle('copies-list', async () => {
    const here = await listCopies(copiesAt());
    const { copies: cloud, unread } = await listInCloud();
    const copies = [...here.map((c) => listedAs(c, 'here')), ...cloud.map((c) => listedAs(c, 'icloud'))];
    return { copies: copies.sort((a, b) => b.made.localeCompare(a.made)), unread };
  });
  ipcMain.handle('restore-copy', (_e, name: unknown, where: unknown) => restoreCopy(name, where));
  ipcMain.handle('restored', async () => {
    // Written once this launch has carried a restore on and opened the store.
    await deps.settled();
    return settings.takeRestored();
  });
}
