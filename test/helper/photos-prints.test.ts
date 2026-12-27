// The real helper's prints of real files. It builds the helper and asks only for prints of files, which needs no
// permission and never reaches Photos. Run with `npm run test:helper`, on a Mac with Xcode's command line tools.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { makePhotosHelper } from '../../scripts/lib/photos-helper.mjs';
import { Photos } from '../../src/main/photos.ts';
import { alike, close, fingerprint, type Look, SURE } from '../../src/shared/similar.ts';
import { makeTemp, removeTemp } from '../tmp.ts';

const fixture = (name: string) => path.join(import.meta.dirname, '..', 'fixtures', name);
const dir = makeTemp('pets-helper-');
let photos: Photos;
before(() => {
  photos = new Photos([makePhotosHelper(process.arch, 'test', dir)]);
});
after(() => {
  photos?.stop();
  removeTemp(dir);
});

async function look(file: string): Promise<Look> {
  const { rgba } = await photos.print({ path: file });
  assert.equal(rgba?.length, 1088, file);
  return { name: file, sharp: 0, ...fingerprint(rgba!) };
}

// If a smaller copy isn't within SURE, that is for measuring real libraries to settle, never a reason to move SURE.
test('a smaller copy, and a HEIC saved as a JPG, look alike', async () => {
  assert.ok(close(await look(fixture('picture-1.jpg')), await look(fixture('picture-1-smaller.jpg')), SURE));
  assert.ok(alike(await look(fixture('picture-5.heic')), await look(fixture('picture-5.jpg'))));
  assert.ok(!alike(await look(fixture('picture-1.jpg')), await look(fixture('picture-2.jpg'))));
});

test('sizes are the way up a picture is shown', async () => {
  assert.deepEqual((await photos.print({ path: fixture('picture-1.jpg') })).size, [800, 600]);
  const phone = await photos.print({ path: fixture('phone-on-its-side.heic') });
  assert.deepEqual(phone.size, [480, 640]);
  assert.equal(phone.animated, false);
});

test('a picture that moves says so', async () => {
  // One black pixel, shown twice for a tenth of a second each.
  const head = '474946383961' + '01000100' + '800000' + '000000ffffff';
  const frame = '21f904000a000000' + '2c000000000100010000' + '0202440100';
  const gif = Buffer.from(`${head}${frame}${frame}3b`, 'hex');
  const file = path.join(dir, 'moving.gif');
  fs.writeFileSync(file, gif);
  assert.equal((await photos.print({ path: file })).animated, true);
});

test('a video gives its length and size, and a file that is neither is a failure', async () => {
  const clip = await photos.print({ path: fixture('clip.mp4') });
  assert.ok(clip.duration! > 0);
  assert.ok(clip.size && clip.size[0] > 0 && clip.size[1] > 0);
  assert.equal(clip.rgba, undefined);
  const text = path.join(dir, 'notes.txt');
  fs.writeFileSync(text, 'not a picture');
  await assert.rejects(photos.print({ path: text }), { why: 'failed' });
});
