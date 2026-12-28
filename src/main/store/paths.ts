// Where the store is, what state it is in, and opening it. Nothing here may import electron.
//
// The store is a folder: pets.db (with its -wal and -shm), files/ for full files, small/ for small pictures, and
// .incoming/ for files being written. Files are named by photo id, never by the family's file names.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mayBeInCloud } from '../cloud.ts';
import { type Db, openDb, openReadOnly } from './db.ts';
import { LATEST, MIGRATIONS } from './migrations/index.ts';
import { checkCompatible, type Migration, migrate } from './runner.ts';

export const DB = 'pets.db';
export const FILES = 'files';
export const SMALL = 'small';
export const INCOMING = '.incoming';
/** The marker that makes a folder beside the store one of the move's staging folders. */
export const MOVING = '.moving';

/** `PETSITS_STORE` when it is set, read each time as `PETSITS_DIR` is; else the store folder in userData. */
export const storeDir = (userData: string) => process.env.PETSITS_STORE || path.join(userData, 'store');

/** `PETSITS_COPIES` when it is set, read each time as `PETSITS_STORE` is; else the safety copies' folder in userData. */
export const copiesDir = (userData: string) => process.env.PETSITS_COPIES || path.join(userData, 'Safety copies');

/** Where a path really is: links followed as far as the part of it that exists. */
export function realOf(p: string): string {
  let at = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(at), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) return path.resolve(p);
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

/** Throws, with a message for people, when the store would be somewhere iCloud Drive can look after. */
export function checkPlace(dir: string, home = os.homedir()) {
  const homes = [home, realOf(home)];
  const at = [path.resolve(dir), realOf(dir)];
  if (at.some((p) => homes.some((h) => mayBeInCloud(p, h))))
    throw new Error(
      `The app can’t keep its data in “${dir}”, because iCloud Drive may look after that folder and take files off this Mac. Choose a folder outside Documents, Desktop and iCloud Drive.`,
    );
}

export type StoreState = 'absent' | 'not-ready' | 'ready' | 'newer' | 'damaged';

/**
 * What a store is like, without changing or making anything. It reads user_version before any table, so a newer
 * store is told apart from a damaged one.
 */
export function storeState(dir: string): StoreState {
  const file = path.join(dir, DB);
  if (!fs.existsSync(file)) return 'absent';
  let db: Db | undefined;
  try {
    // With no -wal, everything is in the file itself, and opening it as immutable makes no -wal or -shm.
    db = openReadOnly(file, 'node', { immutable: !fs.existsSync(`${file}-wal`) });
    const version = Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version);
    if (version > LATEST) return 'newer';
    // No migration has run, so this isn't a store: an empty file, someone else's database, or one killed before
    // its first migration committed. Never taken for a store that is only unfinished.
    if (version === 0) return 'damaged';
    const ready = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'ready'")?.value;
    return ready === '1' ? 'ready' : 'not-ready';
  } catch {
    return 'damaged';
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

const two = (n: number) => String(n).padStart(2, '0');
/** A time as a name, in local time: 2030-02-01 09.30.00. */
export const stamp = (d: Date) =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;

/**
 * Opens the store read-write, making it if there is none, and brings it up to date. A store from an older
 * version is copied first, as it was, to before-v<version>-<when>.db beside it. A newer or changed one stops here
 * having changed nothing.
 */
export function openStore(dir: string, list: Migration[] = MIGRATIONS): Db {
  checkPlace(dir);
  const file = path.join(dir, DB);
  const { version } = checkCompatible(file, list);
  if (version > 0 && version < list.length) {
    const copy = path.join(dir, `before-v${version}-${stamp(new Date())}.db`);
    const ro = openReadOnly(file);
    try {
      ro.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
    } finally {
      ro.close();
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  const db = openDb(file);
  try {
    migrate(db, list);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
