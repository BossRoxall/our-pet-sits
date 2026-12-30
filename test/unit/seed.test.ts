// The development seed: invented sits whose photos are links into a Photos library, against the fake Photos library.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { reseed, seed } from '../../scripts/seed.ts';
import { Photos } from '../../src/main/photos.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { openDb } from '../../src/main/store/db.ts';
import { storeState } from '../../src/main/store/paths.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const SEED = path.join(import.meta.dirname, '..', '..', 'scripts', 'seed.ts');
const OPTS = { sits: 3, perSit: 5, shared: 1, from: '2030-01-01', until: '2030-12-31' };

function library(t: TestContext, count = 20, at?: (n: number) => [number, number] | undefined) {
  const lib = tempDir(t, 'pets-library-');
  const items = Array.from({ length: count }, (_, n) => {
    fs.writeFileSync(path.join(lib, `big-${n}`), `the whole of ${n}`);
    fs.writeFileSync(path.join(lib, `small-${n}`), `a small ${n}`);
    return {
      id: `l${n}`,
      cloud: `cloud-${n}`,
      name: `IMG_${n}.JPG`,
      kind: 'photo',
      taken: Date.parse(`2030-03-${String(1 + n).padStart(2, '0')}T12:00:00Z`) / 1000,
      size: [4000, 3000],
      file: `big-${n}`,
      small: `small-${n}`,
      ...(at?.(n) ? { at: at(n) } : {}),
    };
  });
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items }));
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());
  return { lib, photos };
}

test('seed makes linked sits from what Photos has', async (t) => {
  const { photos } = library(t);
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  assert.deepEqual(await seed(dir, photos, OPTS), { sits: 3, photos: 15 });
  assert.equal(storeState(dir), 'ready');
  const b = new StoreBackend(dir, { thumb: async () => null });
  stopAtEnd(t, () => b.close());
  const db = openDb(path.join(dir, 'pets.db'));
  try {
    const rows = db.all<Record<string, string | number | null>>('SELECT * FROM photos');
    assert.equal(rows.length, 15);
    assert.equal(rows.filter((r) => r.shared === 1).length, 3);
    for (const r of rows) {
      assert.equal(r.linked, 1);
      assert.ok(r.cloud);
      assert.equal(r.small_for, r.cloud);
      assert.ok(fs.existsSync(path.join(dir, r.small as string)), 'small is on disk');
      if (r.shared === 1) assert.ok(fs.existsSync(path.join(dir, r.copy as string)), 'copy is on disk');
      else assert.equal(r.copy, null);
      assert.equal(r.own, null);
    }
  } finally {
    db.close();
  }
  const loaded = (await b.load())!;
  assert.equal(loaded.entries.length, 3);
});

test('every seeded sit has a place on the map, from its photos where they say', async (t) => {
  // The first sit's photos were taken in Bath; the others say nowhere.
  const { photos } = library(t, 20, (n) => (n < 5 ? [51.381 + n / 1000, -2.359] : undefined));
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  await seed(dir, photos, OPTS);
  const b = new StoreBackend(dir, { thumb: async () => null });
  stopAtEnd(t, () => b.close());
  const { entries } = (await b.load())!;
  assert.deepEqual(entries[0].at, [51.38, -2.36]);
  for (const e of entries) assert.ok(e.at, `${e.place} has a point`);
  assert.notDeepEqual(entries[1].at, entries[2].at, 'invented places are apart');
});

test('seed refuses an existing store', async (t) => {
  const { photos } = library(t);
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  await seed(dir, photos, OPTS);
  await assert.rejects(seed(dir, photos, OPTS), /already/);
});

test('replacing refuses while the store is open', async (t) => {
  const { photos } = library(t);
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  await seed(dir, photos, OPTS);
  const before = fs.readFileSync(path.join(dir, 'pets.db'));
  const other = openDb(path.join(dir, 'pets.db'));
  other.exec('BEGIN IMMEDIATE');
  try {
    let trashed = 0;
    await assert.rejects(
      reseed(dir, photos, OPTS, async () => void ++trashed),
      /open/,
    );
    assert.equal(trashed, 0);
  } finally {
    other.exec('ROLLBACK');
    other.close();
  }
  assert.ok(fs.readFileSync(path.join(dir, 'pets.db')).equals(before), 'the old database is unchanged');
  assert.equal(storeState(dir), 'ready');
  assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['store'], 'no new folder is left');
});

test('replacing refuses while the app holds its single-instance lock', async (t) => {
  const { photos } = library(t);
  const root = tempDir(t, 'pets-seed-');
  const dir = path.join(root, 'store');
  await seed(dir, photos, OPTS);
  // This test's own process stands in for the app: it is on this Mac and alive.
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(root, 'SingletonLock'));
  await assert.rejects(
    reseed(dir, photos, OPTS, async () => {}),
    /running/,
  );
});

test('a lock left behind by an app that has gone is no reason to refuse', async (t) => {
  const { photos } = library(t);
  const root = tempDir(t, 'pets-seed-');
  const dir = path.join(root, 'store');
  await seed(dir, photos, OPTS);
  // A process that has finished, as when the app was stopped with Ctrl+C and couldn't tidy up.
  const gone = spawnSync(process.execPath, ['-e', '']).pid!;
  fs.symlinkSync(`${os.hostname()}-${gone}`, path.join(root, 'SingletonLock'));
  await reseed(dir, photos, OPTS, async (file) => fs.rmSync(file, { recursive: true }));
  assert.equal(storeState(dir), 'ready');
});

test('replacing builds a new store and trashes the old one', async (t) => {
  const { photos } = library(t);
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  await seed(dir, photos, OPTS);
  const trashed: string[] = [];
  await reseed(dir, photos, { ...OPTS, sits: 2 }, async (f) => {
    trashed.push(f);
    fs.renameSync(f, `${f}-old`);
  });
  assert.deepEqual(trashed, [dir]);
  assert.equal(storeState(dir), 'ready');
});

test('the command refuses an existing store and a place in the cloud', async (t) => {
  const { lib } = library(t);
  const root = tempDir(t, 'pets-seed-');
  const dir = path.join(root, 'store');
  const env = { ...process.env, PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SEED, '--store', dir, '--from', '2030-01-01', '--until', '2030-12-31', ...args], {
      env,
      encoding: 'utf8',
    });
  const first = run('--sits', '2', '--per-sit', '3');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(first.stdout, /2 sits, 6 photos/);
  const again = run();
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already/);
  const bad = run('--sits', 'many');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Usage/);
  const cloud = spawnSync(
    process.execPath,
    [SEED, '--store', path.join(process.env.HOME!, 'Documents', 'nothing-here', 'store')],
    { env, encoding: 'utf8' },
  );
  assert.notEqual(cloud.status, 0);
  assert.match(cloud.stderr, /iCloud/);
});

test('the command explains a Photos helper that macOS stops before it answers', (t) => {
  const dir = path.join(tempDir(t, 'pets-seed-'), 'store');
  // As macOS does to a helper whose terminal gives no reason for looking at Photos.
  const env = { ...process.env, PETSITS_PHOTOS: JSON.stringify([process.execPath, '-e', 'process.abort()']) };
  const r = spawnSync(process.execPath, [SEED, '--store', dir], { env, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /stopped before it answered/);
  assert.match(r.stderr, /iTerm2/);
  assert.equal(fs.existsSync(dir), false, 'nothing is made');
});
