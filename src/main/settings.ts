// settings.json in the app's own folder: where the PetSits folder is, and choices from Settings.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { Prefs } from '../shared/types.ts';
import { LIGHT } from './library.ts';
import { oneAtATime, writeSafely } from './safely.ts';
import { flush } from './store/files.ts';

declare const TRIAL: string;
export const trial = !!TRIAL;
if (TRIAL) app.setPath('userData', path.join(TRIAL, 'data'));

interface Saved {
  root?: string;
  prefs?: Partial<Prefs>;
  /** Someone would rather not have the app in Applications. */
  stay?: boolean;
  /** A folder in iCloud Drive that may stay there. */
  cloudOk?: string;
  /** The last version that was opened, and the day it was opened first. */
  opened?: { version: string; on: string };
  /** A ready store has been opened here, so the folder is never used again, even if the store goes. */
  storeActive?: boolean;
}
const file = () => path.join(app.getPath('userData'), 'settings.json');
function read(): Saved {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
  } catch {
    return {};
  }
}
const change = oneAtATime(async (part: Saved) => {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  await writeSafely(file(), JSON.stringify({ ...read(), ...part }, null, 2));
});

/** Where a light folder is meant to be: in the home folder, which iCloud Drive leaves alone. */
export const atHome = () => path.join(app.getPath('home'), LIGHT);
/** The folder someone chose, if they ever did. */
export const chosenRoot = () => read().root;
/** Where to look when nobody has chosen: in Documents, a light folder, or beside Documents as the note on moving says. */
const likely = () => [
  path.join(app.getPath('documents'), 'PetSits'),
  atHome(),
  path.join(app.getPath('home'), 'PetSits'),
];
export const getRoot = () =>
  (TRIAL && path.join(TRIAL, 'PetSits')) ||
  process.env.PETSITS_DIR ||
  chosenRoot() ||
  likely().find((d) => fs.existsSync(d)) ||
  likely()[0];
export const setRoot = (root: string) => change({ root });
export const getPrefs = () => read().prefs || {};
export const setPrefs = (prefs: Prefs) => change({ prefs });
export const cloudOk = () => read().cloudOk;
export const letCloud = (root: string) => change({ cloudOk: root });
export async function versionSince(version: string, today = new Date().toLocaleDateString('en-CA')) {
  const was = read().opened;
  if (was?.version === version && was.on) return was.on;
  await change({ opened: { version, on: today } });
  return today;
}
export const mayStay = () => !!read().stay;
export const letStay = () => change({ stay: true });
export const storeActive = () => !!read().storeActive;
/** Written, and flushed with the folder that names it, before the store is used. */
export async function markStoreActive() {
  await change({ storeActive: true });
  await flush(path.dirname(file()));
}
