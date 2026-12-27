import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { FromPhotos } from '../../src/main/from-photos.ts';
import type * as L from '../../src/main/library.ts';
import { Photos } from '../../src/main/photos.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';

const X = '2030-02-01 to 2030-02-05 - England - Little Marrow';
const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
function library(t: TestContext, more: object = {}, quiet?: number) {
  const dir = tempDir(t, 'pets-photos-');
  const items = Array.from({ length: 450 }, (_, i) => ({
    id: `here-${i}`,
    cloud: `all-${i}`,
    name: `IMG_${i}.JPG`,
    kind: 'photo',
    taken: 1000 + i,
    size: [40, 30],
    file: 'one.jpg',
    away: i === 7,
  }));
  fs.writeFileSync(path.join(dir, 'one.jpg'), 'a picture');
  const set = (extra: object) =>
    fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ may: 'yes', items, ...more, ...extra }));
  set({});
  const photos = new Photos([process.execPath, FAKE, dir], quiet);
  stopAtEnd(t, () => photos.stop());
  return { photos, dir, set, to: path.join(dir, 'out.jpg') };
}
const why = (e: string) => ({ why: e });

test('the helper lists, finds and hands over, many at once', async (t) => {
  const { photos, to } = library(t);
  assert.equal(await photos.may(), 'yes');
  const heard: number[] = [];
  const [items, { ids }] = await Promise.all([
    photos.list(1000, 1409, (n) => heard.push(n)),
    photos.here(['all-3', 'all-999']),
    photos.small('here-3', 560, to, false),
  ]);
  assert.equal(items.length, 410);
  assert.deepEqual(heard, [200, 400, 410, 410]);
  assert.deepEqual(ids, { 'all-3': 'here-3' });
  assert.equal(fs.readFileSync(to, 'utf8'), 'a picture');
});

test('a whole library is looked up in lots', async (t) => {
  const { photos, dir } = library(t);
  const { ids } = await photos.here(Array.from({ length: 1200 }, (_, i) => `all-${i}`));
  assert.equal(Object.keys(ids).length, 450);
  assert.equal(fs.readFileSync(path.join(dir, 'asked.txt'), 'utf8').trim().split('\n').length, 3);
});

test('here says which it has no item for', async (t) => {
  const { photos } = library(t);
  assert.deepEqual(await photos.here(['all-3', 'all-999']), {
    ids: { 'all-3': 'here-3' },
    several: [],
    missing: ['all-999'],
  });
});

test('a HEIC in Photos that has the name of a JPG here is handed over as a JPG', async (t) => {
  const { photos, dir } = library(t);
  fs.copyFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'picture-5.heic'), path.join(dir, 'one.jpg'));
  photos.stop();
  const entry = path.join(dir, 'lib', 'Timeline', X);
  fs.mkdirSync(entry, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lib', 'timeline.csv'), 'Order\r\n');
  fs.writeFileSync(
    path.join(entry, 'Photos library.json'),
    JSON.stringify({ photos: { 'a.JPG': { cloud: 'all-1' }, 'a.HEIC': { cloud: 'all-2' } } }),
  );
  let made = 0;
  const from = new FromPhotos([process.execPath, FAKE, dir], path.join(dir, 'cache'), undefined, async (heic, to) => {
    made++;
    assert.match(heic, /\.heic$/);
    fs.writeFileSync(to, 'a jpeg');
  });
  stopAtEnd(t, () => from.photos!.stop());
  const lib: L.Library = { root: path.join(dir, 'lib'), timeline: path.join(dir, 'lib', 'Timeline') };
  const jpg = await from.original(new FolderBackend(lib).links, X, 'a.JPG');
  assert.equal(fs.readFileSync(jpg, 'utf8'), 'a jpeg');
  assert.match(jpg, /\.jpg$/);
  assert.match(await from.original(new FolderBackend(lib).links, X, 'a.HEIC'), /\.heic$/);
  assert.equal(made, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'cache')).length, 2); // nothing left over
});

test('every way it can go wrong has a name', async (t) => {
  const { photos, set, to } = library(t);
  await assert.rejects(photos.original('nobody', to, true), why('gone'));
  await assert.rejects(photos.original('here-7', to, false), why('away'));
  set({ offline: true });
  await assert.rejects(photos.original('here-7', to, true), why('offline'));
  set({ may: 'no' });
  await assert.rejects(photos.list(0, 9999), why('denied'));
  set({ may: 'ask', afterAsking: 'no' });
  assert.equal(await photos.may(), 'ask');
  assert.equal(await photos.askToLook(), 'no');
});

test('it can be stopped, may crash, and is started again', async (t) => {
  const { photos, set, to } = library(t, {}, 400);
  set({ slow: 100 });
  const stop = new AbortController();
  const list = photos.list(0, 9999, () => stop.abort(), stop.signal);
  await assert.rejects(list, why('cancelled'));
  // biome-ignore lint/complexity/useLiteralKeys: private on purpose
  await assert.rejects(photos['ask']({ do: 'crash' }), why('failed'));
  await photos.small('here-3', 560, to, false);
  set({ silent: true });
  await assert.rejects(photos.small('here-3', 560, to, false), why('failed'));
});

test('the real helper has nothing in it that could change a library', () => {
  const swift = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'photos', 'helper.swift'), 'utf8');
  const code = swift.replace(/\/\/.*$/gm, '');
  for (const word of [
    'performChanges',
    'ChangeRequest',
    'PHContentEditing',
    'canHandleAdjustmentData',
    'creationRequest',
    'deleteAssets',
    'addOnly',
    'Process(',
    'URLSession',
  ])
    assert.ok(!code.includes(word), word);
});
