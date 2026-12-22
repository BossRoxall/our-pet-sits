// settings.json in the app's own folder: where the PetSits folder is, and choices from Settings.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { Prefs } from '../shared/types.ts';
import { writeSafely } from './safely.ts';

interface Saved {
  root?: string;
  prefs?: Partial<Prefs>;
}
const file = () => path.join(app.getPath('userData'), 'settings.json');
function read(): Saved {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
  } catch {
    return {};
  }
}
async function change(part: Saved) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  await writeSafely(file(), JSON.stringify({ ...read(), ...part }, null, 2));
}

export const getRoot = () => process.env.PETSITS_DIR || read().root || path.join(app.getPath('documents'), 'PetSits');
export const setRoot = (root: string) => change({ root });
export const getPrefs = () => read().prefs || {};
export const setPrefs = (prefs: Prefs) => change({ prefs });
