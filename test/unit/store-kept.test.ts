// The import made tolerant for the move: it keeps every file of her folder that isn't a picture, byte for byte, says
// what it noticed instead of refusing it, and knows in advance exactly what the store will give.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as D from '../../src/main/details.ts';
import { facts } from '../../src/main/facts.ts';
import * as L from '../../src/main/library.ts';
import { MARK } from '../../src/main/light.ts';
import { LINKS } from '../../src/main/links.ts';
import { type Db, openReadOnly } from '../../src/main/store/db.ts';
import { type FolderPlan, importFolder, inventory, readFolder } from '../../src/main/store/import.ts';
import { readStore } from '../../src/main/store/read.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { type Family, light, R, rich } from './backends.ts';
import { F1, F2, makeFamily } from './family.ts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const where = (t: test.TestContext) => path.join(tempDir(t, 'pets-store-'), 'store');
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const reading = (t: test.TestContext, dir: string) => {
  const db = openReadOnly(path.join(dir, 'pets.db'));
  stopAtEnd(t, () => db.close());
  return db;
};
const plain = <T>(r: T) => ({ ...r }) as T;
const write = (file: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const json = (file: string, data: unknown) => write(file, JSON.stringify(data, null, 2));

/** A photo she added after the light folder was made: an original nobody linked, and an edited shared copy. */
const ADDED = '2030-02-06 08.00.00 ADDED.jpg';
const sitDir = (f: Family, folder: string) => path.join(f.timeline, folder);

/** The rich family as a light folder, with the photo added since. `shape` changes it further. */
async function lightFamily(t: test.TestContext, shape?: (f: Family) => void) {
  const f = makeFamily(t);
  await rich(f);
  await light(f);
  write(path.join(f.dir, 'All images', ADDED), fs.readFileSync(path.join(FIXTURES, 'picture-5.jpg')));
  write(path.join(f.dir, 'Selected images', ADDED), fs.readFileSync(path.join(FIXTURES, 'picture-2.jpg')));
  shape?.(f);
  return f;
}

/** The note for a photo listed twice in a sit's list of photos, in two ways that disagree. */
const twice = (name: string, folder: string) =>
  `“${name}” is listed twice in the list of photos for “${folder}”, so it is kept once.`;
const couldNotRead = (file: string) => ({
  file,
  what: `${file} couldn’t be read, so what it says isn’t shown. It is kept as it was.`,
});

/** The store's rows, as `expected.rows` holds them, without the source files. */
function storedRows(db: Db) {
  const out: Record<string, unknown> = {};
  for (const s of db.all<{ id: number; key: string }>('SELECT * FROM sits ORDER BY id')) {
    const { id, ...row } = plain(s);
    const photos = Object.fromEntries(
      db.all<{ id: number; sit_id: number; name: string }>('SELECT * FROM photos WHERE sit_id = ?', [id]).map((p) => {
        const { id: _id, sit_id: _sit, ...cols } = plain(p);
        return [p.name, { row: cols }];
      }),
    );
    const story = db.get<{ body: string }>('SELECT body FROM stories WHERE sit_id = ?', [id])?.body ?? null;
    out[s.key] = { row, story, photos };
  }
  return out;
}
const withoutSources = (rows: FolderPlan['expected']['rows']) =>
  Object.fromEntries(
    Object.entries(rows).map(([key, s]) => [
      key,
      {
        row: s.row,
        story: s.story,
        photos: Object.fromEntries(Object.entries(s.photos).map(([name, p]) => [name, { row: p.row }])),
      },
    ]),
  );

/** The store gives what the plan said it would: the reading, the rows, and each file from the file it names. */
function givesExpected(db: Db, dir: string, plan: FolderPlan) {
  const { rows, ...loaded } = plan.expected;
  assert.deepEqual(readStore(db), loaded);
  assert.deepEqual(storedRows(db), withoutSources(rows));
  for (const [key, s] of Object.entries(rows))
    for (const [name, p] of Object.entries(s.photos))
      for (const k of ['own', 'copy', 'small'] as const) {
        assert.equal(p.row[k] === null, p.from[k] === null, `${key}/${name}: ${k}`);
        if (p.row[k]) assert.equal(sha(path.join(dir, p.row[k])), sha(p.from[k]!), `${key}/${name}: ${k}`);
      }
}
/** Every file the store holds, by its path in the store. */
const storeFiles = (dir: string) =>
  ['files', 'small', 'kept'].flatMap((d) =>
    fs.existsSync(path.join(dir, d)) ? fs.readdirSync(path.join(dir, d)).map((n) => `${d}/${n}`) : [],
  );

test('a clean light folder gives exactly what was expected', async (t) => {
  const f = await lightFamily(t);
  // A light folder made before makeLight kept one key lists a file whose link had the NFD form of its name under both
  // forms: the old key keeps its cloud id and size, and the new NFC one has the file's own size and no cloud id. Hers
  // was made then. That is the app's own doing, not odd to her.
  const file = path.join(f.dir, LINKS);
  const links = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { size } = await facts(path.join(FIXTURES, 'picture-3.jpg'));
  links.photos[R.cafe] = { size };
  links.photos[R.cafe.normalize('NFD')].size = [640, 480];
  fs.writeFileSync(file, JSON.stringify(links));
  const plan = await readFolder(f.root);
  assert.deepEqual(plan.noticed, []);
  const dir = where(t);
  const done = await importFolder(f.root, dir, { ready: true });
  assert.deepEqual(done.noticed, plan.noticed);
  const db = reading(t, dir);
  givesExpected(db, dir, plan);

  // What was expected is the folder's own reading: only the café the folder shows twice is shown once.
  const read = (await L.readLibrary(f.root))!;
  const names = (media: { name: string }[]) => media.map((m) => m.name);
  const first = plan.expected.entries.find((e) => e.id === F1)!;
  assert.deepEqual(
    names(first.media),
    [...new Set(names(read.entries.find((e) => e.folder === F1)!.media).map((n) => n.normalize('NFC')))].sort(),
  );
  assert.equal(
    read.entries.find((e) => e.folder === F1)!.media.filter((m) => m.name.normalize('NFC') === R.cafe).length,
    2,
  );
  // Its link is the one matched to Photos, with its cloud id and size.
  const cafe = plan.expected.rows[F1].photos[R.cafe].row;
  assert.deepEqual([cafe.cloud, cafe.width, cafe.height], ['cloud-4', 640, 480]);
  assert.ok(cafe.small);
  assert.equal(Object.keys(plan.expected.rows[F1].photos).filter((n) => n.includes('Caf')).length, 1);
  assert.deepEqual(plan.expected.pets, read.pets);

  // Both byte streams of the photo added since are in the store.
  const added = plan.expected.rows[F1].photos[ADDED].row;
  assert.equal(sha(path.join(dir, added.own!)), sha(path.join(f.dir, 'All images', ADDED)));
  assert.equal(sha(path.join(dir, added.copy!)), sha(path.join(f.dir, 'Selected images', ADDED)));
  assert.notEqual(sha(path.join(dir, added.own!)), sha(path.join(dir, added.copy!)));
  // Every byte written as a file was counted.
  const written = storeFiles(dir).reduce((n, rel) => n + fs.statSync(path.join(dir, rel)).size, 0);
  assert.equal(plan.bytes, written);
  assert.equal(done.files + done.kept, storeFiles(dir).length);
});

test('every non-picture file of the folder is kept byte for byte', async (t) => {
  const f = await lightFamily(t, (f) => {
    write(path.join(f.timeline, 'Introduction', 'Our first year.txt'), 'We began in Little Marrow.');
    write(path.join(f.dir, 'notes.rtf'), '{\\rtf1 notes}');
    write(path.join(f.dir, 'Small pictures', 'old.JPG.jpg'), fs.readFileSync(path.join(FIXTURES, 'picture-4.jpg')));
    write(path.join(f.root, 'Backups', '2030-01-01 10.00.00', 'timeline.csv'), 'old');
    write(path.join(f.root, 'Trash', 'gone.txt'), 'gone');
    write(path.join(f.dir, '.hidden.txt'), 'a dotfile');
  });
  const dir = where(t);
  const done = await importFolder(f.root, dir);
  const kept = reading(t, dir).all<{ path: string; file: string; size: number; kind: string }>('SELECT * FROM kept');
  const sit = `Timeline/${F1}`;
  assert.deepEqual(Object.fromEntries(kept.map((k) => [k.path, k.kind]).sort()), {
    [MARK]: 'list',
    [D.PETS]: 'list',
    'Timeline/Introduction/Our first year.txt': 'paper',
    [`${sit}/Our story.txt`]: 'other',
    [`${sit}/${D.DETAILS}`]: 'list',
    [`${sit}/${LINKS}`]: 'list',
    [`${sit}/Small pictures/old.JPG.jpg`]: 'other',
    [`${sit}/notes.rtf`]: 'other',
    'places.json': 'list',
    'timeline.csv': 'list',
  });
  assert.equal(done.kept, kept.length);
  for (const k of kept) {
    assert.match(k.file, /^kept\/\d+(\.[a-z0-9]+)?$/);
    assert.equal(sha(path.join(dir, k.file)), sha(path.join(f.root, k.path)), k.path);
    assert.equal(k.size, fs.statSync(path.join(f.root, k.path)).size, k.path);
  }
});

test('oddities are noticed, not refused, and the store gives what was expected', async (t) => {
  const nfc = 'café.jpg';
  const same = 'na\u00efve.jpg';
  const ole = 'ol\u00e9.jpg';
  const creme = 'cr\u00e8me.jpg';
  const seen = 'b\u00e9b\u00e9.jpg';
  const woken = 'r\u00e9veil.jpg';
  const f = await lightFamily(t, (f) => {
    json(path.join(f.root, D.PETS), {
      format: 1,
      pets: [
        { id: 'pet-a', type: 'Dog', name: 'Pip', breed: 'dachshund', sameAs: 'pet-b' },
        { id: 'pet-b', type: 'Dog', name: 'Pip', notSameAs: ['pet-c'] },
        { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-zz' },
        { id: 'pet-a', type: 'Dog', name: 'Pip again', sameAs: 'pet-c' },
        { id: 'pet-d', type: 'Cat' },
        { id: 'pet-e', name: 'Moss', breed: 3, notSameAs: ['pet-a', 4] },
      ],
    });
    json(path.join(f.root, 'places.json'), { 'Little Marrow': [52.31, -0.62], Millbrook: ['north', 1] });
    json(path.join(sitDir(f, F2), LINKS), {
      format: 1,
      photos: {
        [nfc]: { cloud: 'cloud-nfc' },
        [nfc.normalize('NFD')]: { cloud: 'cloud-nfd' },
        'notes.txt': { cloud: 'cloud-notes' },
        [same]: { cloud: 'cloud-same', size: [10, 20] },
        [same.normalize('NFD')]: { size: [10, 20], cloud: 'cloud-same' },
        [ole.normalize('NFD')]: { size: [3, 4], at: [1, 1] },
        [ole]: { size: [1, 2] },
        [creme]: { size: [5, 6], at: [2, 2] },
        [creme.normalize('NFD')]: { cloud: 'cloud-creme', size: [7, 8] },
        [seen]: { cloud: 'cloud-seen' },
        [seen.normalize('NFD')]: { out: true, none: true },
        [woken]: { size: [9, 9] },
        [woken.normalize('NFD')]: { cloud: 'cloud-woken', out: true },
      },
    });
    write(path.join(sitDir(f, F2), D.DETAILS), '{"photos": {"caf');
  });
  const plan = await readFolder(f.root);
  const sit2 = `Timeline/${F2}`;
  assert.deepEqual(plan.noticed.map((n) => n.file).sort(), [
    D.PETS,
    D.PETS,
    D.PETS,
    D.PETS,
    D.PETS,
    `${sit2}/${D.DETAILS}`,
    `${sit2}/${LINKS}`,
    `${sit2}/${LINKS}`,
    `${sit2}/${LINKS}`,
    `${sit2}/${LINKS}`,
    'places.json',
  ]);
  const said = plan.noticed.map((n) => n.what);
  assert.ok(said.includes('The pet Tom was joined to one that isn’t in the list, so they are kept apart.'));
  assert.ok(said.some((w) => w.includes('in the list twice')));
  assert.ok(said.some((w) => w.includes('has no name')));
  assert.ok(said.includes('The pet Moss has no kind, so it is kept as a pet.'));
  assert.ok(said.includes('Part of what is known about the pet Moss can’t be read, so that part is left out.'));
  assert.ok(said.some((w) => w.includes('Millbrook')));
  assert.ok(said.some((w) => w.includes('notes.txt')));
  assert.ok(said.includes(couldNotRead(`${sit2}/${D.DETAILS}`).what));
  // The pair matched to two photos in Photos is two photos; the others are one each, noticed once.
  assert.equal(said.filter((w) => w.includes('written in two ways') && w.includes(nfc)).length, 1);
  // A pair that agrees, by its cloud id or in full, or that is the app's own (a cloud id, and only the file's facts
  // beside it), isn't odd to her. The rest are noticed, by name, without the file's path.
  assert.deepEqual(
    said.filter((w) => w.includes('listed twice')),
    [ole, seen].map((n) => twice(n, F2)),
  );
  assert.ok(!said.some((w) => w.includes(LINKS)), 'no note names the file');

  // What was expected has the importer's substitutions, and they matter: the folder reads pet-a another way.
  assert.deepEqual(plan.expected.pets, [
    { id: 'pet-a', type: 'Dog', name: 'Pip', breed: 'dachshund', sameAs: 'pet-b' },
    { id: 'pet-b', type: 'Dog', name: 'Pip', notSameAs: ['pet-c'] },
    { id: 'pet-c', type: 'Cat', name: 'Tom' },
    { id: 'pet-d', type: 'Cat', name: '' },
    { id: 'pet-e', type: 'Pet', name: 'Moss', notSameAs: ['pet-a'] },
  ]);
  const read = (await L.readLibrary(f.root))!;
  const live = (entries: typeof read.entries) =>
    entries.find((e) => e.folder === F1 || e.id === F1)!.media.find((m) => m.name === R.live)!.pets;
  assert.deepEqual(live(read.entries), ['pet-zz', 'pet-b']);
  assert.deepEqual(live(plan.expected.entries), ['pet-b']);
  assert.ok(read.entries.find((e) => e.place === 'Millbrook')!.at);
  assert.equal(plan.expected.entries.find((e) => e.place === 'Millbrook')!.at, null);
  assert.deepEqual(
    plan.expected.entries.find((e) => e.id === F2)!.media.map((m) => m.name),
    ['café (2).jpg', nfc, same, ole, creme, seen, woken].sort(),
  );
  // The folder reader shows each of these once, from the key that isn't out.
  const sitRead = read.entries.find((e) => e.folder === F2)!.media.map((m) => m.name.normalize('NFC'));
  for (const n of [seen, woken]) assert.equal(sitRead.filter((m) => m === n).length, 1, n);

  const dir = where(t);
  const done = await importFolder(f.root, dir, { ready: true });
  assert.deepEqual(done.noticed, plan.noticed);
  const db = reading(t, dir);
  givesExpected(db, dir, plan);
  assert.deepEqual(
    db
      .all<{ name: string; cloud: string }>('SELECT name, cloud FROM photos WHERE cloud LIKE ? ORDER BY name', [
        'cloud-n%',
      ])
      .map(plain),
    [
      { name: 'café (2).jpg', cloud: 'cloud-nfd' },
      { name: nfc, cloud: 'cloud-nfc' },
    ],
  );
  assert.deepEqual(
    db.all<{ name: string }>("SELECT name FROM photos WHERE cloud = 'cloud-same'").map((r) => r.name),
    [same],
  );
  // With no cloud id on either, the NFC key's fields win and the other fills the gaps.
  assert.deepEqual(plain(db.get('SELECT width, height, lat, lng FROM photos WHERE name = ?', [ole])!), {
    width: 1,
    height: 2,
    lat: 1,
    lng: 1,
  });
  // A joined photo is out only when both are, as the folder shows the one that isn't; none comes from the one that
  // wins. Here only the other is out, so the photo stays visible.
  assert.deepEqual(plain(db.get('SELECT cloud, is_out, is_none FROM photos WHERE name = ?', [seen])!), {
    cloud: 'cloud-seen',
    is_out: 0,
    is_none: 0,
  });
  // And here the one that wins is out, and the other isn't: still visible, with the winner's cloud id.
  assert.deepEqual(plain(db.get('SELECT cloud, width, is_out, is_none FROM photos WHERE name = ?', [woken])!), {
    cloud: 'cloud-woken',
    width: 9,
    is_out: 0,
    is_none: 0,
  });
  const stored = readStore(db).entries.find((e) => e.id === F2)!;
  for (const n of [seen, woken]) assert.equal(stored.media.filter((m) => m.name === n).length, 1, n);
  // With a cloud id on one, wherever it is listed, its fields win and the other fills the gaps.
  assert.deepEqual(plain(db.get('SELECT cloud, width, height, lat, lng FROM photos WHERE name = ?', [creme])!), {
    cloud: 'cloud-creme',
    width: 7,
    height: 8,
    lat: 2,
    lng: 2,
  });
  // The originals are kept as they were.
  const kept = new Map(db.all<{ path: string; file: string }>('SELECT path, file FROM kept').map((k) => [k.path, k]));
  for (const rel of [D.PETS, 'places.json', `${sit2}/${LINKS}`, `${sit2}/${D.DETAILS}`])
    assert.equal(sha(path.join(dir, kept.get(rel)!.file)), sha(path.join(f.root, rel)), rel);
});

test('a list file that can’t be read is noticed and kept as it was', async (t) => {
  const f = await lightFamily(t, (f) => {
    write(path.join(f.root, D.PETS), 'not json');
    write(path.join(f.dir, LINKS), '{"photos": ');
  });
  const plan = await readFolder(f.root);
  const links = `Timeline/${F1}/${LINKS}`;
  assert.deepEqual(plan.noticed, [couldNotRead(D.PETS), couldNotRead(links)]);
  const dir = where(t);
  await importFolder(f.root, dir, { ready: true });
  const db = reading(t, dir);
  givesExpected(db, dir, plan);
  const kept = new Map(db.all<{ path: string; file: string }>('SELECT path, file FROM kept').map((k) => [k.path, k]));
  for (const rel of [D.PETS, links])
    assert.equal(sha(path.join(dir, kept.get(rel)!.file)), sha(path.join(f.root, rel)));
});

test('the inventory lists every unreadable file at once', async (t) => {
  if (process.getuid?.() === 0) return t.skip('nothing is unreadable to root');
  const video = '2030-02-05 13.00.00 BIG.mp4';
  const f = await lightFamily(t, (f) => {
    write(path.join(sitDir(f, F2), L.STORY), 'Windy.');
    write(path.join(f.dir, 'All images', video), crypto.randomBytes(3_000_000));
  });
  const stories = [F1, F2].map((s) => path.join(sitDir(f, s), L.STORY));
  for (const s of stories) fs.chmodSync(s, 0o000);
  stopAtEnd(t, () => {
    for (const s of stories) fs.chmodSync(s, 0o644);
  });
  const rel = `Timeline/${F1}/All images/${video}`;
  const at: number[] = [];
  const heard: number[] = [];
  const got = await inventory(f.root, (done) => heard.push(done), {
    failRead: (file, n) => {
      if (file !== rel) return null;
      at.push(n);
      return n >= 1_500_000 ? new Error('the disk stopped answering') : null;
    },
  });
  assert.deepEqual(
    got.unreadable.map((u) => u.file).sort(),
    [`Timeline/${F1}/${L.STORY}`, rel, `Timeline/${F2}/${L.STORY}`].sort(),
  );
  assert.equal(got.unreadable.find((u) => u.file === rel)!.why, 'the disk stopped answering');
  assert.ok(
    at.some((n) => n > 0 && n < 1_500_000),
    'part of it was read first',
  );
  // Each file is in the manifest, the unreadable ones too, as it was before it was read.
  const listed = got.files.map((m) => m.path);
  for (const u of got.unreadable) assert.ok(listed.includes(u.file), u.file);
  const big = got.files.find((m) => m.path === rel)!;
  const st = fs.statSync(path.join(f.root, rel));
  assert.deepEqual(big, { path: rel, size: 3_000_000, mtimeMs: st.mtimeMs, ino: st.ino });
  assert.ok(listed.includes('timeline.csv') && listed.includes(`Timeline/${F1}/Selected images/${ADDED}`));
  assert.equal(heard.length, got.files.length);
});

test('a broken places list and two rows for one folder are noticed', async (t) => {
  const f = await lightFamily(t, (f) => {
    write(path.join(f.root, 'places.json'), '{"Little Marrow": [52.3');
    const csv = f.csv();
    write(
      path.join(f.root, 'timeline.csv'),
      `${csv}6,Sit,2030-02-01,2030-02-06,Little Marrow,England,Dog (Rex),,,No,second,${F1},,\r\n`,
    );
  });
  const plan = await readFolder(f.root);
  assert.deepEqual(plan.noticed, [
    couldNotRead('places.json'),
    {
      file: 'timeline.csv',
      what: 'Two lines of the list name the same folder, so the second is kept as an entry of its own without photos.',
    },
  ]);
  const dir = where(t);
  await importFolder(f.root, dir, { ready: true });
  const db = reading(t, dir);
  givesExpected(db, dir, plan);
  const entries = readStore(db).entries;
  const first = entries.find((e) => e.id === F1)!;
  assert.ok(first.media.length && first.story);
  const second = entries.find((e) => e.id === `${F1} (2)`)!;
  assert.equal(second.petsRaw, 'Dog (Rex)');
  assert.ok(second.row);
  assert.deepEqual([second.media, second.story, second.storyHash], [[], '', null]);
  const row = db.get<{ listed: number; extra: string }>('SELECT listed, extra FROM sits WHERE key = ?', [second.id])!;
  assert.equal(row.listed, 1);
  assert.equal(JSON.parse(row.extra).Notes, 'second');
  assert.equal(JSON.parse(row.extra).Folder, F1);
  // The truncated list is kept as it was.
  const kept = db.get<{ file: string }>("SELECT file FROM kept WHERE path = 'places.json'")!;
  assert.equal(sha(path.join(dir, kept.file)), sha(path.join(f.root, 'places.json')));
});

test('progress is heard for every file, and a signal stops the copy', async (t) => {
  const f = await lightFamily(t);
  const heard: [number, number][] = [];
  const dir = where(t);
  const done = await importFolder(f.root, dir, { heard: (n, of) => heard.push([n, of]) });
  const copied = done.files + done.kept;
  assert.equal(heard.length, copied);
  assert.deepEqual(heard.at(-1), [copied, copied]);
  assert.equal(storeFiles(dir).length, copied);

  const stop = new AbortController();
  let calls = 0;
  const stopped = where(t);
  await assert.rejects(
    importFolder(f.root, stopped, {
      ready: true,
      signal: stop.signal,
      heard: () => {
        if (++calls === 2) stop.abort();
      },
    }),
    { name: 'AbortError' },
  );
  assert.equal(calls, 2);
  assert.equal(storeFiles(stopped).length, 2);
});

test('the plan the move made is the one imported', async (t) => {
  const f = await lightFamily(t);
  const plan = await readFolder(f.root);
  // Changed after the plan was made: the plan's reading is what goes in.
  fs.writeFileSync(path.join(f.dir, L.STORY), 'Changed since.');
  const dir = where(t);
  await importFolder(f.root, dir, { plan });
  const db = reading(t, dir);
  const { rows, ...loaded } = plan.expected;
  assert.deepEqual(readStore(db), loaded);
  assert.notEqual(readStore(db).entries.find((e) => e.id === F1)!.story, 'Changed since.');
  assert.ok(rows);
});

test('the folder is only read', async (t) => {
  const f = makeFamily(t);
  await rich(f);
  await light(f);
  const before = fs
    .readdirSync(f.root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => [rel, fs.statSync(path.join(f.root, rel)).isFile() ? sha(path.join(f.root, rel)) : 'dir']);
  await inventory(f.root);
  await importFolder(f.root, where(t));
  const after = fs
    .readdirSync(f.root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => [rel, fs.statSync(path.join(f.root, rel)).isFile() ? sha(path.join(f.root, rel)) : 'dir']);
  assert.deepEqual(after, before);
});
