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
import {
  type Copy,
  type CopyWhy,
  checkCopy,
  KEEP_BEFORE_MS,
  MAKING,
  makeCopy,
  NOTE,
  type Pin,
  storeFiles,
} from '../../src/main/store/copies.ts';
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
const make = (store: string, local: string, when: Date, why: CopyWhy = 'daily') =>
  makeCopy(store, local, { app: '0.10.0', why, pin, now: when });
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

test('a small picture another row or a kept file also names is never left out', async (t) => {
  const { store, local, drive } = await setup(t);
  const db = openDb(path.join(store, DB));
  try {
    // 11's small picture is also 9's, which Photos can't give again, and 8's is a kept file's too.
    db.run('UPDATE photos SET linked = 0, small = ? WHERE id = 9', ['small/11.jpg']);
    db.run("INSERT INTO kept(path, file, size, kind) VALUES('Pictures/eight.jpg', 'small/8.jpg', 7, 'other')");
  } finally {
    db.close();
  }
  const [out, need] = live(store, (x) => [leftOut(x), cloudNeed(x)]);
  assert.deepEqual([...out], []);
  for (const p of ['small/11.jpg', 'small/8.jpg']) assert.ok(need.includes(p), `${p} stays in an iCloud copy`);
  const cloud = await putInCloud(await make(store, local, T0), drive);
  assert.ok(cloud.note.files.some((f) => f.path === 'small/11.jpg'));
  assert.ok(cloud.note.files.some((f) => f.path === 'small/8.jpg'));
});

test('a small picture also named by a row with no small_for is never left out', async (t) => {
  const { store, local, drive } = await setup(t);
  const db = openDb(path.join(store, DB));
  try {
    // 9 is like 11 in all but small_for, so Photos can't give its small picture again.
    db.run(
      "UPDATE photos SET linked = 1, cloud = 'cloud-9', is_out = 0, own = NULL, copy = NULL, small = 'small/11.jpg', small_for = NULL WHERE id = 9",
    );
  } finally {
    db.close();
  }
  assert.deepEqual([...live(store, leftOut)], ['small/8.jpg']);
  const cloud = await putInCloud(await make(store, local, T0), drive);
  assert.ok(cloud.note.files.some((f) => f.path === 'small/11.jpg'));
});

test('seven iCloud copies dated later than now never push out the one just put there', async (t) => {
  const { store, local, drive } = await setup(t);
  const ahead: Copy[] = [];
  for (let d = 0; d < 7; d++) {
    change(store, `ahead ${d}`);
    ahead.push(await putInCloud(await make(store, local, days(30 + d)), drive));
  }
  change(store, 'now');
  const now = await putInCloud(await make(store, local, T0), drive);
  await keepNewestInCloud(drive, now.note.store, fetched, T0.getTime() + 60_000);
  const left = (await listCloud(drive, fetched)).copies.map((c) => c.name);
  assert.ok(left.includes(now.name), 'the copy just put there is kept');
  assert.equal(left.length, 7);
  assert.ok(!left.includes(ahead[0].name), 'a copy dated later goes first');
});

test('a file missing from a local copy stays missing in iCloud, with nothing in the pool for it', async (t) => {
  const { store, local, drive } = await setup(t);
  const [gone, smallGone] = ['files/2.jpg', 'small/11.jpg'];
  // One missing file iCloud would hold, and one it leaves out anyway.
  for (const p of [gone, smallGone]) fs.rmSync(path.join(store, p));
  const c = await make(store, local, T0);
  assert.deepEqual(c.note.missing, [gone, smallGone]);
  const cloud = await putInCloud(c, drive);
  assert.deepEqual(cloud.note.missing, [gone]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cloud.dir, NOTE), 'utf8')).missing, [gone]);
  assert.deepEqual(pool(drive), [...poolNames([cloud], drive)].sort(), 'the files it holds, and no more');
  assert.equal(
    await checkCopy(cloud.dir, cloud.note, { need: cloudNeed, fileAt: (f) => poolFile(drive, f), sums: true }),
    null,
  );
  assert.equal((await listCloud(drive, fetched)).copies[0].note.missing?.[0], gone);

  // When all it is missing is left out of iCloud anyway, its note there has no field for it.
  fs.writeFileSync(path.join(store, gone), 'back');
  const only = await putInCloud(await make(store, local, days(1)), drive);
  assert.ok(!('missing' in only.note));
  assert.ok(live(store, storeFiles).includes(smallGone));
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

test('copies made before a restore are kept in iCloud for 30 days, and the newest 3 always', async (t) => {
  const { store, local, drive } = await setup(t);
  const before: Copy[] = [];
  for (let d = 0; d < 5; d++) {
    change(store, `before ${d}`);
    before.push(await putInCloud(await make(store, local, days(d), 'before restore'), drive));
  }
  const id = before[0].note.store;
  const left = async () => (await listCloud(drive, fetched)).copies.map((c) => c.name);
  const names = (cs: Copy[]) => cs.map((c) => c.name).reverse();
  await keepNewestInCloud(drive, id, fetched, days(25).getTime());
  assert.deepEqual(await left(), names(before));
  await keepNewestInCloud(drive, id, fetched, days(0).getTime() + KEEP_BEFORE_MS + 1);
  assert.deepEqual(await left(), names(before.slice(1)));
  await keepNewestInCloud(drive, id, fetched, days(1000).getTime());
  assert.deepEqual(await left(), names(before.slice(2)));
});

test('a note that isn’t fetched in time is one that can’t be read, and its fetch is told to stop', async (t) => {
  const { store, local, drive } = await setup(t);
  const a = await putInCloud(await make(store, local, T0), drive);
  change(store, 'next');
  const b = await putInCloud(await make(store, local, days(1)), drive);
  const stopped: string[] = [];
  const got = await listCloud(
    drive,
    (file, signal) =>
      file.startsWith(a.dir)
        ? new Promise((_ok, no) => {
            signal?.addEventListener('abort', () => {
              stopped.push(file);
              no(signal.reason);
            });
          })
        : Promise.resolve(),
    { within: 50 },
  );
  assert.deepEqual(
    got.copies.map((c) => c.name),
    [b.name],
  );
  assert.equal(got.unread, 1);
  assert.deepEqual(stopped, [path.join(a.dir, NOTE)]);
});

test('a folder of the copy’s name with no note is replaced only if it is marked as ours', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  const folder = path.join(drive, CLOUD_FOLDER, 'copies', cloudName(c));
  // As iCloud leaves a copy whose note it hasn't brought to this Mac.
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `.${NOTE}.icloud`), 'placeholder');
  await assert.rejects(putInCloud(c, drive), (e: Error) => e.message.includes(folder));
  assert.deepEqual(fs.readdirSync(folder), [`.${NOTE}.icloud`], 'left as it was');
  assert.deepEqual(
    fs.readdirSync(path.join(drive, CLOUD_FOLDER, 'copies')),
    [cloudName(c)],
    'and the working folder is gone',
  );

  // One an ended prune marked is ours.
  fs.writeFileSync(path.join(folder, MAKING), JSON.stringify({ pid: 99999999, time: 1 }));
  const cloud = await putInCloud(c, drive);
  assert.deepEqual(fs.readdirSync(folder).sort(), [NOTE, DB].sort());
  assert.equal(
    await checkCopy(cloud.dir, cloud.note, { need: cloudNeed, fileAt: (f) => poolFile(drive, f), sums: true }),
    null,
  );
});

test('the marker goes only once the copy is in place', async (t) => {
  const { store, local, drive } = await setup(t);
  const c = await make(store, local, T0);
  const folder = path.join(drive, CLOUD_FOLDER, 'copies', cloudName(c));
  let marked: boolean | undefined;
  const real = fsp.rename;
  t.mock.method(fsp, 'rename', async (from: fs.PathLike, to: fs.PathLike) => {
    if (to === folder) marked = fs.existsSync(path.join(String(from), MAKING));
    return real(from, to);
  });
  await putInCloud(c, drive);
  assert.equal(marked, true, 'still marked as it was renamed');
  assert.ok(!fs.existsSync(path.join(folder, MAKING)));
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
