import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { FIXTURES, offlineCopy, openStory, start } from './app.ts';

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });

/** How much of the map is exactly this colour, from what is really on the screen. */
async function share(page: Page, colour: string, where = '.globe-wrap') {
  const png = (await page.locator(where).screenshot()).toString('base64');
  return page.evaluate(
    async ([data, want]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.fillStyle = want.startsWith('--') ? getComputedStyle(document.documentElement).getPropertyValue(want) : want;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      ctx.drawImage(img, 0, 0);
      const { data: px } = ctx.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < px.length; i += 4)
        if (Math.abs(px[i] - r) + Math.abs(px[i + 1] - g) + Math.abs(px[i + 2] - b) < 9) n++;
      return n / (px.length / 4);
    },
    [png, colour],
  );
}
async function covers(page: Page, colour: string, least: number, what: string, where?: string) {
  let part = 0;
  for (let i = 0; i < 40; i++) {
    part = await share(page, colour, where);
    if (part > least) return;
    await page.waitForTimeout(150);
  }
  assert.fail(`${what}: ${(part * 100).toFixed(1)}% of the map`);
}

test('a shared copy opens from the disk, only looks, and holds nothing private', async (t) => {
  const box = tempDir(t, 'pets-share-');
  const to = path.join(box, 'Our Pet Sits copy');
  const r = await start(t, { PETSITS_SHARE_TO: to });
  const { page, button } = r;
  await openStory(r);
  for (const n of [5, 4, 3]) await page.locator('.tile .tick').nth(n).click(); // the video, the HEIC and one JPEG
  await page.getByText('Shared (3)').waitFor();
  // One photo that goes with the copy has something said about it, and so has one that doesn't.
  const viewer = page.locator('.viewer');
  const say = async (n: number, caption: string, tag: string) => {
    await page.locator('.tile .open').nth(n).click();
    await viewer.getByLabel('Caption', { exact: true }).fill(caption);
    await viewer.getByRole('button', { name: 'Save' }).click();
    await viewer.getByText('Saved', { exact: true }).waitFor();
    if (await viewer.locator('.labels').isHidden()) await viewer.getByRole('button', { name: 'Tags and pets' }).click();
    await viewer.locator('.chip.toggle', { hasText: 'Pip' }).click();
    await viewer.locator('.chip.toggle[aria-pressed="true"]').waitFor();
    await viewer.getByRole('combobox', { name: 'Add a tag' }).fill(tag);
    await page.keyboard.press('Enter');
    await viewer.getByRole('button', { name: `${tag}, take this tag off` }).waitFor();
    await viewer.locator('.top').getByRole('button', { name: 'Close' }).click();
    await viewer.waitFor({ state: 'detached' });
  };
  await say(3, 'Pip on the lawn', 'garden');
  await say(0, 'Kept to ourselves', 'ourowntag');
  await offlineCopy(r);
  await page.getByLabel(/isn’t over yet/).uncheck(); // the invented family lives in the future
  await button('Make the copy').click();
  await page.getByText('Your copy is ready').waitFor({ timeout: 20000 });
  await button(/^Done$/).click();

  const files = walk(to);
  assert.equal(files.filter((f) => /photos.*\.jpg$/.test(f)).length, 5);
  assert.equal(files.filter((f) => f.endsWith('.mp4')).length, 1);
  const text = files
    .filter((f) => /\.(js|html|css)$/.test(f))
    .map((f) => fs.readFileSync(f, 'utf8'))
    .join('\n');
  for (const word of [
    'Quillfeather',
    r.family.root,
    'All images',
    'Find duplicate',
    'Add a new entry',
    'saveEntry',
    'trashPhotos',
    'timeline.csv',
    'ProseMirror',
    'Delete this entry',
    'Kept to ourselves',
    'ourowntag',
    'Add a tag',
    'The same pet',
  ])
    assert.ok(!text.includes(word), `the copy does not contain "${word}"`);
  assert.doesNotMatch(text, /pet-[0-9a-f]{8}/, 'nor the ids from Pets.json');
  for (const f of files.filter((f) => /\.jpg$/.test(f)))
    assert.ok(!fs.readFileSync(f).includes('Exif'), 'no camera details in the photos');

  // Open it the way a friend would, in a real browser. Electron won't do: it lets a page from
  // the disk read things that browsers refuse it, so what fails for a friend works there.
  const browser = await chromium.launch({ channel: 'chrome' }).catch((e) => {
    throw new Error('This test needs Google Chrome', { cause: e });
  });
  stopAtEnd(t, () => browser.close());
  const friend = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  friend.setDefaultTimeout(8000);
  const errors: string[] = [];
  friend.on('pageerror', (e) => errors.push(String(e)));
  // With no internet the land is still there, from far away and from close.
  let online = false;
  await friend.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (!online) return route.abort();
    const headers = { 'access-control-allow-origin': '*' };
    if (url.includes('styles/liberty'))
      return route.fulfill({
        headers,
        json: {
          version: 8,
          sources: {},
          layers: [{ id: 'b', type: 'background', paint: { 'background-color': '#12a4f6' } }],
        },
      });
    return route.fulfill({ headers, path: path.join(FIXTURES, 'picture-1.jpg') });
  });
  await friend.goto(pathToFileURL(path.join(to, 'Open me.html')).href);
  await friend.waitForSelector('main.globe-page .maplibregl-canvas');
  await covers(friend, '--land', 0.05, 'land on the globe');
  assert.match((await friend.locator('.card').textContent()) || '', /1 pet sit in 1 country/);
  for (const name of [/Add new/, /Publish/, /Edit/, /Finder|Explorer/])
    assert.equal(await friend.getByRole('button', { name }).count(), 0);
  await friend.getByRole('button', { name: 'Street' }).click();
  await friend.getByText('The street map can’t be reached').waitFor();
  await covers(friend, '--land', 0.05, 'land, after a map that could not be reached');
  online = true;
  const kind = (name: string) => friend.getByRole('button', { name, exact: true }).click();
  const drawn = (type: string) => friend.locator(`.globe-wrap[data-map="${type}"]`).waitFor();
  for (const [from, to] of [
    ['Simple', 'Street'],
    ['Street', 'Satellite'],
    ['Satellite', 'Simple'],
    ['Simple', 'Satellite'],
    ['Satellite', 'Street'],
    ['Street', 'Simple'],
  ]) {
    await kind(to);
    await drawn(to.toLowerCase());
    if (to === 'Simple') await covers(friend, '--land', 0.05, `land, coming from ${from}`);
    else if (to === 'Street') await covers(friend, '#12a4f6', 0.1, `street, coming from ${from}`);
    else assert.ok((await share(friend, '--land')) < 0.05, `satellite, coming from ${from}`);
  }
  await kind('Flat');
  await friend.locator('.globe-wrap[data-shape="flat"]').waitFor();
  await covers(friend, '--land', 0.15, 'land on the flat map');
  online = false;
  await friend.getByRole('button', { name: 'Start at the first sit' }).click();
  await covers(friend, '--land', 0.2, 'land up close');
  await friend.getByRole('button', { name: 'Read the story' }).click();
  assert.match((await friend.locator('main').textContent()) || '', /Pip dug a hole/);
  await covers(friend, '--land', 0.1, 'land at the top of the story', '.place-map');
  await friend.getByRole('button', { name: 'Larger map' }).click();
  await covers(friend, '--land', 0.1, 'land on the larger map');
  await friend.keyboard.press('Escape');
  assert.equal(await friend.locator('.tile').count(), 3);
  assert.equal(await friend.locator('.tick').count(), 0);
  // On a Mac, filling the screen would leave the window without the keyboard, and a page can't ask for it back.
  await friend.getByRole('button', { name: 'Slideshow' }).click();
  await friend.locator('.viewer.slides').getByText('1 of 3').waitFor();
  assert.equal(await friend.evaluate(() => !!document.fullscreenElement), false);
  await friend.keyboard.press('ArrowRight');
  await friend.locator('.viewer.slides').getByText('2 of 3').waitFor();
  await friend.keyboard.press('Escape');
  await friend.locator('.viewer').waitFor({ state: 'detached' });
  await friend.locator('.tile .caption', { hasText: 'Pip on the lawn' }).waitFor();
  await friend.getByRole('button', { name: /: Pip on the lawn$/ }).click();
  assert.equal(await friend.locator('.viewer > .caption').textContent(), 'Pip on the lawnPip. garden');
  await friend.keyboard.press('Escape');
  await friend.getByRole('button', { name: 'Pets', exact: true }).click();
  await friend.getByRole('button', { name: /^Pip/ }).click();
  assert.equal(await friend.locator('.tile').count(), 1);
  await friend.locator('.face img').waitFor();
  await friend.waitForFunction(() => document.querySelector<HTMLImageElement>('.tile img')?.naturalWidth);
  await friend.getByRole('button', { name: 'Settings' }).click();
  await t.test('a friends’ copy has its three groups', async () => {
    const dialog = friend.locator('dialog[open]');
    assert.deepEqual(await dialog.locator('.group > h3').allTextContents(), [
      'Text and colours',
      'Maps and stories',
      'Keyboard',
    ]);
    const group = (name: string) =>
      dialog.locator('.group', { has: friend.getByRole('heading', { name, exact: true }) });
    const holds = async (name: string, labels: string[]) => {
      for (const label of labels)
        await group(name)
          .getByRole(label === 'Colours' ? 'radiogroup' : 'group', { name: label, exact: true })
          .waitFor();
    };
    await holds('Text and colours', ['Text size', 'Spacing', 'Colours']);
    await holds('Maps and stories', ['Map', 'Shape of the map', 'Time at each stop', 'Open stories as']);
    await holds('Keyboard', ['Shortcuts of one key']);
    const size = group('Text and colours').locator('.setting', {
      has: friend.getByRole('heading', { name: 'Text size' }),
    });
    assert.doesNotMatch((await size.locator('.hint').textContent()) || '', /⌘/);
    await group('Text and colours').getByText('Match my device', { exact: true }).waitFor();
  });
  await friend.getByText('Night ferry').click();
  assert.deepEqual(errors, []);
});
