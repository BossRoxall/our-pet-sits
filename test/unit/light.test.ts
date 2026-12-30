import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { changePhotos } from '../../src/main/change-details.ts';
import {
  addFromPhotos,
  askAgain,
  decide,
  linkCounts,
  localName,
  matchAll,
  suggest,
  undecide,
} from '../../src/main/connect.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { facts } from '../../src/main/facts.ts';
import { FromPhotos } from '../../src/main/from-photos.ts';
import * as L from '../../src/main/library.ts';
import { makeLight } from '../../src/main/light.ts';
import { Photos } from '../../src/main/photos.ts';
import { setStatus } from '../../src/main/save.ts';
import { stampExif } from '../exif.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { F1, makeFamily } from './family.ts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const put = (file: string, from: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, from), file);
};
/** Every file under a folder with a fingerprint of what is in it. */
const all = (dir: string) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => path.join(d.parentPath, d.name))
      .sort()
      .map((f) => [path.relative(dir, f), crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex')]),
  );
const at = (clock: string, hours = 0) => Date.parse(`${clock}Z`) / 1000 - hours * 3600;

async function family(t: TestContext) {
  const f = makeFamily(t);
  const home = tempDir(t, 'pets-light-');
  fs.rmSync(path.join(f.dir, 'All images', '2030-02-02 10.58.21 A.JPG'));
  put(path.join(f.dir, 'All images', '2030-02-02 10.00.00 IMG_0001.jpg'), 'picture-1.jpg');
  put(path.join(f.dir, 'All images', '2030-02-03 10.00.00 IMG_0002.jpg'), 'picture-2.jpg');
  put(path.join(f.dir, 'All images', '2030-02-04 10.00.00 IMG_0003.mp4'), 'clip.mp4');
  put(path.join(f.dir, 'Selected images', '2030-02-03 10.00.00 IMG_0002.jpg'), 'picture-2.jpg');
  fs.writeFileSync(
    path.join(f.dir, 'Photo details.json'),
    JSON.stringify({ photos: { '2030-02-02 10.00.00 IMG_0001.jpg': { caption: 'A hole' } } }),
  );
  fs.writeFileSync(path.join(f.root, 'secret.env'), 'not to travel');
  const small = path.join(home, 'small.jpg');
  put(small, 'picture-3.jpg');
  return { f, home, small, to: path.join(home, 'PetSits') };
}

test('a light folder has everything but the originals nobody selected, and the full one isn’t touched', async (t) => {
  const { f, home, small, to } = await family(t);
  const before = all(f.root);
  const heard: number[] = [];
  const r = await makeLight(f.library, to, {
    small: async (x) => (x.endsWith('.mp4') ? null : small),
    heard: (n) => heard.push(n),
  });
  assert.deepEqual(r, { photos: 2, selected: 1, without: 1 });
  assert.deepEqual(heard, [1, 2, 3]);
  assert.deepEqual(all(f.root), before);
  assert.deepEqual(fs.readdirSync(home).sort(), ['PetSits', 'small.jpg'], 'nothing half made is left');
  assert.deepEqual(
    Object.keys(all(to)).map((n) => n.replace(`Timeline/${F1}/`, '')),
    [
      'Light folder.json',
      'Our story.txt',
      'Photo details.json',
      'Photos library.json',
      'Selected images/2030-02-03 10.00.00 IMG_0002.jpg',
      'Small pictures/2030-02-02 10.00.00 IMG_0001.jpg.jpg',
      'places.json',
      'timeline.csv',
    ],
  );
  const read = await L.readLibrary(to);
  assert.deepEqual(
    read!.entries.find((e) => e.folder === F1)!.media.map((m) => [m.name.slice(20), m.from, m.selected, m.caption]),
    [
      ['IMG_0001.jpg', 'Photos', false, 'A hole'],
      ['IMG_0002.jpg', 'Selected images', true, undefined],
      ['IMG_0003.mp4', 'Photos', false, undefined],
    ],
  );
  assert.equal(read!.entries.length, (await L.readLibrary(f.root))!.entries.length);
});

test('a photo named in the other Unicode form from its link keeps one link', async (t) => {
  const { f, small, to } = await family(t);
  // The file as a Mac may save it, with the accent as a mark of its own, and its link as the matching wrote it.
  const nfc = '2030-02-05 09.00.00 Café.jpg';
  put(path.join(f.dir, 'All images', nfc.normalize('NFD')), 'picture-3.jpg');
  fs.writeFileSync(
    path.join(f.dir, 'Photos library.json'),
    JSON.stringify({ format: 1, photos: { [nfc]: { cloud: 'cloud-cafe' } } }),
  );
  await makeLight(f.library, to, { small: async (x) => (x.endsWith('.mp4') ? null : small) });
  const { photos } = JSON.parse(fs.readFileSync(path.join(to, 'Timeline', F1, 'Photos library.json'), 'utf8'));
  const cafe = Object.keys(photos).filter((k) => k.normalize('NFC') === nfc);
  assert.deepEqual(cafe, [nfc], 'one key, the one it had');
  assert.equal(photos[nfc].cloud, 'cloud-cafe');
  assert.ok(photos[nfc].size, 'with the file’s size');
});

test('writing that isn’t about one sit goes along, and photos beside it don’t', async (t) => {
  const { f, small, to } = await family(t);
  const own = path.join(f.timeline, '00 - Before we begin');
  fs.mkdirSync(path.join(own, 'Deeper'), { recursive: true });
  for (const n of ['Hello.txt', 'Notes.docx', '.DS_Store', 'big.mov', 'Deeper/x.txt'])
    fs.writeFileSync(path.join(own, n), n);
  await makeLight(f.library, to, { small: async () => small });
  assert.deepEqual(fs.readdirSync(path.join(to, 'Timeline', '00 - Before we begin')).sort(), [
    'Hello.txt',
    'Notes.docx',
  ]);
  assert.equal(fs.readFileSync(path.join(to, 'Timeline', '00 - Before we begin', 'Hello.txt'), 'utf8'), 'Hello.txt');
  assert.equal((await L.readLibrary(to))!.entries.length, (await L.readLibrary(f.root))!.entries.length);
});

test('stopping, or a place that is taken, leaves nothing behind', async (t) => {
  const { f, home, small, to } = await family(t);
  const stop = new AbortController();
  const how = { signal: stop.signal, small: async () => small, heard: () => stop.abort() };
  await assert.rejects(makeLight(f.library, to, how), /stopped/);
  assert.deepEqual(fs.readdirSync(home), ['small.jpg']);
  await assert.rejects(makeLight(f.library, home, { small: async () => small }), /already something/);
  await assert.rejects(makeLight(f.library, path.join(f.root, 'New'), { small: async () => small }), /outside/);
});

test('what was left when the Mac went off half way is cleared up, and nothing else', async (t) => {
  const { f, home, small, to } = await family(t);
  // No program has a number this high. This one is still running.
  const names = ['.PetSits.99999999-1900000000000.tmp', `.PetSits.${process.pid}-1900000000000.tmp`, '.PetSits.mine'];
  for (const n of names) fs.mkdirSync(path.join(home, n));
  await makeLight(f.library, to, { small: async () => small });
  assert.deepEqual(fs.readdirSync(home).sort(), [...names.slice(1), 'PetSits', 'small.jpg'].sort());
});

test('files say how large they are, videos too', async () => {
  assert.deepEqual((await facts(path.join(FIXTURES, 'clip.mp4'))).size?.length, 2);
  assert.ok((await facts(path.join(FIXTURES, 'picture-1.jpg'))).size);
  assert.deepEqual(await facts(path.join(FIXTURES, 'not here.jpg')), {});
});

test('a photo whose only time is the plain date tag says so', async (t) => {
  const dir = tempDir(t, 'pets-plain-');
  const jpg = (name: string, times?: Parameters<typeof stampExif>[1]) => {
    const file = path.join(dir, name);
    fs.copyFileSync(path.join(FIXTURES, 'picture-1.jpg'), file);
    if (times) stampExif(file, times);
    return file;
  };
  const T = '2030:02:02 11:00:00';
  assert.equal((await facts(jpg('none.jpg'))).plain, undefined);
  assert.equal((await facts(jpg('plain.jpg', { plain: T }))).plain, true);
  assert.equal((await facts(jpg('both.jpg', { plain: T, taken: T }))).plain, undefined);
  assert.equal((await facts(jpg('taken.jpg', { taken: T }))).plain, undefined);
  const png = path.join(dir, 'shot.png');
  const ihdr = Buffer.alloc(25);
  ihdr.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  ihdr.writeUInt32BE(13, 8);
  ihdr.write('IHDR', 12, 'latin1');
  ihdr.writeUInt32BE(40, 16);
  ihdr.writeUInt32BE(30, 20);
  fs.writeFileSync(png, ihdr);
  stampExif(png, { plain: T });
  assert.deepEqual(await facts(png), { size: [40, 30], plain: true });
  assert.equal((await facts(path.join(FIXTURES, 'clip.mp4'))).plain, undefined);
});

test('where a photo was taken is read from its tags', async (t) => {
  const dir = tempDir(t, 'pets-gps-');
  const b = Buffer.alloc(160);
  b.write('II*\0', 0, 'latin1');
  b.writeUInt32LE(8, 4);
  const tag = (p: number, id: number, value: number | string) => {
    b.writeUInt16LE(id, p);
    if (typeof value === 'string') b.write(value, p + 8, 'latin1');
    else b.writeUInt32LE(value, p + 8);
  };
  b.writeUInt16LE(1, 8);
  tag(10, 0x8825, 26);
  b.writeUInt16LE(4, 26);
  tag(28, 1, 'S');
  tag(40, 2, 84);
  tag(52, 3, 'W');
  tag(64, 4, 108);
  [33, 1, 30, 1, 0, 1, 70, 1, 15, 1, 0, 1].forEach((n, i) => b.writeUInt32LE(n, 84 + i * 4));
  const file = path.join(dir, 'a.jpg');
  fs.writeFileSync(file, Buffer.concat([Buffer.from('\xff\xd8..Exif\0\0', 'latin1'), b]));
  assert.deepEqual((await facts(file)).at, [-33.5, -70.25]);
});

test('a light folder finds its photos, keeps what a person says, and offers what is new', async (t) => {
  const { f, home, small, to } = await family(t);
  await makeLight(f.library, to, { small: async () => small });
  const library = { root: to, timeline: path.join(to, 'Timeline') };
  const backend = new FolderBackend(library);
  const book = backend.links;
  const entriesNow = async () => (await backend.load())!.entries;
  const size = (await facts(path.join(FIXTURES, 'picture-1.jpg'))).size;
  const size2 = (await facts(path.join(FIXTURES, 'picture-2.jpg'))).size;
  const video = (await facts(path.join(FIXTURES, 'clip.mp4'))).size;
  const lib = path.join(home, 'library');
  fs.mkdirSync(lib);
  const items = [
    { id: 'a', cloud: 'ca', name: 'IMG_0001.HEIC', kind: 'photo', taken: at('2030-02-02T10:00:00', 1), size },
    // It came by message, so it has another name.
    { id: 'b', cloud: 'cb', name: 'B7E1.JPG', kind: 'photo', taken: at('2030-02-03T10:00:00', 1), size: size2 },
    { id: 'c', cloud: 'cc', name: 'IMG_0003.MP4', kind: 'video', taken: at('2030-02-04T10:00:00', 1), size: video },
    { id: 'd', cloud: 'cd', name: 'IMG_0004.JPG', kind: 'photo', taken: at('2030-02-05T10:00:00'), size: [40, 30] },
    { id: 'e', cloud: 'ce', name: 'IMG_0005.JPG', kind: 'photo', taken: at('2030-02-05T12:00:00'), at: [52.31, -0.62] },
    { id: 'f', cloud: 'cf', name: 'IMG_0006.JPG', kind: 'photo', taken: at('2030-02-20T12:00:00') },
  ];
  const set = (more = {}) =>
    fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items, ...more }));
  set();
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());

  assert.equal((await matchAll(book, photos, { only: 1 })).found, 1);
  const r = await matchAll(book, photos);
  assert.equal(r.found, 1);
  assert.deepEqual(
    r.near.map((n) => [n.name.slice(20), n.like.map((l) => [l.cloud, l.why])]),
    [['IMG_0002.jpg', [['cb', 'name']]]],
  );
  assert.deepEqual(await linkCounts(book), { all: 3, found: 2, none: 0 });

  const name = '2030-02-03 10.00.00 IMG_0002.jpg';
  await decide(book, F1, name, null);
  assert.deepEqual(await matchAll(book, photos), { found: 0, near: [], none: 0 });
  assert.deepEqual(await linkCounts(book), { all: 3, found: 2, none: 1 });
  // It can be taken back, for one or for all of them. Then it is asked about again.
  assert.equal(await askAgain(book), 1);
  assert.equal(await askAgain(book), 0);
  assert.equal((await matchAll(book, photos)).near.length, 1);
  await decide(book, F1, name, 'cb');
  await undecide(book, F1, name);
  assert.deepEqual(await linkCounts(book), { all: 3, found: 2, none: 0 });
  const kept = JSON.parse(fs.readFileSync(path.join(to, 'Timeline', F1, 'Photos library.json'), 'utf8')).photos[name];
  assert.deepEqual(Object.keys(kept), ['size']);
  await decide(book, F1, name, 'cb');
  assert.equal((await linkCounts(book)).found, 3);

  // Not arrived on this Mac: the links stay as they are.
  set({ items: [] });
  assert.equal((await matchAll(book, photos)).none, 3);
  assert.equal((await linkCounts(book)).found, 3);
  set();

  const entry = (await L.readLibrary(to))!.entries.find((e) => e.folder === F1)!;
  const want = { folder: F1, start: entry.start, end: entry.end, at: entry.at || null };
  const offered = await suggest(book, await entriesNow(), photos, want);
  assert.deepEqual(
    offered.map((o) => [o.cloud, o.near]),
    [
      ['ce', true],
      ['cd', null],
    ],
  );
  const [added] = await addFromPhotos(book, F1, offered.slice(0, 1));
  const media = await L.readMedia(L.entryDir(library, F1));
  assert.equal(media.find((m) => m.name === added)?.from, 'Photos');
  assert.deepEqual(
    (await suggest(book, await entriesNow(), photos, want)).map((o) => o.cloud),
    ['cd'],
  );
  await assert.rejects(addFromPhotos(book, F1, [{ ...offered[0], name: '../x.jpg' }]), /Unknown/);
});

test('a photo that is only in Photos can have a caption, a tag and a pet', async (t) => {
  const { f, small, to } = await family(t);
  await makeLight(f.library, to, { small: async () => small });
  const library = { root: to, timeline: path.join(to, 'Timeline') };
  const one = async () =>
    (await L.readLibrary(to))!.entries
      .find((e) => e.folder === F1)!
      .media.find((m) => m.name.endsWith('IMG_0001.jpg'))!;
  const { name, from } = await one();
  assert.equal(from, 'Photos');
  const [pet] = (await L.readLibrary(to))!.entries.find((e) => e.folder === F1)!.who;
  await changePhotos(library, F1, [name], { caption: 'A deeper hole', addTags: ['Garden'], addPets: [pet.id] });
  const now = await one();
  assert.deepEqual([now.caption, now.tags, now.pets?.length], ['A deeper hole', ['Garden'], 1]);
  await changePhotos(library, F1, [name], { caption: '', removeTags: ['Garden'], removePets: now.pets });
  const file = path.join(to, 'Timeline', F1, 'Photo details.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).photos[name], undefined);
});

test('photos for the days on a form, saved or not', async (t) => {
  const { f, home } = await family(t);
  const lib = path.join(home, 'library');
  fs.mkdirSync(lib);
  const one = (id: string, when: string, more = {}) => ({
    id,
    cloud: `c-${id}`,
    name: `${id}.JPG`,
    kind: 'photo',
    taken: Date.parse(when) / 1000,
    ...more,
  });
  const japan: [number, number] = [35, 135];
  const items = [
    one('before', '2031-05-01T14:59:00Z', { at: japan }),
    one('first', '2031-05-01T15:01:00Z', { at: japan }),
    // Nothing says where, so the place of the entry does.
    one('noplace', '2031-05-01T15:02:00Z'),
    one('last', '2031-05-03T14:59:00Z', { at: japan }),
    one('after', '2031-05-03T15:01:00Z', { at: japan }),
    one('gave', '2030-02-03T12:00:00Z', { at: [52.31, -0.62] }),
  ];
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items }));
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());
  const backend = new FolderBackend(f.library);
  const ask = async (start: string, end: string, more = {}) =>
    suggest(backend.links, (await backend.load())!.entries, photos, { folder: null, start, end, at: null, ...more });
  assert.deepEqual(
    (await ask('2031-05-02', '2031-05-03', { at: japan })).map((o) => [o.id, o.near]),
    [
      ['first', true],
      ['last', true],
      ['noplace', null],
    ],
  );
  assert.deepEqual(await ask('2032-01-01', '2032-01-02'), []);
  await assert.rejects(ask('2031-05-03', '2031-05-02'), /first and the last day/);
  await assert.rejects(ask('', '2031-05-02'), /first and the last day/);
  await assert.rejects(ask('2031-05-02', '2031-05-02', { folder: 'No such' }), /could not be found/);

  // One that another entry has says so, and nothing is written by looking.
  const before = all(f.root);
  const [gave] = await ask('2030-02-03', '2030-02-03');
  assert.equal(gave.other, undefined);
  assert.deepEqual(all(f.root), before);
  await addFromPhotos(backend.links, F1, [gave]);
  const { place } = (await L.readLibrary(f.root))!.entries.find((e) => e.folder === F1)!;
  assert.deepEqual(
    (await ask('2030-02-03', '2030-02-03')).map((o) => [o.id, o.other]),
    [['gave', place]],
  );
  assert.deepEqual(await ask('2030-02-03', '2030-02-03', { folder: F1 }), []);
});

test('a new light folder takes the place of a trial one, with nothing left of the trial', async (t) => {
  const { f, home, small, to } = await family(t);
  await makeLight(f.library, to, { small: async () => small });
  const lib = path.join(home, 'library');
  fs.mkdirSync(lib);
  put(path.join(lib, 'one.jpg'), 'picture-1.jpg');
  const size = (await facts(path.join(FIXTURES, 'picture-1.jpg'))).size;
  const item = {
    id: 'a',
    cloud: 'ca',
    name: 'IMG_0001.HEIC',
    kind: 'photo',
    taken: at('2030-02-02T10:00:00', 1),
    size,
  };
  fs.writeFileSync(
    path.join(lib, 'library.json'),
    JSON.stringify({ may: 'yes', items: [{ ...item, file: 'one.jpg' }] }),
  );
  const from = new FromPhotos([process.execPath, FAKE, lib], path.join(home, 'cache'));
  stopAtEnd(t, () => from.photos!.stop());
  const at1 = new FolderBackend({ root: to, timeline: path.join(to, 'Timeline') }).links;
  const name = '2030-02-02 10.00.00 IMG_0001.jpg';
  const video = '2030-02-04 10.00.00 IMG_0003.mp4';
  assert.equal((await matchAll(at1, from.photos!)).found, 1);
  await decide(at1, F1, video, null);
  await from.original(at1, F1, name);
  await assert.rejects(from.original(at1, F1, video));
  assert.equal(from.why(F1, video), 'unmatched');

  const root = path.join(home, 'OurPetSits');
  await makeLight(f.library, root, { small: async () => small });
  fs.rmSync(to, { recursive: true });
  from.forget();
  const at2 = new FolderBackend({ root, timeline: path.join(root, 'Timeline') }).links;
  assert.deepEqual(await linkCounts(at2), { all: 3, found: 0, none: 0 });
  assert.equal(from.why(F1, video), null);
  assert.equal((await matchAll(at2, from.photos!)).found, 1);
  assert.ok(fs.existsSync(await from.original(at2, F1, name)));
  assert.ok(!fs.existsSync(to), 'nothing is written where the trial was');
});

test('a photo from far away gets about the time it was there', () => {
  const name = localName({ taken: at('2030-02-05T22:00:00'), name: 'IMG_1.HEIC', kind: 'photo', at: [-37, 175] });
  assert.equal(name, '2030-02-06 10.00.00 IMG_1.HEIC');
});

test('a light folder keeps each sit’s status', async (t) => {
  const { f, small, to } = await family(t);
  const { entries } = (await L.readLibrary(f.root))!;
  await setStatus(f.library, entries[0], 'done', '2030-02-24');
  await makeLight(f.library, to, { small: async () => small });
  const read = await L.readLibrary(to);
  assert.deepEqual(
    read!.entries.map((e) => [e.status, e.statusOn]),
    (await L.readLibrary(f.root))!.entries.map((e) => [e.status, e.statusOn]),
  );
  assert.deepEqual([read!.entries[0].status, read!.entries[0].statusOn], ['done', '2030-02-24']);
});
