// Photos and videos the way an iPhone saves them, from the folder to what friends get.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { tempDir } from '../tmp.ts';
import { FIXTURES, launch, offlineCopy, openStory, prepare, prepareFolder, type Running } from './app.ts';

/** The colours in the four corners of the picture, which show which way up it is. */
const corners = (page: Page, src: string) =>
  page.evaluate(async (from) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = from;
    await img.decode();
    const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const at = (x: number, y: number) =>
      [...ctx.getImageData(c.width * x, c.height * y, 1, 1).data]
        .slice(0, 3)
        .map((v) => (v > 128 ? 1 : 0))
        .join('');
    return `${c.width > c.height ? 'wide' : 'tall'} ${at(0.05, 0.05)} ${at(0.95, 0.05)} ${at(0.05, 0.95)} ${at(0.95, 0.95)}`;
  }, src);
const UPRIGHT = 'tall 100 010 001 110';
const put = (all: string, from: string, name: string) =>
  fs.copyFileSync(path.join(FIXTURES, from), path.join(all, name));
const tile = ({ page }: Running, n: string) => page.locator('.tile', { has: page.locator(`img[data-src*="${n}"]`) });

test('iPhone photos: right way up, Live Photos together, and only plain JPEG and H.264 in a copy', async (t) => {
  const box = tempDir(t, 'pets-phone-');
  const to = path.join(box, 'copy');
  const p = await prepare(t, {
    store: true,
    family: (f) => {
      put(f.all, 'phone-on-its-side.heic', '2030-02-04 17.31.00 IMG_0041.HEIC');
      put(f.all, 'phone-live.mov', '2030-02-04 17.31.01 IMG_0041.MOV');
      put(f.all, 'phone-live.mov', '2030-02-04 18.00.00 IMG_0042.MOV');
    },
  });
  const r = await launch(t, p, { env: { PETSITS_SHARE_TO: to } });
  const { page, button } = r;
  await openStory(r);

  const media = async () =>
    page.evaluate(async () => {
      const x = await window.petsits!.load();
      return x.ok ? x.entries.flatMap((e) => e.media).filter((m) => m.name.includes('IMG_')) : [];
    });
  assert.deepEqual(
    (await media()).map((m) => [m.name.slice(20), !!m.clip]),
    [
      ['IMG_0041.HEIC', true],
      ['IMG_0042.MOV', false],
    ],
  );
  await tile(r, 'IMG_0041').scrollIntoViewIfNeeded();
  const small = await tile(r, 'IMG_0041').locator('img').getAttribute('data-src');
  assert.equal(await corners(page, small!), UPRIGHT);
  await tile(r, 'IMG_0041').locator('.open').click();
  const big = page.locator('.viewer .stage img');
  await big.waitFor();
  assert.equal(await corners(page, (await big.getAttribute('src'))!), UPRIGHT);
  await page.keyboard.press('Escape');

  for (const n of ['IMG_0041', 'IMG_0042']) await tile(r, n).locator('.tick').click();
  await page.getByText('Shared (2)').waitFor();
  await offlineCopy(r);
  await page.getByLabel(/isn’t over yet/).uncheck(); // the invented family lives in the future
  await button('Make the copy').click();
  await page.getByText('Your copy is ready').waitFor({ timeout: 60_000 });
  const photos = path.join(to, 'files', 'photos');
  const files = fs.readdirSync(photos);
  assert.equal(files.length, 4);
  for (const n of files) {
    const b = fs.readFileSync(path.join(photos, n));
    assert.ok(!/ftyp(heic|mif1|qt)|Exif|hvc1|hev1|\+52\.31|ISO6709/.test(b.toString('latin1')), n);
    if (n.endsWith('.mp4')) assert.match(b.toString('latin1'), /avc1/);
    else assert.equal(b.readUInt16BE(0), 0xffd8);
  }
});

test('in folder mode, a photo still being copied in is left as it is, and is there once it has all arrived', async (t) => {
  const r = await launch(t, await prepareFolder(t));
  const { page } = r;
  const whole = fs.readFileSync(path.join(FIXTURES, 'phone-on-its-side.heic'));
  const late = path.join(r.family.all, '2030-02-04 19.00.00 IMG_0043.HEIC');
  fs.writeFileSync(late, whole.subarray(0, 900));
  await page.reload();
  await openStory(r);
  assert.equal(fs.statSync(late).size, 900);
  fs.writeFileSync(late, whole);
  await page.reload();
  await openStory(r);
  await tile(r, 'IMG_0043').scrollIntoViewIfNeeded();
  assert.equal(await corners(page, (await tile(r, 'IMG_0043').locator('img').getAttribute('data-src'))!), UPRIGHT);
});
