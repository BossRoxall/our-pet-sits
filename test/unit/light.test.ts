import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { addFromPhotos, decide, linkCounts, localName, matchAll, suggest } from '../../src/main/connect.ts';
import { facts } from '../../src/main/facts.ts';
import * as L from '../../src/main/library.ts';
import { makeLight } from '../../src/main/light.ts';
import { Photos } from '../../src/main/photos.ts';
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
  const f = makeFamily();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-light-'));
  t.after(() => {
    fs.rmSync(f.root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });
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

test('where a photo was taken is read from its tags', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-gps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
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
  const size = (await facts(path.join(FIXTURES, 'picture-1.jpg'))).size;
  const video = (await facts(path.join(FIXTURES, 'clip.mp4'))).size;
  const lib = path.join(home, 'library');
  fs.mkdirSync(lib);
  const items = [
    { id: 'a', cloud: 'ca', name: 'IMG_0001.HEIC', kind: 'photo', taken: at('2030-02-02T10:00:00', 1), size },
    // Cropped since.
    { id: 'b', cloud: 'cb', name: 'IMG_0002.JPG', kind: 'photo', taken: at('2030-02-03T10:00:00', 1), size: [9, 9] },
    { id: 'c', cloud: 'cc', name: 'IMG_0003.MP4', kind: 'video', taken: at('2030-02-04T10:00:00', 1), size: video },
    { id: 'd', cloud: 'cd', name: 'IMG_0004.JPG', kind: 'photo', taken: at('2030-02-05T10:00:00'), size: [40, 30] },
    { id: 'e', cloud: 'ce', name: 'IMG_0005.JPG', kind: 'photo', taken: at('2030-02-05T12:00:00'), at: [52.31, -0.62] },
    { id: 'f', cloud: 'cf', name: 'IMG_0006.JPG', kind: 'photo', taken: at('2030-02-20T12:00:00') },
  ];
  const set = (more = {}) =>
    fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items, ...more }));
  set();
  const photos = new Photos([process.execPath, FAKE, lib]);
  t.after(() => photos.stop());

  assert.equal((await matchAll(library, photos, { only: 1 })).found, 1);
  const r = await matchAll(library, photos);
  assert.equal(r.found, 1);
  assert.deepEqual(
    r.near.map((n) => [n.name.slice(20), n.like.map((l) => [l.cloud, l.why])]),
    [['IMG_0002.jpg', [['cb', 'size']]]],
  );
  assert.deepEqual(await linkCounts(library), { all: 3, found: 2 });

  const name = '2030-02-03 10.00.00 IMG_0002.jpg';
  await decide(library, F1, name, null);
  assert.deepEqual(await matchAll(library, photos), { found: 0, near: [], none: 0 });
  await decide(library, F1, name, 'cb');
  assert.equal((await linkCounts(library)).found, 3);

  // Not arrived on this Mac: the links stay as they are.
  set({ items: [] });
  assert.equal((await matchAll(library, photos)).none, 3);
  assert.equal((await linkCounts(library)).found, 3);
  set();

  const offered = await suggest(library, photos, F1);
  assert.deepEqual(
    offered.map((o) => [o.cloud, o.near]),
    [
      ['ce', true],
      ['cd', null],
    ],
  );
  const [added] = await addFromPhotos(library, F1, offered.slice(0, 1));
  const media = await L.readMedia(L.entryDir(library, F1));
  assert.equal(media.find((m) => m.name === added)?.from, 'Photos');
  assert.deepEqual(
    (await suggest(library, photos, F1)).map((o) => o.cloud),
    ['cd'],
  );
  await assert.rejects(addFromPhotos(library, F1, [{ ...offered[0], name: '../x.jpg' }]), /Unknown/);
});

test('a photo from far away gets about the time it was there', () => {
  const name = localName({ taken: at('2030-02-05T22:00:00'), name: 'IMG_1.HEIC', kind: 'photo', at: [-37, 175] });
  assert.equal(name, '2030-02-06 10.00.00 IMG_1.HEIC');
});
