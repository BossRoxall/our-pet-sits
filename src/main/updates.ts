// Keeps the app up to date by itself. Electron's own updater does the downloading and the replacing,
// and takes only a version with the same signature as this one. docs/releasing.md has the other half.
import { app, autoUpdater, dialog, ipcMain, net, powerMonitor } from 'electron';
import { feedFor, newer, newest, nextState, type UpdateState } from '../shared/updates.ts';
import * as settings from './settings.ts';

declare const UPDATE_FEED: string;
/** Put in by scripts/package.mjs, and only into a signed app. A test may give another one to an app that isn't packaged. */
const AT = app.isPackaged ? UPDATE_FEED : process.env.PETSITS_FEED || '';
const HOURS = 6;

let state: UpdateState = { is: AT ? 'idle' : 'off' };
interface Tools {
  tell(s: UpdateState): void;
  /** Whatever has to be finished before the app closes. */
  finish(): Promise<void>;
}

export function startUpdates({ tell, finish }: Tools) {
  const set = (next: UpdateState) => {
    state = nextState(state, next, new Date().toISOString());
    tell(state);
  };
  ipcMain.handle('update-state', () => state);
  ipcMain.handle('update-check', () => (AT ? check() : undefined));
  ipcMain.handle('update-now', async () => {
    if (state.is !== 'ready') return;
    await finish();
    autoUpdater.quitAndInstall();
  });
  if (!AT) return;

  const from = feedFor(AT, process.arch);
  let version = '';
  autoUpdater.on('update-downloaded', () => set({ is: 'ready', version }));
  autoUpdater.on('update-not-available', () => set({ is: 'latest' }));
  // One that was downloaded and then couldn't be put in place comes here as well.
  autoUpdater.on('error', (e) => {
    console.info('update:', e.message);
    set({ is: 'failed' });
  });
  async function check() {
    // Asking twice would download it twice.
    if (['checking', 'getting', 'ready'].includes(state.is)) return;
    set({ is: 'checking' });
    try {
      // Read here first: the updater itself would also go back to an older version, or take a damaged list.
      const r = await net.fetch(from, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`The list of versions answered ${r.status}.`);
      version = newest(await r.json(), from);
      if (!newer(version, app.getVersion())) return set({ is: 'latest' });
      set({ is: 'getting', version });
      autoUpdater.setFeedURL({ url: from, serverType: 'json' });
      autoUpdater.checkForUpdates();
    } catch (e) {
      console.info('update:', (e as Error).message);
      set({ is: 'failed' });
    }
  }
  // Not while the first photos are being read.
  setTimeout(check, Number(!app.isPackaged && process.env.PETSITS_FEED_WAIT) || 20_000);
  setInterval(check, HOURS * 3_600_000);
  powerMonitor.on('resume', () => setTimeout(check, 60_000));
}

/** An app opened from the disk image or from Downloads can't replace itself. Resolves true if it is about to start again. */
export async function offerToMove(): Promise<boolean> {
  if (!AT || settings.trial || !app.isPackaged || process.platform !== 'darwin' || app.isInApplicationsFolder())
    return false;
  // Both of these go away again: a disk image, and the place macOS runs a fresh download from.
  const passing = /^\/Volumes\/|\/AppTranslocation\//.test(process.execPath);
  if (!passing && settings.mayStay()) return false;
  const { response } = await dialog.showMessageBox({
    type: 'question',
    message: 'Move Our Pet Sits to your Applications folder?',
    detail: 'That is where it can keep itself up to date, and where you will find it again.',
    buttons: ['Move to Applications', 'Not now'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response) {
    if (!passing) await settings.letStay();
    return false;
  }
  try {
    return app.moveToApplicationsFolder();
  } catch (e) {
    await dialog.showMessageBox({
      type: 'warning',
      message: 'It couldn’t be moved.',
      detail: `Drag Our Pet Sits into your Applications folder yourself, then open it from there.\n\n${(e as Error).message}`,
    });
    return false;
  }
}
