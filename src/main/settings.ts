// settings.json in the app's own folder: where the PetSits folder is, and choices from Settings.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { Prefs, Restored } from '../shared/types.ts';
import { LIGHT } from './library.ts';
import { oneAtATime, writeSafely } from './safely.ts';
import { flush } from './store/files.ts';
import type { Pending } from './store/restore.ts';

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
  /** A first launch found something, so no later launch is a first one. */
  seen?: boolean;
  /** The move's staging folder, written just before its rename: until the store is marked active, the handoff. */
  handoff?: string;
  /** She has been offered a look in Photos for the photos added from outside, so it isn't offered again. */
  lookOffered?: boolean;
  /** The safety copies go to iCloud Drive too. */
  cloudCopies?: boolean;
  /** A restore under way, saved before each of its steps, so the next launch carries it on. */
  restore?: Pending;
  /** What the last restore did, until the window has asked. */
  restored?: Restored;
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
/** On a first launch, nothing else is written until what it found is, so settings.json never exists without that. */
let recorded = !firstAtStart;
function read(): Saved {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
  } catch {
    return {};
  }
}
const change = oneAtATime(async (part: Saved) => {
  if (!recorded && !('fresh' in part) && !('seen' in part)) throw new Error('The app’s settings aren’t ready yet.');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  await writeSafely(file(), JSON.stringify({ ...read(), ...part }, null, 2));
  recorded = true;
});
/** Written, and flushed with the folder that names it. */
async function lasting(part: Saved) {
  await change(part);
  await flush(path.dirname(file()));
}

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
export const setFresh = (on: boolean) => lasting({ fresh: on || undefined });
/** What a first launch found: an empty store to make (`fresh`), or something else (`seen`). */
export const saveFirst = (part: { fresh: true } | { seen: true }) => lasting({ fresh: undefined, ...part });
/** The move's staging folder while its rename is the handoff, or none. */
export const handoff = () => read().handoff;
export const setHandoff = (staging: string | undefined) => lasting({ handoff: staging });
/** Written, and flushed with the folder that names it, before the store is used. A handoff is over with it. */
export const markStoreActive = () => lasting({ storeActive: true, handoff: undefined });
/** Whether she has been offered a look in Photos for the photos added from outside. */
export const lookOffered = () => !!read().lookOffered;
export const setLookOffered = () => change({ lookOffered: true });
/** Whether the safety copies go to iCloud Drive too. */
export const cloudCopies = () => !!read().cloudCopies;
export const setCloudCopies = (on: boolean) => lasting({ cloudCopies: on || undefined });
/** The restore under way, if there is one. */
export const pendingRestore = () => read().restore;
export const setPendingRestore = (p: Pending | undefined) => lasting({ restore: p });
export const setRestored = (r: Restored) => lasting({ restored: r });
/** What the last restore did, once: it is forgotten as it is read. */
export async function takeRestored(): Promise<Restored | null> {
  const r = read().restored;
  if (r) await lasting({ restored: undefined });
  return r ?? null;
}
