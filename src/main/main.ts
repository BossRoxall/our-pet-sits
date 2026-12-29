import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  session,
  shell,
} from 'electron';
import { readPrefs } from '../shared/prefs.ts';
import type { Source } from '../shared/site.ts';
import type { Status } from '../shared/status.ts';
import { goodLink } from '../shared/story.ts';
import { themeFor } from '../shared/themes.ts';
import type {
  CopiesState,
  CopyListed,
  LoadResult,
  MediaFolder,
  MoveProgress,
  MoveResult,
  PhotoChange,
  PhotosState,
  Ref,
  Restored,
  RestoreResult,
  RowKey,
  SaveRequest,
  ShareData,
  MovePlan as Shown,
  Spot,
  Suggested,
  UploadChoice,
  UploadsAdded,
  UploadsLook,
  Wanting,
  Was,
} from '../shared/types.ts';
import * as book from './book.ts';
import { checkLinks } from './check-links.ts';
import { Cloud } from './cloud.ts';
import * as connect from './connect.ts';
import type { Backend } from './data/backend.ts';
import {
  chooseBackend,
  chooseFirst,
  chooseFolder,
  endHandoff,
  isFresh,
  isMove,
  isProblem,
  makeEmptyStore,
  OCCUPIED,
  present,
  type StoreProblem,
  startStore,
  stillOccupied,
} from './data/choose.ts';
import { FolderBackend } from './data/folder.ts';
import { FromPhotos } from './from-photos.ts';
import { heicToJpeg } from './heic.ts';
import * as L from './library.ts';
import { isLight, MARK, makeLight, planLight } from './light.ts';
import { PHOTOS } from './links.ts';
import { previewFile, startOnline } from './online.ts';
import { PhotosError } from './photos.ts';
import { findPlaces } from './places.ts';
import { oneAtATime, writeSafely } from './safely.ts';
import * as settings from './settings.ts';
import * as share from './share.ts';
import { StoreBackend, type StoreOptions } from './store/backend.ts';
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
import { type Barrier, FAILED, type MovePlan, moveFolder, plainly, planMove } from './store/move.ts';
import { copiesDir, realOf, storeDir, storeState } from './store/paths.ts';
import {
  applyRestore,
  clearStaging,
  endRestore,
  type Outcome,
  type Pending,
  prepareRestore,
  type Source as RestoreSource,
  type RestoreStep,
  undoRestore,
} from './store/restore.ts';
import { LIMITS, tidy } from './tidy-cache.ts';
import { offerToMove, startUpdates } from './updates.ts';
import { addToPhotos, keepInApp, linkChosen, lookUp, type Which } from './uploads.ts';

/**
 * Tests: PETSITS_TRASH names a folder that takes what would go to the Trash, before anything can send it there. Each
 * file is kept: one with a name that is there already gets " (2)", " (3)" and so on.
 */
const TEST_TRASH = app.isPackaged ? undefined : process.env.PETSITS_TRASH;
if (TEST_TRASH)
  shell.trashItem = async (file) => {
    const name = path.basename(file);
    const ext = path.extname(name);
    let to = path.join(TEST_TRASH, name);
    for (let n = 2; fs.existsSync(to); n++)
      to = path.join(TEST_TRASH, `${name.slice(0, name.length - ext.length)} (${n})${ext}`);
    fs.renameSync(file, to);
  };

const BACKGROUND = settings.trial || process.env.PETSITS_BACKGROUND;
/** Tests: the window is never shown and there is no Dock icon, so the Mac stays free to use. */
const HIDDEN = !!process.env.PETSITS_HIDDEN;
if (HIDDEN) app.dock?.hide();

const DIST = import.meta.dirname;
const UI = path.join(DIST, 'ui');
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mov': 'video/mp4',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
};
protocol.registerSchemesAsPrivileged([
  { scheme: 'petsits', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let win: BrowserWindow | null = null;
let library: L.Library | null = null;
let backend: Backend | null = null;
/** Adds to Photos queued or being sent (uploads-add). */
let addsRunning = 0;
const ADDING = 'Photos is still being added to. Please try again in a moment.';
/** Tests: PETSITS_FAIL_OPEN=1 makes the first open of a store a restore has just swapped in throw, once. */
let failOpen = !app.isPackaged && process.env.PETSITS_FAIL_OPEN === '1';
/**
 * Every store this launch opens. Opening one marks each add to Photos still being sent as unknown (unfinishedAdds),
 * which is only true after a quit. A store is never swapped while the app runs (a restore swaps it between two
 * launches), and an add needs one, so none can be running here; this refuses rather than mark a live add unknown,
 * should that ever change.
 */
function openStoreBackend(dir: string) {
  if (addsRunning) throw new Error(ADDING);
  if (failOpen && swapped) {
    failOpen = false;
    throw new Error('The restored store wasn’t opened (PETSITS_FAIL_OPEN).');
  }
  return new StoreBackend(dir, storeOptions);
}
let unsaved = false;
/** Photos marked for removing on the page, which closing the window would forget. */
let marked = 0;
const lib = () => {
  if (!library)
    throw new Error(using === 'store' ? 'The app’s data isn’t open yet.' : 'The PetSits folder isn’t open.');
  return library;
};
const data = () => {
  if (!backend)
    throw new Error(using === 'store' ? 'The app’s data isn’t open yet.' : 'The PetSits folder isn’t open.');
  return backend;
};

/**
 * What this launch keeps its data in, chosen by the first load() and kept. A store, once chosen, is never swapped
 * while the app runs (a restore swaps it between two launches), and one that can't be opened is shown as a problem:
 * going back to the folder would hide every edit made since.
 */
let using: 'folder' | 'store' | null = null;
const folderAt = (root: string): FolderBackend | null => {
  const timeline = L.findTimeline(root);
  return timeline ? new FolderBackend({ root, timeline }) : null;
};
const storeAt = () => storeDir(app.getPath('userData'));
/**
 * What this launch starts with. The folder's place is asked for only once the store is found not ready, so a ready
 * store never looks at the folder, nor at any of the places it may be. `first` is only for the choice made before the
 * window loads: an empty store is never decided later, when a folder may have been seen in this launch.
 */
const choose = (first: boolean) =>
  chooseBackend({
    store: storeAt(),
    active: settings.storeActive(),
    root: settings.getRoot,
    open: openStoreBackend,
    folder: folderAt,
    light: (root) => fs.existsSync(path.join(root, MARK)),
    first,
    found: (root) => [root, ...settings.candidates()].some(present),
    handoff: settings.handoff(),
  });
const trouble = (p: StoreProblem): LoadResult => ({ ok: false, reason: 'store', ...p });
function useFolder(b: FolderBackend | null) {
  backend = b;
  library = b?.library ?? null;
}
/** The handlers that only mean something for a PetSits folder. */
function folderOnly() {
  if (using === 'store') throw new Error('The app keeps its own data now, so there is no PetSits folder for this.');
}
/** From here this launch uses the store, and never the folder. A plan for moving the folder means nothing now. */
function toStore() {
  using = 'store';
  planned = null;
}

async function load(): Promise<LoadResult> {
  let where: string | undefined;
  try {
    // A first launch that couldn't write down what it found uses nothing until it can. A load while that is being
    // tried again waits for the same try.
    if (deciding) await deciding;
    if (firstFailed) await decideFirst();
    if (firstFailed) return trouble(firstFailed);
    // A restore that couldn't be carried on is tried again, and until it is, the store isn't opened.
    if (unrestored) await decideFirst();
    if (unrestored) return trouble(unrestored);
    // While a move runs, and after one until the page has seen how it ended, its page is shown and nothing is
    // chosen: during the move the store may be in place already, before the move has finished with it. After a
    // handoff that then failed, the store's problem page is shown instead.
    if (offered && (moving || (moved && (moved.ok || !moved.handedOff)))) return await moveAnswer(offered);
    // Something that isn't a store was where the store goes at the first launch. Once it has gone, this load is
    // like any other. That launch was written down as `seen`, so no empty store is made.
    if (occupied && !stillOccupied(storeAt())) {
      occupied = null;
      using = null;
    }
    if (using === 'store') return await loadStore();
    if (!using) {
      const chosen = choose(false);
      // A handoff written down whose rename never happened is over: the folder is still in charge. One that can't be
      // unwritten is a problem with the settings, and its Try again tries again.
      const unwritten = await endHandoff(chosen, settings.handoff(), () => settings.setHandoff(undefined));
      if (unwritten) return trouble(unwritten);
      if (isMove(chosen)) {
        planFor(chosen.move);
        const answer = await moveAnswer(planned!);
        // Not now, pressed while the folder was being looked at, put the folder in charge: this load is the folder's.
        if (using !== 'folder') return answer;
      } else {
        // Never an empty store here: that is only decided before the window loads.
        const c = isFresh(chosen) ? null : chosen;
        if (c && (isProblem(c) || c.kind === 'store')) {
          toStore();
          const p = await openTheStore(c);
          return p ? trouble(p) : loadStore();
        }
        using = 'folder';
        useFolder(c as FolderBackend | null);
      }
    }
    where = settings.getRoot();
    const waiting = await cloud.open(where);
    if (waiting) return { ok: false, reason: 'cloud', where, message: String(waiting) };
    // As it always has, the folder is looked for again each time, so one moved to where the app looks is found, and
    // its dated folders are written where they are read from now. A folder backend holds nothing, so one is made
    // each time from what this load found, and there is none when it found nothing.
    const r = await L.readLibrary(where);
    useFolder(r && new FolderBackend(r.library));
    fillSmalls();
    return r
      ? {
          ok: true,
          entries: r.entries.filter((e) => !isGoing(e)),
          pets: r.pets,
          problems: r.problems,
          cloud: cloud.is && settings.cloudOk() !== where,
          where: 'folder',
        }
      : { ok: false, reason: settings.chosenRoot() ? 'gone' : 'missing', where, drive: L.missingDrive(where) };
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException;
    // Where the folder is, as the page says, even when choosing failed before it was asked for.
    if (where === undefined)
      try {
        where = settings.getRoot();
      } catch {}
    return { ok: false, reason: code === 'EPERM' || code === 'EACCES' ? 'permission' : 'error', message, where };
  }
}
/**
 * The first time a ready store opens here, it is marked as the one in use before anything uses it, so losing it
 * later is a problem. If that can't be saved, the store isn't used, and the problem is said; the next load tries
 * again.
 */
async function useStore(b: Backend): Promise<StoreProblem | null> {
  const c = await startStore(b, settings.storeActive(), settings.markStoreActive);
  if (isProblem(c)) return c;
  backend = c;
  library = null;
  fillSmalls();
  checkSoon();
  startCopies();
  return null;
}
/** Once a store has been active, it is a store or a problem with one: the folder is never looked at. */
const chooseStore = () =>
  chooseBackend({
    store: storeAt(),
    active: true,
    root: () => '',
    open: openStoreBackend,
    folder: () => null,
    light: () => false,
    first: false,
    found: () => true,
  });
async function useChosen(c: ReturnType<typeof chooseBackend>): Promise<StoreProblem | null> {
  if (!c || isMove(c) || isFresh(c)) return { problem: 'missing', message: 'The app’s data isn’t there.' };
  if (isProblem(c)) return c;
  return useStore(c);
}
let opening: Promise<StoreProblem | null> | null = null;
/**
 * Opens the store, or uses `b`: one that just opened, or the problem opening it had. One at a time: a load meanwhile
 * waits for the same one. A store a restore swapped in at this launch is hers once it has opened, which is written
 * down before it is used, so no later launch undoes it. One that won't open is put back as it was, and the store
 * before is opened instead.
 */
function openTheStore(b?: Backend | StoreProblem): Promise<StoreProblem | null> {
  // One that is already opening is the one used, so one just opened beside it is closed.
  if (opening && b && !isProblem(b)) b.close?.();
  opening ??= (async (): Promise<StoreProblem | null> => {
    const c = b ?? chooseStore();
    const s = swapped;
    if (!s) return useChosen(c);
    swapped = null;
    if (c && 'kind' in c) {
      const opened: Pending = { ...s, phase: 'opened' };
      try {
        await settings.setPendingRestore(opened);
      } catch (e) {
        // Not used until it is written down: Try again carries the restore on, and opens it again.
        console.info('restore: not written down as opened,', (e as Error).message);
        c.close?.();
        unrestored = couldnt();
        return unrestored;
      }
      const p = await useChosen(c);
      // A problem from useStore here, once `opened` is saved, can't happen today: startStore returns at once when the
      // store is active, as it is after a restore. Were it to, the record is left at `opened`, never put back: the
      // restored store did open, so it is hers, and the next launch ends the restore and opens it again.
      if (!p) await keepRestored(opened);
      return p;
    }
    return (await putBack(s)) ?? useChosen(chooseStore());
  })().finally(() => {
    opening = null;
  });
  return opening;
}
/** Only ever the store: one that couldn't be opened is tried again, never the folder. */
async function loadStore(): Promise<LoadResult> {
  try {
    if (!backend) {
      // Something other than a store where the store goes, found by the first launch, stays this launch's answer.
      if (occupied) return trouble(occupied);
      const p = await (wantFresh ? makeFresh() : openTheStore());
      if (p) return trouble(p);
    }
    const r = await backend!.load();
    if (!r) return trouble({ problem: 'missing', message: 'The app’s data isn’t there.' });
    return {
      ok: true,
      entries: r.entries.filter((e) => !isGoing(e)),
      pets: r.pets,
      problems: r.problems,
      where: 'store',
    };
  } catch (e) {
    return trouble({ problem: 'damaged', message: (e as Error).message });
  }
}

// ---------- a first launch: an empty store ----------
/** A first launch found nothing anywhere, so the store this launch uses is an empty one, made here. */
let wantFresh = false;
let freshening: Promise<StoreProblem | null> | null = null;
/**
 * Makes the empty store and opens it, one at a time: a load meanwhile waits for the same one. Settings say so first,
 * so a launch that is stopped part way is carried on by the next, and once it is open they say so no more. One that
 * fails is tried again by the next load.
 */
function makeFresh(): Promise<StoreProblem | null> {
  freshening ??= (async (): Promise<StoreProblem | null> => {
    await settings.setFresh(true);
    if (storeState(storeAt()) === 'absent') await makeEmptyStore(storeAt(), { hold });
    const p = await openTheStore();
    if (p) return p;
    wantFresh = false;
    await settings.setFresh(false).catch((e) => console.info('settings:', (e as Error).message));
    return null;
  })()
    .catch(
      (e): StoreProblem => ({
        problem: 'damaged',
        message: `The app couldn’t make a place for your sits: ${(e as Error).message || String(e)}`,
      }),
    )
    .then((p) => {
      if (p) freshening = null;
      return p;
    });
  return freshening;
}
/** What a first launch found, when it couldn't be written down: nothing is used until it is. */
let firstFailed: StoreProblem | null = null;
/** Something other than a store where the store goes, found by the first launch. */
let occupied: StoreProblem | null = null;
let deciding: Promise<void> | null = null;
/**
 * Before anything else at startup, a restore the last run wrote down is carried on. Then a first launch decides
 * whether it starts with an empty store, and writes down what it found before any other settings write, so no later
 * launch is taken for a first one. If that can't be written, nothing is used or made. A store found instead is opened
 * as load() would be. One at a time: a load while it is tried again waits for the same one.
 */
function decideFirst(): Promise<void> {
  deciding ??= (async () => {
    // Every launch, before anything opens the store. A first launch has none to carry on.
    await carryOnRestore();
    if (!settings.firstLaunch() && !settings.isFresh()) {
      firstFailed = null;
      return;
    }
    const { chosen: c, failed } = await chooseFirst(() => choose(true), settings.saveFirst);
    firstFailed = failed;
    if (failed || c === undefined) return;
    if (isFresh(c)) {
      toStore();
      wantFresh = true;
      makeFresh();
    } else if (isProblem(c)) {
      // Problems with a store are checked again by Try again, as at any launch.
      toStore();
      if (c.message === OCCUPIED) occupied = c;
    } else if (c && !isMove(c) && c.kind === 'store') {
      toStore();
      openTheStore(c).catch((e) => console.info('store:', (e as Error).message));
    } else if (c && !isMove(c)) c.close?.();
  })().finally(() => {
    deciding = null;
  });
  return deciding;
}

// ---------- a restore, carried on at a launch ----------
/** A restore this launch swapped in, until the store has opened, or hasn't. */
let swapped: Pending | null = null;
/** A restore that couldn't be carried on. The store isn't opened, and Try again tries again. */
let unrestored: StoreProblem | null = null;
/** Its page says only that it couldn't finish. Why is in the log, from where it failed. */
const couldnt = (): StoreProblem => ({
  problem: 'unrestored',
  message: 'The app couldn’t finish restoring a safety copy.',
});
const toTrash = (f: string) => shell.trashItem(f);
/** Tests: PETSITS_RESTORE_STOP=after-first-rename quits right after the swap's first rename, as a stop would. */
const RESTORE_STOP = app.isPackaged ? undefined : process.env.PETSITS_RESTORE_STOP;
const stopHere = () => {
  app.exit(0);
  return new Promise<void>(() => {});
};
/** What the window says after the restart. One that can't be written down is only not said. */
const tellRestored = (r: Restored) =>
  settings.setRestored(r).catch((e) => console.info('restore: not written down,', (e as Error).message));
/**
 * Carries on the restore the last run wrote down, before anything opens the store, and removes the staging folders
 * an ended run left. Each step is written down before it is taken, so a stop anywhere is carried on by the next
 * launch. One that fails leaves the record as it is, and the store isn't opened: the record may say it is swapped.
 */
async function carryOnRestore() {
  unrestored = null;
  const p = settings.pendingRestore();
  await clearStaging(storeAt(), p?.staging).catch((e) => console.info('restore: staging left,', (e as Error).message));
  if (!p || swapped) return;
  let out: Outcome;
  try {
    out = await applyRestore(storeAt(), p, {
      copies: copiesAt(),
      app: app.getVersion(),
      save: settings.setPendingRestore,
      trash: toTrash,
      ...(RESTORE_STOP === 'after-first-rename' && { afterFirstRename: stopHere }),
    });
  } catch (e) {
    console.info('restore: not carried on,', (e as Error).message);
    unrestored = couldnt();
    return;
  }
  if (out.did === 'swapped') swapped = p;
  else if (out.did !== 'none') await tellRestored({ ok: false, why: out.why, made: p.made });
}
/** The restored store is in use: the store before goes to the Trash, the copies are kept to their number. */
async function keepRestored(p: Pending) {
  await tellRestored({ ok: true, made: p.made });
  try {
    await inCopyWork(() => endRestore(p, { copies: copiesAt(), save: settings.setPendingRestore, trash: toTrash }));
  } catch (e) {
    // The record says it has opened, so the next launch ends it, and never undoes it.
    console.info('restore: not ended,', (e as Error).message);
  }
}
/** The restored store won't open, so the store before is put back. If that fails, the store isn't opened. */
async function putBack(p: Pending): Promise<StoreProblem | null> {
  try {
    const out = await undoRestore(storeAt(), p, { save: settings.setPendingRestore, trash: toTrash });
    if (out.did === 'put back') await tellRestored({ ok: false, why: out.why, made: p.made });
    return null;
  } catch (e) {
    console.info('restore: the store before wasn’t put back,', (e as Error).message);
    unrestored = couldnt();
    return unrestored;
  }
}

// ---------- the move ----------
/** Tests: PETSITS_MOVE_HOLD=step:at or a barrier's name stops there once, says "held", and waits PETSITS_MOVE_HOLD_MS. */
const HOLD = app.isPackaged ? undefined : process.env.PETSITS_MOVE_HOLD;
let held = false;
const hold = HOLD
  ? async (p: MoveProgress | Barrier) => {
      const [step, at] = HOLD.split(':');
      if (held || (typeof p === 'string' ? p : p.step) !== step) return;
      if (typeof p !== 'string' && at && p.done < Number(at)) return;
      held = true;
      process.stdout.write('held\n');
      const ms = Number(process.env.PETSITS_MOVE_HOLD_MS);
      await new Promise<void>((ok) => {
        if (ms > 0) setTimeout(ok, ms);
      });
    }
  : undefined;
/** The plan the page was shown, made once a launch for the folder it is about, and only made again when asked. */
let planned: { root: string; plan: Promise<MovePlan> } | null = null;
/** The move, while it runs: only ever one. */
let moving: Promise<MoveResult> | null = null;
/** How far it has come. */
let progress: MoveProgress | undefined;
/** How the last move ended, until the page moves on. */
let moved: MoveResult | undefined;
/** The folder and plan of the move that runs or last ran, without its manifest, for its page. */
let offered: { root: string; plan: Promise<Shown> } | null = null;
/** Stops the move, before its handoff, when the app quits or the window closes. */
let moveStop = new AbortController();
const NOT_DURING = 'Your sits are being moved. Please wait until that has finished.';
function notWhileMoving() {
  if (moving) throw new Error(NOT_DURING);
}
/** Tells the page how far something has come, at most ten times a second except at the start and end of a step. */
function teller(keep: boolean) {
  let last = 0;
  let step = '';
  return (p: MoveProgress) => {
    if (keep) progress = p;
    if (p.step === step && p.done && p.done < p.of && Date.now() - last < 100) return;
    [last, step] = [Date.now(), p.step];
    win?.webContents.send('move-progress', p);
  };
}
function planFor(root: string) {
  if (planned?.root === root) return;
  const plan = planMove(root, storeAt(), { heard: teller(false), hold });
  const mine = { root, plan };
  planned = mine;
  plan.catch(() => {
    if (planned === mine) planned = null;
  });
}
const strip = ({ manifest: _, ...shown }: MovePlan): Shown => shown;
/** The move page, as the plan says, and the move's progress or how it ended. The manifest stays here. */
async function moveAnswer(from: { root: string; plan: Promise<MovePlan | Shown> }): Promise<LoadResult> {
  const { root, plan } = from;
  const { manifest: _, ...shown } = (await plan) as MovePlan;
  return {
    ok: false,
    reason: 'move',
    plan: shown,
    where: root,
    ...(moving && { moving: progress ?? { step: 'looking', done: 0, of: 0 } }),
    ...(!moving && moved && { result: moved }),
  };
}
/** The move that runs, if one does; it never starts one. */
function moveJoin(): Promise<MoveResult | null> {
  return Promise.resolve(moving);
}
/** What a move that has handed off says when the store then can't be opened. Its page goes to the store's own. */
const NOT_OPENED = 'Your sits are in the app now, but it couldn’t open them yet.';
/**
 * Moves the folder into the store. The rename of the store into place is the handoff: before it, any failure leaves
 * the folder in charge; from it, the app uses the store and never the folder again, and anything that then fails is
 * the store's problem page with Try again.
 */
function moveStart(): Promise<MoveResult> {
  if (moving) return moving;
  if (using === 'store')
    return Promise.resolve(
      moved?.ok ? moved : { ok: false, why: 'Your sits are already in the app.', handedOff: true },
    );
  if (using === 'folder')
    return Promise.resolve({
      ok: false,
      why: 'The app is using the PetSits folder for now. Open the app again to move it.',
      handedOff: false,
    });
  if (!planned)
    return Promise.resolve({ ok: false, why: 'The move isn’t ready yet. Press Try again.', handedOff: false });
  const { root, plan } = planned;
  const stripped = plan.then(strip);
  // Its failure is the move's own, and the page's, when they wait for it.
  stripped.catch(() => {});
  offered = { root, plan: stripped };
  moved = undefined;
  progress = undefined;
  moveStop = new AbortController();
  const { signal } = moveStop;
  const run = (async (): Promise<MoveResult> => {
    await finishDelete();
    const shown = await plan;
    const store = storeAt();
    // Written down just before the rename, so a launch after it never looks at the folder, even if the store goes.
    // A rename that then fails is unwritten while its staging folder is still there, so the record always names a
    // store or a staging folder that exists.
    const r = await moveFolder(root, store, shown, {
      trash: (f) => shell.trashItem(f),
      heard: teller(true),
      hold,
      signal,
      beforeRename: (staging) => settings.setHandoff(staging),
      handoffFailed: () => settings.setHandoff(undefined),
    });
    if (!r.ok) return r;
    // Handed off. This comes before anything that can fail, so no load from now on can reach the folder.
    toStore();
    try {
      const p = await openTheStore(openStoreBackend(store));
      if (p) return { ok: false, why: p.message, handedOff: true };
      cloud.is = false;
      // useStore has started keeping small pictures for the new backend.
      return { ok: true, moved: { sits: shown.sits, stories: shown.stories, photos: shown.photos } };
    } catch (e) {
      return { ok: false, why: plainly(e, root, NOT_OPENED), handedOff: true };
    }
  })()
    .catch((e): MoveResult => {
      // A store in place is handed off, however the move got there.
      if (storeState(storeAt()) === 'ready') toStore();
      const handedOff = using === 'store';
      return { ok: false, why: plainly(e, root, handedOff ? NOT_OPENED : FAILED), handedOff };
    })
    .then((r) => {
      moved = r;
      return r;
    })
    .finally(() => {
      moving = null;
      progress = undefined;
    });
  moving = run;
  return run;
}
ipcMain.handle('move-start', moveStart);
ipcMain.handle('move-join', moveJoin);
ipcMain.handle('move-later', () => {
  notWhileMoving();
  // Only a launch that was offered the move, and never once there is a store to use.
  if (!using && planned && storeState(storeAt()) !== 'ready') using = 'folder';
  if (!moved?.ok) {
    moved = undefined;
    offered = null;
  }
  return load();
});
ipcMain.handle('move-plan-again', () => {
  notWhileMoving();
  planned = null;
  moved = undefined;
  offered = null;
  return load();
});
ipcMain.handle('move-seen', () => {
  notWhileMoving();
  // Only a move that worked is waiting to be seen: the page has said that the sits are in the app.
  if (moved?.ok) {
    moved = undefined;
    offered = null;
  }
  return load();
});
app.on('before-quit', () => moveStop.abort());

// ---------- deleting an entry ----------
/**
 * An entry someone deleted a moment ago. It is only hidden until the time for
 * Undo has passed, so undoing it can't go wrong, and neither can a power cut.
 */
let going: { was: Was; timer: NodeJS.Timeout } | null = null;
const UNDO_SECONDS = 30;
const isGoing = (e: Was) =>
  !!going && (e.folder || going.was.folder ? e.folder === going.was.folder : e.row?.raw === going.was.row?.raw);
let ending: Promise<void> = Promise.resolve();
/** Finishes a deletion that is waiting. */
function finishDelete(): Promise<void> {
  if (!going) return ending;
  const { was, timer } = going;
  clearTimeout(timer);
  ending = data()
    .removeEntry(was, (f) => shell.trashItem(f))
    .catch((e: Error) => win?.webContents.send('problem', e.message))
    .finally(() => {
      going = null;
      win?.webContents.send('focus');
    });
  return ending;
}
ipcMain.handle('delete-entry', async (_e, was: Was) => {
  await finishDelete();
  going = { was, timer: setTimeout(finishDelete, (UNDO_SECONDS + 2) * 1000) };
});
ipcMain.handle('undo-delete', () => {
  if (!going) return false;
  clearTimeout(going.timer);
  going = null;
  return true;
});

// ---------- safety copies ----------
/** Tests: how soon after the store opens copies are first looked at, and how often after that. */
const COPY_SOON_MS = Number((!app.isPackaged && process.env.PETSITS_COPY_SOON_MS) || 120_000);
const COPY_EVERY_MS = Number((!app.isPackaged && process.env.PETSITS_COPY_EVERY_MS) || 3600_000);
/** Tests: each daily copy sees the clock this much later than the one before. */
const NOW_STEP_MS = Number((!app.isPackaged && process.env.PETSITS_NOW_STEP_MS) || 0);
/** Tests: PETSITS_RESTART=exit quits once a restore is ready, rather than opening again, and the test launches. */
const RESTART_EXITS = !app.isPackaged && process.env.PETSITS_RESTART === 'exit';
const copiesAt = () => copiesDir(app.getPath('userData'));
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
function inCopyWork<T>(fn: () => Promise<T>): Promise<T> {
  const run = copyWork.then(fn);
  copyWork = run.catch(() => {});
  return run;
}
/**
 * Gets a file in iCloud Drive onto this Mac: the helper is asked every 400 ms until it surely is, for 2 minutes, or
 * until `signal` says to stop.
 */
const fetchFromCloud: Fetch = async (file, signal) => {
  const photos = fromPhotos.photos;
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
      await dailyCopy(storeAt(), copiesAt(), { app: app.getVersion(), pin: (fn) => oneAtATime(fn)(), now });
      if (settings.cloudCopies()) await putAllInCloud();
    } catch (e) {
      console.info(`copies: ${(e as Error).message}`);
    }
  });
let copying = false;
/** Once a store is in use, its copies are looked at soon, and every hour after. */
function startCopies() {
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
  const begun = backend instanceof StoreBackend ? backend.begun() : null;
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
    fromPhotos.photos && (await isDir(drive))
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
const EDITING = 'Please finish what you’re editing first, then try again.';
const UNFINISHED = 'The last restore hasn’t finished yet. Please restart the app, then try again.';
/** Set just before the restart after a restore, so closing the window asks nothing that could stop it. */
let restarting = false;
/**
 * Why a restore can't restart the app now, or null: an add to Photos would be cut short, a move is running, or the
 * window would ask before closing, and her answer could stop the restart once the restore is written down.
 */
const notNow = () => (addsRunning ? ADDING : moving ? NOT_DURING : unsaved || marked ? EDITING : null);
let toldAt = 0;
/** Tells the window how far a restore has come, at most ten times a second except at the start and end of a step. */
function tellRestore(p: RestoreStep) {
  if (p.done && p.done < p.of && Date.now() - toldAt < 100) return;
  toldAt = Date.now();
  win?.webContents.send('restore-progress', p);
}
/**
 * Puts a copy together beside the store and checks it, then writes the restore down and restarts: the swap is made
 * at the next launch, before the store opens, so nothing is running then. A delete waiting for Undo is finished
 * first, against the store as it is now, so the copy of it made at the swap has it.
 */
ipcMain.handle('restore-copy', async (_e, name: unknown, where: unknown): Promise<RestoreResult> => {
  if (using !== 'store' || !backend) throw new Error('The app’s data isn’t open yet.');
  // A restore before this one that opened has only its ending left, which this one would write over. Any other is
  // carried on at a launch, before the store opens. One for another store is never acted on, so it goes.
  let before = settings.pendingRestore();
  if (before && before.store !== realOf(storeAt())) {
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
  const busy = notNow();
  if (busy) return { ok: false, why: busy };
  const from: RestoreSource =
    where === 'icloud' ? { where: 'icloud', copy, drive: driveAt(), fetch: fetchFromCloud } : { where: 'here', copy };
  const r = await inCopyWork(() => prepareRestore(storeAt(), from, { heard: tellRestore }));
  if ('refused' in r) return { ok: false, why: r.refused };
  await finishDelete();
  // Anything begun while it was put together would be cut short by the restart, or would stop it.
  const since = notNow();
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
});
ipcMain.handle('restored', async () => {
  // Written once this launch has carried a restore on and opened the store.
  if (deciding) await deciding;
  if (opening) await opening;
  return settings.takeRestored();
});

// ---------- files for the window ----------
async function cached(kind: 'thumbs' | 'converted', file: string) {
  const s = await fsp.stat(file);
  const key = crypto.createHash('sha1').update(`${file}|${s.size}|${s.mtimeMs}`).digest('hex');
  return path.join(app.getPath('userData'), kind, `${key}.jpg`);
}
const converting = new Map<string, Promise<void>>();
let converted = 0;
const tidyUp = () => {
  for (const [kind, most] of Object.entries(LIMITS))
    tidy(path.join(app.getPath('userData'), kind), most).catch((e) => console.info('tidying:', e.message));
};
/** In a packaged app the helper is beside it. While developing, a stand-in can be named. */
const helper = app.isPackaged
  ? process.platform === 'darwin'
    ? [path.join(process.resourcesPath, 'photos-helper')]
    : null
  : process.env.PETSITS_PHOTOS
    ? (JSON.parse(process.env.PETSITS_PHOTOS) as string[])
    : null;
let brought = 0;
const fromPhotos = new FromPhotos(
  helper,
  path.join(app.getPath('userData'), 'photos'),
  () => {
    if (++brought % 50 === 0) tidyUp();
  },
  heicToJpeg,
);
const cloud = new Cloud(fromPhotos.photos);
/** The file itself, or a JPEG made from it if it's a HEIC. */
async function viewable(file: string) {
  if (!/\.hei[cf]$/i.test(file)) return file;
  const out = await cached('converted', file);
  if (await L.exists(out)) return out;
  if (!converting.has(out)) {
    const work = async () => {
      await fsp.mkdir(path.dirname(out), { recursive: true });
      const making = `${out}.${crypto.randomUUID()}.tmp`;
      try {
        await heicToJpeg(file, making);
        await fsp.rename(making, out);
      } finally {
        await fsp.rm(making, { force: true });
      }
      if (++converted % 200 === 0) tidyUp();
    };
    converting.set(
      out,
      work().finally(() => converting.delete(out)),
    );
  }
  await converting.get(out);
  return out;
}

const EDGE = 560;
const drawing = new Map<string, Promise<void>>();
const queue: (() => void)[] = [];
let busy = 0;
/**
 * A small picture. macOS draws it, as it does for the Finder, so the window never has to
 * open a whole photo for one. Where that isn't possible the file stays missing, and the
 * window makes it the slower way and hands it over with save-thumb.
 */
async function thumb(file: string) {
  const out = await cached('thumbs', file);
  if (process.platform !== 'darwin' || (await L.exists(out))) return out;
  let work = drawing.get(out);
  if (!work) {
    work = (async () => {
      if (busy >= 3) await new Promise<void>((ok) => queue.push(ok));
      busy++;
      try {
        // Twice the size asked for comes back as well, for a Retina screen.
        const picture = await nativeImage.createThumbnailFromPath(file, { width: EDGE / 2, height: EDGE / 2 });
        const jpeg = picture.toJPEG(82);
        if (!jpeg.length) return;
        await fsp.mkdir(path.dirname(out), { recursive: true });
        await writeSafely(out, jpeg);
      } catch {
        // The window will try.
      } finally {
        busy--;
        queue.pop()?.(); // newest first: what is on screen now
      }
    })().finally(() => drawing.delete(out));
    drawing.set(out, work);
  }
  await work;
  return out;
}

/**
 * What a store is given by the app: small pictures it keeps, the Trash, and whether
 * Photos on this Mac has a photo now. Asking Photos may fail, which counts as no.
 */
export const storeOptions: StoreOptions = {
  thumb: async (file) => {
    const out = await thumb(file);
    return (await L.exists(out)) ? out : null;
  },
  resolves: async (cloud) => !!fromPhotos.photos && !!(await fromPhotos.photos.here([cloud])).ids[cloud],
  trash: (file) => shell.trashItem(file),
};

async function serveFile(file: string, request: Request) {
  const { size } = await fsp.stat(file);
  const headers: Record<string, string> = {
    'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'accept-ranges': 'bytes',
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(Number(m[2]), size - 1);
    } else start = Math.max(0, size - Number(m[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = String(size ? end - start + 1 : 0);
  if (!size) return new Response(null, { status: 200, headers });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream, { status, headers });
}

async function handle(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.host === 'preview') return await previewFile(url, request, online);
    const parts = url.pathname.split('/').slice(1).map(decodeURIComponent);
    if ((parts[0] === 'media' || parts[0] === 'thumb') && parts.length === 4 && backend) {
      if (parts[2] === PHOTOS) {
        const file =
          parts[0] === 'media'
            ? await viewable(await fromPhotos.original(backend.links, parts[1], parts[3]))
            : await fromPhotos.small(backend.links, parts[1], parts[3], EDGE, (f) => cloud.ready(f));
        return await serveFile(file, request);
      }
      const file = await backend.mediaFile(parts[1], parts[2] as MediaFolder, parts[3]);
      if (!file) return new Response(null, { status: 404 });
      await cloud.ready(file);
      return await serveFile(parts[0] === 'media' ? await viewable(file) : await thumb(file), request);
    }
    if (parts[0] === 'asset' && parts.length === 2)
      return await serveFile(await fromPhotos.smallById(parts[1], EDGE), request);
    if (parts[0] === 'book') {
      const bytes = book.photo(parts[1]);
      return new Response((bytes as BodyInit) || null, {
        status: bytes ? 200 : 404,
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    const file = path.join(UI, ...parts);
    if (!file.startsWith(UI + path.sep)) return new Response(null, { status: 404 });
    return await serveFile(file, request);
  } catch {
    return new Response(null, { status: 404 });
  }
}

// ---------- what the window can ask for ----------
ipcMain.handle('load', load);
ipcMain.handle('choose-folder', async (): Promise<LoadResult | null> => {
  notWhileMoving();
  folderOnly();
  const r = await dialog.showOpenDialog(win!, {
    title: 'Choose the PetSits folder',
    properties: ['openDirectory'],
    defaultPath: L.findTimeline(settings.atHome()) ? app.getPath('home') : app.getPath('documents'),
  });
  if (r.canceled) return null;
  // A move may have started, or the store come into use, while the picker was open.
  notWhileMoving();
  folderOnly();
  try {
    const root = L.findRoot(r.filePaths[0]);
    // The one that was chosen before is kept until there is a better one.
    if (!root) return { ok: false, reason: 'wrong', where: r.filePaths[0] };
    await settings.setRoot(root);
    moved = undefined;
    offered = null;
    fromPhotos.forget();
    // Before the first load there is no backend yet, and that load chooses one.
    if (using === 'folder') useFolder(chooseFolder(backend, root, folderAt) as FolderBackend | null);
    // A light folder, with no store here yet: the load chooses again, so the move is offered as at a launch.
    if (fs.existsSync(path.join(root, MARK)) && !settings.storeActive() && storeState(storeAt()) !== 'ready') {
      using = null;
      useFolder(null);
    }
  } catch (e) {
    return { ok: false, reason: 'permission', message: (e as Error).message, where: r.filePaths[0] };
  }
  return load();
});
ipcMain.handle('in-cloud', () => using !== 'store' && cloud.is);
ipcMain.handle('let-cloud', () => {
  folderOnly();
  return settings.letCloud(lib().root);
});
ipcMain.handle('on-other-drive', () => using !== 'store' && L.onOtherDrive(lib().root));
ipcMain.handle('show-root', () => {
  folderOnly();
  shell.showItemInFolder(lib().root);
});
/** The folder the store was moved from, if it is still there. */
const oldFolder = () => {
  const m = backend instanceof StoreBackend ? backend.moved() : null;
  return m && fs.existsSync(m.from) ? m : null;
};
ipcMain.handle('old-folder', () => {
  const m = oldFolder();
  return m ? { where: m.from, on: m.on } : null;
});
// Only shown in Finder: the old folder is never opened or written to.
ipcMain.handle('show-old-folder', () => {
  const m = oldFolder();
  if (!m) throw new Error('The old PetSits folder isn’t there any more.');
  shell.showItemInFolder(m.from);
});
ipcMain.handle('version-since', () => settings.versionSince(app.getVersion()));
ipcMain.handle('get-prefs', () => settings.getPrefs());
ipcMain.handle('set-prefs', (_e, prefs) => settings.setPrefs(readPrefs(prefs)));
let photosWork = new AbortController();
/** Long work that can be stopped. Null if it was. */
async function stoppable<T>(work: (signal: AbortSignal, heard: (done: number, of: number) => void) => Promise<T>) {
  photosWork.abort();
  photosWork = new AbortController();
  const { signal } = photosWork;
  let last = 0;
  try {
    return await work(signal, (done, of) => {
      if (done < of && Date.now() - last < 100) return;
      last = Date.now();
      win?.webContents.send('photos-progress', done, of);
    });
  } catch (e) {
    if (signal.aborted) return null;
    throw e;
  }
}
let filling: { for: Backend; stop: AbortController } | null = null;
let fillAgain = false;
/**
 * Keeps a small picture of each new link in the store, so it can be shown without Photos, and picks up what a quit
 * cut short. Only for a store, never waited for, and one run at a time: asked again while running, it runs again
 * after. A new backend stops the run for the old one.
 */
function fillSmalls() {
  const b = backend;
  if (filling && filling.for !== b) {
    filling.stop.abort();
    filling = null;
    fillAgain = false;
  }
  if (b?.kind !== 'store' || !fromPhotos.photos) return;
  if (filling) {
    fillAgain = true;
    return;
  }
  const run = { for: b, stop: new AbortController() };
  filling = run;
  fromPhotos
    .fillSmalls(b.links, run.stop.signal)
    .then(() => console.info('small pictures: done'))
    .catch((e) => console.info('small pictures:', (e as Error).message))
    .finally(() => {
      if (filling !== run) return;
      filling = null;
      if (fillAgain) {
        fillAgain = false;
        fillSmalls();
      }
    });
}
/** One id for this run of the app, so a check can tell a launch from the one before. */
const LAUNCH = crypto.randomUUID();
let checking: { for: Backend; stop: AbortController } | null = null;
let checkedThisLaunch = false;
/**
 * Checks that the photos the store links to are still in Photos, once a launch, in the background. Only for a store,
 * with Photos to ask, and one run at a time; a new backend stops the run for the old one. One that couldn't run
 * (Photos not allowed yet, or it failed) is tried again at the next trigger: a store opening, or Photos found to
 * be allowed.
 */
function checkSoon() {
  const b = backend;
  if (checking && checking.for !== b) {
    checking.stop.abort();
    checking = null;
  }
  if (b?.kind !== 'store' || !fromPhotos.photos || checking || checkedThisLaunch) return;
  const run = { for: b, stop: new AbortController() };
  checking = run;
  checkLinks(b.links, fromPhotos.photos, LAUNCH, { signal: run.stop.signal })
    .then((r) => {
      if (checking !== run || run.stop.signal.aborted) return;
      if ('skipped' in r) {
        if (r.skipped === 'not allowed') console.info('links: not checked, Photos not allowed');
        else if (r.skipped === 'failed') console.info(`links: not checked, ${r.why}`);
        return;
      }
      checkedThisLaunch = true;
      console.info(
        `links: ${r.checked} checked, ${r.missed} missed, ${r.relinked} found again${r.recorded ? '' : ', no misses counted'}`,
      );
      if (r.relinked > 0) fillSmalls();
      if (r.changed) win?.webContents.send('focus');
    })
    .catch((e) => console.info('links: not checked,', (e as Error).message))
    .finally(() => {
      if (checking === run) checking = null;
    });
}
const photosApp = () => {
  if (!fromPhotos.photos) throw new Error('This computer can’t show photos from Photos.');
  return fromPhotos.photos;
};
async function photosState(ask = false): Promise<PhotosState> {
  const photos = fromPhotos.photos;
  // The store keeps photos as a light folder does: most of them as links into Photos.
  const [light, counts] = [data().kind === 'store' || (await isLight(lib())), await connect.linkCounts(data().links)];
  // A full folder has no use for Photos, so there it isn't even asked whether it may look.
  const may =
    photos && (light || counts.all) ? await (ask ? photos.askToLook() : photos.may()).catch(() => null) : null;
  if (may === 'yes') checkSoon();
  const waiting = (await data().uploads?.waiting()) ?? [];
  return { may, light, ...counts, waiting: waiting.length, fresh: waiting.filter((w) => w.fresh).length };
}
ipcMain.handle('photos-state', () => photosState());
ipcMain.handle('photos-ask', () => photosState(true));
ipcMain.handle('photos-settings', () =>
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Photos'),
);
ipcMain.handle('photos-match', async (_e, only?: number) => {
  const r = await stoppable((signal, heard) => connect.matchAll(data().links, photosApp(), { only, heard, signal }));
  if (r?.found) fillSmalls();
  return r;
});
ipcMain.handle('photos-decide', async (_e, folder: string, name: string, cloud: string | null) => {
  await connect.decide(data().links, folder, name, cloud);
  if (cloud) fillSmalls();
});
ipcMain.handle('photos-undecide', (_e, folder: string, name: string) => connect.undecide(data().links, folder, name));
ipcMain.handle('photos-ask-again', () => connect.askAgain(data().links));
ipcMain.handle('photos-suggest', async (_e, want: Wanting) => {
  const { entries } = (await data().load())!;
  return connect.suggest(data().links, entries, photosApp(), want);
});
ipcMain.handle('photos-add', async (_e, folder: string, some: Suggested[]) => {
  const added = await connect.addFromPhotos(data().links, folder, some);
  fillSmalls();
  return added;
});
ipcMain.handle('photos-stop', () => photosWork.abort());

// ---------- photos added from outside, looked for in Photos (uploads.ts) ----------
const uploadsBook = () => {
  const u = data().uploads;
  if (!u) throw new Error('Only the app’s own data has photos to look for in Photos.');
  return u;
};
const uploadsWith = { trash: (file: string) => shell.trashItem(file), thumb: storeOptions.thumb! };
const isRef = (r: unknown): r is Ref =>
  !!r && typeof r === 'object' && Number.isInteger((r as Ref).id) && typeof (r as Ref).token === 'string';
const refsOf = (v: unknown): Ref[] => (Array.isArray(v) ? v.filter(isRef).map(({ id, token }) => ({ id, token })) : []);
const isSpot = (s: unknown): s is Spot =>
  !!s && typeof s === 'object' && typeof (s as Spot).folder === 'string' && typeof (s as Spot).name === 'string';
const whichOf = (v: unknown): Which =>
  v === 'waiting' ? v : Array.isArray(v) ? v.filter(isSpot).map(({ folder, name }) => ({ folder, name })) : [];
const pairOf = (v: unknown): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? [v[0], v[1]]
    : undefined;
function logLook(r: UploadsLook) {
  if (!('skipped' in r))
    console.info(
      `uploads: ${r.looked} looked for, ${r.found} in Photos, ${r.near.length} maybe, ${r.left.length} not found, ${r.unsure.length} unsure`,
    );
  else if (r.skipped === 'not allowed') console.info('uploads: not looked for, Photos not allowed');
  else if (r.skipped === 'failed') console.info(`uploads: not looked for, ${r.why}`);
}
ipcMain.handle('uploads-look', async (_e, which: unknown): Promise<UploadsLook> => {
  const photos = fromPhotos.photos;
  const b = data();
  const r: UploadsLook = !photos
    ? { skipped: 'not allowed' }
    : ((await stoppable((signal, heard) =>
        lookUp(b.uploads, b.links, photos, whichOf(which), { ...uploadsWith, signal, heard }),
      )) ?? { skipped: 'stopped' });
  logLook(r);
  if ('found' in r && r.found) fillSmalls();
  return r;
});
ipcMain.handle('uploads-link', async (_e, chosen: unknown) => {
  const some: UploadChoice[] = Array.isArray(chosen)
    ? chosen.flatMap((c) => {
        if (!c || typeof c !== 'object' || typeof c.cloud !== 'string' || !c.cloud) return [];
        const size = pairOf(c.size);
        return [{ refs: refsOf(c.refs), cloud: c.cloud, ...(size && { size }) }];
      })
    : [];
  const n = await linkChosen(uploadsBook(), photosApp(), some, uploadsWith);
  if (n) fillSmalls();
  return n;
});
/** Adds to Photos, one call at a time, on a chain of their own: the store's queue is never held while one is sent. */
let adding: Promise<unknown> = Promise.resolve();
ipcMain.handle('uploads-add', async (_e, groups: unknown): Promise<UploadsAdded> => {
  const book = uploadsBook();
  const photos = photosApp();
  const some = Array.isArray(groups)
    ? groups
        .filter(isSpot)
        .map((g) => ({ folder: g.folder, name: g.name, refs: refsOf((g as { refs?: unknown }).refs) }))
    : [];
  addsRunning++;
  const run = adding.then(() => addToPhotos(book, photos, some, uploadsWith)).finally(() => addsRunning--);
  adding = run.catch(() => {});
  const r = await run.catch((e) => {
    // Fixed words only: a message could name a photo or where it is.
    console.info(`uploads: not added, ${e instanceof PhotosError ? e.why : 'failed'}`);
    throw e;
  });
  console.info(
    `uploads: ${r.added} added to Photos, ${r.failed} not added, ${r.unknown} not known${r.noCloud ? `, ${r.noCloud} without a cloud id yet` : ''}`,
  );
  if (r.added > r.noCloud) fillSmalls();
  return r;
});
ipcMain.handle('uploads-keep', async (_e, refs: unknown) => {
  const book = uploadsBook();
  // The question of what to do with those not found needs full access, as looking does.
  if ((await photosApp().may()) !== 'yes') return 0;
  const n = await keepInApp(book, refsOf(refs));
  console.info(`uploads: ${n} kept in this app only`);
  return n;
});
ipcMain.handle('uploads-offer', async () => {
  const u = data().uploads;
  if (settings.lookOffered() || !u) return 0;
  return (await u.waiting()).filter((w) => w.fresh).length;
});
ipcMain.handle('uploads-offered', () => settings.setLookOffered());
ipcMain.handle('light-plan', () => {
  folderOnly();
  return planLight(lib());
});
ipcMain.handle('light-make', async () => {
  folderOnly();
  let to = process.env.PETSITS_LIGHT_TO;
  if (!to) {
    const r = await dialog.showSaveDialog(win!, {
      title: 'Make a light folder',
      buttonLabel: 'Make folder',
      defaultPath: settings.atHome(),
      properties: ['createDirectory'],
    });
    if (r.canceled) return null;
    to = r.filePath;
  }
  const at = to;
  const done = await stoppable((signal, heard) =>
    makeLight(lib(), at, {
      signal,
      heard,
      small: async (file) => {
        const out = await thumb(file);
        return (await L.exists(out)) ? out : null;
      },
    }),
  );
  if (done && !process.env.PETSITS_LIGHT_TO) shell.showItemInFolder(at);
  return done;
});
ipcMain.handle('photo-trouble', (_e, folder: string, name: string) => fromPhotos.why(folder, name));
ipcMain.handle('set-selected', (_e, folder: string, name: string, on: boolean) =>
  data().setSelected(folder, name, on, () => fromPhotos.originalOf(data().links, folder, name)),
);
ipcMain.handle('save-thumb', async (_e, folder: string, sub: string, name: string, bytes: Uint8Array) => {
  const file = await data().mediaFile(folder, sub as MediaFolder, name);
  if (!file) return;
  const out = await cached('thumbs', file);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  await writeSafely(out, bytes);
});
ipcMain.handle('show-folder', (_e, folder: string) => {
  folderOnly();
  return shell.openPath(L.entryDir(lib(), folder));
});
// Here rather than navigator.clipboard, so the window needs no permissions beyond full screen.
ipcMain.handle('copy', (_e, text: unknown) => {
  if (typeof text !== 'string') throw new Error('Only words can be copied.');
  return clipboard.writeText(text);
});
ipcMain.handle('save-entry', async (_e, request: SaveRequest) => {
  await finishDelete();
  return data().saveEntry(request);
});
ipcMain.handle(
  'set-status',
  async (_e, was: { folder: string | null; row: RowKey | null }, status: Status, on: string) => {
    await finishDelete();
    return data().setStatus(was, status, on);
  },
);
ipcMain.handle('add-photos', (_e, folder: string, files: string[]) => data().addPhotos(folder, files));
ipcMain.handle('trash-photos', (_e, folder: string, names: string[], keeper?: string, keepShared?: boolean) =>
  data().trashPhotos(folder, names, (f) => shell.trashItem(f), keeper, keepShared === true),
);
ipcMain.handle('change-photos', (_e, folder: string, names: string[], change: PhotoChange) =>
  data().changePhotos(folder, names, change),
);
ipcMain.handle('change-tag', (_e, tag: string, to: string | null) => data().changeTag(tag, to));
ipcMain.handle('same-pets', (_e, ids: string[], same: boolean) => data().samePets(ids, same));
ipcMain.handle('split-pet', (_e, id: string, entry: string) => data().splitPet(id, entry));
ipcMain.handle('compare-files', (_e, folder: string) => data().compareFiles(folder));
ipcMain.handle('find-places', (_e, text: string) => findPlaces(String(text)));
ipcMain.on('unsaved', (_e, value: boolean) => {
  unsaved = value;
});
ipcMain.on('marked', (_e, count: number) => {
  marked = Number.isInteger(count) && count > 0 ? count : 0;
});

ipcMain.handle('share-start', async () => {
  let dir = process.env.PETSITS_SHARE_TO;
  if (!dir) {
    const stamp = new Date().toLocaleDateString('en-CA');
    const r = await dialog.showSaveDialog(win!, {
      title: 'Save an offline copy',
      buttonLabel: 'Save copy',
      defaultPath: path.join(app.getPath('desktop'), `Our Pet Sits ${stamp}`),
      properties: ['createDirectory'],
    });
    if (r.canceled) return false;
    dir = r.filePath;
  }
  await share.start(dir);
  return true;
});
ipcMain.handle('share-photo', (_e, name: string, bytes: Uint8Array) => share.addPhoto(name, bytes));
ipcMain.handle('share-video', async (_e, name: string, folder: string, sub: string, original: string) => {
  const file = await data().mediaFile(folder, sub as MediaFolder, original);
  if (!file) throw new Error('This video isn’t on this Mac, so it can’t be shared.');
  return share.addVideo(name, file, path.join(app.getPath('temp'), 'our-pet-sits'));
});
ipcMain.handle('share-finish', async (_e, data: ShareData) => {
  const page = await share.finish(path.join(DIST, 'shared'), data);
  if (!process.env.PETSITS_SHARE_TO) shell.showItemInFolder(page);
});
ipcMain.handle('share-cancel', share.cancel);

ipcMain.handle('photo-sizes', (_e, folder: string) => data().photoSizes(folder));
ipcMain.handle('book-start', async (_e, title: string, bleed: number) => {
  let to = process.env.PETSITS_BOOK_TO;
  if (!to) {
    const name = title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Our Pet Sits';
    const r = await dialog.showSaveDialog(win!, {
      title: 'Save the book',
      buttonLabel: 'Save book',
      defaultPath: path.join(app.getPath('desktop'), `${name}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      properties: ['createDirectory'],
    });
    if (r.canceled) return false;
    to = r.filePath;
  }
  await book.start(to, bleed);
  win?.webContents.setBackgroundThrottling(false);
  return true;
});
ipcMain.handle('book-photo', (_e, id: string, bytes: Uint8Array) => book.addPhoto(id, bytes));
ipcMain.handle('book-pages', (_e, html: string[], size: { w: number; h: number }) => book.addPages(html, size));
ipcMain.handle('book-finish', async (_e, title: string, chapters: { title: string; page: number }[]) => {
  const file = await book.finish(title, chapters);
  win?.webContents.setBackgroundThrottling(!HIDDEN);
  if (!process.env.PETSITS_BOOK_TO) shell.showItemInFolder(file);
});
ipcMain.handle('book-cancel', async () => {
  await book.cancel();
  win?.webContents.setBackgroundThrottling(!HIDDEN);
});

const online = {
  viewer: path.join(DIST, 'site'),
  find: (s: Source) => data().mediaFile(s.folder, s.from as MediaFolder, s.name),
  serve: serveFile,
  viewable,
  thumb,
  tell: (done: number, of: number) => win?.webContents.send('sending', done, of),
};
const stopOnline = startOnline(online);
startUpdates({ tell: (s) => win?.webContents.send('update', s), finish: finishDelete });

// ---------- window ----------
function createWindow() {
  const quiet = !!BACKGROUND || HIDDEN; // tests: don't jump in front of someone's work
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    title: 'Our Pet Sits',
    show: !quiet,
    backgroundColor: themeFor(readPrefs(settings.getPrefs()).theme, nativeTheme.shouldUseDarkColors).c.paper,
    webPreferences: { preload: path.join(DIST, 'preload.cjs'), spellcheck: true, backgroundThrottling: !HIDDEN },
  });
  if (quiet && !HIDDEN) win.showInactive();
  const page = win.webContents;
  // Chromium keeps a zoom for each page, so one left from before Zoom In changed the text size goes once it loads.
  page.on('did-finish-load', () => page.setZoomFactor(1));
  page.setWindowOpenHandler(({ url }) => {
    // The credits, and links the family put in their stories.
    if (goodLink(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  page.on('will-navigate', (e) => e.preventDefault());
  win.on('focus', () => page.send('focus'));
  // As macOS finishes filling the screen it takes the keyboard away from the window and never gives it
  // back, so no key did anything until someone clicked. Someone who has gone to another app is left there.
  let lost = 0;
  win.on('blur', () => {
    lost = Date.now();
  });
  win.on('enter-full-screen', () => {
    const regain = () => {
      if (!win || win.isDestroyed() || win.isFocused() || Date.now() - lost > 1500) return;
      win.focus();
      page.focus();
    };
    regain();
    setTimeout(regain, 300); // in case it was taken a moment later
  });
  page.on('context-menu', (_e, m) => {
    // Without this a word can be underlined as misspelt with no way to correct it.
    if (!m.isEditable && !m.selectionText) return;
    const words = m.dictionarySuggestions.map((label) => ({ label, click: () => page.replaceMisspelling(label) }));
    Menu.buildFromTemplate([
      ...words,
      ...(words.length ? [{ type: 'separator' as const }] : []),
      ...(m.isEditable ? [{ role: 'cut' as const }] : []),
      { role: 'copy' },
      ...(m.isEditable ? [{ role: 'paste' as const }, { role: 'selectAll' as const }] : []),
    ]).popup();
  });
  win.on('close', (e) => {
    // The restore is written down by then, so a prompt now would only stop the restart, not the restore.
    if (restarting || (!unsaved && !marked)) {
      if (!going) return;
      e.preventDefault();
      finishDelete().then(() => win?.close());
      return;
    }
    // In what the page last said it holds. The first button keeps it.
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'warning',
      ...(unsaved
        ? {
            message: 'You have changes that aren’t saved.',
            detail: 'If you leave now, what you typed will be lost.',
            buttons: ['Keep editing', 'Leave without saving'],
          }
        : {
            message: `Leave without removing the ${marked === 1 ? '1 marked photo' : `${marked} marked photos`}?`,
            detail: 'Nothing has been removed. Only the marks are forgotten.',
            buttons: ['Keep them marked', 'Leave'],
          }),
      defaultId: 0,
      cancelId: 0,
    });
    e.preventDefault();
    if (choice === 0) return;
    unsaved = false;
    marked = 0;
    win!.close();
  });
  win.on('closed', () => {
    win = null;
    moveStop.abort();
    // Its hidden window would keep the app from quitting.
    book.cancel();
    stopOnline();
  });
  win.loadURL('petsits://app/index.html');
}

// These three keep memory down and only work well together; docs/design.md has the
// measurements. The page is drawn in ordinary memory (the map still uses the graphics
// chip), its code and data stay small, and Chromium keeps fewer decoded photos.
app.commandLine.appendSwitch('disable-gpu-rasterization');
app.commandLine.appendSwitch('js-flags', '--optimize-for-size');
app.commandLine.appendSwitch('enable-low-end-device-mode');

/**
 * The app's window changes its Text size. Another window in front, such as the Preview of the site, zooms as a
 * browser would. Hidden test windows are never in front, so there it always goes to `win`.
 */
const text = (step: -1 | 0 | 1) => (_item: Electron.MenuItem, focused?: Electron.BaseWindow) => {
  if (focused instanceof BrowserWindow && focused !== win) {
    const page = focused.webContents;
    page.setZoomLevel(step ? page.getZoomLevel() + step / 2 : 0);
  } else win?.webContents.send('text-size', step);
};
const appMenu: Electron.MenuItemConstructorOptions = {
  label: 'Our Pet Sits',
  submenu: [
    { role: 'about' },
    { label: 'Check for Updates…', click: () => win?.webContents.send('update-asked') },
    { type: 'separator' },
    { role: 'services' },
    { type: 'separator' },
    { role: 'hide' },
    { role: 'hideOthers' },
    { role: 'unhide' },
    { type: 'separator' },
    { role: 'quit' },
  ],
};

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(async () => {
    // First, before any other settings write (offerToMove's among them) can make settings.json exist without it.
    await decideFirst();
    if (await offerToMove().catch(() => false)) return;
    setTimeout(tidyUp, 120_000);
    protocol.handle('petsits', handle);
    // OpenFreeMap asks apps to say which app they are.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['https://tiles.openfreemap.org/*', 'https://tiles.maps.eox.at/*'] },
      (d, done) =>
        done({ requestHeaders: { ...d.requestHeaders, 'User-Agent': `OurPetSits/${app.getVersion()} (desktop app)` } }),
    );
    session.defaultSession.setPermissionRequestHandler((_w, permission, done) =>
      done(permission === 'fullscreen' && !HIDDEN),
    );
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin' ? [appMenu] : [{ role: 'fileMenu' as const }]),
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [
            // The shortcuts change Text size, not the zoom of the window, so they always agree with Settings.
            { id: 'text-normal', label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: text(0) },
            { id: 'text-bigger', label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: text(1) },
            // Most people press ⌘= rather than ⌘⇧=.
            {
              id: 'text-bigger-equals',
              label: 'Zoom In',
              accelerator: 'CmdOrCtrl+=',
              visible: false,
              acceleratorWorksWhenHidden: true,
              click: text(1),
            },
            { id: 'text-smaller', label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: text(-1) },
            { type: 'separator' },
            { role: 'togglefullscreen' },
          ],
        },
        { role: 'windowMenu' },
      ]),
    );
    createWindow();
    app.on('activate', () => {
      if (!win) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
