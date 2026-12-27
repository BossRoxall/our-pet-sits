// The move: her light folder into the app's store. Nothing here may import electron.
//
// The folder is only ever read. planMove reads every file of it once, keeping a manifest of each file's size, time
// and inode, and says what would stop the move. moveFolder makes the plan again and refuses one whose manifest isn't
// the one the page showed. It builds the store in a staging folder beside where the store goes, checks the store
// against what the folder should give and the folder against its manifest, and only then renames the staging folder
// into place. That rename is the handoff: before it, any failure removes the staging folder and leaves no store; after
// it, the move has happened, whatever else fails.
//
// A staging folder is the move's own only when its name is `<store>.moving-<pid>-<time>`, it is beside the store,
// its `.moving` marker names this folder's and this store's real paths and that pid and time, and that pid has ended.
// Only such a folder is ever removed outright: it holds copies of files that are still in her folder.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { MoveProgress, MoveResult, MovePlan as Shown } from '../../shared/types.ts';
import { mayBeInCloud } from '../cloud.ts';
import type { Trash } from '../data/backend.ts';
import { MARK } from '../light.ts';
import type { Linked } from '../links.ts';
import { type Db, openDb, openReadOnly } from './db.ts';
import { flush, inside, sameBytes } from './files.ts';
import { type FolderPlan, importFolder, inventory, listFolder, type Manifest, readFolder } from './import.ts';
import { StoreLinks } from './links.ts';
import { LATEST, MIGRATIONS } from './migrations/index.ts';
import { checkPlace, DB, MOVING, realOf, storeState } from './paths.ts';
import { readStore } from './read.ts';
import { checkCompatible, inTransaction } from './runner.ts';

export { MOVING };

/** The two moments around the handoff that a test can hold the move at. */
export type Barrier = 'before-rename' | 'after-rename';
/** Test seams. The app passes none of them, except `hold` from PETSITS_MOVE_HOLD when it isn't packaged. */
export type MoveOptions = {
  /** Bytes free in `dir`, the nearest folder that exists on the way to the store. statfs by default. */
  free?: (dir: string) => Promise<number>;
  /** The home folder, for telling whether the folder is somewhere iCloud Drive looks after. */
  home?: string;
  /** Waited for at each step of progress, and at each barrier. */
  hold?: (p: MoveProgress | Barrier) => Promise<void>;
  /** Waits between measurements of the free space. */
  wait?: (ms: number) => Promise<void>;
  /** Hears of each read of the folder's files, as `inventory`'s seam does: an error it gives stops that read. */
  failRead?: (file: string, at: number) => Error | null;
};
let removing: ((event: 'before' | 'removed', file: string) => void) | undefined;
/** For tests: `fn` hears before a staging folder is removed, and of each thing removed from it. */
export function watchRemoval(fn?: (event: 'before' | 'removed', file: string) => void) {
  removing = fn;
}
/** The plan as the page shows it, bound to the manifest of the folder it was made from. Not sent to the page. */
export type MovePlan = Shown & { manifest: Manifest };
type Heard = { heard?: (p: MoveProgress) => void };

export const CHANGED_SINCE = 'The PetSits folder changed since this page opened. Press Try again.';
export const CHANGED = 'The PetSits folder changed during the move, so the app didn’t switch. Please try again.';
const NO_ROOM = 'The Mac ran out of room during the move. Nothing has changed.';
const STOPPED = 'The move was stopped. Nothing has changed.';
const ASK = 'Something is already where the app keeps its data. Please ask for help before moving.';
const READY = 'Your sits are already in the app.';
const NEWER = 'The app’s data was saved by a newer version of Our Pet Sits. Please update the app.';
const NOT_LIGHT = 'This PetSits folder isn’t a light folder, so it can’t be moved. The app carries on using it.';
const OVERLAP =
  'The app can’t keep its data inside the PetSits folder, or the folder inside its data. Please ask for help before moving.';
const NOT_SAME = 'doesn’t match the PetSits folder';
const OWN = 'The new copy didn’t pass its own check.';
export const FAILED = 'The app couldn’t finish the move. Nothing has changed.';
const NOT_READ = 'The app couldn’t read the PetSits folder.';
/** How often, and how long apart, the free space is measured again when the disk is slow to show it. */
const RETRIES = 5;
const RETRY_MS = 1000;

const MB = 1e6;
const GB = 1e9;
const code = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code;
const stopped = () => new DOMException('The move was stopped.', 'AbortError');
const within = (a: string, b: string) => {
  const rel = path.relative(b, a);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
const byText = (a: unknown, b: unknown) => {
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * What went wrong, for people: for an error about one of her folder's files, "The app couldn’t read the PetSits
 * folder: {file}.", with its path from the folder, and otherwise `otherwise`. The error itself is logged.
 */
export function plainly(e: unknown, root: string, otherwise: string): string {
  console.error('move:', e);
  const { file, path: at } = (e ?? {}) as { file?: unknown; path?: unknown };
  const named = typeof file === 'string' ? file : typeof at === 'string' ? at : null;
  if (!named) return otherwise;
  const there = path.resolve(named);
  for (const r of new Set([path.resolve(root), realOf(root)]))
    if (there !== r && within(there, r))
      return `The app couldn’t read the PetSits folder: ${path.relative(r, there).split(path.sep).join('/')}.`;
  return otherwise;
}

/**
 * Every byte the move writes: its files, a database allowance of twice the rows and at least 64 MB, and a margin of
 * whichever is larger of 10% and 1 GB.
 */
export function spaceNeeded(bytes: number, rows: number): number {
  const allowance = Math.max(64 * MB, 2 * rows);
  return Math.ceil(bytes + allowance + Math.max(0.1 * (bytes + allowance), GB));
}
/** About 0.02 s a file and 150 MB a second, in whole minutes, and at least 1. */
export function minutesFor(files: number, bytes: number): number {
  return Math.max(1, Math.ceil((files * 0.02 + bytes / (150 * MB)) / 60));
}
/** A size for people: what is needed is rounded up, and what is free down, so that they never look the same. */
const size = (n: number, round: (x: number) => number) =>
  n < GB ? `${Math.max(0, round(n / MB))} MB` : `${(round(n / (GB / 10)) / 10).toFixed(1)} GB`;
/** About how many bytes the rows take. */
const rowBytes = (p: FolderPlan) =>
  Buffer.byteLength(
    JSON.stringify([
      p.expected.rows,
      p.pets,
      p.places,
      p.oddRows,
      p.kept,
      p.sits.map((s) => [s.odd, s.pets, s.photos.map((x) => x.record ?? null)]),
    ]),
  );

/** Which of the places iCloud Drive may look after the folder is in, if any. */
function cloudPlace(root: string, home: string): string | null {
  const roots = [path.resolve(root), realOf(root)];
  const homes = [path.resolve(home), realOf(home)];
  if (!roots.some((r) => homes.some((h) => mayBeInCloud(r, h)))) return null;
  const places: [string, string][] = [
    ['Documents', 'Documents'],
    ['Desktop', 'Desktop'],
    [path.join('Library', 'Mobile Documents'), 'iCloud Drive'],
  ];
  return places.find(([d]) => roots.some((r) => homes.some((h) => within(r, path.join(h, d)))))?.[1] ?? 'iCloud Drive';
}
/**
 * Whether the store and the folder are one inside the other, by where they really are. Names are also compared
 * without regard to case, as the Mac's disk usually takes "PetSits" and "petsits" for one folder.
 */
const overlaps = (root: string, store: string) => {
  const [a, b] = [realOf(root), realOf(store)];
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return within(a, b) || within(b, a) || within(x, y) || within(y, x);
};

/** What is where the store goes: nothing, a store the app began and didn't finish, or something the move stops at. */
type StoreAt = { state: 'clear' } | { state: 'unfinished' } | { state: 'blocked'; why: string };
function storeAt(store: string): StoreAt {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(store);
  } catch (e) {
    return code(e) === 'ENOENT' ? { state: 'clear' } : { state: 'blocked', why: ASK };
  }
  if (!st.isDirectory()) return { state: 'blocked', why: ASK };
  const state = storeState(store);
  if (state === 'ready') return { state: 'blocked', why: READY };
  if (state === 'newer') return { state: 'blocked', why: NEWER };
  if (state === 'not-ready') return begunByApp(store) ? { state: 'unfinished' } : { state: 'blocked', why: ASK };
  if (state === 'damaged') return { state: 'blocked', why: ASK };
  // No database: an empty folder is taken over by the rename, and anything else is someone's.
  try {
    return fs.readdirSync(store).length ? { state: 'blocked', why: ASK } : { state: 'clear' };
  } catch {
    return { state: 'blocked', why: ASK };
  }
}
/**
 * A store the app's own code began and didn't finish: plan 1's history of migrations is all there, as the app would
 * check it before opening it. (storeState has already found it isn't marked ready.)
 */
function begunByApp(store: string): boolean {
  try {
    // Read as storeState reads it, so a store with no -wal gets nothing written beside it.
    const file = path.join(store, DB);
    return checkCompatible(file, MIGRATIONS, 'node', { immutable: !fs.existsSync(`${file}-wal`) }).version > 0;
  } catch {
    return false;
  }
}

/** Whether the program with that number is still running. One that can't be asked about is taken to be. */
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return code(e) !== 'ESRCH';
  }
};
async function sizeOf(dir: string): Promise<number> {
  let n = 0;
  for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, d.name);
    if (d.isDirectory()) n += await sizeOf(file);
    else n += (await fsp.lstat(file)).size;
  }
  return n;
}
/** The move's own staging folders beside the store, left by a move that ended before it finished, and their size. */
async function abandoned(root: string, store: string): Promise<{ dir: string; size: number; ino: number }[]> {
  const parent = path.dirname(path.resolve(store));
  const named = new RegExp(`^${path.basename(store).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.moving-(\\d+)-(\\d+)$`);
  let names: string[];
  try {
    names = await fsp.readdir(parent);
  } catch {
    return [];
  }
  const [realRoot, realStore] = [realOf(root), realOf(store)];
  const out: { dir: string; size: number; ino: number }[] = [];
  for (const name of names) {
    const m = named.exec(name);
    if (!m) continue;
    const dir = path.join(parent, name);
    try {
      const st = await fsp.lstat(dir);
      if (!st.isDirectory()) continue;
      const markerFile = path.join(dir, MOVING);
      if (!(await fsp.lstat(markerFile)).isFile()) continue;
      const marker = JSON.parse(await fsp.readFile(markerFile, 'utf8')) as Record<string, unknown> | null;
      if (!marker || typeof marker !== 'object') continue;
      const { pid, time } = marker;
      if (marker.root !== realRoot || marker.store !== realStore || marker.dir !== realOf(dir)) continue;
      if (pid !== Number(m[1]) || time !== Number(m[2]) || !Number.isSafeInteger(pid) || (pid as number) <= 0) continue;
      if (alive(pid as number)) continue;
      out.push({ dir, size: await sizeOf(dir), ino: st.ino });
    } catch {}
  }
  return out;
}

/**
 * Removes a staging folder, but only if it is still the folder that was checked: a folder, not a link, with the same
 * inode. Its marker goes last, so a stop part way leaves what is left still marked as the move's own. Says whether it
 * was removed.
 */
export async function removeStaging(dir: string, ino: number): Promise<boolean> {
  removing?.('before', dir);
  const st = await fsp.lstat(dir).catch(() => null);
  if (!st || !st.isDirectory() || st.ino !== ino) return false;
  for (const name of await fsp.readdir(dir)) {
    if (name === MOVING) continue;
    await fsp.rm(path.join(dir, name), { recursive: true, force: true });
    removing?.('removed', path.join(dir, name));
  }
  await fsp.rm(path.join(dir, MOVING), { force: true });
  removing?.('removed', path.join(dir, MOVING));
  await fsp.rmdir(dir);
  return true;
}

/** The nearest folder that exists on the way to `p`, from `p` itself up. */
function nearest(p: string): string {
  let at = path.resolve(p);
  while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  return at;
}
const statfsFree = async (dir: string) => {
  const s = await fsp.statfs(dir);
  return s.bavail * s.bsize;
};
const stepper = (o: MoveOptions & Heard) => async (p: MoveProgress) => {
  o.heard?.(p);
  await o.hold?.(p);
};

/**
 * The plan, and the folder's reading it came from (none when the folder can't be read). For the page, the free space
 * counts abandoned staging the move will remove. For the move itself (`moving`), only what the disk shows counts:
 * when that is too little, it is measured again a few times, as the disk can be slow to show room just made.
 */
async function survey(
  root: string,
  store: string,
  o: MoveOptions & Heard & { signal?: AbortSignal },
  moving = false,
): Promise<{ plan: MovePlan; folder: FolderPlan | null }> {
  const empty = { sits: 0, stories: 0, photos: 0, shared: 0, onlyHere: 0, kept: 0, need: 0, free: 0, minutes: 1 };
  const stop = (blocked: string[]) => ({ plan: { ...empty, blocked, noticed: [], manifest: [] }, folder: null });
  // Nothing at the store's place is looked at when it is in her folder: even reading a store can write beside it.
  if (overlaps(root, store)) return stop([OVERLAP]);
  const home = o.home ?? os.homedir();
  // What can be told without reading her files comes first. If any of it stops the move, none of them is opened.
  const cheap: string[] = [];
  if (!fs.existsSync(path.join(root, MARK))) cheap.push(NOT_LIGHT);
  const cloud = cloudPlace(root, home);
  if (cloud)
    cheap.push(`The PetSits folder is in ${cloud}. Drag it into your home folder first, then open the app again.`);
  try {
    checkPlace(store, home);
  } catch (e) {
    cheap.push((e as Error).message);
  }
  const at = storeAt(store);
  if (at.state === 'blocked') cheap.push(at.why);
  if (cheap.length) return stop(cheap);

  const step = stepper(o);
  const blocked: string[] = [];
  const inv = await inventory(root, (done, of) => step({ step: 'looking', done, of }), {
    signal: o.signal,
    failRead: o.failRead,
  });
  for (const u of inv.unreadable) blocked.push(`${u.file === '.' ? 'The PetSits folder' : u.file} can’t be read.`);
  for (const link of inv.links)
    blocked.push(`The PetSits folder contains a link to another folder (${link}), so it can’t be moved as it is.`);
  let folder: FolderPlan | null = null;
  if (!inv.unreadable.length)
    try {
      folder = await readFolder(root);
    } catch (e) {
      blocked.push(plainly(e, root, NOT_READ));
    }

  const need = folder
    ? spaceNeeded(folder.bytes, rowBytes(folder))
    : spaceNeeded(
        inv.files.reduce((n, f) => n + f.size, 0),
        0,
      );
  const measure = () => (o.free ?? statfsFree)(nearest(path.dirname(path.resolve(store))));
  let free: number;
  if (moving) {
    free = await measure();
    const wait = o.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
    for (let n = 0; free < need && !blocked.length && n < RETRIES; n++) {
      await wait(RETRY_MS);
      free = await measure();
    }
  } else free = (await measure()) + (await abandoned(root, store)).reduce((n, a) => n + a.size, 0);
  if (free < need)
    blocked.push(
      `There isn’t enough room on this Mac. The move needs ${size(need, Math.ceil)}, and ${size(free, Math.floor)} is free.`,
    );
  const photos = folder?.sits.flatMap((s) => s.photos) ?? [];
  const plan: MovePlan = {
    sits: folder?.sits.length ?? 0,
    stories: folder?.sits.filter((s) => s.story !== null).length ?? 0,
    photos: photos.length,
    shared: photos.filter((p) => p.selected).length,
    onlyHere: photos.filter((p) => p.own && !p.link?.cloud).length,
    kept: folder?.kept.length ?? 0,
    need,
    free,
    minutes: folder ? minutesFor(folder.copies.length + folder.kept.length, folder.bytes) : 1,
    blocked,
    noticed: folder?.noticed ?? [],
    manifest: [...inv.files, ...inv.dirs],
  };
  return { plan, folder };
}

/**
 * What moving the folder at `root` to a store at `store` would do, and what stops it. Unless something that can be
 * told without opening her files stops it, it reads every file of the folder, reporting `looking` progress. It writes
 * nothing. Nothing about the folder makes it throw.
 */
export async function planMove(root: string, store: string, o: MoveOptions & Heard = {}): Promise<MovePlan> {
  return (await survey(root, store, o)).plan;
}

/** A link with only what the store keeps of it, in the form the store's LinkBook gives it. */
const kept = (l: Linked): Linked => ({
  ...(l.cloud && { cloud: l.cloud }),
  ...(l.size && { size: l.size }),
  ...(l.at && { at: l.at }),
  ...(l.out && { out: true }),
  ...(l.none && { none: true }),
});
type Columns = Record<string, unknown>;

/**
 * Checks a store built from the folder at `root` in `dir` against the plan it was built from, and the folder against
 * the plan's manifest. Says what is wrong, for people; nothing means it passed. `heard` hears of each file compared,
 * and is waited for, and `signal` stops it between two files with an AbortError.
 */
export async function checkMove(
  root: string,
  dir: string,
  plan: FolderPlan & { manifest: Manifest },
  heard?: (p: MoveProgress) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<string[]> {
  const problems: string[] = [];
  const sitsOf = new Map(plan.sits.map((s) => [s.key, s]));
  // Every file the plan says the store has, by its row, and the folder's file it is a copy of.
  const pairs: { row: () => string | null; from: string; what: string }[] = [];
  const rel = (file: string) => path.relative(root, file).split(path.sep).join('/');

  const of =
    Object.values(plan.expected.rows).reduce(
      (n, s) => n + Object.values(s.photos).reduce((m, p) => m + Object.values(p.from).filter(Boolean).length, 0),
      0,
    ) + plan.kept.length;
  await heard?.({ step: 'checking', done: 0, of });
  let own = true;
  // The store the app would open: this version's, with every migration's history as the app checks it.
  try {
    own = checkCompatible(path.join(dir, DB), MIGRATIONS).version === LATEST;
  } catch {
    own = false;
  }
  let db: Db | undefined;
  try {
    db = openReadOnly(path.join(dir, DB));
    const integrity = db.all<{ integrity_check: string }>('PRAGMA integrity_check');
    const keys = db.all('PRAGMA foreign_key_check');
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || keys.length) own = false;

    const { rows, ...loaded } = plan.expected;
    if (!isDeepStrictEqual(readStore(db), loaded)) problems.push(`The app’s new copy of the sits ${NOT_SAME}.`);

    // The rows as they are stored, by sit key and photo name.
    const sits = db.all<Columns & { id: number; key: string }>('SELECT * FROM sits ORDER BY id');
    const keysThere = sits.map((s) => s.key).sort();
    if (!isDeepStrictEqual(keysThere, Object.keys(rows).sort()))
      problems.push(`The app’s new copy of the list of sits ${NOT_SAME}.`);
    const photoRows = new Map<string, Map<string, Columns>>();
    for (const s of sits) {
      const { id, ...row } = { ...s };
      const photos = new Map(
        db.all<Columns & { name: string }>('SELECT * FROM photos WHERE sit_id = ?', [id]).map((p) => {
          const { id: _id, sit_id: _sit, ...cols } = { ...p };
          return [p.name, cols];
        }),
      );
      photoRows.set(s.key, photos);
      const want = rows[s.key];
      if (!want) continue;
      const story = db.get<{ body: string }>('SELECT body FROM stories WHERE sit_id = ?', [id])?.body ?? null;
      const wantPhotos = new Map(Object.entries(want.photos).map(([name, p]) => [name, p.row as unknown as Columns]));
      if (!isDeepStrictEqual(row, { ...want.row }) || !isDeepStrictEqual(photos, wantPhotos))
        problems.push(`The app’s new copy of “${s.key}” ${NOT_SAME}.`);
      if (story !== sitsOf.get(s.key)?.story)
        problems.push(`The app’s new copy of the story of “${s.key}” ${NOT_SAME}.`);
    }

    // Each sit's links, as the store's LinkBook gives them.
    const book = new StoreLinks({ db, dir });
    for (const s of plan.sits) {
      const want = new Map(s.photos.flatMap((p): [string, Linked][] => (p.link ? [[p.name, kept(p.link)]] : [])));
      if (!isDeepStrictEqual(await book.links(s.key), want))
        problems.push(`The app’s new copy of the Photos links of “${s.key}” ${NOT_SAME}.`);
    }

    const sorted = <T>(list: T[]) => [...list].sort(byText);
    const same = (what: string, there: unknown[], want: unknown[]) => {
      if (!isDeepStrictEqual(sorted(there), sorted(want))) problems.push(`The app’s new copy of ${what} ${NOT_SAME}.`);
    };
    same(
      'the lines of the list that aren’t sits',
      db.all<{ pos: number; raw: string }>('SELECT pos, raw FROM odd_rows').map((r) => [r.pos, r.raw]),
      plan.oddRows,
    );
    same(
      'the photo details kept without a photo',
      db
        .all<{ key: string; name: string; record: string }>(
          'SELECT s.key, o.name, o.record FROM odd_details o JOIN sits s ON s.id = o.sit_id',
        )
        .map((r) => [r.key, r.name, r.record]),
      plan.sits.flatMap((s) => s.odd.map(([name, r]) => [s.key, name, JSON.stringify(r)])),
    );
    same(
      'the places',
      db
        .all<{ name: string; lat: number; lng: number }>('SELECT name, lat, lng FROM places')
        .map((r) => [r.name, [r.lat, r.lng]]),
      plan.places,
    );
    const keptRows = db.all<{ id: number; path: string; file: string; size: number; kind: string }>(
      'SELECT id, path, file, size, kind FROM kept',
    );
    same(
      'the list of files kept as they are',
      keptRows.map((k) => [k.id, k.path, k.file, k.size, k.kind]),
      plan.kept.map((k, i) => [i + 1, k.path, k.file, k.size, k.kind]),
    );

    // Each file its row names, against the file the plan says it is a copy of.
    for (const [key, s] of Object.entries(rows))
      for (const [name, p] of Object.entries(s.photos))
        for (const k of ['own', 'copy', 'small'] as const) {
          const from = p.from[k];
          if (from)
            pairs.push({
              row: () => (photoRows.get(key)?.get(name)?.[k] as string | null) ?? null,
              from,
              what: rel(from),
            });
        }
    const keptByPath = new Map(keptRows.map((k) => [k.path, k.file]));
    for (const k of plan.kept) pairs.push({ row: () => keptByPath.get(k.path) ?? null, from: k.from, what: k.path });
  } catch (e) {
    // A copy that can't even be read, such as one SQLite finds damaged, didn't pass.
    console.error('move: the new copy couldn’t be read:', e);
    own = false;
    pairs.length = 0;
  } finally {
    try {
      db?.close();
    } catch {}
  }
  if (!own) problems.unshift(OWN);

  for (const [i, { row, from, what }] of pairs.entries()) {
    if (signal?.aborted) throw stopped();
    const pointer = row();
    let whole = false;
    try {
      whole = !!pointer && (await sameBytes(inside(dir, pointer), from));
    } catch {}
    if (!whole) problems.push(`The app’s copy of ${what} ${NOT_SAME}.`);
    await heard?.({ step: 'checking', done: i + 1, of });
  }
  if (signal?.aborted) throw stopped();

  // Last, and first in what it says: a folder changed since its manifest explains anything else.
  if (!isDeepStrictEqual(await listFolder(root, signal), plan.manifest)) problems.unshift(CHANGED);
  return problems;
}

const today = () => {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** Why the move stopped, for people. */
function whyOf(e: unknown): string {
  if ((e as Error | null)?.name === 'AbortError') return STOPPED;
  const { errcode } = (e ?? {}) as { errcode?: unknown };
  // ENOSPC from a file, or SQLITE_FULL from the database.
  if (code(e) === 'ENOSPC' || (typeof errcode === 'number' && (errcode & 0xff) === 13)) return NO_ROOM;
  console.error('move:', e);
  return FAILED;
}

/**
 * Moves the folder at `root` into a new store at `store`, if `shown`, the plan the page showed, still holds. Says
 * whether it did; `handedOff` is whether the store was put in place. Her folder is only read. `trash` takes a store
 * the app began and didn't finish out of the way, and `beforeRename` hears of the handoff just before it.
 */
export async function moveFolder(
  root: string,
  store: string,
  shown: MovePlan,
  o: MoveOptions &
    Heard & {
      signal?: AbortSignal;
      trash?: Trash;
      /**
       * Waited for after the last check and just before the rename, with the staging folder's real path, so the app
       * can write down that the handoff is happening. If it fails, the move does too, and nothing is put in place.
       */
      beforeRename?: (staging: string) => Promise<void>;
      /**
       * Once `beforeRename` has been called, if the rename then doesn't happen: waited for before the staging folder
       * is removed, so the app can unwrite the handoff while the staging folder it names is still there. If it fails,
       * the staging folder is left, for the next move to clear up.
       */
      handoffFailed?: () => Promise<void>;
    },
): Promise<MoveResult> {
  const fail = (why: string): MoveResult => ({ ok: false, why, handedOff: false });
  if (shown.blocked.length) return fail(shown.blocked[0]);
  // Before anything is removed beside the store, which must not be in her folder.
  if (overlaps(root, store)) return fail(OVERLAP);
  const parent = path.dirname(path.resolve(store));
  let staging: string | null = null;
  let stagingIno = -1;
  let told = false;
  try {
    // 1. Clean up: abandoned staging goes, and so does a store the app began and didn't finish, to the Trash.
    for (const a of await abandoned(root, store)) await removeStaging(a.dir, a.ino);
    const at = storeAt(store);
    if (at.state === 'unfinished') {
      if (!o.trash) return fail(ASK);
      await o.trash(path.resolve(store));
      if (storeAt(store).state !== 'clear') return fail(ASK);
    } else if (at.state === 'blocked' && at.why === ASK) return fail(ASK);

    // 2. Plan again, against the page: this checks the room again, and a folder changed since is never moved.
    if (o.signal?.aborted) throw stopped();
    const { plan, folder } = await survey(root, store, o, true);
    if (plan.blocked.length) return fail(plan.blocked[0]);
    if (!isDeepStrictEqual(plan.manifest, shown.manifest)) return fail(CHANGED_SINCE);
    if (!folder) return fail(CHANGED_SINCE);
    if (o.signal?.aborted) throw stopped();

    // 3. Import into a staging folder of the move's own.
    await fsp.mkdir(parent, { recursive: true });
    const time = Date.now();
    const dir = path.join(parent, `${path.basename(store)}.moving-${process.pid}-${time}`);
    await fsp.mkdir(dir);
    staging = dir;
    stagingIno = (await fsp.lstat(dir)).ino;
    const marker = { root: realOf(root), store: realOf(store), dir: realOf(dir), pid: process.pid, time };
    await fsp.writeFile(path.join(dir, MOVING), `${JSON.stringify(marker, null, 2)}\n`, { flag: 'wx' });
    // On the disk before anything is copied, so a copy left by a stop is always known to be the move's own.
    await flush(path.join(dir, MOVING), 'r+');
    await flush(dir);
    const step = stepper(o);
    await importFolder(root, dir, {
      plan: folder,
      signal: o.signal,
      heard: (done, of) => step({ step: 'copying', done, of }),
    });

    // 4. Check.
    const problems = await checkMove(root, dir, { ...folder, manifest: plan.manifest }, step, o.signal);
    if (problems.length) {
      console.info('move: the check found', problems);
      return fail(problems[0]);
    }

    // 5. Hand off.
    const db = openDb(path.join(dir, DB));
    try {
      inTransaction(db, () => {
        db.run("INSERT INTO meta(key, value) VALUES('moved_from', ?)", [realOf(root)]);
        db.run("INSERT INTO meta(key, value) VALUES('moved_on', ?)", [today()]);
        db.run("INSERT INTO meta(key, value) VALUES('ready', '1')");
      });
    } finally {
      db.close();
    }
    await flush(dir);
    await o.hold?.('before-rename');
    if (o.signal?.aborted) throw stopped();
    if (!isDeepStrictEqual(await listFolder(root, o.signal), plan.manifest)) return fail(CHANGED);
    if (storeAt(store).state !== 'clear') return fail(ASK);
    // Only the folder this move made, never a link put in its place.
    const st = await fsp.lstat(dir);
    if (!st.isDirectory() || st.ino !== stagingIno) {
      console.error('move: the staging folder isn’t the one the move made:', dir);
      return fail(FAILED);
    }
    if (o.signal?.aborted) throw stopped();
    told = true;
    await o.beforeRename?.(realOf(dir));
    await fsp.rename(dir, store);
    staging = null;
  } catch (e) {
    return fail(whyOf(e));
  } finally {
    let unwritten = true;
    if (staging && told)
      try {
        await o.handoffFailed?.();
      } catch (e) {
        unwritten = false;
        console.error('move: the handoff couldn’t be unwritten, so its staging folder is left:', e);
      }
    if (staging && unwritten) await removeStaging(staging, stagingIno).catch(() => {});
  }

  // Handed off: from here the move has happened, whatever fails.
  try {
    await flush(parent);
  } catch (e) {
    console.info('move: the folder the store is in wasn’t flushed:', (e as Error).message);
  }
  try {
    await fsp.rm(path.join(store, MOVING), { force: true });
  } catch (e) {
    console.info('move: the marker wasn’t removed:', (e as Error).message);
  }
  try {
    await o.hold?.('after-rename');
  } catch {}
  return { ok: true };
}
