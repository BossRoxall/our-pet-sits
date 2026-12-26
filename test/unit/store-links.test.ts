// The store's Photos library links: what connect.ts and FromPhotos do with them, against the fake Photos library,
// run in-process as light.test.ts runs it, on rich(f) imported into a store.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { addFromPhotos, askAgain, decide, linkCounts, matchAll, suggest, undecide } from '../../src/main/connect.ts';
import type { LinkBook } from '../../src/main/data/backend.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { FromPhotos } from '../../src/main/from-photos.ts';
import type { Linked } from '../../src/main/links.ts';
import { Photos } from '../../src/main/photos.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { openReadOnly } from '../../src/main/store/db.ts';
import { importFolder } from '../../src/main/store/import.ts';
import type { Suggested } from '../../src/shared/types.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { R, rich } from './backends.ts';
import { F1, makeFamily } from './family.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const local = (clock: string) => new Date(clock).getTime() / 1000; // no Z: this Mac's time, as localName names it

interface Item {
  id: string;
  cloud: string;
  name: string;
  kind: 'photo' | 'video';
  taken: number;
  size?: [number, number];
  at?: [number, number];
  file: string;
  small?: string;
}
/** The ones rich(f) has, the cloudless shared photo, and five that F1 hasn't got yet. */
const ITEMS: Item[] = [
  { id: 'l1', cloud: 'cloud-1', name: 'CLOUD.JPG', kind: 'photo', taken: local('2030-02-05T09:00:00'), file: 'c1' },
  { id: 'l4', cloud: 'cloud-4', name: 'Café.JPG', kind: 'photo', taken: local('2030-02-04T12:00:00'), file: 'c4' },
  {
    id: 'll',
    cloud: 'cloud-light',
    name: 'LIGHT.JPG',
    kind: 'photo',
    taken: Date.parse('2030-02-04T08:00:00Z') / 1000,
    size: [800, 600],
    file: 'cl',
  },
  ...[1, 2, 3, 4, 5].map(
    (n): Item => ({
      id: `n${n}`,
      cloud: `new-${n}`,
      name: `IMG_100${n}.JPG`,
      kind: 'photo',
      taken: local(`2030-02-03T12:0${n}:00`),
      size: [4000 + n, 3000],
      at: [52.312345, -0.623456],
      file: `new-${n}`,
      small: `small-${n}`,
    }),
  ),
];

async function store(t: TestContext) {
  const f = makeFamily(t);
  await rich(f);
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  await importFolder(f.root, dir, { ready: true });
  const bin = tempDir(t, 'pets-trash-');
  let trashed = 0;
  const trash = async (file: string) => fs.renameSync(file, path.join(bin, `${++trashed} ${path.basename(file)}`));
  const open = new Set<StoreBackend>();
  const opened = (withTrash = true) => {
    const b = new StoreBackend(dir, { thumb: async () => null, ...(withTrash && { trash }) });
    open.add(b);
    return b;
  };
  stopAtEnd(t, () => {
    for (const b of open) b.close();
  });
  const s = {
    f,
    dir,
    bin,
    b: opened(),
    /** Closes the store and opens it again, as quitting and starting the app does. */
    restart(withTrash = true) {
      s.b.close();
      open.delete(s.b);
      s.b = opened(withTrash);
      return s.b;
    },
    /** Every photo row, as the database has it. */
    rows() {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        return db.all<Record<string, unknown>>('SELECT * FROM photos ORDER BY id');
      } finally {
        db.close();
      }
    },
  };

  const lib = tempDir(t, 'pets-library-');
  for (const i of ITEMS) {
    fs.writeFileSync(path.join(lib, i.file), `the whole of ${i.file}`);
    if (i.small) fs.writeFileSync(path.join(lib, i.small), `a small ${i.file}`);
  }
  const set = (more: object = {}) =>
    fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items: ITEMS, ...more }));
  set();
  const asked = (): { do: string; cloud?: string[]; id?: string }[] => {
    const file = path.join(lib, 'asked.txt');
    return fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : [];
  };
  const caches: string[] = [];
  /** A FromPhotos with a cache of its own, as after a restart. */
  const from = () => {
    const cache = path.join(tempDir(t, 'pets-cache-'), 'photos');
    caches.push(cache);
    const p = new FromPhotos([process.execPath, FAKE, lib], cache);
    stopAtEnd(t, () => p.photos!.stop());
    return p;
  };
  const emptyCaches = () => {
    for (const c of caches) fs.rmSync(c, { recursive: true, force: true });
  };
  return { s, lib, set, asked, from, emptyCaches };
}

const text = (file: string | null) => (file ? fs.readFileSync(file, 'utf8') : null);
/** A book's links with NFC names, in name order, so the folder's and the store's can be compared. */
const plain = (links: Map<string, Linked>) =>
  [...links].map(([n, l]): [string, Linked] => [n.normalize('NFC'), l]).sort(([a], [b]) => (a < b ? -1 : 1));
const nfc = (names: Iterable<string>) => [...new Set([...names].map((n) => n.normalize('NFC')))].sort();
/** Waits for everything queued so far: a queued call runs only after all of them. */
const settled = (book: LinkBook) => book.forgetLocal!('nothing');
const suggestion = (i: Item, name: string): Suggested => ({
  id: i.id,
  cloud: i.cloud,
  name,
  kind: i.kind,
  ...(i.size && { size: i.size }),
  ...(i.at && { at: i.at }),
  near: null,
});
const newOnes = ITEMS.filter((i) => i.cloud.startsWith('new-'));

test('the store’s links and counts are the folder’s', async (t) => {
  const { s, lib } = await store(t);
  const folder = new FolderBackend(s.f.library).links;
  const book = s.b.links;
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());

  // Every entry in the store has a key, so every one is there, with or without a folder in the old one.
  const keys = await book.folders();
  assert.deepEqual(
    keys,
    (await s.b.load())!.entries.map((e) => e.folder),
  );
  for (const f of await folder.folders()) assert.ok(keys.includes(f), f);
  // The folder joins a Live Photo's clip to its picture; the store names it as the row it is.
  assert.deepEqual(nfc(await book.names(F1)), nfc([...(await folder.names(F1)), R.liveClip]));
  assert.deepEqual(plain(await book.links(F1)), plain(await folder.links(F1)));
  assert.deepEqual(await linkCounts(book), await linkCounts(folder));
  assert.deepEqual(await linkCounts(book), { all: 4, found: 2, none: 1 });

  const there = await matchAll(folder, photos);
  assert.deepEqual(await matchAll(book, photos), there);
  assert.equal(there.found, 1, 'the cloudless shared photo is found');
  assert.deepEqual(await linkCounts(book), await linkCounts(folder));
  assert.deepEqual(await linkCounts(book), { all: 4, found: 3, none: 1 });
  assert.deepEqual(plain(await book.links(F1)), plain(await folder.links(F1)));
  assert.deepEqual((await book.links(F1)).get(R.light), { cloud: 'cloud-light', size: [800, 600] });
  // Nothing more to find, in either.
  assert.deepEqual(await matchAll(book, photos), await matchAll(folder, photos));
});

test('decide, undecide and ask again change only what they say', async (t) => {
  const { s } = await store(t);
  const folder = new FolderBackend(s.f.library).links;
  const book = s.b.links;
  const same = async () => assert.deepEqual(plain(await book.links(F1)), plain(await folder.links(F1)));
  /** What each step changed, by photo name and column. */
  const changes = async (step: (b: LinkBook) => Promise<unknown>) => {
    const before = s.rows();
    assert.deepEqual(await step(book), await step(folder));
    await same();
    const after = s.rows();
    assert.equal(after.length, before.length);
    return after.flatMap((r, n) =>
      Object.keys(r)
        .filter((k) => r[k] !== before[n][k])
        .map((k) => `${r.name} ${k}: ${before[n][k]} -> ${r[k]}`),
    );
  };

  assert.deepEqual(await changes(askAgain), [`${R.none} is_none: 1 -> 0`]);
  assert.deepEqual(await changes(askAgain), []);
  assert.deepEqual(await changes((b) => decide(b, F1, R.none, 'cloud-x')), [`${R.none} cloud: null -> cloud-x`]);
  assert.deepEqual(await changes((b) => decide(b, F1, R.light, null)), [`${R.light} is_none: 0 -> 1`]);
  assert.deepEqual(await changes((b) => undecide(b, F1, R.light)), [`${R.light} is_none: 1 -> 0`]);
  // Taking back a cloud id keeps a small picture that came with the folder: it may be all there is of the photo.
  const small = await book.smallFile(F1, R.cloud);
  assert.deepEqual(await changes((b) => undecide(b, F1, R.cloud)), [`${R.cloud} cloud: cloud-1 -> null`]);
  assert.deepEqual((await book.links(F1)).get(R.cloud), { size: [4032, 3024], at: [52.31, -0.62] });
  assert.equal(await book.smallFile(F1, R.cloud), small);
  assert.ok(fs.readFileSync(small!).equals(fs.readFileSync(path.join(FIXTURES, 'picture-3.jpg'))));
  // It is kept through a relink too.
  assert.deepEqual(await changes((b) => decide(b, F1, R.cloud, 'cloud-y')), [`${R.cloud} cloud: null -> cloud-y`]);
  assert.equal(await book.smallFile(F1, R.cloud), small);
  assert.deepEqual(fs.readdirSync(s.bin), [], 'nothing went to the Trash');
  await assert.rejects(decide(book, F1, 'not here.jpg', null), /isn’t in this entry/);
  // Captions and everything else stay as they were.
  const cloud = (await s.b.load())!.entries.find((e) => e.folder === F1)!.media.find((m) => m.name === R.cloud)!;
  assert.deepEqual([cloud.caption, cloud.tags, cloud.from], ['From Photos', ['beach'], 'Photos']);
});

test('photos added from suggestions become links with no file, and never take a name a file has', async (t) => {
  const { s } = await store(t);
  const book = s.b.links;
  const [a, b2, c] = newOnes;
  const added = await addFromPhotos(book, F1, [
    suggestion(a, R.one),
    suggestion(b2, R.cafe.normalize('NFD')),
    suggestion(c, '2030-02-03 12.03.00 IMG_1003.JPG'),
  ]);
  assert.deepEqual(
    added.map((n) => n.normalize('NFC')),
    [
      '2030-02-02 10.00.00 ONE (2).jpg',
      `2030-02-04 12.00.00 Caf${String.fromCodePoint(0xe9)} (2).jpg`,
      '2030-02-03 12.03.00 IMG_1003.JPG',
    ],
  );
  const links = await book.links(F1);
  assert.deepEqual(links.get(added[0]), { cloud: 'new-1', size: [4001, 3000], at: [52.31, -0.62] });
  assert.equal(links.get(R.one), undefined, 'the file is still only a file');
  assert.deepEqual(links.get(R.cafe), { cloud: 'cloud-4', size: [640, 480] });
  const media = (await s.b.load())!.entries.find((e) => e.folder === F1)!.media;
  for (const name of added) {
    assert.equal(media.find((m) => m.name === name.normalize('NFC'))?.from, 'Photos');
    await assert.rejects(s.b.mediaFile(F1, 'All images', name), /Unknown photo/);
  }
  assert.equal(media.find((m) => m.name === R.one)?.from, 'All images');
  assert.ok(
    fs
      .readFileSync((await s.b.mediaFile(F1, 'All images', R.one))!)
      .equals(fs.readFileSync(path.join(FIXTURES, 'picture-1.jpg'))),
  );
  const names = await book.names(F1);
  for (const n of [...added, R.one, R.cafe]) assert.ok(names.has(n.normalize('NFC')), n);
  await assert.rejects(addFromPhotos(book, 'No such entry', [suggestion(a, 'x.jpg')]), /could not be found/);
});

test('a small picture in the store is used without asking Photos', async (t) => {
  const { s, asked, from } = await store(t);
  const p = from();
  const file = await p.small(s.b.links, F1, R.cloud, 560);
  assert.ok(file.startsWith(path.join(s.dir, 'small')));
  assert.ok(fs.readFileSync(file).equals(fs.readFileSync(path.join(FIXTURES, 'picture-3.jpg'))));
  assert.deepEqual(
    asked().filter((q) => q.do === 'small'),
    [],
  );
});

test('newly linked photos get small pictures without being shown', async (t) => {
  const { s, set, asked, from, emptyCaches } = await store(t);
  const book = s.b.links;
  const p = from();
  const entry = (await s.b.load())!.entries.find((e) => e.folder === F1)!;
  const offered = await suggest(book, (await s.b.load())!.entries, p.photos!, {
    folder: F1,
    start: entry.start,
    end: entry.end,
    at: entry.at,
  });
  const added = await addFromPhotos(
    book,
    F1,
    offered.filter((o) => o.cloud.startsWith('new-')),
  );
  assert.equal(added.length, 5);
  assert.deepEqual(
    (await book.missingSmalls!()).map((m) => [m.folder, m.cloud]),
    newOnes.map((i) => [F1, i.cloud]),
  );

  await p.fillSmalls(book);
  assert.equal(asked().filter((q) => q.do === 'small').length, 5);
  assert.equal(asked().filter((q) => q.do === 'here').length, 1, 'one for all five');
  assert.deepEqual(await book.missingSmalls!(), []);
  await p.fillSmalls(book);
  assert.equal(asked().filter((q) => q.do === 'small').length, 5, 'nothing is fetched twice');

  // Nothing left in the cache, and nothing to be had from Photos.
  emptyCaches();
  set({ may: 'no', offline: true });
  const before = asked().length;
  s.restart();
  const later = from();
  for (const [n, name] of added.entries())
    assert.equal(text(await later.small(s.b.links, F1, name, 560)), `a small new-${n + 1}`);
  assert.deepEqual(asked().slice(before), []);
});

test('a suggestion’s size and place survive decide and undecide', async (t) => {
  const { s } = await store(t);
  const [name] = await addFromPhotos(s.b.links, F1, [suggestion(newOnes[0], '2030-02-03 12.01.00 IMG_1001.JPG')]);
  const book = s.restart().links;
  await decide(book, F1, name, 'new-2');
  assert.deepEqual((await book.links(F1)).get(name), { cloud: 'new-2', size: [4001, 3000], at: [52.31, -0.62] });
  await undecide(book, F1, name);
  assert.deepEqual((await s.restart().links.links(F1)).get(name), { size: [4001, 3000], at: [52.31, -0.62] });
});

test('a relinked photo’s old small picture is not shown, even if its fetch finishes late', async (t) => {
  const { s, from } = await store(t);
  const book = s.b.links;
  const p = from();
  const [kept, late] = await addFromPhotos(book, F1, [
    suggestion(newOnes[0], '2030-02-03 12.01.00 IMG_1001.JPG'),
    suggestion(newOnes[2], '2030-02-03 12.03.00 IMG_1003.JPG'),
  ]);

  // One whose small picture was kept: relinking it lets that go, to the Trash.
  assert.equal(text(await p.small(book, F1, kept, 560)), 'a small new-1');
  await settled(book);
  assert.equal(text(await book.smallFile(F1, kept)), 'a small new-1');
  await decide(book, F1, kept, 'new-2');
  assert.equal(await book.smallFile(F1, kept), null);
  assert.deepEqual(
    fs.readdirSync(s.bin).map((n) => text(path.join(s.bin, n))),
    ['a small new-1'],
  );
  assert.equal(text(await p.small(book, F1, kept, 560)), 'a small new-2');
  await settled(book);
  assert.equal(text(await book.smallFile(F1, kept)), 'a small new-2');

  // One whose fetch finishes after it was relinked.
  const photos = p.photos!;
  const real = photos.small.bind(photos);
  let reached!: () => void;
  let release!: () => void;
  const there = new Promise<void>((r) => {
    reached = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  photos.small = async (...args) => {
    await real(...args);
    reached();
    await held;
  };
  const first = p.small(book, F1, late, 560);
  await there;
  await decide(book, F1, late, 'new-4');
  release();
  await first;
  photos.small = real;
  await settled(book);
  assert.equal(await book.smallFile(F1, late), null, 'the late one for new-3 was refused');
  assert.equal(text(await p.small(book, F1, late, 560)), 'a small new-4');
  await settled(book);
  assert.equal(text(await book.smallFile(F1, late)), 'a small new-4');
  assert.deepEqual(await book.missingSmalls!(), []);
});

test('a small picture fetched from Photos is let go when its photo is undecided', async (t) => {
  const { s, from } = await store(t);
  const book = s.b.links;
  const p = from();
  const [name] = await addFromPhotos(book, F1, [suggestion(newOnes[0], '2030-02-03 12.01.00 IMG_1001.JPG')]);
  assert.equal(text(await p.small(book, F1, name, 560)), 'a small new-1');
  await settled(book);
  const kept = await book.smallFile(F1, name);
  assert.equal(text(kept), 'a small new-1');
  assert.equal(s.rows().find((r) => r.name === name)!.small_for, 'new-1');

  await undecide(book, F1, name);
  assert.equal(await book.smallFile(F1, name), null);
  const row = s.rows().find((r) => r.name === name)!;
  assert.deepEqual([row.cloud, row.small, row.small_for], [null, null, null]);
  assert.ok(!fs.existsSync(kept!));
  assert.deepEqual(
    fs.readdirSync(s.bin).map((n) => text(path.join(s.bin, n))),
    ['a small new-1'],
  );
});

test('keeping a small picture never writes over a file that is there', async (t) => {
  const { s, from } = await store(t);
  // No Trash: a small picture let go of stays in the store, unreferenced.
  const book = s.restart(false).links;
  const p = from();
  const [name] = await addFromPhotos(book, F1, [suggestion(newOnes[0], '2030-02-03 12.01.00 IMG_1001.JPG')]);
  const id = s.rows().find((r) => r.name === name)!.id;
  // One where a small picture of this photo would once have gone.
  const old = path.join(s.dir, 'small', `${id}.jpg`);
  fs.writeFileSync(old, 'left behind');

  await p.small(book, F1, name, 560);
  await settled(book);
  const first = (await book.smallFile(F1, name))!;
  assert.equal(text(first), 'a small new-1');
  assert.notEqual(first, old);
  await decide(book, F1, name, 'new-2');
  assert.equal(await book.smallFile(F1, name), null);
  await p.small(book, F1, name, 560);
  await settled(book);
  const second = (await book.smallFile(F1, name))!;
  assert.equal(text(second), 'a small new-2');
  assert.ok(![old, first].includes(second));
  // Both earlier files are as they were.
  assert.equal(text(old), 'left behind');
  assert.equal(text(first), 'a small new-1');
});

test('this Mac’s ids are remembered, and a relinked photo never shows the old one', async (t) => {
  const { s, asked, from } = await store(t);
  const heres = () => asked().filter((q) => q.do === 'here').length;
  assert.equal(text(await from().original(s.b.links, F1, R.cloud)), 'the whole of c1');
  assert.equal(heres(), 1);
  assert.equal((await s.b.links.localIds!(F1)).get('cloud-1'), 'l1');

  const again = from();
  assert.equal(text(await again.original(s.b.links, F1, R.cloud)), 'the whole of c1');
  assert.equal(heres(), 1, 'a second FromPhotos asks nothing');

  await decide(s.b.links, F1, R.cloud, 'new-2');
  assert.equal((await s.b.links.localIds!(F1)).get('cloud-1'), undefined);
  assert.equal(text(await again.original(s.b.links, F1, R.cloud)), 'the whole of new-2');
  assert.equal((await s.b.links.localIds!(F1)).get('new-2'), 'n2');

  const n = heres();
  s.restart();
  assert.equal(text(await from().original(s.b.links, F1, R.cloud)), 'the whole of new-2');
  assert.equal(heres(), n);
});

test('an id that stopped working is asked for again', async (t) => {
  const { s, set, asked, from } = await store(t);
  const heres = () => asked().filter((q) => q.do === 'here');
  await from().original(s.b.links, F1, R.cloud);
  // Photos on this Mac gave it another id: after a restore, say.
  set({ items: ITEMS.map((i) => (i.cloud === 'cloud-1' ? { ...i, id: 'l1-again' } : i)) });
  const n = heres().length;
  assert.equal(text(await from().original(s.b.links, F1, R.cloud)), 'the whole of c1');
  assert.deepEqual(
    heres()
      .slice(n)
      .map((q) => q.cloud),
    [['cloud-1']],
  );
  assert.equal((await s.b.links.localIds!(F1)).get('cloud-1'), 'l1-again');

  // Gone altogether: it is asked once more, then given up, and nothing wrong is kept.
  set({ items: ITEMS.filter((i) => i.cloud !== 'cloud-1') });
  await assert.rejects(from().original(s.b.links, F1, R.cloud), { why: 'gone' });
  assert.equal(heres().length, n + 2);
  assert.equal((await s.b.links.localIds!(F1)).get('cloud-1'), undefined);
});

test('a share never takes the original of the photo it was relinked from, even one still coming', async (t) => {
  const { s, from } = await store(t);
  const book = s.b.links;
  const p = from();
  const photos = p.photos!;
  const real = photos.original.bind(photos);
  let reached!: () => void;
  let release!: () => void;
  const there = new Promise<void>((r) => {
    reached = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  photos.original = async (...args) => {
    await real(...args);
    reached();
    await held;
  };
  // Opened in the viewer: its original is on its way from Photos.
  const viewing = p.original(book, F1, R.cloud);
  await there;
  photos.original = real;
  // Meanwhile it is put to another photo, and shared.
  await decide(book, F1, R.cloud, 'new-2');
  const sharing = s.b.setSelected(F1, R.cloud, true, () => p.originalOf(book, F1, R.cloud));
  release();
  assert.equal(text(await viewing), 'the whole of c1');
  await sharing;
  const row = s.rows().find((r) => r.name === R.cloud)!;
  assert.equal(row.cloud, 'new-2');
  assert.equal(text(path.join(s.dir, row.copy as string)), 'the whole of new-2');
});

test('two adds at once under one name both keep their photo, under names of their own', async (t) => {
  const { s } = await store(t);
  const name = '2030-02-03 12.09.00 SAME.JPG';
  for (const book of [s.b.links, new FolderBackend(s.f.library).links]) {
    const [[a], [b]] = await Promise.all([
      addFromPhotos(book, F1, [suggestion(newOnes[0], name)]),
      addFromPhotos(book, F1, [suggestion(newOnes[1], name)]),
    ]);
    assert.notEqual(a, b, 'two names');
    const links = await book.links(F1);
    assert.equal(links.get(a)?.cloud, 'new-1');
    assert.equal(links.get(b)?.cloud, 'new-2');
  }
});
