// Safety copies on this Mac: what a copy holds, how it is made inside one turn of the queue, how it is checked, and
// which copies are kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { oneAtATime } from '../../src/main/safely.ts';
import {
  type Copy,
  type CopyNote,
  checkCopy,
  checkPaths,
  copiesStopped,
  dailyCopy,
  KEEP_BEFORE_MS,
  keepNewest,
  lastDaily,
  listCopies,
  MAKING,
  type MakeOptions,
  makeCopy,
  type Pin,
  storeFiles,
} from '../../src/main/store/copies.ts';
import { type Db, openReadOnly } from '../../src/main/store/db.ts';
import { sumOf } from '../../src/main/store/files.ts';
import { LATEST } from '../../src/main/store/migrations/index.ts';
import { DB } from '../../src/main/store/paths.ts';
import { readStore } from '../../src/main/store/read.ts';
import { tempDir } from '../tmp.ts';
import { inStore, R, rich } from './backends.ts';
import { editCopy } from './copy-fixture.ts';
import { F1 } from './family.ts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const pin: Pin = (fn) => oneAtATime(fn)();
const T0 = new Date(2030, 0, 10, 9, 0, 0);
const hours = (h: number) => new Date(T0.getTime() + h * 60 * 60 * 1000);
const days = (d: number) => hours(d * 24);
const COPY_NAME = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(\d+\))?$/;

async function setup(t: TestContext) {
  const { b } = await inStore(t, rich);
  return { b, store: b.dir, copies: tempDir(t, 'pets-copies-') };
}
const make = (store: string, copies: string, o: Partial<MakeOptions> = {}) =>
  makeCopy(store, copies, { app: '0.10.0', why: 'daily', pin, ...o });

/** Runs `fn` on the live store over a read-only connection. */
function live<T>(store: string, fn: (db: Db) => T): T {
  const db = openReadOnly(path.join(store, DB));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const count = (db: Db, table: string) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n;

test('a copy holds the database and a link to every file it names', async (t) => {
  const { store, copies } = await setup(t);
  const c = await make(store, copies);
  assert.match(c.name, COPY_NAME);
  assert.equal(c.dir, path.join(copies, c.name));
  live(store, (db) => {
    const need = storeFiles(db);
    assert.ok(need.length > 5, 'rich has files of every kind');
    assert.ok(need.some((p) => p.startsWith('kept/')) && need.some((p) => p.startsWith('small/')));
    assert.deepEqual(
      c.note.files.map((f) => f.path),
      need,
    );
    for (const f of c.note.files) {
      const ino = fs.statSync(path.join(store, f.path)).ino;
      assert.equal(f.ino, ino, f.path);
      assert.equal(fs.statSync(path.join(c.dir, f.path)).ino, ino, f.path);
    }
    assert.equal(c.note.v, 1);
    assert.equal(c.note.why, 'daily');
    assert.equal(c.note.app, '0.10.0');
    assert.equal(c.note.db, LATEST);
    assert.equal(c.note.sits, count(db, 'sits'));
    assert.equal(c.note.photos, count(db, 'photos'));
    assert.equal(c.note.store, db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'store_id'")!.value);
    assert.match(c.note.store, /^[0-9a-f]{32}$/);
    const copy = openReadOnly(path.join(c.dir, DB), 'node', { immutable: true });
    try {
      assert.deepEqual(readStore(copy), readStore(db));
    } finally {
      copy.close();
    }
  });
  assert.equal(c.note.dbSum, await sumOf(path.join(c.dir, DB)));
  assert.ok(!('missing' in c.note), 'nothing is missing, so there is no field for it');
  assert.deepEqual(fs.readdirSync(copies), [c.name]);
  assert.ok(!fs.existsSync(path.join(c.dir, MAKING)));
  assert.deepEqual(await listCopies(copies), [c]);
});

test('a path used again for another photo after the snapshot isn’t linked to the old row', async (t) => {
  const { b, store, copies } = await setup(t);
  // The top photo, unlinked, so taking it out frees its id and path for the next photo added.
  const from = tempDir(t, 'pets-add-');
  const top = '2030-02-06 10.00.00 TOP.jpg';
  const next = '2030-02-06 11.00.00 NEXT.jpg';
  fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(from, top));
  fs.copyFileSync(path.join(FIXTURES, 'picture-1.jpg'), path.join(from, next));
  assert.deepEqual((await b.addPhotos(F1, [path.join(from, top)])).added, [top]);
  const row = live(store, (db) =>
    db.get<{ name: string; own: string; linked: number }>('SELECT name, own, linked FROM photos ORDER BY id DESC'),
  )!;
  assert.deepEqual([row.name, row.linked], [top, 0]);
  const old = fs.readFileSync(path.join(store, row.own));

  const order: string[] = [];
  let changes: Promise<unknown> | undefined;
  const c = await makeCopy(store, copies, {
    app: '0.10.0',
    why: 'daily',
    // The pin gives back only once both changes have run, so anything makeCopy does after it sees them.
    pin: (fn) =>
      oneAtATime(async () => {
        const got = await fn();
        // Still inside the turn: neither change has run.
        assert.deepEqual(fs.readFileSync(path.join(store, row.own)), old);
        order.push('left');
        return got;
      })().then(async (got) => {
        await changes;
        return got;
      }),
    beforeLinks: async () => {
      const trashing = b.trashPhotos(F1, [top], async () => void order.push('trash'));
      const adding = b.addPhotos(F1, [path.join(from, next)]);
      const after = oneAtATime(async () => void order.push('added'))();
      changes = Promise.all([trashing, adding, after]);
    },
  });
  const [trashed, added] = (await changes) as [{ done: string[] }, { added: string[] }];
  assert.deepEqual([trashed.done, added.added], [[top], [next]]);
  assert.deepEqual(order, ['left', 'trash', 'added']);

  // The new photo has the old one's path, and the copy still has the old one's bytes under it.
  const now = live(store, (db) => db.get<{ own: string }>('SELECT own FROM photos WHERE name = ?', [next]))!;
  assert.equal(now.own, row.own);
  assert.deepEqual(fs.readFileSync(path.join(store, row.own)), fs.readFileSync(path.join(FIXTURES, 'picture-1.jpg')));
  assert.deepEqual(fs.readFileSync(path.join(c.dir, row.own)), old);
  assert.equal(await checkCopy(c.dir, c.note, { sums: true }), null);
});

test('a file’s sum is read once and then taken from the copy before', async (t) => {
  const { b, store, copies } = await setup(t);
  // A small picture fetched for the café's cloud id, so a relink lets it go.
  await b.links.keepSmall!(F1, R.cafe, 'cloud-4', path.join(FIXTURES, 'picture-2.jpg'));
  let reads = 0;
  const sum = (file: string) => {
    reads++;
    return sumOf(file);
  };
  const first = await make(store, copies, { sum, now: hours(0) });
  assert.equal(reads, first.note.files.length);
  reads = 0;
  const second = await make(store, copies, { sum, now: hours(1) });
  assert.equal(reads, 0);
  assert.deepEqual(second.note.files, first.note.files);

  await b.links.put(new Map([[F1, new Map([[R.cafe, { cloud: 'cloud-5' }]])]]));
  await b.links.keepSmall!(F1, R.cafe, 'cloud-5', path.join(FIXTURES, 'picture-1.jpg'));
  reads = 0;
  const third = await make(store, copies, { sum, now: hours(2) });
  assert.equal(reads, 1);
  const paths = (c: Copy) => new Set(c.note.files.map((f) => f.path));
  assert.equal(paths(third).difference(paths(second)).size, 1);
  for (const f of third.note.files) assert.equal(f.sum, await sumOf(path.join(third.dir, f.path)), f.path);
});

test('a copy that fails part way leaves the older copies and nothing else', async (t) => {
  const { store, copies } = await setup(t);
  const one = await make(store, copies, { now: hours(0) });
  const two = await make(store, copies, { now: hours(1) });
  await assert.rejects(
    make(store, copies, {
      now: hours(2),
      beforeNote: async () => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.deepEqual(
    (await listCopies(copies)).map((c) => c.name),
    [two.name, one.name],
  );
  assert.deepEqual(fs.readdirSync(copies).sort(), [one.name, two.name].sort());
});

test('a copy is checked before it is put in place', async (t) => {
  const { store, copies } = await setup(t);
  await assert.rejects(
    make(store, copies, {
      beforeNote: async () => {
        const work = fs.readdirSync(copies).find((n) => n.startsWith('.'))!;
        const file = path.join(copies, work, DB);
        fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
      },
    }),
  );
  assert.deepEqual(fs.readdirSync(copies), []);
});

test('checkCopy finds what is wrong', async (t) => {
  const { store, copies } = await setup(t);
  let n = 0;
  const fresh = () => make(store, copies, { now: hours(n++) });
  const c = await fresh();
  assert.equal(await checkCopy(c.dir, c.note), null);
  assert.equal(await checkCopy(c.dir, c.note, { sums: true }), null);

  const bad = async (why: string, change: (c: Copy) => CopyNote | undefined, o?: { sums?: boolean }) => {
    const c = await fresh();
    const note = change(c) ?? c.note;
    assert.notEqual(await checkCopy(c.dir, note, o), null, why);
  };
  /** Puts new bytes at a copy's path, leaving the store's own file as it is. */
  const replace = (c: Copy, rel: string, bytes: (old: Buffer) => Buffer) => {
    const file = path.join(c.dir, rel);
    const old = fs.readFileSync(file);
    fs.rmSync(file);
    fs.writeFileSync(file, bytes(old));
  };
  const first = c.note.files[0].path;
  await bad('a file removed', (c) => void fs.rmSync(path.join(c.dir, first)));
  await bad('a file of another size', (c) => void replace(c, first, (old) => Buffer.concat([old, Buffer.from('x')])));
  await bad('pets.db cut short', (c) => {
    const file = path.join(c.dir, DB);
    fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
    return undefined;
  });
  await bad('changed counts of sits', (c) => ({ ...c.note, sits: c.note.sits + 1 }));
  await bad('changed counts of photos', (c) => ({ ...c.note, photos: c.note.photos - 1 }));
  await bad('a file the database names, left out', (c) => ({ ...c.note, files: c.note.files.slice(1) }));
  for (const rel of ['../x', 'files/../../x', 'files/..']) {
    const c = await fresh();
    const note = { ...c.note, files: [...c.note.files, { path: rel, size: 1, sum: '0'.repeat(64) }] };
    assert.notEqual(await checkCopy(c.dir, note), null, rel);
    // Refused for the path itself, even when the database is said to name it.
    assert.notEqual(checkPaths(note, [...filesOf(c), rel]), null, rel);
  }
  await bad('a path listed twice', (c) => ({ ...c.note, files: [...c.note.files, c.note.files[0]] }));

  // Same size, other bytes: only the sums tell.
  const s = await fresh();
  const f = s.note.files.find((x) => x.size > 0)!;
  const theirs = fs.readFileSync(path.join(store, f.path));
  replace(s, f.path, (old) => {
    const changed = Buffer.from(old);
    changed[0] ^= 1;
    return changed;
  });
  assert.equal(await checkCopy(s.dir, s.note), null);
  assert.notEqual(await checkCopy(s.dir, s.note, { sums: true }), null);
  assert.deepEqual(fs.readFileSync(path.join(store, f.path)), theirs);
  assert.equal(checkPaths(c.note, live(store, storeFiles)), null);

  // A copy changed through the fixture stays whole, and one from a newer app doesn't pass.
  const edited = await fresh();
  await editCopy(edited, (db) => void db.run("UPDATE stories SET body = 'Changed'"));
  assert.equal(await checkCopy(edited.dir, edited.note, { sums: true }), null);
  await editCopy(edited, (db) => db.exec(`PRAGMA user_version = ${LATEST + 1}`));
  assert.equal(edited.note.db, LATEST + 1);
  assert.match((await checkCopy(edited.dir, edited.note)) ?? '', /newer/);
});

/** The files a copy's own database names. */
function filesOf(c: Copy): string[] {
  const db = openReadOnly(path.join(c.dir, DB), 'node', { immutable: true });
  try {
    return storeFiles(db);
  } finally {
    db.close();
  }
}

test('keepNewest keeps the newest of each kind and clears only our ended work', async (t) => {
  const { store, copies } = await setup(t);
  const daily: Copy[] = [];
  for (let d = 0; d < 9; d++) daily.push(await make(store, copies, { now: days(d) }));
  const before: Copy[] = [];
  for (let d = 0; d < 4; d++) before.push(await make(store, copies, { why: 'before restore', now: days(d + 0.5) }));
  const marked = (name: string, pid: number) => {
    fs.mkdirSync(path.join(copies, name, 'files'), { recursive: true });
    fs.writeFileSync(path.join(copies, name, 'files', '1.jpg'), 'x');
    fs.writeFileSync(path.join(copies, name, MAKING), JSON.stringify({ pid, time: Date.now() }));
  };
  marked('.ended-run', 999999);
  marked('.this-run', process.pid);
  fs.mkdirSync(path.join(copies, 'Unmarked'));
  fs.mkdirSync(path.join(copies, '2029-01-01 00.00.00'));

  // A month on from the last of them, so the copies made before a restore are kept only for being the newest 3.
  await keepNewest(copies, days(40).getTime());
  assert.deepEqual(
    fs.readdirSync(copies).sort(),
    [
      ...daily.slice(2).map((c) => c.name),
      ...before.slice(1).map((c) => c.name),
      '.this-run',
      'Unmarked',
      '2029-01-01 00.00.00',
    ].sort(),
  );
  assert.deepEqual(
    (await listCopies(copies)).map((c) => c.name),
    [...daily.slice(2), ...before.slice(1)].sort((a, b) => b.note.made.localeCompare(a.note.made)).map((c) => c.name),
  );
});

test('copies made before a restore are kept for 30 days, and the newest 3 always', async (t) => {
  const { store, copies } = await setup(t);
  const before: Copy[] = [];
  for (let d = 0; d < 5; d++) before.push(await make(store, copies, { why: 'before restore', now: days(d) }));
  const daily: Copy[] = [];
  for (let d = 0; d < 8; d++) daily.push(await make(store, copies, { now: days(d + 0.5) }));
  const left = async () => (await listCopies(copies)).filter((c) => c.note.why === 'before restore').map((c) => c.name);
  const names = (cs: Copy[]) => cs.map((c) => c.name).reverse();

  await keepNewest(copies, days(25).getTime());
  assert.deepEqual(await left(), names(before), 'all are less than 30 days old');
  assert.equal((await listCopies(copies)).filter((c) => c.note.why === 'daily').length, 7, 'daily copies stay at 7');
  // Day 1's is just inside the 30 days, day 0's just past it.
  await keepNewest(copies, days(0).getTime() + KEEP_BEFORE_MS + 1);
  assert.deepEqual(await left(), names(before.slice(1)));
  await keepNewest(copies, days(1000).getTime());
  assert.deepEqual(await left(), names(before.slice(2)), 'the newest 3 stay however old');
});

test('a file the database names that isn’t on disk is left out, and said to be missing', async (t) => {
  const { store, copies } = await setup(t);
  const need = live(store, storeFiles);
  const [gone, other] = [need.find((p) => p.startsWith('files/'))!, need.find((p) => p.startsWith('kept/'))!];
  fs.rmSync(path.join(store, gone));
  const said: unknown[] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => void said.push(args.join(' ')));
  const c = (await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(0) }))!;
  assert.deepEqual(c.note.missing, [gone]);
  assert.deepEqual(
    c.note.files.map((f) => f.path),
    need.filter((p) => p !== gone),
  );
  assert.ok(!fs.existsSync(path.join(c.dir, gone)));
  assert.deepEqual(said, [`copies: made ${c.name}, ${need.length - 1} files, 1 files missing`]);
  assert.deepEqual((await listCopies(copies))[0].note, c.note, 'the note on disk says so too');
  assert.equal(await checkCopy(c.dir, c.note, { sums: true }), null);

  // Only the files the note says are missing may be.
  fs.rmSync(path.join(c.dir, other));
  assert.match((await checkCopy(c.dir, c.note)) ?? '', /ENOENT/);
  const paths = (missing: unknown) => checkPaths({ ...c.note, missing } as CopyNote, need);
  assert.equal(paths([gone]), null);
  assert.match(paths([]) ?? '', /named by the database but not in the note/);
  assert.match(paths([gone, gone]) ?? '', /listed twice/);
  assert.match(paths([gone, c.note.files[0].path]) ?? '', /listed twice/);
  assert.match(paths([gone, 'files/none.jpg']) ?? '', /not named by the database/);
  assert.match(paths([gone, '../x']) ?? '', /not a file a copy can hold/);
  assert.match(paths(gone) ?? '', /aren’t a list/);
});

test('dailyCopy waits 20 hours', async (t) => {
  const { store, copies } = await setup(t);
  const said: unknown[] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => void said.push(args.join(' ')));
  const first = await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(0) });
  assert.equal(first?.note.why, 'daily');
  assert.equal(await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(19) }), null);
  await make(store, copies, { why: 'before restore', now: hours(20) });
  const again = await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(21) });
  assert.equal(again?.note.why, 'daily');
  assert.deepEqual(said, [
    `copies: made ${first!.name}, ${first!.note.files.length} files`,
    'copies: none due',
    `copies: made ${again!.name}, ${again!.note.files.length} files`,
  ]);
  assert.equal((await listCopies(copies)).length, 3);
});

test('a daily copy dated later than now doesn’t count as the last one', async (t) => {
  const { store, copies } = await setup(t);
  t.mock.method(console, 'info', () => {});
  const ahead = await make(store, copies, { now: days(30) });
  assert.equal(lastDaily(await listCopies(copies), hours(0).getTime()), undefined);
  const made = await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(0) });
  assert.ok(made, 'one is made, as if there were none');
  assert.equal(lastDaily(await listCopies(copies), hours(1).getTime())?.name, made.name);
  assert.equal(await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(1) }), null);
  assert.equal(lastDaily(await listCopies(copies), days(31).getTime())?.name, ahead.name);
});

test('copiesStopped: more than 2 days since the last, or none a day after the store began', () => {
  const at = (h: number) => hours(h).toISOString();
  const now = hours(0).getTime();
  assert.equal(copiesStopped(at(-47), null, now), false);
  assert.equal(copiesStopped(at(-49), null, now), true);
  assert.equal(copiesStopped(null, at(-23), now), false);
  assert.equal(copiesStopped(null, at(-25), now), true);
  assert.equal(copiesStopped(null, null, now), false, 'with no record of when it began, nothing is said');
  assert.equal(copiesStopped(null, at(48), now), false, 'nor when that is later than now');
});

test('seven daily copies dated later than now never push out the one just made', async (t) => {
  const { store, copies } = await setup(t);
  t.mock.method(console, 'info', () => {});
  const ahead: Copy[] = [];
  for (let d = 0; d < 7; d++) ahead.push(await make(store, copies, { now: days(30 + d) }));
  const now = await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(0) });
  assert.ok(now);
  const left = (await listCopies(copies)).map((c) => c.name);
  assert.ok(left.includes(now.name), 'the copy just made is kept');
  assert.equal(left.length, 7);
  assert.ok(!left.includes(ahead[0].name), 'a copy dated later goes first');
  // An hour on, it is the last one, so none is due, and nothing more goes.
  assert.equal(await dailyCopy(store, copies, { app: '0.10.0', pin, now: hours(1) }), null);
  assert.equal((await listCopies(copies)).length, 7);
});

test('the newest daily copy with nothing missing is kept past the 7', async (t) => {
  const { store, copies } = await setup(t);
  const whole = await make(store, copies, { now: days(0) });
  fs.rmSync(path.join(store, live(store, storeFiles).find((p) => p.startsWith('files/'))!));
  const missing: Copy[] = [];
  for (let d = 1; d <= 8; d++) missing.push(await make(store, copies, { now: days(d) }));
  assert.ok(missing.every((c) => c.note.missing?.length === 1));
  await keepNewest(copies, days(9).getTime());
  assert.deepEqual(
    (await listCopies(copies)).map((c) => c.name),
    [...missing.slice(1).reverse(), whole].map((c) => c.name),
    'the 7 newest, and the one with nothing missing',
  );
});

test('the copies folder can’t be in iCloud’s places, in the store, or around it', async (t) => {
  const { store } = await setup(t);
  // A home of the test's own, so nothing can be made in the real Documents.
  const home = tempDir(t, 'pets-home-');
  const places = [path.join(home, 'Documents', 'x'), path.join(store, 'copies'), path.dirname(path.dirname(store))];
  for (const copies of places) {
    const there = fs.existsSync(copies);
    await assert.rejects(make(store, copies, { home }), copies);
    assert.equal(fs.existsSync(copies), there, copies);
  }
  assert.ok(!fs.existsSync(path.join(home, 'Documents')));
});
