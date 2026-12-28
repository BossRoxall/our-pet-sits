import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { FromPhotos } from '../../src/main/from-photos.ts';
import type * as L from '../../src/main/library.ts';
import { Photos } from '../../src/main/photos.ts';
import { fingerprint } from '../../src/shared/similar.ts';
import { flip, rgbaFor } from '../prints.ts';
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

/** Changes some of library.json and keeps the rest, such as what was added. */
function change(dir: string, o: object) {
  const file = path.join(dir, 'library.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...o }));
}
const asked = (dir: string) =>
  fs
    .readFileSync(path.join(dir, 'asked.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** How many bits of two prints differ. */
function far(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const x = fingerprint(a).bits;
  const y = fingerprint(b).bits;
  return x.reduce((n, bit, i) => n + (bit === y[i] ? 0 : 1), 0);
}
const ids = (items: { id: string }[]) => items.map((i) => i.id);

test('prints come from files and from items', async (t) => {
  const { photos, dir } = library(t);
  const one = path.join(dir, 'one.jpg');
  const other = path.join(dir, 'other.jpg');
  fs.writeFileSync(other, 'another picture');
  const file = await photos.print({ path: one });
  assert.equal(file.rgba?.length, 1088);
  assert.deepEqual(file.size, [40, 30]);
  assert.equal(file.animated, false);
  assert.deepEqual((await photos.print({ id: 'here-3' })).rgba, file.rgba);
  assert.deepEqual((await photos.print({ path: one })).rgba, file.rgba);
  // NEAR.bits from Task 3; until then alike's 34.
  assert.ok(far(file.rgba!, (await photos.print({ path: other })).rgba!) > 34);

  const bits = flip(new Uint8Array(256), 40);
  change(dir, {
    prints: { [sha(other)]: Buffer.from(rgbaFor(bits)).toString('base64') },
    sizes: { [sha(other)]: [30, 40] },
  });
  const given = await photos.print({ path: other });
  assert.deepEqual(fingerprint(given.rgba!).bits, bits);
  assert.deepEqual(given.size, [30, 40]);
  await assert.rejects(photos.print({ path: path.join(dir, 'moving.gif') }), why('failed')); // not there yet
  fs.writeFileSync(path.join(dir, 'moving.gif'), 'frames');
  assert.equal((await photos.print({ path: path.join(dir, 'moving.gif') })).animated, true);

  const clip = path.join(dir, 'clip.mp4');
  fs.writeFileSync(clip, 'a clip');
  assert.deepEqual(await photos.print({ path: clip }), { size: [40, 30], duration: 3 });
  change(dir, { durations: { [sha(clip)]: 7.5 } });
  assert.equal((await photos.print({ path: clip })).duration, 7.5);

  const lib = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'));
  change(dir, { items: [{ ...lib.items[0], unreadable: true }] });
  await assert.rejects(photos.print({ id: 'here-0' }), why('failed'));
});

test('find narrows by size and by duration, sees hidden ones, and stops at its limit', async (t) => {
  const { photos, dir } = library(t);
  const item = (id: string, size: [number, number], more: object = {}) => ({
    id,
    cloud: `c-${id}`,
    kind: 'photo',
    taken: 1000,
    size,
    file: 'one.jpg',
    ...more,
  });
  change(dir, {
    items: [
      item('a', [40, 30]),
      item('b', [30, 40]),
      item('c', [50, 30]),
      item('short', [60, 20], { kind: 'video', duration: 4 }),
      item('long', [50, 30], { kind: 'video', duration: 9 }),
    ],
  });
  assert.deepEqual(ids(await photos.find({ w: 40, h: 30 }, 10)), ['a', 'b']);
  const [found] = await photos.find({ dmin: 3.5, dmax: 4.5 }, 10);
  assert.deepEqual(found, { id: 'short', cloud: 'c-short', kind: 'video', taken: 1000, size: [60, 20], duration: 4 });
  for (const q of asked(dir).filter((q) => q.do === 'list')) {
    assert.equal('from' in q || 'until' in q, false);
    assert.equal(q.all, true);
    assert.equal(q.limit, 10);
  }

  change(dir, { items: [item('a', [40, 30]), item('hidden', [40, 30], { hidden: true })] });
  assert.deepEqual(ids(await photos.find({ w: 40, h: 30 }, 10)), ['a', 'hidden']);
  assert.deepEqual(ids(await photos.list(0, 9999)), ['a']);
  assert.deepEqual(ids(await photos.list(0, 9999, undefined, undefined, { all: true })), ['a', 'hidden']);
  assert.equal(asked(dir).at(-1).all, true);
  assert.deepEqual(ids(await photos.find({ w: 30, h: 40 }, 1)), ['a']);
});

test('add puts one item in and says its ids', async (t) => {
  const { photos, dir } = library(t);
  const file = path.join(dir, 'from an email.jpg');
  fs.writeFileSync(file, 'a picture from an email');
  assert.deepEqual(await photos.add(file, 'photo', 'Garden.jpg'), { local: 'added-1', cloudId: 'added-cloud-1' });
  assert.deepEqual(asked(dir).at(-1), { do: 'add', path: file, kind: 'photo', name: 'Garden.jpg', n: 1 });
  const items = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8')).items;
  assert.equal(items.length, 451);
  const { file: copy, ...added } = items.at(-1);
  assert.deepEqual(added, {
    id: 'added-1',
    cloud: 'added-cloud-1',
    name: 'Garden.jpg',
    kind: 'photo',
    size: [40, 30],
    taken: 0,
  });
  assert.equal(fs.readFileSync(path.join(dir, copy), 'utf8'), 'a picture from an email');
  assert.deepEqual(await photos.clouds(['added-1']), { 'added-1': 'added-cloud-1' });

  change(dir, { addNoCloud: true });
  assert.deepEqual(await photos.add(file, 'video', 'Garden.mov'), { local: 'added-2' });
  change(dir, { addNoCloud: false, addFails: true });
  await assert.rejects(photos.add(file, 'photo', 'Garden.jpg'), { why: 'failed', sure: true });
  // An answer that never comes leaves it unknown: not sure, and never asked again.
  change(dir, { addFails: false, addLost: true });
  await assert.rejects(photos.add(file, 'photo', 'Garden.jpg', 200), { why: 'failed', sure: false });
  assert.equal(asked(dir).filter((q) => q.do === 'add').length, 4);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8')).items.length, 453);
});

test('add, find and the lookup’s list need full access', async (t) => {
  const { photos, dir, set } = library(t, { may: 'some' });
  const file = path.join(dir, 'one.jpg');
  await assert.rejects(photos.add(file, 'photo', 'one.jpg'), { why: 'denied', sure: true });
  await assert.rejects(photos.find({ w: 40, h: 30 }, 10), why('denied'));
  await assert.rejects(photos.list(0, 9999, undefined, undefined, { all: true }), why('denied'));
  assert.equal((await photos.list(1000, 1001)).length, 2);
  set({ may: 'no' });
  await assert.rejects(photos.add(file, 'photo', 'one.jpg'), { why: 'denied', sure: true });
});

test('clouds answers local ids that have one', async (t) => {
  const { photos, dir } = library(t);
  const lib = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'));
  const { cloud: _c, ...none } = { ...lib.items[0], id: 'no-cloud' };
  change(dir, { items: [...lib.items, none] });
  assert.deepEqual(await photos.clouds(['here-1', 'no-cloud', 'nobody', 'here-2']), {
    'here-1': 'all-1',
    'here-2': 'all-2',
  });
});

test('an original is asked for as it is now, or as it was', async (t) => {
  const { photos, dir, to } = library(t);
  await photos.original('here-3', to, false);
  await photos.original('here-3', to, false, undefined, undefined, false);
  assert.deepEqual(
    asked(dir).map((q) => q.edited),
    [true, false],
  );
});

/** Where the block that starts at the first `{` after `from` ends. */
function blockOf(code: string, from: number) {
  const open = code.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    if (code[i] === '}' && --depth === 0) return { open, close: i };
  }
  throw new Error('no end to the block');
}
/** Where `word` is, each time. */
function everywhere(code: string, word: string) {
  const at: number[] = [];
  for (let i = code.indexOf(word); i >= 0; i = code.indexOf(word, i + 1)) at.push(i);
  return at;
}

/** The one closure of `addOne` that changes Photos, as it must read, with the whitespace made plain. */
const ADD_CHANGE =
  'let made = PHAssetCreationRequest.forAsset() let o = PHAssetResourceCreationOptions() o.originalFilename = name ' +
  'o.shouldMoveFile = false made.addResource(with: kind == "video" ? .video : .photo, ' +
  'fileURL: URL(fileURLWithPath: path), options: o) local = made.placeholderForCreatedAsset?.localIdentifier';

/** Fails unless this source can add one item from one file, and change or delete nothing. */
function checkHelper(swift: string) {
  const code = swift.replace(/\/\/.*$/gm, '');
  const defined = everywhere(code, 'func addOne');
  assert.equal(defined.length, 1);
  const body = blockOf(code, defined[0]);
  // Exactly one change, and its closure is exactly this: nothing can be added to it without this test failing.
  const changes = everywhere(code, 'performChanges');
  assert.equal(changes.length, 1, 'performChanges');
  assert.ok(changes[0] > body.open && changes[0] < body.close, 'performChanges is in addOne');
  const change = blockOf(code, changes[0]);
  assert.equal(
    code
      .slice(change.open + 1, change.close)
      .replace(/\s+/g, ' ')
      .trim(),
    ADD_CHANGE,
  );
  assert.equal(everywhere(code, 'PHAssetCreationRequest').length, 1, 'PHAssetCreationRequest');
  assert.equal(everywhere(code, 'PHAssetCreationRequest.forAsset()').length, 1, 'forAsset()');
  assert.equal(everywhere(code, 'addResource(').length, 1, 'addResource(');
  const calls = everywhere(code, 'addOne(').filter((i) => !code.slice(0, i).endsWith('func '));
  assert.equal(calls.length, 1);
  const [add] = everywhere(code, 'case "add"');
  assert.equal(everywhere(code, 'case "add"').length, 1);
  const end = add + 1 + code.slice(add + 1).search(/\bcase "|\bdefault:/);
  assert.ok(calls[0] > add && calls[0] < end, 'addOne is called from the add request only');
  for (const word of [
    'ChangeRequest',
    'PHAssetChangeRequest',
    'PHAssetCollectionChangeRequest',
    'PHContentEditing',
    'canHandleAdjustmentData',
    'creationRequestForAsset',
    'PHAssetCreationRequest(',
    'revertAssetContentToOriginal',
    'isHidden',
    'isFavorite',
    '.location =',
    'creationDate =',
    'deleteAssets',
    'addOnly',
    'Process(',
    'URLSession',
  ])
    assert.ok(!code.includes(word), word);
}

const helperSource = () =>
  fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'photos', 'helper.swift'), 'utf8');

test('the real helper adds and does nothing else to a library', () => {
  checkHelper(helperSource());
});

test('the check on the helper refuses a change to an existing item', () => {
  const swift = helperSource();
  const line = '    local = made.placeholderForCreatedAsset?.localIdentifier';
  assert.ok(swift.includes(line));
  for (const more of [
    'PHAssetCreationRequest(for: asset("x")!).isHidden = true',
    'made.addResource(with: .photo, fileURL: URL(fileURLWithPath: path), options: o)',
    'PHAssetChangeRequest.deleteAssets([])',
  ])
    assert.throws(() => checkHelper(swift.replace(line, `${line}\n    ${more}`)), more);
});
