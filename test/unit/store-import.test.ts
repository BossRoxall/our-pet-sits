// Filling a store from the family's folder, and reading it back. The import must never lose or alter anything.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as D from '../../src/main/details.ts';
import * as L from '../../src/main/library.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { type Db, openDb, openReadOnly } from '../../src/main/store/db.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { LATEST, MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { checkPlace, openStore, storeState } from '../../src/main/store/paths.ts';
import { readStore } from '../../src/main/store/read.ts';
import { folderName } from '../../src/shared/names.ts';
import { outgoing } from '../../src/shared/sharing.ts';
import type { OwnedEntry } from '../../src/shared/types.ts';
import { newId } from '../../src/shared/who.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { both, R, rich } from './backends.ts';
import { F1, makeFamily } from './family.ts';

const where = (t: test.TestContext) => path.join(tempDir(t, 'pets-store-'), 'store');
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const reading = (t: test.TestContext, dir: string) => {
  const db = openReadOnly(path.join(dir, 'pets.db'));
  stopAtEnd(t, () => db.close());
  return db;
};
const keyOf = (db: Db, id: number) => db.get<{ key: string }>('SELECT key FROM sits WHERE id = ?', [id])!.key;
const photoRows = (db: Db, key: string) =>
  new Map(
    db
      .all<{ name: string; own: string | null; copy: string | null; small: string | null; [k: string]: unknown }>(
        'SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ?',
        [key],
      )
      .map((r) => [r.name, r]),
  );

test('a store read back gives what the folder gives', async (t) => {
  const f = makeFamily(t);
  await rich(f);
  const dir = where(t);
  assert.deepEqual(await importFolder(f.root, dir, { ready: true }), { sits: 4, photos: 13, files: 12 });
  const b = new StoreBackend(dir, { thumb: async () => null });
  stopAtEnd(t, () => b.close());
  const got = (await b.load())!;
  const want = (await L.readLibrary(f.root))!;
  const db = reading(t, dir);

  // The family is what it should be, so that the comparison means something.
  assert.deepEqual(want.problems, []);
  const first = want.entries.find((e) => e.folder === F1)!;
  const m = (name: string) => first.media.find((x) => x.name === name);
  assert.equal(m(R.live)?.clip, R.liveClip);
  assert.deepEqual(m(R.live)?.pets, ['pet-b']);
  assert.equal(m(R.light)?.from, 'Selected images');
  assert.equal(m(R.cloud)?.from, 'Photos');
  assert.equal(m(R.copy)?.from, 'All images');
  assert.equal(m(R.gone), undefined);
  assert.equal(m(R.heic)?.caption, 'Renamed outside');
  assert.deepEqual(m(R.two)?.tags, ['garden', 'Mud']);
  assert.deepEqual(m(R.two)?.cardFor, ['pet-b']);
  assert.equal(first.status, 'done');
  assert.equal(first.who[0].id, 'pet-b');
  assert.ok(want.entries.some((e) => !e.folder && e.who.length));

  assert.deepEqual(got.pets, want.pets);
  assert.deepEqual(got.problems, want.problems);
  assert.deepEqual(
    got.entries.map((e) => e.place),
    want.entries.map((e) => e.place),
  );
  const SAME = [
    'type',
    'start',
    'end',
    'place',
    'country',
    'pets',
    'petsRaw',
    'host',
    'arrived',
    'ours',
    'status',
    'statusOn',
    'at',
    'story',
    'media',
  ] as const satisfies (keyof OwnedEntry)[];
  const DIFFER = ['id', 'folder', 'who', 'row', 'storyHash'] as const satisfies (keyof OwnedEntry)[];
  for (const [i, w] of want.entries.entries()) {
    const g = got.entries[i];
    assert.deepEqual(Object.keys(g).sort(), Object.keys(w).sort(), w.id);
    assert.deepEqual(Object.keys(w).sort(), [...SAME, ...DIFFER].sort());
    for (const k of SAME) assert.deepEqual(g[k], w[k], `${w.id}: ${k}`);
    // The row: the store's own id and version, or null for a folder with no list line, as in the folder.
    assert.equal(g.row === null, w.row === null, `${w.id}: row`);
    if (g.row) assert.equal(g.row.raw, '1');
    // The hash: of the stored text, not of the file's bytes, so only whether there is a story is the same.
    assert.equal(g.storyHash === null, w.storyHash === null, `${w.id}: storyHash`);
    if (w.folder) {
      assert.equal(g.id, w.id);
      assert.equal(g.folder, w.folder);
      assert.deepEqual(g.who, w.who, `${w.id}: who`);
      if (g.row) assert.equal(keyOf(db, g.row.i), w.folder);
    } else {
      // A row with no folder gets a key from its name, and its new pets' ids are built from that key.
      const key = folderName(w);
      assert.equal(g.id, key);
      assert.equal(g.folder, key);
      assert.equal(keyOf(db, g.row!.i), key);
      assert.deepEqual(
        g.who.map(({ id: _id, ...h }) => h),
        w.who.map(({ id: _id, ...h }) => h),
      );
      for (const [n, h] of g.who.entries()) assert.equal(h.id, newId(key, h, n));
    }
  }
});

test('every link is kept, with or without a file', async (t) => {
  const f = makeFamily(t);
  await rich(f);
  const dir = where(t);
  await importFolder(f.root, dir);
  const rows = photoRows(reading(t, dir), F1);
  const pick = (name: string, ...k: string[]) => Object.fromEntries(k.map((c) => [c, rows.get(name)?.[c]]));
  const LINK = ['linked', 'cloud', 'width', 'height', 'lat', 'lng', 'is_out', 'is_none'];
  assert.deepEqual(pick(R.cloud, ...LINK), {
    linked: 1,
    cloud: 'cloud-1',
    width: 4032,
    height: 3024,
    lat: 52.31,
    lng: -0.62,
    is_out: 0,
    is_none: 0,
  });
  assert.deepEqual(pick(R.gone, 'linked', 'cloud', 'is_out', 'own', 'copy'), {
    linked: 1,
    cloud: 'cloud-3',
    is_out: 1,
    own: null,
    copy: null,
  });
  assert.deepEqual(pick(R.none, 'linked', 'cloud', 'is_none'), { linked: 1, cloud: null, is_none: 1 });
  assert.deepEqual(pick(R.light, 'linked', 'cloud', 'width', 'shared'), {
    linked: 1,
    cloud: null,
    width: 800,
    shared: 1,
  });
  // The NFD link and its NFC file are one photo.
  assert.equal([...rows.keys()].filter((n) => n.normalize('NFC') === R.cafe).length, 1);
  assert.deepEqual(pick(R.cafe, 'linked', 'cloud', 'width'), { linked: 1, cloud: 'cloud-4', width: 640 });
  assert.ok(rows.get(R.cafe)?.own);
  assert.equal(rows.get(R.one)?.linked, 0);
  // Details: the caption and tags as written, and print.
  assert.equal(
    rows.get(R.heic)?.print,
    JSON.parse(fs.readFileSync(path.join(f.dir, D.DETAILS), 'utf8')).photos[R.renamed].file,
  );
});

test('every byte is kept', async (t) => {
  const f = makeFamily(t);
  await rich(f);
  const dir = where(t);
  await importFolder(f.root, dir);
  const rows = photoRows(reading(t, dir), F1);
  const used = new Set<string>();
  const kept = (rel: string | null | undefined) => {
    assert.ok(rel, 'a file is named');
    used.add(rel);
    return sha(path.join(dir, rel));
  };
  for (const n of fs.readdirSync(path.join(f.dir, 'All images')).filter(L.mediaKind))
    assert.equal(kept(rows.get(n.normalize('NFC'))?.own), sha(path.join(f.dir, 'All images', n)), n);
  for (const n of fs.readdirSync(path.join(f.dir, 'Selected images')).filter(L.mediaKind)) {
    const r = rows.get(n.normalize('NFC'))!;
    assert.equal(kept(r.copy ?? r.own), sha(path.join(f.dir, 'Selected images', n)), n);
  }
  assert.equal(kept(rows.get(R.cloud)?.small), sha(path.join(f.dir, 'Small pictures', `${R.cloud}.jpg`)));
  // The Live Photo's clip, both versions of an edited share, and the cloudless share as a copy.
  assert.ok(rows.get(R.liveClip)?.own);
  assert.ok(rows.get(R.again)?.own && rows.get(R.again)?.copy);
  assert.notEqual(sha(path.join(dir, rows.get(R.again)!.own!)), sha(path.join(dir, rows.get(R.again)!.copy!)));
  assert.equal(rows.get(R.two)?.copy, null);
  assert.equal(rows.get(R.light)?.own, null);
  assert.ok(rows.get(R.light)?.copy);
  // Named by id, and nothing else is there.
  const files = [
    ...fs.readdirSync(path.join(dir, 'files')).map((n) => `files/${n}`),
    ...fs.readdirSync(path.join(dir, 'small')).map((n) => `small/${n}`),
  ];
  assert.deepEqual(files.sort(), [...used].sort());
  for (const rel of files) assert.match(rel, /^(files\/\d+(-shared)?\.\w+|small\/\d+\.jpg)$/);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.incoming')), []);
});

test('a folder with no list line stays out of what is shared', async (t) => {
  const f = makeFamily(t);
  const stray = '2030-08-01 to 2030-08-03 - England - Stray';
  fs.mkdirSync(path.join(f.timeline, stray, 'Selected images'), { recursive: true });
  fs.writeFileSync(path.join(f.timeline, stray, 'Our story.txt'), 'A stray story.');
  fs.writeFileSync(path.join(f.timeline, stray, 'Selected images', '2030-08-02 10.00.00 S.jpg'), 's');
  const dir = where(t);
  await importFolder(f.root, dir);
  const db = reading(t, dir);
  assert.equal(db.get<{ listed: number }>('SELECT listed FROM sits WHERE key = ?', [stray])?.listed, 0);
  const got = readStore(db).entries;
  const want = (await L.readLibrary(f.root))!.entries;
  for (const entries of [got, want]) {
    const e = entries.find((x) => x.folder === stray)!;
    assert.equal(e.row, null);
    assert.equal(e.story, 'A stray story.');
    assert.equal(e.media[0].selected, true);
    const out = outgoing(entries);
    assert.ok(!out.entries.some((x) => x.id === stray));
    assert.ok(out.stray.some((x) => x.id === stray));
  }
});

test('a damaged list file stops the import', async (t) => {
  for (const [file, text] of [
    ['places.json', '{"Little Marrow": [52.3'],
    ['Pets.json', 'not json'],
  ]) {
    const f = makeFamily(t);
    fs.writeFileSync(path.join(f.root, file), text);
    const dir = where(t);
    await assert.rejects(importFolder(f.root, dir, { ready: true }), (e: Error) => e.message.includes(file));
    assert.equal(storeState(dir), 'not-ready', file);
  }
  // One in an entry's folder, too.
  const f = makeFamily(t);
  fs.writeFileSync(path.join(f.dir, 'Photos library.json'), '{"photos": ');
  const dir = where(t);
  await assert.rejects(importFolder(f.root, dir, { ready: true }), /Photos library\.json/);
  assert.equal(storeState(dir), 'not-ready');
});

test('details of a missing photo are kept', async (t) => {
  const f = makeFamily(t);
  const record = { caption: 'The one that got away', tags: ['lost'], file: '12-abcdef', mine: { x: 1 } };
  fs.writeFileSync(path.join(f.dir, D.DETAILS), JSON.stringify({ photos: { 'gone.jpg': record } }));
  const dir = where(t);
  await importFolder(f.root, dir);
  const odd = reading(t, dir).all<{ name: string; record: string }>('SELECT name, record FROM odd_details');
  assert.deepEqual(
    odd.map((o) => [o.name, JSON.parse(o.record)]),
    [['gone.jpg', record]],
  );
});

test('stories are kept exactly', async (t) => {
  const f = makeFamily(t);
  // Written out with their code points, so no editor or formatter can change them.
  const [bom, acute, dog, joiner] = [0xfeff, 0x301, 0x1f415, 0x2060].map((c) => String.fromCodePoint(c));
  const bytes = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(
      `   Cafe${acute} with Pip ${dog}\r\nword${joiner}joiner, in${bom}side\r[[Just for us: x]]\r\n\r\n`,
      'utf8',
    ),
  ]);
  fs.writeFileSync(path.join(f.dir, 'Our story.txt'), bytes);
  const dir = where(t);
  await importFolder(f.root, dir);
  const db = reading(t, dir);
  const body = db.get<{ body: string }>(
    'SELECT body FROM stories JOIN sits ON sits.id = stories.sit_id WHERE key = ?',
    [F1],
  )!.body;
  // Only the leading mark goes, and each line break is \n. The NFD letter, the inner mark and the indent stay.
  const expected = [
    '   Cafe',
    acute,
    ' with Pip ',
    dog,
    '\nword',
    joiner,
    'joiner, in',
    bom,
    'side\n[[Just for us: x]]\n\n',
  ];
  assert.equal(body, expected.join(''));
  assert.ok(body.includes(`e${acute}`) && !body.includes('\u00e9'));
  const e = readStore(db).entries.find((x) => x.folder === F1)!;
  assert.equal(e.story, L.decodeText(bytes));
  assert.equal(e.storyHash, crypto.createHash('sha1').update(expected.join(''), 'utf8').digest('hex'));
});

test('lines and places the entries don’t use are kept', async (t) => {
  const f = makeFamily(t);
  fs.writeFileSync(
    path.join(f.root, 'places.json'),
    JSON.stringify({ 'Little Marrow': [52.31, -0.62], 'Nowhere Much': [1.5, -2.25] }),
  );
  const dir = where(t);
  await importFolder(f.root, dir);
  const db = reading(t, dir);
  assert.deepEqual(
    db.all<{ raw: string }>('SELECT raw FROM odd_rows').map((r) => r.raw),
    ['something odd,"left, by hand"'],
  );
  assert.deepEqual(
    db.all('SELECT name, lat, lng FROM places ORDER BY name').map((r) => ({ ...(r as object) })),
    [
      { name: 'Little Marrow', lat: 52.31, lng: -0.62 },
      { name: 'Nowhere Much', lat: 1.5, lng: -2.25 },
    ],
  );
  // The list's other columns are kept with each row.
  const extra = db.all<{ key: string; extra: string }>('SELECT key, extra FROM sits ORDER BY id');
  assert.deepEqual(JSON.parse(extra[0].extra), { Order: '1', 'Sit number': '1', 'Has text': 'Yes', Notes: '' });
  assert.deepEqual(JSON.parse(extra[1].extra), {
    Order: '2',
    'Sit number': '',
    'Has text': 'No',
    Notes: 'said "hello"',
  });
});

test('importing where a store already is is refused', async (t) => {
  const f = makeFamily(t);
  const dir = where(t);
  await importFolder(f.root, dir, { ready: true });
  const before = fs
    .readdirSync(dir)
    .map((n) => [n, fs.statSync(path.join(dir, n)).isFile() ? sha(path.join(dir, n)) : 'dir']);
  await assert.rejects(importFolder(f.root, dir, { ready: true }), /already/);
  const after = fs
    .readdirSync(dir)
    .map((n) => [n, fs.statSync(path.join(dir, n)).isFile() ? sha(path.join(dir, n)) : 'dir']);
  assert.deepEqual(after, before);
  assert.equal(storeState(dir), 'ready');
});

test('storeState tells absent, not ready, ready, newer and damaged apart', async (t) => {
  const f = makeFamily(t);
  const look = (dir: string) => {
    const was = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null;
    const state = storeState(dir);
    assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null, was, 'nothing is made');
    return state;
  };
  const absent = where(t);
  assert.equal(look(absent), 'absent');
  fs.mkdirSync(absent, { recursive: true });
  assert.equal(look(absent), 'absent');

  const notReady = where(t);
  await importFolder(f.root, notReady);
  assert.equal(look(notReady), 'not-ready');

  const ready = where(t);
  await importFolder(f.root, ready, { ready: true });
  assert.equal(look(ready), 'ready');

  const newer = where(t);
  const db = openStore(newer);
  db.exec(`PRAGMA user_version = ${LATEST + 1}`);
  db.close();
  assert.equal(look(newer), 'newer');

  const damaged = where(t);
  fs.mkdirSync(damaged, { recursive: true });
  fs.writeFileSync(path.join(damaged, 'pets.db'), 'this is not a database, only some junk bytes '.repeat(40));
  assert.equal(look(damaged), 'damaged');

  // A store at version 0 has no tables: it is never taken for one that is only unfinished.
  const empty = where(t);
  fs.mkdirSync(empty, { recursive: true });
  fs.writeFileSync(path.join(empty, 'pets.db'), '');
  assert.equal(look(empty), 'damaged');

  const foreign = where(t);
  fs.mkdirSync(foreign, { recursive: true });
  const other = openDb(path.join(foreign, 'pets.db'));
  other.exec("CREATE TABLE notes(text TEXT); INSERT INTO notes VALUES ('not ours');");
  other.close();
  assert.equal(look(foreign), 'damaged');
});

test('a store in iCloud Drive is refused', (t) => {
  const home = tempDir(t, 'pets-home-');
  fs.mkdirSync(path.join(home, 'Documents'));
  const elsewhere = tempDir(t, 'pets-elsewhere-');
  assert.throws(() => checkPlace(path.join(home, 'Documents', 'Our Pet Sits', 'store'), home), /iCloud/);
  fs.symlinkSync(path.join(home, 'Documents'), path.join(elsewhere, 'link'));
  assert.throws(() => checkPlace(path.join(elsewhere, 'link', 'store'), home), /iCloud/);
  assert.doesNotThrow(() => checkPlace(path.join(elsewhere, 'store'), home));
});

test('a store at an older version is copied before it is upgraded', (t) => {
  const dir = where(t);
  const copies = () => fs.readdirSync(dir).filter((n) => /^before-v\d+-.*\.db$/.test(n));
  openStore(dir).close();
  assert.deepEqual(copies(), []);
  const extra = { version: LATEST + 1, name: '0002-extra', sql: 'CREATE TABLE extra(a TEXT);' };
  const db = openStore(dir, [...MIGRATIONS, extra]);
  db.close();
  assert.equal(copies().length, 1);
  assert.match(copies()[0], /^before-v1-\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.db$/);
  const copy = openReadOnly(path.join(dir, copies()[0]));
  assert.equal(copy.get<{ user_version: number }>('PRAGMA user_version')?.user_version, 1);
  copy.close();
  openStore(dir, [...MIGRATIONS, extra]).close();
  assert.equal(copies().length, 1, 'a store already at the latest version makes no copy');
  const now = openDb(path.join(dir, 'pets.db'));
  assert.equal(now.get<{ user_version: number }>('PRAGMA user_version')?.user_version, LATEST + 1);
  now.close();
});

test('a kill during import never leaves a ready store', async (t) => {
  const f = makeFamily(t);
  await rich(f);
  const dir = where(t);
  await assert.rejects(
    importFolder(f.root, dir, {
      ready: true,
      afterRows: () => {
        throw new Error('killed');
      },
    }),
    /killed/,
  );
  assert.equal(storeState(dir), 'not-ready');
});

both(
  'the store loads what the folder holds',
  async (_t, b) => {
    const loaded = (await b.load())!;
    assert.deepEqual(
      loaded.entries.map((e) => e.place),
      ['Little Marrow', 'North Coast, Denbury', 'Millbrook', 'Upper Wick'],
    );
    assert.equal(loaded.entries[0].media.length, 11);
    assert.equal(loaded.pets.length, 2);
  },
  { family: rich },
);

test('a small picture that can’t be read stops the import', async (t) => {
  if (process.getuid?.() === 0) return t.skip('nothing is unreadable to root');
  const f = makeFamily(t);
  await rich(f);
  const small = path.join(f.dir, 'Small pictures');
  fs.chmodSync(small, 0o000);
  stopAtEnd(t, () => fs.chmodSync(small, 0o755));
  const dir = where(t);
  await assert.rejects(importFolder(f.root, dir, { ready: true }), (e: Error) => /Small pictures/.test(e.message));
  assert.equal(storeState(dir), 'not-ready');
});
