// What an iPhone saves: HEIC photos, and Live Photos with a second or two of video beside them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { takenAt } from '../../src/main/facts.ts';
import { ALL, readMedia, SELECTED } from '../../src/main/library.ts';
import { compareFiles, photoSizes, trashPhotos } from '../../src/main/save.ts';
import { tidy } from '../../src/main/tidy-cache.ts';
import { F1, makeFamily } from './family.ts';

const HEIC = path.join(import.meta.dirname, '..', 'fixtures', 'phone-on-its-side.heic');

test('a Live Photo is one thing, and nothing else is hidden', async (t) => {
  const f = makeFamily();
  t.after(() => fs.rmSync(f.root, { recursive: true }));
  const put = (n: string, sub = ALL) => fs.writeFileSync(path.join(f.dir, sub, n), n);
  for (const n of [
    '2030-02-03 09.00.00 IMG_0001.HEIC',
    '2030-02-03 09.00.02 IMG_0001.MOV', // its clip
    '2030-02-03 10.00.00 IMG_0002.HEIC',
    '2030-02-03 18.00.01 IMG_0002.MOV', // its clip, written in another time zone
    '2030-02-03 11.00.00 IMG_0003.HEIC',
    '2030-02-03 11.12.00 IMG_0003.MOV', // another phone's video, with the same number
    '2030-02-03 12.00.00 IMG_0004.MOV', // no photo
    '2030-02-03 13.00.00 Garden.jpg',
    '2030-02-03 13.00.00 Garden.mov', // named by a person
    '2030-02-03 14.00.00 IMG_0005.HEIC',
    '2030-02-03 14.00.00 IMG_0005.JPG',
    '2030-02-03 14.00.00 IMG_0005.MOV', // shared by both
    '2030-02-03 15.00.00 IMG_0006.HEIC',
    '2030-02-03 15.00.00 IMG_0006.MOV', // selected by someone
  ])
    put(n);
  put('2030-02-03 15.00.00 IMG_0006.MOV', SELECTED);
  const media = await readMedia(f.dir);
  assert.deepEqual(
    media.filter((m) => m.kind === 'video').map((m) => m.name.slice(20)),
    ['IMG_0003.MOV', 'IMG_0004.MOV', 'Garden.mov', 'IMG_0006.MOV'],
  );
  assert.equal(media.filter((m) => m.clip).length, 4);

  const gone: string[] = [];
  const trash = async (file: string) => {
    gone.push(path.basename(file).slice(20));
    fs.rmSync(file);
  };
  await trashPhotos(f.library, F1, ['2030-02-03 14.00.00 IMG_0005.JPG'], trash);
  assert.deepEqual(gone, ['IMG_0005.JPG'], 'the clip still has a picture');
  await trashPhotos(f.library, F1, ['2030-02-03 14.00.00 IMG_0005.HEIC'], trash);
  assert.deepEqual(gone.slice(1), ['IMG_0005.HEIC', 'IMG_0005.MOV']);
});

test('the size and date of a HEIC are read without opening it, the right way up', async (t) => {
  const f = makeFamily();
  t.after(() => fs.rmSync(f.root, { recursive: true }));
  for (const sub of [ALL, SELECTED]) fs.copyFileSync(HEIC, path.join(f.dir, sub, 'IMG_0009.HEIC'));
  assert.deepEqual(await photoSizes(f.library, F1), { 'IMG_0009.HEIC': { w: 480, h: 640 } });
  const { info } = await compareFiles(f.library, F1);
  assert.equal(info['IMG_0009.HEIC'].h, 640);
  assert.equal(takenAt(fs.readFileSync(HEIC), 'IMG_0009.HEIC'), '2030-02-04 17.31.00');
});

test('the app’s own pictures are cleared out, longest unseen first', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  for (let i = 0; i < 10; i++) {
    fs.writeFileSync(path.join(dir, `${i}.jpg`), Buffer.alloc(100));
    fs.utimesSync(path.join(dir, `${i}.jpg`), 1000 + i, 1000 + i);
  }
  assert.equal(await tidy(dir, 1000), 0);
  assert.equal(await tidy(dir, 500), 6);
  assert.deepEqual(fs.readdirSync(dir), ['6.jpg', '7.jpg', '8.jpg', '9.jpg']);
  assert.equal(await tidy(path.join(dir, 'none'), 1), 0);
});
