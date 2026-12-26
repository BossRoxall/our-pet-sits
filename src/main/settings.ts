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
  /** A first launch found nothing, and an empty store is being made: a later launch carries on making it. */
  fresh?: boolean;
}
const file = () => path.join(app.getPath('userData'), 'settings.json');
/** Whether there were no settings when this launch began. Only a missing file counts: one that can't be read does not. */
const firstAtStart = (() => {
  try {
    fs.lstatSync(file());
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
})();
/** Whether settings.json didn't exist when this launch began, before anything wrote it. */
export const firstLaunch = () => firstAtStart;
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
export const likely = () => [
  path.join(app.getPath('documents'), 'PetSits'),
  atHome(),
  path.join(app.getPath('home'), 'PetSits'),
];
/** Tests: the folder must never be looked for, so looking throws. Only in an app that isn't packaged. */
const TRAP = !app.isPackaged && process.env.PETSITS_ROOT_TRAP === '1';
/** Every place the folder may be, in the order getRoot looks: one named for tests or chosen, else the likely ones. */
export function candidates(): string[] {
  if (TRAP) throw new Error('The PetSits folder was looked for (PETSITS_ROOT_TRAP).');
  const one = (TRIAL && path.join(TRIAL, 'PetSits')) || process.env.PETSITS_DIR || chosenRoot();
  return one ? [one] : likely();
}
export const getRoot = () => {
  const all = candidates();
  return all.find((d) => fs.existsSync(d)) || all[0];
};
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
/** An empty store is being made for a first launch (true), or that is over (false). */
export const isFresh = () => !!read().fresh;
export async function setFresh(on: boolean) {
  await change({ fresh: on || undefined });
  await flush(path.dirname(file()));
}
/** Written, and flushed with the folder that names it, before the store is used. */
export async function markStoreActive() {
  await change({ storeActive: true });
  await flush(path.dirname(file()));
}
