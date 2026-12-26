// Which backend a launch uses: the store when it is ready, else the folder. Once a store has been active, a store
// that can't be opened is a problem to show, never a reason to go back to the folder, which would hide every edit
// made since. Pure: everything it needs is passed in, so nothing here imports electron or settings.ts.
import { storeState } from '../store/paths.ts';
import { NewerDatabaseError } from '../store/runner.ts';
import type { Backend } from './backend.ts';

export interface StoreProblem {
  problem: 'newer' | 'damaged' | 'missing' | 'busy';
  message: string;
}

export interface Choosing {
  /** Where the store is. */
  store: string;
  /** A store has been opened here before. */
  active: boolean;
  /** The PetSits folder, only asked for when the store isn't used. */
  root: () => string;
  open: (dir: string) => Backend;
  folder: (root: string) => Backend | null;
}

export const isProblem = (c: Backend | StoreProblem | null): c is StoreProblem => !!c && 'problem' in c;

/** SQLite's busy error, from node:sqlite (errcode 5, or an extended code on it) or better-sqlite3. */
function isBusy(e: unknown) {
  const { errcode, code } = (e ?? {}) as { errcode?: unknown; code?: unknown };
  return (typeof errcode === 'number' && (errcode & 0xff) === 5) || /^SQLITE_BUSY/.test(String(code));
}

export function chooseBackend(o: Choosing): Backend | StoreProblem | null {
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
  if (o.active) return { problem: 'missing', message: `The app’s data isn’t in “${o.store}”.` };
  return o.folder(o.root());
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
    return {
      problem: 'damaged',
      message: `The app’s settings couldn’t be saved, so its data wasn’t opened: ${(e as Error).message || String(e)}`,
    };
  }
}

/** After someone chooses another PetSits folder: a backend for it. Only in folder mode; a store is never swapped. */
export function chooseFolder(now: Backend | null, root: string, folder: (root: string) => Backend | null) {
  if (now?.kind === 'store') throw new Error('The app keeps its own data, so there is no PetSits folder to choose.');
  return folder(root);
}
