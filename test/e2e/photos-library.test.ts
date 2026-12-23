// Photos that are in the Photos library and not in the folder. An invented library stands in for it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { FIXTURES, openStory, start } from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
type Extra = Record<string, unknown>;
/** Two that can be had, one only in iCloud, one nobody has matched. */
export function invented(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of ['picture-2.jpg', 'picture-3.jpg', 'phone-on-its-side.heic', 'clip.mp4'])
    fs.copyFileSync(path.join(FIXTURES, f), path.join(dir, f));
  const items = [
    {
      id: 'h1',
      cloud: 'c1',
      name: 'IMG_0101.HEIC',
      kind: 'photo',
      file: 'phone-on-its-side.heic',
      small: 'picture-2.jpg',
    },
    { id: 'h2', cloud: 'c2', name: 'IMG_0102.JPG', kind: 'photo', file: 'picture-3.jpg', away: true },
    { id: 'h3', cloud: 'c3', name: 'IMG_0103.MP4', kind: 'video', file: 'clip.mp4', small: 'picture-2.jpg' },
  ];
  const set = (more: Extra = {}) =>
    fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ may: 'yes', items, ...more }));
  set();
  return { dir, set, env: { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, dir]) } };
}
const LINKS = {
  '2030-02-03 11.00.00 IMG_0101.HEIC': { cloud: 'c1', later: 'kept' },
  '2030-02-03 11.05.00 IMG_0102.JPG': { cloud: 'c2' },
  '2030-02-03 11.10.00 IMG_0103.MP4': { cloud: 'c3' },
  '2030-02-03 11.15.00 IMG_0104.JPG': { size: [40, 30] },
};

test('photos kept in Photos: seen, opened, selected and taken out, with clear words when they can’t be had', async (t) => {
  const lib = invented(t);
  lib.set({ offline: true });
  const r = await start(t, lib.env);
  const { page, button, family } = r;
  const file = path.join(family.dir, 'Photos library.json');
  fs.writeFileSync(file, JSON.stringify({ format: 1, photos: LINKS }));
  fs.writeFileSync(
    path.join(family.dir, 'Photo details.json'),
    JSON.stringify({ format: 1, photos: { '2030-02-03 11.05.00 IMG_0102.JPG': { caption: 'Pip by the mill' } } }),
  );
  await page.reload();
  await openStory(r);
  await button(/^All \(/).click();
  const tile = (n: string) =>
    page
      .locator('.tile', { has: page.locator(`img[data-src*="${n}"], .unreadable`) })
      .filter({ has: page.locator(`[data-src*="${n}"]`) });
  await page.waitForFunction(() => {
    const i = document.querySelector<HTMLImageElement>('img[data-src*="IMG_0101"]');
    return i?.complete && i.naturalWidth > 0;
  });

  // A HEIC from Photos opens as a picture.
  await tile('IMG_0101').locator('.open').click();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.stage > img')?.naturalWidth);
  // The next is only in iCloud, and there is no internet. Then there is.
  await page.keyboard.press('ArrowRight');
  await page.locator('.getting', { hasText: 'The full one is in iCloud' }).waitFor();
  assert.equal(await page.locator('.viewer .about input').first().inputValue(), 'Pip by the mill');
  const [says, bar] = [
    await page.locator('.getting').boundingBox(),
    await page.locator('.viewer .about').boundingBox(),
  ];
  assert.ok(says && bar && says.y + says.height <= bar.y, 'the words are above the caption, not under it');
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/away.png` : undefined });
  lib.set();
  await page.locator('.getting').getByRole('button', { name: 'Try again' }).click();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.stage > img')?.naturalWidth);
  // Selecting brings the original here, under its own name.
  await page.locator('.viewer .top').getByRole('button', { name: 'Select' }).click();
  await page.locator('.viewer .top').getByRole('button', { name: 'Selected' }).waitFor();
  const chosen = path.join(family.dir, 'Selected images', '2030-02-03 11.05.00 IMG_0102.JPG');
  assert.deepEqual(fs.readFileSync(chosen), fs.readFileSync(path.join(FIXTURES, 'picture-3.jpg')));
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('.stage > video')?.readyState || 0) >= 2);
  await page.keyboard.press('ArrowRight');
  await page.locator('.getting', { hasText: 'hasn’t been found in Photos' }).waitFor();
  await page.keyboard.press('Escape');

  // Nothing was ever asked of Photos but to look.
  const asked = fs
    .readFileSync(path.join(lib.dir, 'asked.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).do);
  assert.deepEqual([...new Set(asked)].sort(), ['here', 'original', 'small']);

  // Taking one out of the entry leaves Photos alone, and it stays out.
  await button('Edit').first().click();
  await page.getByRole('checkbox', { name: 'Remove 2030-02-03 11.00.00 IMG_0101.HEIC' }).check();
  await button('Take 1 photo out').click();
  const ask = page.getByRole('dialog', { name: 'Take 1 photo out of this entry?' });
  await ask.getByText('nothing changes there').waitFor();
  await ask.getByRole('button', { name: 'Take out' }).click();
  await page.getByText('1 photo taken out of this entry.').waitFor();
  const after = JSON.parse(fs.readFileSync(file, 'utf8')).photos;
  assert.deepEqual(after['2030-02-03 11.00.00 IMG_0101.HEIC'], { cloud: 'c1', later: 'kept', out: true });
  assert.equal(Object.keys(after).length, 4);
  const media = await page.evaluate(async () => {
    const all = await window.petsits!.load();
    return all.ok ? all.entries.flatMap((e) => e.media.map((m) => `${m.from}: ${m.name}`)) : [];
  });
  assert.ok(!media.some((m) => m.includes('IMG_0101')));
  assert.ok(media.includes('Selected images: 2030-02-03 11.05.00 IMG_0102.JPG'));
});

test('with Photos turned off everything that is in the folder still works', async (t) => {
  const lib = invented(t);
  lib.set({ may: 'no' });
  const r = await start(t, lib.env);
  fs.writeFileSync(path.join(r.family.dir, 'Photos library.json'), JSON.stringify({ photos: LINKS }));
  const small = path.join(r.family.dir, 'Small pictures');
  fs.mkdirSync(small);
  fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(small, '2030-02-03 11.05.00 IMG_0102.JPG.jpg'));
  await r.page.reload();
  await openStory(r);
  await r.button(/^All \(/).click();
  const seen = r.page.locator('img[data-src*="IMG_0102"]');
  await seen.scrollIntoViewIfNeeded();
  await r.page.waitForFunction(
    () => document.querySelector<HTMLImageElement>('img[data-src*="IMG_0102"]')?.naturalWidth,
  );
  await seen.click();
  await r.page.locator('.getting', { hasText: 'isn’t allowed to look in Photos' }).waitFor();
  await r.page.waitForFunction(() => document.querySelector<HTMLImageElement>('.away img')?.naturalWidth);
});
