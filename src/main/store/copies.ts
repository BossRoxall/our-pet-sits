// Safety copies of the store on this Mac. Each copy is a folder named by when it was made: pets.db as VACUUM INTO
// wrote it, a hard link to every file it names, and copy.json, which says what it holds.
//
// The store never writes a file in place, so a linked file can't change and costs no space. But a path can be used
// again for other bytes once its photo has gone (freshIds), so the snapshot and the links are made in one turn of the
// write queue. Everything else, the sums and the check, is done outside it. A copy is made under a hidden name with
// a marker, and renamed to its own name only once it is whole and has passed its check.
// Nothing here may import electron.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type Db, openReadOnly } from './db.ts';
import { flush, inside, sumOf } from './files.ts';
import { MIGRATIONS } from './migrations/index.ts';
import { checkPlace, DB, realOf, stamp } from './paths.ts';
import { checkCompatible } from './runner.ts';

export const KEEP = { daily: 7, 'before restore': 3 } as const;
/** A copy made before a restore is kept this long, beyond the KEEP newest of them. */
export const KEEP_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;
export const EVERY_MS = 20 * 60 * 60 * 1000;
/** Settings says the copies have stopped when the newest daily one is older than this. */
export const STALE_MS = 2 * 24 * 60 * 60 * 1000;
/** Or, when there is none, once the store began longer ago than this. */
export const FIRST_DUE_MS = 24 * 60 * 60 * 1000;
export const NOTE = 'copy.json';
/** The marker of a copy being made: { pid, time }. */
export const MAKING = '.making';

export type CopyWhy = 'daily' | 'before restore';
export type Pin = <T>(fn: () => Promise<T>) => Promise<T>;
export interface CopyFile {
  path: string;
  size: number;
  sum: string;
  ino?: number;
}
export interface CopyNote {
  v: 1;
  /** The store's store_id, or '' before migration 5. */
  store: string;
  /** When it was made, as an ISO time. */
  made: string;
  app: string;
  db: number;
  dbSum: string;
  why: CopyWhy;
  sits: number;
  photos: number;
  files: CopyFile[];
  /** The files the database names that weren't on disk when the copy was made, sorted. Left out when there are none. */
  missing?: string[];
}
export interface Copy {
  dir: string;
  name: string;
  note: CopyNote;
}
export interface MakeOptions {
  app: string;
  why: CopyWhy;
  pin: Pin;
  now?: Date;
  /** Tests only: the home folder checkPlace looks in. */
  home?: string;
  /** Tests only: counts the reads. sumOf by default. */
  sum?: (file: string) => Promise<string>;
  /** Tests only: after VACUUM INTO, before the first link, inside the pin. */
  beforeLinks?: () => Promise<void>;
  /** Tests only: just before copy.json is written. */
  beforeNote?: () => Promise<void>;
}

const COPY_NAME = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(\d+\))?$/;
const PATH = /^(files|small|kept)\/[^/]+$/;

const has = (db: Db, table: string) =>
  !!db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
const count = (db: Db, table: string) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n;
const storeId = (db: Db) =>
  has(db, 'meta') ? (db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'store_id'")?.value ?? '') : '';
/** Whether `p` is `dir` or inside it. */
const within = (p: string, dir: string) => {
  const rel = path.relative(dir, p);
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Every file the store's database names: own, copy, small and kept files, sorted, once each. */
export function storeFiles(db: Db): string[] {
  const rows = db.all<{ f: string }>(
    `SELECT own AS f FROM photos WHERE own IS NOT NULL
     UNION SELECT copy FROM photos WHERE copy IS NOT NULL
     UNION SELECT small FROM photos WHERE small IS NOT NULL
     ${has(db, 'kept') ? 'UNION SELECT file FROM kept' : ''}`,
  );
  return [...new Set(rows.map((r) => r.f))].sort();
}

/**
 * Checks every path in a note before any file is touched: each is a file of the store's own kinds, inside the folder
 * it is read from and the one it goes to, listed once, and the note's paths, with those it says are missing, are
 * exactly `need`. Null passes.
 */
export function checkPaths(note: CopyNote, need: string[]): string | null {
  if (!Array.isArray(note?.files)) return 'the note lists no files';
  if (note.missing !== undefined && !Array.isArray(note.missing)) return 'the note’s missing files aren’t a list';
  const want = new Set(need);
  const seen = new Set<string>();
  for (const p of [...note.files.map((f) => f?.path), ...(note.missing ?? [])]) {
    if (typeof p !== 'string' || !PATH.test(p)) return `not a file a copy can hold: ${p}`;
    try {
      // The same for any folder, since inside() only looks at the path.
      inside(path.resolve('/', 'copy'), p);
    } catch {
      return `not a file a copy can hold: ${p}`;
    }
    if (seen.has(p)) return `listed twice: ${p}`;
    if (!want.has(p)) return `not named by the database: ${p}`;
    seen.add(p);
  }
  for (const p of want) if (!seen.has(p)) return `named by the database but not in the note: ${p}`;
  return null;
}

/**
 * Checks a copy against its note: the database is whole and of a version this app knows, the counts and files are
 * the ones it names, and each file is there at its size, apart from those the note says are missing. With `sums`,
 * every file and pets.db is read and its sum compared too, and `heard` is told after each. Null passes.
 */
export async function checkCopy(
  dir: string,
  note: CopyNote,
  o: {
    need?: (db: Db) => string[];
    fileAt?: (f: CopyFile) => string;
    sums?: boolean;
    heard?: (done: number, of: number) => void;
  } = {},
): Promise<string | null> {
  const file = path.join(dir, DB);
  try {
    if (note?.v !== 1) return 'not a note this app knows';
    if (fs.existsSync(`${file}-wal`)) return 'pets.db has a -wal beside it';
    let need: string[];
    const db = openReadOnly(file, 'node', { immutable: true });
    try {
      const ok = db.get<{ integrity_check: string }>('PRAGMA integrity_check')?.integrity_check;
      if (ok !== 'ok') return `pets.db fails its check: ${ok}`;
      if (db.all('PRAGMA foreign_key_check').length) return 'pets.db has rows that break a foreign key';
      const { version } = checkCompatible(file, MIGRATIONS, 'node', { immutable: true });
      if (version !== note.db) return `pets.db is at version ${version}, not ${note.db}`;
      if (storeId(db) !== note.store) return 'pets.db is of another store';
      if (count(db, 'sits') !== note.sits || count(db, 'photos') !== note.photos) return 'the counts differ';
      need = (o.need ?? storeFiles)(db);
    } finally {
      db.close();
    }
    const paths = checkPaths(note, need);
    if (paths) return paths;
    const of = note.files.length + 1;
    if (o.sums) o.heard?.(0, of);
    for (const [i, f] of note.files.entries()) {
      const at = o.fileAt ? o.fileAt(f) : inside(dir, f.path);
      const st = await fsp.stat(at);
      if (!st.isFile() || st.size !== f.size) return `${f.path} isn’t the size the note says`;
      if (!o.sums) continue;
      if ((await sumOf(at)) !== f.sum) return `${f.path} isn’t what the note says`;
      o.heard?.(i + 1, of);
    }
    if (!o.sums) return null;
    if ((await sumOf(file)) !== note.dbSum) return 'pets.db isn’t what the note says';
    o.heard?.(of, of);
    return null;
  } catch (e) {
    return errorOf(e);
  }
}

const isWhy = (why: unknown): why is CopyWhy => typeof why === 'string' && Object.hasOwn(KEEP, why);

/** The finished copies in `copies`, newest first: folders named as a copy is, with a note that can be read. */
export async function listCopies(copies: string): Promise<Copy[]> {
  let names: string[];
  try {
    names = await fsp.readdir(copies);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const found: Copy[] = [];
  for (const name of names) {
    if (!COPY_NAME.test(name)) continue;
    const dir = path.join(copies, name);
    try {
      const note = JSON.parse(await fsp.readFile(path.join(dir, NOTE), 'utf8')) as CopyNote;
      if (note?.v === 1 && isWhy(note.why) && typeof note.made === 'string' && Array.isArray(note.files))
        found.push({ dir, name, note });
    } catch {}
  }
  return found.sort((a, b) => b.note.made.localeCompare(a.note.made) || b.name.localeCompare(a.name));
}

/** The pid in a folder's marker, or null when it has none that can be read. */
async function markerPid(dir: string): Promise<number | null> {
  try {
    const pid = JSON.parse(await fsp.readFile(path.join(dir, MAKING), 'utf8'))?.pid;
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

const made = (c: Copy, now: number) => Date.parse(c.note.made) <= now;
/**
 * Copies, newest first, in the order they are kept: those made by `now` first, then those dated later, by a clock
 * that was wrong. So the copy just made is never the one let go, and those go first.
 */
export const ranked = <C extends Copy>(all: C[], now: number): C[] => [
  ...all.filter((c) => made(c, now)),
  ...all.filter((c) => !made(c, now)),
];

/**
 * Whether a copy is let go, ranked the `n`th of its kind: past the KEEP first, and for a copy made before a restore,
 * made more than KEEP_BEFORE_MS ago, or dated later than now, too.
 */
export function spare(note: CopyNote, n: number, now: number): boolean {
  if (n <= KEEP[note.why]) return false;
  const age = now - Date.parse(note.made);
  return note.why === 'daily' || age < 0 || age > KEEP_BEFORE_MS;
}

/**
 * Keeps the copies `spare` doesn't let go of, and the newest daily copy with no file missing however old it is, so
 * a file that goes missing is still in a copy. Then removes the folders of copies that an ended run was making. A
 * folder is removed only if it is a copy, or has our marker with another run's pid.
 */
export async function keepNewest(copies: string, now = Date.now()): Promise<void> {
  const all = ranked(await listCopies(copies), now);
  const whole = all.find((c) => c.note.why === 'daily' && !c.note.missing?.length);
  const left = new Map<CopyWhy, number>();
  for (const c of all) {
    const n = (left.get(c.note.why) ?? 0) + 1;
    left.set(c.note.why, n);
    if (c !== whole && spare(c.note, n, now)) await fsp.rm(c.dir, { recursive: true, force: true });
  }
  for (const name of await fsp.readdir(copies).catch(() => [])) {
    const dir = path.join(copies, name);
    const pid = await markerPid(dir);
    if (pid !== null && pid !== process.pid) await fsp.rm(dir, { recursive: true, force: true });
  }
}

/** Throws when `copies` is a folder iCloud Drive may look after, or is in the store, or holds it. */
function checkCopiesPlace(store: string, copies: string, home?: string) {
  checkPlace(copies, home);
  const [c, s] = [realOf(copies), realOf(store)];
  if (within(c, s) || within(s, c))
    throw new Error(
      `The app can’t keep its safety copies in “${copies}”, because that folder is in its data or holds it.`,
    );
}

/** Makes a folder, flushing each new one in the folder that names it. */
export async function makeDir(dir: string) {
  const first = await fsp.mkdir(dir, { recursive: true });
  if (!first) return;
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    await flush(path.dirname(at));
    if (at === path.resolve(first) || path.dirname(at) === at) break;
  }
}

let begun = 0;

/** Links `from` at `to`, or where the disk can't, copies it. Says whether it was copied. `link` is for tests. */
export async function linkOrCopy(from: string, to: string, link = fsp.link): Promise<boolean> {
  try {
    await link(from, to);
    return false;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'EXDEV' && code !== 'EPERM') throw e;
    await fsp.copyFile(from, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    return true;
  }
}

/**
 * Makes a safety copy of the store in `copies`, checks it, and puts it in place under its own name. A file the
 * database names that isn't on disk is left out, and the note says it is missing: a damaged store is when a copy is
 * needed most. One that fails part way leaves nothing behind.
 */
export async function makeCopy(store: string, copies: string, o: MakeOptions): Promise<Copy> {
  checkCopiesPlace(store, copies, o.home);
  const now = o.now ?? new Date();
  const name = stamp(now);
  await makeDir(copies);
  const work = path.join(copies, `.${name}-${process.pid}-${++begun}`);
  await fsp.mkdir(work);
  try {
    await fsp.writeFile(path.join(work, MAKING), JSON.stringify({ pid: process.pid, time: Date.now() }), {
      flag: 'wx',
    });
    await flush(path.join(work, MAKING));
    await flush(work);
    await flush(copies);

    // In one turn: nothing can change the store between the snapshot and the links.
    const file = path.join(work, DB);
    const snap = await o.pin(async () => {
      const ro = openReadOnly(path.join(store, DB));
      try {
        ro.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
      } finally {
        ro.close();
      }
      const db = openReadOnly(file, 'node', { immutable: true });
      let facts: { files: string[]; store: string; db: number; sits: number; photos: number };
      try {
        facts = {
          files: storeFiles(db),
          store: storeId(db),
          db: Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version),
          sits: count(db, 'sits'),
          photos: count(db, 'photos'),
        };
      } finally {
        db.close();
      }
      await o.beforeLinks?.();
      const copied: string[] = [];
      const dirs = new Set<string>();
      const here: string[] = [];
      const missing: string[] = [];
      for (const rel of facts.files) {
        const to = inside(work, rel);
        if (!dirs.has(path.dirname(to))) {
          await fsp.mkdir(path.dirname(to), { recursive: true });
          dirs.add(path.dirname(to));
        }
        const from = inside(store, rel);
        try {
          if (await linkOrCopy(from, to)) copied.push(to);
          here.push(rel);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || fs.existsSync(from)) throw e;
          missing.push(rel); // in storeFiles' order, which is sorted
        }
      }
      return { ...facts, files: here, missing, copied, dirs };
    });

    await flush(file);
    for (const f of snap.copied) await flush(f);
    for (const d of snap.dirs) await flush(d);
    await flush(work);

    // A sum is taken from the newest copy when its file there is this very file.
    const before = (await listCopies(copies))[0];
    const had = new Map(before?.note.files.map((f) => [f.path, f]));
    const sum = o.sum ?? sumOf;
    const files: CopyFile[] = [];
    for (const rel of snap.files) {
      const at = inside(work, rel);
      const st = await fsp.stat(at);
      const was = had.get(rel);
      let known: string | undefined;
      if (was && was.size === st.size && typeof was.sum === 'string')
        try {
          if ((await fsp.stat(inside(before!.dir, rel))).ino === st.ino) known = was.sum;
        } catch {}
      files.push({ path: rel, size: st.size, sum: known ?? (await sum(at)), ino: st.ino });
    }
    const note: CopyNote = {
      v: 1,
      store: snap.store,
      made: now.toISOString(),
      app: o.app,
      db: snap.db,
      dbSum: await sumOf(file),
      why: o.why,
      sits: snap.sits,
      photos: snap.photos,
      files,
      ...(snap.missing.length > 0 && { missing: snap.missing }),
    };
    await o.beforeNote?.();
    await fsp.writeFile(path.join(work, NOTE), JSON.stringify(note, null, 2), { flag: 'wx' });
    await flush(path.join(work, NOTE));
    const wrong = await checkCopy(work, note);
    if (wrong) throw new Error(`The safety copy didn’t pass its check: ${wrong}`);

    await fsp.rm(path.join(work, MAKING));
    await flush(work);
    let to = name;
    for (let n = 2; ; n++) {
      if (!fs.existsSync(path.join(copies, to)))
        try {
          await fsp.rename(work, path.join(copies, to));
          break;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw e;
        }
      to = `${name} (${n})`;
    }
    await flush(copies);
    return { dir: path.join(copies, to), name: to, note };
  } catch (e) {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {}); // only the folder made just above
    throw e;
  }
}

/** The newest daily copy made by `now`. One dated later, by a clock that was wrong, isn't it. */
export const lastDaily = (all: Copy[], now: number): Copy | undefined =>
  all.find((c) => c.note.why === 'daily' && Date.parse(c.note.made) <= now);

/**
 * Whether the copies have stopped, for Settings to say so: the newest daily one is more than STALE_MS old, or there
 * is none and the store first ran with copies more than FIRST_DUE_MS ago. `begun` is when it did, if its records
 * say. One dated later than now, by a clock that was wrong, says nothing.
 */
export function copiesStopped(last: string | null, begun: string | null, now: number): boolean {
  if (last) return now - Date.parse(last) > STALE_MS;
  if (!begun) return false;
  const since = now - Date.parse(begun);
  return since >= 0 && since > FIRST_DUE_MS;
}

/** Makes a daily copy when the newest one is more than EVERY_MS old, or there is none, then keeps the newest. */
export async function dailyCopy(store: string, copies: string, o: Omit<MakeOptions, 'why'>): Promise<Copy | null> {
  const now = o.now ?? new Date();
  const last = lastDaily(await listCopies(copies), now.getTime());
  if (last && now.getTime() - Date.parse(last.note.made) <= EVERY_MS) {
    console.info('copies: none due');
    return null;
  }
  const c = await makeCopy(store, copies, { ...o, now, why: 'daily' });
  const missing = c.note.missing?.length ?? 0;
  console.info(
    `copies: made ${c.name}, ${c.note.files.length} files${missing > 0 ? `, ${missing} files missing` : ''}`,
  );
  await keepNewest(copies, now.getTime());
  return c;
}
