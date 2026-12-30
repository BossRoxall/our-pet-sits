// Development only: makes a store of invented sits whose photos are links into your own Photos library, so
// development works the way the real app does. It only reads Photos, and it never reads the family's folders.
//
//   node scripts/seed.ts [--store <dir>] [--sits 4] [--per-sit 25] [--shared 3]
//                        [--from YYYY-MM-DD] [--until YYYY-MM-DD] [--replace]
//
// Run it at the Mac, outside the sandbox: macOS asks for permission to look at Photos the first time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { localName } from '../src/main/connect.ts';
import { point } from '../src/main/library.ts';
import { type Item, type May, Photos, PhotosError } from '../src/main/photos.ts';
import { putFile } from '../src/main/store/files.ts';
import { checkPlace, DB, openStore, storeState } from '../src/main/store/paths.ts';
import { inTransaction } from '../src/main/store/runner.ts';

export interface SeedOptions {
  sits: number;
  perSit: number;
  shared: number;
  from: string;
  until: string;
}

const DAY = 86_400;
/** Invented places, each with a point in its country for when its photos don't say where they were taken. */
const PLACES: { name: string; country: string; at: [number, number] }[] = [
  { name: 'Willow Cottage', country: 'England', at: [51.83, -1.78] },
  { name: 'The Old Mill', country: 'Wales', at: [52.42, -4.08] },
  { name: 'Harbour View', country: 'Scotland', at: [57.48, -4.22] },
  { name: 'Fern Hollow', country: 'France', at: [45.9, 6.13] },
  { name: 'Lakeside Barn', country: 'Portugal', at: [37.1, -8.67] },
  { name: 'Primrose Farm', country: 'Spain', at: [43.36, -5.85] },
];
const STORY = 'An invented story, made by the seed script. The photos are real: they are links into Photos.';

/** Seconds since 1970 of the start of a day on this Mac. */
const startOf = (day: string) => new Date(`${day}T00:00:00`).getTime() / 1000;

/** Makes a new store in `dir`, which must not have one. Returns what it made. */
export async function seed(dir: string, photos: Photos, opts: SeedOptions): Promise<{ sits: number; photos: number }> {
  checkPlace(dir);
  if (storeState(dir) !== 'absent') throw new Error(`There is already a store in “${dir}”, so nothing was made.`);
  const found = (await photos.list(startOf(opts.from), startOf(opts.until) + DAY - 1)).filter(
    (i): i is Item & { cloud: string; taken: number } => !!i.cloud && i.taken !== null,
  );
  found.sort((a, b) => a.taken - b.taken);
  const chosen = found.slice(0, opts.sits * opts.perSit);
  if (!chosen.length) throw new Error(`Photos has nothing taken between ${opts.from} and ${opts.until}.`);
  const sits = Math.min(opts.sits, chosen.length);
  const size = Math.ceil(chosen.length / sits);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-seed-'));
  const db = openStore(dir);
  let count = 0;
  try {
    let id = 0;
    for (let n = 0; n < sits; n++) {
      const group = chosen.slice(n * size, (n + 1) * size);
      if (!group.length) break;
      const names = new Set<string>();
      const rows: { pid: number; name: string; item: Item & { cloud: string }; small: string; copy: string | null }[] =
        [];
      for (const [at, item] of group.entries()) {
        let name = localName(item);
        for (let k = 2; names.has(name); k++) name = localName(item).replace(/(\.[^.]*)?$/, ` (${k})$1`);
        names.add(name);
        const pid = ++id;
        const small = `small/${pid}-${crypto.randomBytes(4).toString('hex')}.jpg`;
        const tmp = path.join(scratch, `${pid}`);
        await photos.small(item.id, 560, tmp, true);
        await putFile(dir, tmp, small);
        let copy: string | null = null;
        if (at < opts.shared) {
          copy = `files/${pid}-shared${path.extname(name).toLowerCase()}`;
          await photos.original(item.id, tmp, true);
          await putFile(dir, tmp, copy);
        }
        rows.push({ pid, name, item, small, copy });
      }
      const days = group.map((i) => localName(i).slice(0, 10)).sort();
      const made = PLACES[n % PLACES.length];
      const place = `${made.name}${n >= PLACES.length ? ` ${Math.floor(n / PLACES.length) + 1}` : ''}`;
      const key = `${days[0]} ${place}`;
      // Where the middle one of its photos that say where they were taken was, else the invented place's point.
      const placed = group.flatMap((i) => (i.at ? [i.at] : []));
      const middle = placed[Math.floor(placed.length / 2)];
      const at = (middle && point(middle[0], middle[1])) || made.at;
      inTransaction(db, () => {
        const sit = db.run(
          `INSERT INTO sits(key, type, start_day, end_day, place, country, lat, lng) VALUES(?, 'Sit', ?, ?, ?, ?, ?, ?)`,
          [key, days[0], days.at(-1)!, place, made.country, at[0], at[1]],
        ).lastInsertRowid;
        db.run('INSERT INTO stories(sit_id, body) VALUES(?, ?)', [sit, STORY]);
        for (const r of rows)
          db.run(
            `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, local, local_for, width, height, lat, lng,
               copy, small, small_for, shared) VALUES(?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              r.pid,
              sit,
              r.name,
              r.item.kind,
              r.item.cloud,
              r.item.id,
              r.item.cloud,
              r.item.size?.[0] ?? null,
              r.item.size?.[1] ?? null,
              r.item.at?.[0] ?? null,
              r.item.at?.[1] ?? null,
              r.copy,
              r.small,
              r.item.cloud,
              r.copy ? 1 : 0,
            ],
          );
      });
      count += rows.length;
    }
    inTransaction(db, () => void db.run("INSERT INTO meta(key, value) VALUES('ready', '1')"));
    return { sits, photos: count };
  } finally {
    db.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** Sends a folder to the Trash by moving it there, so it can be put back. */
export async function toTrash(file: string) {
  const bin = path.join(os.homedir(), '.Trash');
  fs.mkdirSync(bin, { recursive: true });
  let to = path.join(bin, path.basename(file));
  for (let n = 2; fs.existsSync(to); n++) to = path.join(bin, `${path.basename(file)} ${n}`);
  fs.renameSync(file, to);
}

/**
 * Whether Electron's single-instance lock is held. The lock names the Mac and the process ("mac.lan-59980"), and an
 * app stopped with Ctrl+C leaves it behind, so it only counts while that process is alive on this Mac, as Chromium
 * itself decides. A lock from another Mac, or one that can't be read, counts.
 */
function appRunning(lock: string) {
  let held: string;
  try {
    held = fs.readlinkSync(lock);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    return true;
  }
  const m = /^(.*)-(\d+)$/.exec(held);
  if (!m || m[1] !== os.hostname()) return true;
  try {
    process.kill(Number(m[2]), 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Throws if the app may be using the store in `dir`. */
function refuseWhileOpen(dir: string) {
  if (appRunning(path.join(path.dirname(dir), 'SingletonLock')))
    throw new Error('The app seems to be running. Quit it first, then try again.');
  const file = path.join(dir, DB);
  if (!fs.existsSync(file)) return;
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 0');
    db.exec('BEGIN EXCLUSIVE');
    db.exec('ROLLBACK');
  } catch (e) {
    if (/locked|busy/i.test((e as Error).message))
      throw new Error('The store is open in another program. Close it first.');
    throw e;
  } finally {
    db.close();
  }
}

/**
 * Replaces the store in `dir`: builds a new one beside it, moves the old one to the Trash, and renames the new one
 * into place. Refuses while the app has the old one open, and then changes nothing.
 */
export async function reseed(
  dir: string,
  photos: Photos,
  opts: SeedOptions,
  trash: (file: string) => Promise<void> = toTrash,
) {
  checkPlace(dir);
  refuseWhileOpen(dir);
  const fresh = `${dir}.new-${process.pid}`;
  fs.rmSync(fresh, { recursive: true, force: true });
  let made: { sits: number; photos: number };
  try {
    made = await seed(fresh, photos, opts);
    refuseWhileOpen(dir);
  } catch (e) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw e;
  }
  if (fs.existsSync(dir)) await trash(dir);
  fs.renameSync(fresh, dir);
  return made;
}

// macOS holds the program the helper was started from responsible for it, and stops a helper whose program gives no
// reason for looking at Photos. A terminal is that program.
const STOPPED =
  'The Photos helper stopped before it answered. macOS stops it when the terminal it runs in gives no reason for ' +
  'looking at Photos: Terminal and Zed give none, iTerm2 does. Run this in iTerm2. If it stops there too, build the ' +
  'helper again with npm run package.';

const USAGE = `Usage: node scripts/seed.ts [--store <dir>] [--sits 4] [--per-sit 25] [--shared 3] [--from YYYY-MM-DD] [--until YYYY-MM-DD] [--replace]`;

export async function main(argv: string[], env = process.env) {
  let v: ReturnType<typeof parseArgs>['values'];
  try {
    v = parseArgs({
      args: argv,
      options: {
        store: { type: 'string' },
        sits: { type: 'string' },
        'per-sit': { type: 'string' },
        shared: { type: 'string' },
        from: { type: 'string' },
        until: { type: 'string' },
        replace: { type: 'boolean' },
      },
      strict: true,
    }).values;
  } catch (e) {
    throw new Error(`${(e as Error).message}\n${USAGE}`);
  }
  const int = (s: unknown, dflt: number, min: number) => {
    if (s === undefined) return dflt;
    const n = Number(s);
    if (!Number.isInteger(n) || n < min) throw new Error(`“${s}” is not a whole number of ${min} or more.\n${USAGE}`);
    return n;
  };
  const day = (s: unknown, dflt: Date) => {
    if (s === undefined)
      return `${dflt.getFullYear()}-${String(dflt.getMonth() + 1).padStart(2, '0')}-${String(dflt.getDate()).padStart(2, '0')}`;
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)))
      throw new Error(`“${s}” is not a date like 2025-06-30.\n${USAGE}`);
    return s;
  };
  const now = new Date();
  const opts: SeedOptions = {
    sits: int(v.sits, 4, 1),
    perSit: int(v['per-sit'], 25, 1),
    shared: int(v.shared, 3, 0),
    from: day(v.from, new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())),
    until: day(v.until, now),
  };
  const name = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')).productName;
  const dir = path.resolve(
    (v.store as string | undefined) ?? path.join(os.homedir(), 'Library', 'Application Support', name, 'store'),
  );
  console.log(`Store: ${dir}`);
  checkPlace(dir);
  if (!v.replace && storeState(dir) !== 'absent')
    throw new Error(`There is already a store in “${dir}”. Use --replace to put a new one in its place.`);

  const own = path.join(import.meta.dirname, '..', 'dist-photos', process.arch, 'photos-helper');
  const command: string[] | null = env.PETSITS_PHOTOS
    ? JSON.parse(env.PETSITS_PHOTOS)
    : fs.existsSync(own)
      ? [own]
      : null;
  if (!command)
    throw new Error(
      'No Photos helper. Set PETSITS_PHOTOS to its command as JSON, or run npm run package to build one.',
    );
  const photos = new Photos(command);
  try {
    let may: May;
    try {
      may = await photos.may();
      if (may === 'ask') may = await photos.askToLook();
    } catch (e) {
      if (e instanceof PhotosError && e.why === 'failed') throw new Error(STOPPED);
      throw e;
    }
    if (may !== 'yes' && may !== 'some')
      throw new Error(`Photos can’t be looked at (${may}). Allow it in System Settings.`);
    const made = v.replace ? await reseed(dir, photos, opts) : await seed(dir, photos, opts);
    console.log(`Made ${made.sits} sits, ${made.photos} photos, linked to Photos.`);
  } finally {
    photos.stop();
  }
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
