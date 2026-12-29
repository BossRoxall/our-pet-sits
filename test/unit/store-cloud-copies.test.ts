// Safety copies in iCloud Drive: which files a copy there leaves out, how each is put in place, and which are kept.
// The drive is always a temporary folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { oneAtATime } from '../../src/main/safely.ts';
import {
  CLOUD_FOLDER,
  cloudName,
  cloudNeed,
  type Fetch,
  iCloudDrive,
  keepNewestInCloud,
  leftOut,
  listCloud,
  POOL_GRACE_MS,
  poolFile,
  putInCloud,
} from '../../src/main/store/cloud-copies.ts';
import { type Copy, checkCopy, MAKING, makeCopy, NOTE, type Pin } from '../../src/main/store/copies.ts';
import { type Db, openDb, openReadOnly } from '../../src/main/store/db.ts';
import { DB } from '../../src/main/store/paths.ts';
import { tempDir } from '../tmp.ts';
import { inStore, rich } from './backends.ts';
import { editCopy } from './copy-fixture.ts';

const pin: Pin = (fn) => oneAtATime(fn)();
const T0 = new Date(2030, 0, 10, 9, 0, 0);
const days = (d: number) => new Date(T0.getTime() + d * 24 * 60 * 60 * 1000);
const fetched: Fetch = async () => {};

/** A store shaped to have each kind of small picture, a folder of local copies, and an empty drive. */
async function setup(t: TestContext) {
  const { b } = await inStore(t, rich);
  const store = b.dir;
  const db = openDb(path.join(store, DB));
  try {
    // 11 and 8: plain, and Photos can give them again. 10: a miss. 7: shared. 12: small_for is null.
    const small = (id: number, cloud: string, small_for: string | null) => {
      fs.writeFileSync(path.join(store, 'small', `${id}.jpg`), `small ${id}`);
      db.run('UPDATE photos SET linked = 1, cloud = ?, is_out = 0, small = ?, small_for = ? WHERE id = ?', [
        cloud,
        `small/${id}.jpg`,
        small_for,
        id,
      ]);
    };
    small(11, 'cloud-3', 'cloud-3');
    db.run('UPDATE photos SET own = NULL WHERE id = 8');
    small(8, 'cloud-4', 'cloud-4');
    small(10, 'cloud-1', 'cloud-1');
    db.run("INSERT INTO link_misses VALUES (10, 'cloud-1', 1, 'a', 2, 'b')");
    small(7, 'cloud-7', 'cloud-7');
    small(12, 'cloud-12', null);
  } finally {
    db.close();
  }
  return { store, local: tempDir(t, 'pets-copies-'), drive: tempDir(t, 'pets-drive-') };
}

/** Puts new bytes at files/2.jpg, as the store does: a whole new file renamed into place. */
function change(store: string, what: string) {
  const to = path.join(store, 'files', '2.jpg');
  fs.writeFileSync(`${to}.new`, what);
  fs.renameSync(`${to}.new`, to);
}
const make = (store: string, local: string, when: Date) =>
  makeCopy(store, local, { app: '0.10.0', why: 'daily', pin, now: when });
const live = <T>(store: string, fn: (db: Db) => T) => {
  const db = openReadOnly(path.join(store, DB));
  try {
    return fn(db);
  } finally {
    db.close();
  }
};
const pool = (drive: string) => fs.readdirSync(path.join(drive, CLOUD_FOLDER, 'pool')).sort();
const poolNames = (cs: Copy[], drive: string) =>
  new Set(cs.flatMap((c) => c.note.files.map((f) => path.basename(poolFile(drive, f)))));

test('iCloudDrive reads PETSITS_ICLOUD first', (t) => {
  const was = process.env.PETSITS_ICLOUD;
  t.after(() => {
    if (was === undefined) delete process.env.PETSITS_ICLOUD;
    else process.env.PETSITS_ICLOUD = was;
  });
  process.env.PETSITS_ICLOUD = '/somewhere/else';
  assert.equal(iCloudDrive('/home/her'), '/somewhere/else');
  delete process.env.PETSITS_ICLOUD;
  assert.equal(iCloudDrive('/home/her'), path.join('/home/her', 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
});

test('an iCloud copy leaves out only small pictures Photos can give again', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  const [out, need] = live(store, (db) => [leftOut(db), cloudNeed(db)]);
  assert.deepEqual([...out].sort(), ['small/11.jpg', 'small/8.jpg']);
  for (const p of ['small/10.jpg', 'small/12.jpg', 'files/7-shared.jpg'])
    assert.ok(need.includes(p), `${p} stays in an iCloud copy`);
  assert.ok(!need.some((p) => out.has(p)));

  const cloud = await putInCloud(c, drive);
  assert.equal(cloud.name, cloudName(c));
  assert.equal(cloud.name, `${c.name} ${c.note.store.slice(0, 8)}`);
  assert.deepEqual(
    cloud.note.files.map((f) => f.path),
    need,
  );
  assert.ok(cloud.note.files.every((f) => !('ino' in f)));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cloud.dir, NOTE), 'utf8')), cloud.note);
  const check = () =>
    checkCopy(cloud.dir, cloud.note, { need: cloudNeed, fileAt: (f) => poolFile(drive, f), sums: true });
  assert.equal(await check(), null);
  for (const f of cloud.note.files) assert.match(path.basename(poolFile(drive, f)), /^[0-9a-f]{64}\.[a-z0-9]+$/i);
  fs.rmSync(poolFile(drive, cloud.note.files[0]));
  assert.match((await check())!, /./);
});

test('each file goes into iCloud once, and is checked before it is put in place', async (t) => {
  const { store, local, drive } = await setup(t);
  const a = await make(store, local, T0);
  const b = await make(store, local, days(1));
  const first = await putInCloud(a, drive);
  const times = (cs: Copy) => cs.note.files.map((f) => fs.statSync(poolFile(drive, f)).mtimeMs);
  const before = times(first);
  await new Promise((r) => setTimeout(r, 20));
  const second = await putInCloud(b, drive);
  assert.deepEqual(times(second), before);

  // Damaged under its temporary name, with the size it should have.
  change(store, 'second version');
  const c = await make(store, local, days(2));
  const bad = `${tempDir(t, 'pets-drive-')}`;
  let hooked: string | undefined;
  await assert.rejects(
    putInCloud(c, bad, {
      beforeRename: async (tmp) => {
        hooked ??= tmp;
        if (tmp === hooked) fs.writeFileSync(tmp, Buffer.alloc(fs.statSync(tmp).size, 1));
      },
    }),
    /./,
  );
  const root = path.join(bad, CLOUD_FOLDER);
  assert.deepEqual(fs.existsSync(path.join(root, 'pool')) ? pool(bad) : [], []);
  assert.deepEqual(fs.existsSync(path.join(root, 'copies')) ? fs.readdirSync(path.join(root, 'copies')) : [], []);
  assert.equal((await listCloud(bad, fetched)).unread, 0);
  const again = await putInCloud(c, bad);
  assert.equal(
    await checkCopy(again.dir, again.note, { need: cloudNeed, fileAt: (f) => poolFile(bad, f), sums: true }),
    null,
  );
});

test('it reads only the local copy', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  fs.renameSync(store, `${store}-away`);
  const cloud = await putInCloud(c, drive);
  assert.equal(
    await checkCopy(cloud.dir, cloud.note, { need: cloudNeed, fileAt: (f) => poolFile(drive, f), sums: true }),
    null,
  );
});

test('a note is written last', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  let n = 0;
  const real = fsp.copyFile;
  t.mock.method(fsp, 'copyFile', async (...args: Parameters<typeof real>) => {
    if (String(args[1]).includes('pool') && ++n === 3) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    return real(...args);
  });
  await assert.rejects(putInCloud(c, drive), { code: 'ENOSPC' });
  const found = fs.readdirSync(path.join(drive, CLOUD_FOLDER, 'copies'));
  for (const name of found) assert.ok(!fs.existsSync(path.join(drive, CLOUD_FOLDER, 'copies', name, NOTE)));
  assert.deepEqual(await listCloud(drive, fetched), { copies: [], unread: 0 });
  assert.ok(!pool(drive).some((p) => p.endsWith('.tmp')));
});

test('pruning keeps this store’s newest and never another store’s', async (t) => {
  const { store, local, drive } = await setup(t);
  const mine: Copy[] = [];
  for (let i = 0; i < 9; i++) {
    change(store, `version ${i}`);
    mine.push(await putInCloud(await make(store, local, days(i)), drive));
  }
  const other: Copy[] = [];
  for (let i = 0; i < 2; i++) {
    change(store, `other ${i}`);
    const c = await make(store, local, days(20 + i));
    await editCopy(c, (db) => void db.run("UPDATE meta SET value = 'other-' || value WHERE key = 'store_id'"));
    other.push(await putInCloud(c, drive));
  }
  const id = mine[0].note.store;
  const written = Date.now();

  const all = pool(drive);
  await keepNewestInCloud(drive, id, fetched, written + 24 * 60 * 60 * 1000);
  assert.equal((await listCloud(drive, fetched)).copies.length, 9);
  assert.deepEqual(pool(drive), all);

  await keepNewestInCloud(drive, id, fetched, written + POOL_GRACE_MS + 24 * 60 * 60 * 1000);
  const left = (await listCloud(drive, fetched)).copies;
  assert.equal(left.filter((c) => c.note.store === id).length, 7);
  assert.equal(left.filter((c) => c.note.store !== id).length, 2);
  assert.deepEqual(pool(drive), [...poolNames(left, drive)].sort());
  assert.ok(left.every((c) => !mine.slice(0, 2).some((m) => m.name === c.name)));
});

test('pruning waits when a note can’t be read', async (t) => {
  const { store, local, drive } = await setup(t);
  const mine: Copy[] = [];
  for (let i = 0; i < 9; i++) {
    change(store, `version ${i}`);
    mine.push(await putInCloud(await make(store, local, days(i)), drive));
  }
  const id = mine[0].note.store;
  const later = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const state = () => [fs.readdirSync(path.join(drive, CLOUD_FOLDER, 'copies')).sort(), pool(drive)];
  const before = state();

  await keepNewestInCloud(
    drive,
    id,
    async (file) => {
      if (file.includes(mine[4].name)) throw new Error('not downloaded');
    },
    later,
  );
  assert.deepEqual(state(), before);

  const stray = path.join(drive, CLOUD_FOLDER, 'copies', 'a folder with no note');
  fs.mkdirSync(stray);
  await keepNewestInCloud(drive, id, fetched, later);
  assert.deepEqual(fs.readdirSync(path.join(drive, CLOUD_FOLDER, 'copies')).length, 10);
  assert.deepEqual(pool(drive), before[1]);
});

test('listCloud fetches each note first', async (t) => {
  const { store, local, drive } = await setup(t);
  const a = await putInCloud(await make(store, local, T0), drive);
  change(store, 'next');
  const b = await putInCloud(await make(store, local, days(1)), drive);
  change(store, 'last');
  const c = await putInCloud(await make(store, local, days(2)), drive);
  // As iCloud leaves a note it hasn't downloaded: not there until fetched.
  for (const x of [a, b, c]) fs.renameSync(path.join(x.dir, NOTE), path.join(x.dir, 'away'));
  const asked: string[] = [];
  const got = await listCloud(drive, async (file) => {
    asked.push(file);
    if (file.startsWith(c.dir)) throw new Error('offline');
    fs.renameSync(path.join(path.dirname(file), 'away'), file);
  });
  assert.deepEqual(asked.sort(), [a, b, c].map((x) => path.join(x.dir, NOTE)).sort());
  assert.deepEqual(
    got.copies.map((x) => x.name),
    [b.name, a.name],
  );
  assert.equal(got.unread, 1);
});

test('a put stopped before its note leaves no copy folder', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  const copies = path.join(drive, CLOUD_FOLDER, 'copies');
  let seen: string[] = [];
  await assert.rejects(
    putInCloud(c, drive, {
      beforeNote: async (work) => {
        assert.ok(fs.existsSync(path.join(work, DB)));
        seen = fs.readdirSync(copies);
        throw new Error('stopped');
      },
    }),
    /stopped/,
  );
  assert.ok(seen.length === 1 && seen[0].startsWith('.'), 'only a hidden working folder while it ran');
  assert.deepEqual(fs.readdirSync(copies), []);
});

test('what an ended run left doesn’t stop pruning, and is removed', async (t) => {
  const { store, local, drive } = await setup(t);
  const mine = await putInCloud(await make(store, local, T0), drive);
  const copies = path.join(drive, CLOUD_FOLDER, 'copies');
  const work = path.join(copies, '.2030-01-11 09.00.00 abcd1234-99999999-1');
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, MAKING), JSON.stringify({ pid: 99999999, time: 1 }));
  fs.writeFileSync(path.join(work, DB), 'half');
  const mine2 = path.join(copies, '.2030-01-12 09.00.00 abcd1234-99999998-1');
  fs.mkdirSync(mine2);
  const tmp = (pid: number) => path.join(drive, CLOUD_FOLDER, 'pool', `.${'a'.repeat(64)}.jpg.${pid}.tmp`);
  fs.writeFileSync(tmp(99999999), 'x');
  fs.writeFileSync(tmp(process.pid), 'x');

  await keepNewestInCloud(drive, mine.note.store, fetched, Date.now());
  assert.ok(!fs.existsSync(work));
  assert.ok(fs.existsSync(mine2), 'a hidden folder with no marker is left alone');
  assert.ok(!fs.existsSync(tmp(99999999)));
  assert.ok(fs.existsSync(tmp(process.pid)));
  assert.equal((await listCloud(drive, fetched)).copies.length, 1);
});
