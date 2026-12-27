// What a check of the Photos links leaves in the store: the misses it counts, the relinks it makes, and the marks
// that load() works out from them. On rich(f) imported into a store; the check itself is check-links.ts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { decide, linkCounts } from '../../src/main/connect.ts';
import type { Loaded, Relink } from '../../src/main/data/backend.ts';
import { oneAtATime } from '../../src/main/safely.ts';
import { type Db, openReadOnly } from '../../src/main/store/db.ts';
import { MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { MARK_AFTER } from '../../src/main/store/misses.ts';
import { readStore } from '../../src/main/store/read.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { inStore, R, rich } from './backends.ts';
import { F1, F2 } from './family.ts';
import { upgradeCheck } from './upgrade.ts';

const T = Date.parse('2031-01-01T09:00:00Z');
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');

interface Check {
  found: string[];
  missed: string[];
  relinks: Relink[];
  launch: string;
  record: boolean;
}

async function store(t: TestContext) {
  const { b } = await inStore(t, rich);
  const book = b.links;
  const db = openReadOnly(path.join(b.dir, 'pets.db'));
  stopAtEnd(t, () => db.close());
  const check = (c: Partial<Check> & { launch: string }, now: number, signal?: AbortSignal) =>
    book.recordCheck!({ found: [], missed: [], relinks: [], record: true, ...c }, now, signal);
  const itemIn = (loaded: Loaded | null, folder: string, name: string) =>
    loaded!.entries.find((e) => e.folder === folder)!.media.find((m) => m.name === name);
  const item = async (name: string, folder = F1) => itemIn(await b.load(), folder, name);
  const misses = () =>
    db.all<Record<string, unknown>>('SELECT * FROM link_misses ORDER BY photo_id').map((r) => ({ ...r }));
  const idOf = (name: string, folder = F1) =>
    db.get<{ id: number }>('SELECT p.id FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?', [
      folder,
      name,
    ])!.id;
  const cloudOf = async (name: string, folder = F1) => (await book.links(folder)).get(name)?.cloud;
  /** cloud-1's photo, missed on two launches a day apart. */
  const mark = async () => {
    assert.equal(await check({ missed: ['cloud-1'], launch: 'a' }, T), false);
    assert.equal(await check({ missed: ['cloud-1'], launch: 'b' }, T + MARK_AFTER), true);
    assert.equal((await item(R.cloud))?.notFound, 'missed');
  };
  return { b, book, db, check, item, itemIn, misses, idOf, cloudOf, mark };
}

test('a photo missed once is not marked', async (t) => {
  const { check, item, misses, idOf } = await store(t);
  assert.equal(await check({ missed: ['cloud-1'], launch: 'a' }, T), false);
  assert.equal((await item(R.cloud))?.from, 'Photos');
  assert.equal((await item(R.cloud))?.notFound, undefined);
  assert.deepEqual(misses(), [
    { photo_id: idOf(R.cloud), cloud: 'cloud-1', since: T, since_launch: 'a', last: T, last_launch: 'a' },
  ]);
});

test('a photo missed on two launches a day apart is marked', async (t) => {
  const { mark, book, misses, idOf } = await store(t);
  await mark();
  assert.deepEqual(misses(), [
    {
      photo_id: idOf(R.cloud),
      cloud: 'cloud-1',
      since: T,
      since_launch: 'a',
      last: T + MARK_AFTER,
      last_launch: 'b',
    },
  ]);
  assert.deepEqual(await book.markedPhotos!(), new Set([`${F1}\n${R.cloud}`]));
});

test('two checks in one launch never mark it', async (t) => {
  const { check, item, book } = await store(t);
  assert.equal(await check({ missed: ['cloud-1'], launch: 'a' }, T), false);
  assert.equal(await check({ missed: ['cloud-1'], launch: 'a' }, T + 2 * MARK_AFTER), false);
  assert.equal((await item(R.cloud))?.notFound, undefined);
  assert.deepEqual(await book.markedPhotos!(), new Set());
});

test('two launches less than a day apart don’t mark it', async (t) => {
  const { check, item } = await store(t);
  assert.equal(await check({ missed: ['cloud-1'], launch: 'a' }, T), false);
  assert.equal(await check({ missed: ['cloud-1'], launch: 'b' }, T + MARK_AFTER - 1), false);
  assert.equal((await item(R.cloud))?.notFound, undefined);
});

test('finding it again clears the mark', async (t) => {
  const { mark, check, item, misses } = await store(t);
  await mark();
  assert.equal(await check({ found: ['cloud-1'], launch: 'c' }, T + 2 * MARK_AFTER), true);
  assert.equal((await item(R.cloud))?.notFound, undefined);
  assert.deepEqual(misses(), []);
});

test('a check that doesn’t record keeps misses as they are but still clears found ones', async (t) => {
  const { check, misses, idOf } = await store(t);
  await check({ missed: ['cloud-1', 'cloud-4'], launch: 'a' }, T);
  assert.deepEqual(
    misses().map((m) => m.photo_id),
    [idOf(R.cloud), idOf(R.cafe)].sort((a, b) => a - b),
  );
  // cloud-1 misses again and cloud-4 is found, but nothing is counted.
  assert.equal(
    await check({ found: ['cloud-4'], missed: ['cloud-1'], launch: 'b', record: false }, T + MARK_AFTER),
    false,
  );
  assert.deepEqual(misses(), [
    { photo_id: idOf(R.cloud), cloud: 'cloud-1', since: T, since_launch: 'a', last: T, last_launch: 'a' },
  ]);
  // A miss not seen before gains no row either.
  await check({ missed: ['cloud-1', 'cloud-4'], launch: 'c', record: false }, T + 2 * MARK_AFTER);
  assert.deepEqual(
    misses().map((m) => m.photo_id),
    [idOf(R.cloud)],
  );
});

test('a relink goes through only if the photo still has the cloud id that missed', async (t) => {
  const { book, check, cloudOf } = await store(t);
  // Connect to Photos links it to another while the check is looking.
  await book.put(new Map([[F1, new Map([[R.cloud, { cloud: 'cloud-B' }]])]]));
  const small = await book.smallFile(F1, R.cloud);
  assert.ok(small && fs.existsSync(small));
  assert.equal(
    await check({ relinks: [{ folder: F1, name: R.cloud, from: 'cloud-1', to: 'cloud-C' }], launch: 'a' }, T),
    false,
  );
  assert.equal(await cloudOf(R.cloud), 'cloud-B');
  assert.equal(await book.smallFile(F1, R.cloud), small);
  assert.ok(fs.existsSync(small));

  // One that still has it is relinked, and keeps its size and place.
  await book.put(new Map([[F1, new Map([[R.cloud, { cloud: 'cloud-1' }]])]]));
  await check({ relinks: [{ folder: F1, name: R.cloud, from: 'cloud-1', to: 'cloud-C' }], launch: 'a' }, T);
  assert.deepEqual((await book.links(F1)).get(R.cloud), { cloud: 'cloud-C', size: [4032, 3024], at: [52.31, -0.62] });
  assert.equal(await book.smallFile(F1, R.cloud), small, 'a small picture made here is the photo itself');
});

test('a relink isn’t made after someone said none of these, or onto a cloud id the sit has now', async (t) => {
  const { book, check, cloudOf } = await store(t);
  const relink = (to: string): Relink => ({ folder: F1, name: R.cloud, from: 'cloud-1', to });
  await decide(book, F1, R.cloud, null);
  await check({ relinks: [relink('cloud-C')], launch: 'a' }, T);
  assert.deepEqual((await book.links(F1)).get(R.cloud)?.cloud, 'cloud-1');
  assert.equal((await book.links(F1)).get(R.cloud)?.none, true);

  // Another of the sit's photos has been linked to it since the check looked.
  await book.put(new Map([[F1, new Map([[R.cloud, { none: undefined }]])]]));
  const [other] = await book.add(F1, [['2030-02-03 10.00.00 IMG_0300.JPG', { cloud: 'cloud-Z' }]]);
  await check({ relinks: [relink('cloud-Z')], launch: 'a' }, T);
  assert.equal(await cloudOf(R.cloud), 'cloud-1');
  assert.equal(await cloudOf(other), 'cloud-Z');
});

test('a check stopped while waiting its turn writes nothing', async (t) => {
  const { book, check, misses, mark } = await store(t);
  await mark();
  const before = { misses: misses(), links: await book.links(F1) };
  let release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  const holding = oneAtATime(() => held)();
  const stop = new AbortController();
  const stopped = check(
    {
      found: ['cloud-1'],
      missed: ['cloud-4'],
      relinks: [{ folder: F1, name: R.cloud, from: 'cloud-1', to: 'cloud-C' }],
      launch: 'c',
    },
    T + 2 * MARK_AFTER,
    stop.signal,
  );
  stop.abort();
  release();
  await holding;
  await assert.rejects(stopped);
  assert.deepEqual(misses(), before.misses);
  assert.deepEqual(await book.links(F1), before.links);
});

test('Connect to Photos counts a marked photo as not found', async (t) => {
  const { book, mark } = await store(t);
  const was = await linkCounts(book);
  await mark();
  assert.deepEqual(await linkCounts(book), { ...was, found: was.found - 1 });
});

test('a relinked photo loses its misses and its mark, and that counts as a change', async (t) => {
  const { mark, check, item, misses, cloudOf } = await store(t);
  await mark();
  assert.equal(
    await check(
      { relinks: [{ folder: F1, name: R.cloud, from: 'cloud-1', to: 'cloud-C' }], launch: 'c' },
      T + 2 * MARK_AFTER,
    ),
    true,
  );
  assert.equal(await cloudOf(R.cloud), 'cloud-C');
  assert.equal((await item(R.cloud))?.notFound, undefined);
  assert.deepEqual(misses(), []);
});

test('photos sharing a cloud id are counted one by one', async (t) => {
  const { book, check, misses, idOf, cloudOf } = await store(t);
  const [there] = await book.add(F2, [['2030-03-02 10.00.00 IMG_0400.JPG', { cloud: 'cloud-1' }]]);
  await check(
    {
      missed: ['cloud-1'],
      relinks: [{ folder: F1, name: R.cloud, from: 'cloud-1', to: 'cloud-C' }],
      launch: 'a',
    },
    T,
  );
  assert.equal(await cloudOf(R.cloud), 'cloud-C');
  assert.equal(await cloudOf(there, F2), 'cloud-1');
  assert.deepEqual(
    misses().map((m) => [m.photo_id, m.cloud]),
    [[idOf(there, F2), 'cloud-1']],
  );
});

test('a photo relinked by Connect to Photos loses its misses', async (t) => {
  const { book, mark, item, misses } = await store(t);
  await mark();
  await book.put(new Map([[F1, new Map([[R.cloud, { cloud: 'cloud-x' }]])]]));
  assert.equal((await item(R.cloud))?.notFound, undefined);
  assert.deepEqual(misses(), []);
});

test('a photo never found in Photos says so', async (t) => {
  const { book, item } = await store(t);
  const [name] = await book.add(F1, [['2030-02-03 10.00.00 IMG_0200.JPG', {}]]);
  assert.equal((await item(name))?.from, 'Photos');
  assert.equal((await item(name))?.notFound, 'never');
  // One with a file to show is shown from it, and isn't marked.
  assert.equal((await item(R.light))?.from, 'Selected images');
  assert.equal((await item(R.light))?.notFound, undefined);
});

test('a shared or taken-out photo is never marked', async (t) => {
  const { b, book, check, item, misses } = await store(t);
  const [out] = await book.add(F1, [['2030-02-03 10.00.00 IMG_0500.JPG', { cloud: 'cloud-T' }]]);
  const full = path.join(tempDir(t, 'pets-full-'), 'full.jpg');
  fs.copyFileSync(path.join(FIXTURES, 'picture-1.jpg'), full);
  assert.equal(
    await b.setSelected(F1, R.cloud, true, async () => ({ file: full, cloud: 'cloud-1' })),
    'Selected images',
  );
  const bin = tempDir(t, 'pets-trash-');
  const r = await b.trashPhotos(F1, [out], async (file) => fs.renameSync(file, path.join(bin, path.basename(file))));
  assert.deepEqual(r.done, [out]);

  await check({ missed: ['cloud-1', 'cloud-T'], launch: 'a' }, T);
  await check({ missed: ['cloud-1', 'cloud-T'], launch: 'b' }, T + MARK_AFTER);
  const shared = await item(R.cloud);
  assert.equal(shared?.from, 'Selected images');
  assert.equal(shared?.notFound, undefined);
  assert.equal(await item(out), undefined);
  assert.deepEqual(
    misses().map((m) => m.cloud),
    ['cloud-1'],
  );
});

test('the move’s reading has no marks', async (t) => {
  const { b, book, db, mark, itemIn } = await store(t);
  await mark();
  const [never] = await book.add(F1, [['2030-02-03 10.00.00 IMG_0200.JPG', {}]]);
  const loaded = await b.load();
  assert.equal(itemIn(loaded, F1, R.cloud)?.notFound, 'missed');
  assert.equal(itemIn(loaded, F1, never)?.notFound, 'never');
  const read = readStore(db);
  assert.equal(itemIn(read, F1, R.cloud)?.from, 'Photos');
  assert.ok(read.entries.every((e) => e.media.every((m) => !('notFound' in m))));
});

test('0003 keeps every row', () => {
  const dump = (db: Db) => db.all<object>('SELECT * FROM photos ORDER BY id').map((r) => ({ ...r }));
  let before: ReturnType<typeof dump>;
  upgradeCheck(
    MIGRATIONS.slice(0, 2),
    MIGRATIONS.slice(0, 3),
    (db) => {
      db.run(
        "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
      );
      db.run(
        `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, local, local_for, width, height, lat, lng, small,
           small_for, is_none) VALUES(1, 1, 'p.jpg', 'photo', 1, 'c', 'l', 'c', 4, 3, 1.5, -2.5, 'small/1.jpg', 'c', 0)`,
      );
      db.run("INSERT INTO photos(id, sit_id, name, kind, linked, is_none) VALUES(2, 1, 'q.mov', 'video', 1, 1)");
      db.run("INSERT INTO photos(id, sit_id, name, kind, own) VALUES(3, 1, 'r.jpg', 'photo', 'files/3.jpg')");
      before = dump(db);
    },
    (db) => {
      assert.equal(before.length, 3);
      assert.deepEqual(dump(db), before);
      assert.deepEqual(db.all('SELECT * FROM link_misses'), []);
    },
  );
});
