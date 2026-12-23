import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { Photos } from '../../src/main/photos.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
function library(t: TestContext, more: object = {}, quiet?: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-photos-'));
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
  t.after(() => {
    photos.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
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
