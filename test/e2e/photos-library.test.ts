// Photos that are in the Photos library and not in the folder. An invented library stands in for it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import { facts } from '../../src/main/facts.ts';
import { tempDir } from '../tmp.ts';
import { makeFamily } from '../unit/family.ts';
import {
  F1,
  FIXTURES,
  fakePhotos,
  faults,
  fromStore,
  launch,
  openStory,
  prepare,
  saved,
  start,
  startFolder,
} from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
type Extra = Record<string, unknown>;
/** Two that can be had, one only in iCloud, one nobody has matched. */
export function invented(t: TestContext) {
  const dir = tempDir(t, 'pets-library-');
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

test(
  'photos kept in Photos: seen, opened, shared and taken out, with clear words when they can’t be had',
  fakePhotos,
  async (t) => {
    const lib = invented(t);
    lib.set({ offline: true });
    const p = await prepare(t, {
      store: true,
      family: (f) => {
        fs.writeFileSync(path.join(f.dir, 'Photos library.json'), JSON.stringify({ format: 1, photos: LINKS }));
        fs.writeFileSync(
          path.join(f.dir, 'Photo details.json'),
          JSON.stringify({ format: 1, photos: { '2030-02-03 11.05.00 IMG_0102.JPG': { caption: 'Pip by the mill' } } }),
        );
      },
    });
    const r = await launch(t, p, { env: lib.env });
    const { page, button } = r;
    const row = (name: string) =>
      fromStore<{ cloud: string | null; copy: string | null; is_out: number }>(
        p,
        'SELECT cloud, copy, is_out FROM photos WHERE name = ?',
        name,
      )[0];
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
    // Sharing brings the original here, under its own name.
    await page.locator('.viewer .top').getByRole('button', { name: 'Share' }).click();
    await page.locator('.viewer .top').getByRole('button', { name: 'Shared' }).waitFor();
    const { copy } = row('2030-02-03 11.05.00 IMG_0102.JPG');
    assert.ok(copy, 'the shared one has a copy here');
    assert.deepEqual(fs.readFileSync(path.join(p.store, copy)), fs.readFileSync(path.join(FIXTURES, 'picture-3.jpg')));
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('.stage > video')?.readyState || 0) >= 2,
    );
    await page.keyboard.press('ArrowRight');
    // The store has never found it in Photos, so it says so under the small picture.
    await page.locator('.not-found-note', { hasText: 'It hasn’t been found in Photos.' }).waitFor();
    await page.keyboard.press('Escape');

    // Nothing was ever asked of Photos but to look, and whether it may.
    const asked = fs
      .readFileSync(path.join(lib.dir, 'asked.txt'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).do);
    assert.deepEqual([...new Set(asked)].sort(), ['here', 'may', 'original', 'small']);

    // Taking one out of the entry leaves Photos alone, and it stays out.
    await page.locator('.photos-head').getByRole('button', { name: 'Remove photos' }).click();
    await tile('IMG_0101').locator('.open').click();
    await button('Take 1 out').click();
    const ask = page.getByRole('dialog', { name: 'Take 1 photo out of this entry?' });
    await ask.getByText('nothing changes there').waitFor();
    await ask.getByRole('button', { name: 'Take out' }).click();
    await page.getByText('1 photo taken out of this entry.').waitFor();
    assert.deepEqual(row('2030-02-03 11.00.00 IMG_0101.HEIC'), { cloud: 'c1', copy: null, is_out: 1 });
    assert.equal(fromStore(p, "SELECT 1 FROM photos WHERE name LIKE '%IMG_010%'").length, 4);
    const media = (await saved(r)).entries.flatMap((e) => e.media);
    assert.ok(!media.some((m) => m.name.includes('IMG_0101')));
    assert.ok(media.some((m) => m.name === '2030-02-03 11.05.00 IMG_0102.JPG' && m.selected));
  },
);

test('with Photos turned off everything that is here still works', fakePhotos, async (t) => {
  const lib = invented(t);
  lib.set({ may: 'no' });
  const p = await prepare(t, {
    store: true,
    family: (f) => {
      fs.writeFileSync(path.join(f.dir, 'Photos library.json'), JSON.stringify({ photos: LINKS }));
      const small = path.join(f.dir, 'Small pictures');
      fs.mkdirSync(small);
      fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(small, '2030-02-03 11.05.00 IMG_0102.JPG.jpg'));
    },
  });
  const r = await launch(t, p, { env: lib.env });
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

const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null;

test('a light folder is made, connected, and given more photos', fakePhotos, async (t) => {
  const home = tempDir(t, 'pets-made-');
  const to = path.join(home, 'PetSits');
  const full = await startFolder(t, { PETSITS_LIGHT_TO: to });
  await full.button('Settings').click();
  await full.page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await full.button('Make a light folder').click();
  await full.page.getByText('write in the new folder only').waitFor();
  await shot(full.page, 'light-1');
  assert.deepEqual(await faults(full.page), []);
  await full.button('Choose where').click();
  await full.page.getByRole('heading', { name: 'The light folder is ready' }).waitFor();
  await full.button(/^Done$/).click();
  assert.ok(fs.existsSync(path.join(to, 'Light folder.json')));

  // On the other Mac: a library with one that is sure, one that was cropped, and a new one.
  const lib = invented(t);
  const { size } = await facts(path.join(FIXTURES, 'picture-2.jpg'));
  const taken = (s: string) => Date.parse(`${s}Z`) / 1000 - 3600;
  const items = [
    {
      id: 's/1',
      cloud: 'c1',
      name: 'TWO.jpg',
      kind: 'photo',
      taken: taken('2030-02-03T09:15:00'),
      size,
      file: 'picture-2.jpg',
    },
    {
      id: 's/2',
      cloud: 'c2',
      name: 'ONE.jpg',
      kind: 'photo',
      taken: taken('2030-02-02T10:00:00'),
      size: [9, 9],
      file: 'picture-3.jpg',
    },
    {
      id: 's/3',
      cloud: 'c3',
      name: 'IMG_9.JPG',
      kind: 'photo',
      taken: taken('2030-02-04T12:00:00'),
      at: [52.31, -0.62],
      file: 'picture-3.jpg',
    },
  ];
  lib.set({ may: 'ask', afterAsking: 'no', items });
  const r = await startFolder(t, { ...lib.env, PETSITS_DIR: to });
  const { page, button } = r;
  const file = path.join(to, 'Timeline', F1, 'Photos library.json');
  const links = () => JSON.parse(fs.readFileSync(file, 'utf8')).photos;
  await button('Settings').click();
  await page.getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  // A light folder is told what to keep, and isn't offered a light folder of its own.
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await page.getByRole('heading', { name: 'Moving to a new Mac', exact: true }).waitFor();
  await page.getByText('This is a light folder.').waitFor();
  assert.equal(await page.getByText('Keep the full folder until the new Mac shows the full photos.').count(), 1);
  assert.equal(await page.getByText('This folder is in iCloud Drive. Move it').count(), 0);
  assert.equal(await button('Make a light folder').isVisible(), false);
  await button('Connect to Photos').click();
  await page.getByText('Allow Full Access').waitFor();
  await shot(page, 'connect-1');
  await button('Continue').click();
  await page.getByText('isn’t allowed to look').waitFor();
  assert.deepEqual(await faults(page), []);
  lib.set({ items });
  await button('Look again').click();
  await button('Look for all of them').click();
  await page.getByText('Found 1 photo or video.').waitFor();
  await shot(page, 'connect-2');
  assert.equal(links()['2030-02-03 09.15.00 TWO.jpg'].cloud, 'c1');
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  await page.getByRole('heading', { name: 'Which one is it?' }).waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.like img')?.naturalWidth);
  await shot(page, 'connect-3');
  assert.deepEqual(await faults(page), []);
  await page.getByRole('button', { name: /^It’s this one/ }).click();
  await page.getByText('That was the last one.').waitFor();
  assert.equal(Object.values(links()).filter((l) => (l as { cloud?: string }).cloud === 'c2').length, 1);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.keyboard.press('Escape');

  await openStory(r);
  await button('Edit').first().click();
  await button('Check for photos').click();
  await page.getByRole('heading', { name: 'Near Little Marrow (1)' }).waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.offer img')?.naturalWidth);
  await page.getByRole('checkbox', { name: /^Photo, 4 February 2030/ }).check();
  await shot(page, 'suggest');
  assert.deepEqual(await faults(page), []);
  await button('Add 1 photo or video').click();
  await page.getByText('1 photo or video chosen, added when you press Save.').waitFor();
  assert.ok(!Object.keys(links()).some((n) => n.endsWith('IMG_9.JPG')));
  await page.getByRole('textbox', { name: /^Caption for .*IMG_9/ }).fill('By the river');
  await button('Save').click();
  await page.locator('.story-page').waitFor();
  assert.ok(Object.keys(links()).some((n) => n.endsWith('IMG_9.JPG')));
  const details = JSON.parse(fs.readFileSync(path.join(to, 'Timeline', F1, 'Photo details.json'), 'utf8')).photos;
  assert.ok(Object.entries(details).some(([n, d]) => n.endsWith('IMG_9.JPG') && (d as { caption?: string }).caption));
});

test(
  'many that might be there are sorted a page at a time, and a wrong answer can be taken back',
  fakePhotos,
  async (t) => {
    const lib = invented(t);
    const names = Array.from(
      { length: 14 },
      (_, i) => `2030-02-03 12.${String(i + 10)}.00 pic ${'abcdefghijklmn'[i]}.jpg`,
    );
    const items = names.map((n, i) => ({
      id: `p${i}`,
      cloud: `k${i}`,
      name: `${n.slice(20)}`,
      kind: 'photo',
      taken: Date.parse(`2030-02-03T12:${i + 10}:00Z`) / 1000,
      size: [9, 9],
      file: 'picture-3.jpg',
    }));
    // The last one could be either of two.
    items.push({ ...items[13], id: 'p99', cloud: 'k99' });
    lib.set({ items });
    const p = await prepare(t, {
      store: true,
      family: (f) => {
        const file = path.join(f.dir, 'Photos library.json');
        fs.writeFileSync(
          file,
          JSON.stringify({ photos: Object.fromEntries(names.map((n) => [n, { size: [40, 30] }])) }),
        );
        fs.mkdirSync(path.join(f.dir, 'Small pictures'));
        for (const n of names)
          fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(f.dir, 'Small pictures', `${n}.jpg`));
      },
    });
    const r = await launch(t, p, { env: lib.env });
    const { page, button } = r;
    const links = () =>
      fromStore<{ cloud: string | null; none: number }>(
        p,
        "SELECT cloud, is_none AS none FROM photos WHERE name LIKE '% pic %'",
      );
    await button('Settings').click();
    await page.getByRole('heading', { name: 'Photos', exact: true }).waitFor();
    await button('Connect to Photos').click();
    await button('Look for all of them').click();
    await page.getByText('14 photos and videos might be there').waitFor();
    await page.getByRole('button', { name: 'Choose', exact: true }).click();
    await page.getByRole('heading', { name: 'Are these the same?' }).waitFor();
    await page.getByText('1 to 12 of 13.').waitFor();
    await page.waitForFunction(() =>
      [0, 1].every((i) => document.querySelectorAll<HTMLImageElement>('.pair img')[i]?.naturalWidth),
    );
    await shot(page, 'pairs');
    assert.deepEqual(await faults(page), []);
    assert.ok(await page.getByRole('button', { name: 'Connect', exact: true }).isDisabled());
    await button('Tick all').click();
    await page.getByRole('checkbox', { name: /pic b/ }).uncheck();
    await button('Connect 11 and go on').click();
    await page.getByText('13 to 13 of 13.').waitFor();
    assert.equal(links().filter((l) => l.cloud).length, 11);
    await button('Skip these').click();

    // Then those with several likely ones.
    await page.getByRole('heading', { name: 'Which one is it?' }).waitFor();
    assert.equal(await page.locator('.like').count(), 2);
    await button('None of these').click();
    await page.getByText('That was the last one.').waitFor();
    assert.equal(links().filter((l) => l.none).length, 1);
    await button(/^Done$/).click();
    await page.keyboard.press('Escape');
    await button('Settings').click();
    await page.getByRole('heading', { name: 'Photos', exact: true }).waitFor();
    await button('Connect to Photos').click();
    await page.getByText('You said that 1 photo or video isn’t in Photos.').waitFor();
    await page.getByText('2 photos and videos haven’t been found').waitFor();
    await shot(page, 'ask-again');
    assert.deepEqual(await faults(page), []);
    await button('Ask me again').click();
    await page.getByText('3 photos and videos might be there').waitFor();
    assert.equal(links().filter((l) => l.none).length, 0);
  },
);

test('only the videos of a sit can be shown', async (t) => {
  const r = await start(t);
  await openStory(r);
  const { page, button } = r;
  await button('All (6)').waitFor();
  await button('Videos (1)').click();
  assert.equal(await page.locator('.tile').count(), 1);
  assert.equal(await page.locator('.tile .ph.video').count(), 1);
  assert.equal(await button('Videos (1)').getAttribute('aria-pressed'), 'true');
  await shot(page, 'videos');
  assert.deepEqual(await faults(page), []);
  await page.locator('.tile .open').click();
  await page.getByText('1 of 1').waitFor();
  await page.keyboard.press('Escape');
  await button(/^All \(/).click();
  assert.ok((await page.locator('.tile').count()) > 1);
});

test(
  'a folder in iCloud Drive opens when its files are here, and the app says where it’s better kept',
  fakePhotos,
  async (t) => {
    const home = fs.realpathSync(tempDir(t, 'pets-home-'));
    const lib = invented(t);
    const root = path.join(home, 'Documents', 'OurPetSits');
    const { root: made } = makeFamily(t);
    fs.cpSync(made, root, { recursive: true });
    lib.set({ cloud: true, waiting: 0 });
    const r = await startFolder(t, { ...lib.env, HOME: home, PETSITS_DIR: root });
    const { page, button } = r;
    const says = page.getByRole('dialog', { name: 'This folder is in iCloud Drive' });
    await says.waitFor();
    await shot(page, 'icloud');
    assert.deepEqual(await faults(page), []);
    await says.getByRole('button', { name: 'Not now' }).click();
    await button('Settings').click();
    await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
    await page.getByRole('heading', { name: 'Moving to a new Mac', exact: true }).waitFor();
    await page.getByText('This folder is in iCloud Drive. Move it to your home folder before copying it').waitFor();
    await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
    await button('About iCloud Drive').click();
    await says.getByRole('button', { name: 'Leave it there' }).click();
    await page.keyboard.press('Escape');

    // Opened again, it isn't brought up, and what isn't here yet is waited for.
    lib.set({ cloud: true, waiting: 2 });
    await page.reload();
    await page.getByRole('heading', { name: 'Fetching the folder from iCloud' }).waitFor({ timeout: 15_000 });
    await page.getByText('2 files with stories and lists aren’t on this Mac yet').waitFor();
    await shot(page, 'icloud-wait');
    assert.deepEqual(await faults(page), []);
    lib.set({ cloud: true, waiting: 0 });
    await page.waitForSelector('main.globe-page', { timeout: 15_000 });
    await page.waitForTimeout(900);
    assert.equal(await says.count(), 0);
  },
);

test('the version is under the name, and says since when', async (t) => {
  const r = await start(t);
  const { page, button, userData } = r;
  const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'));
  const it = button(`Version ${version}`);
  const today = new Date().toLocaleDateString('en-CA');
  await page.waitForFunction(() => document.querySelector('.version[data-tip]'));
  assert.equal(await it.getAttribute('data-tip'), `Updated on ${today}`);
  await it.hover();
  await page.locator('.tooltip', { hasText: `Updated on ${today}` }).waitFor();
  await shot(page, 'version');
  const heights = () =>
    page.evaluate(() =>
      ['.bar', '.bar .btn', '.version'].map((q) => document.querySelector(q)!.getBoundingClientRect().height),
    );
  for (const spacing of ['comfortable', 'compact'])
    for (const size of ['normal', 'larger']) {
      await page.evaluate(
        ([a, b]) => Object.assign(document.documentElement.dataset, { spacing: a, text: b }),
        [spacing, size],
      );
      const [bar, , target] = await heights();
      const style = await page.addStyleTag({ content: '.version { display: none !important }' });
      assert.equal((await heights())[0], bar, `the bar is no taller for it, ${spacing} and ${size}`);
      await style.evaluate((s) => (s as HTMLElement).remove());
      assert.ok(target >= 24);
      await shot(page, `version-${spacing}-${size}`);
      assert.deepEqual(await faults(page), []);
    }
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.version[data-tip]'));
  await it.click();
  await page.getByRole('dialog').getByText(`This is version ${version}.`).waitFor();
  // Another version was opened last, on another day.
  await page.keyboard.press('Escape');
  const file = path.join(userData, 'settings.json');
  const set = (opened: object) => fs.writeFileSync(file, JSON.stringify({ opened }));
  set({ version, on: '2030-01-05' });
  assert.equal(await page.evaluate(() => window.petsits!.versionSince()), '2030-01-05');
  set({ version: '0.0.1', on: '2030-01-05' });
  assert.equal(await page.evaluate(() => window.petsits!.versionSince()), today);
});

test('photos for a new entry are looked for on its days, and kept until it is saved', fakePhotos, async (t) => {
  const lib = invented(t);
  const taken = (d: string) => Date.parse(`${d}T12:00:00Z`) / 1000;
  const items: Extra[] = Array.from({ length: 450 }, (_, i) => ({
    id: `n${i}`,
    cloud: `n${i}`,
    name: `IMG_${1000 + i}.JPG`,
    kind: 'photo',
    taken: taken('2031-05-02') + i,
    file: 'picture-3.jpg',
  }));
  items.push({ ...items[0], id: 'far', cloud: 'far', name: 'IMG_9000.JPG', taken: taken('2031-05-09') });
  // One that the sit in the family's list already has.
  items.push({ ...items[0], id: 'h2', cloud: 'c2', name: 'IMG_0102.JPG', taken: taken('2030-02-03') });
  lib.set({ may: 'ask', items });
  const p = await prepare(t, {
    store: true,
    family: (f) => fs.writeFileSync(path.join(f.dir, 'Photos library.json'), JSON.stringify({ photos: LINKS })),
  });
  const r = await launch(t, p, { env: lib.env });
  const { page, button } = r;
  const places = async () => (await saved(r)).entries.map((e) => e.place).sort();
  const before = await places();

  await button('Add new').click();
  const check = button('Check for photos');
  await page.getByText('Set the first and the last day to look in Photos.').waitFor();
  assert.ok(await check.isDisabled());
  await page.getByLabel('Town or village').fill('Nowhere Much');
  await page.keyboard.press('Escape');
  await page.getByLabel('First day').fill('2031-05-03');
  await page.getByLabel('Last day').fill('2031-05-01');
  assert.ok(await check.isDisabled(), 'the last day is before the first');
  await page.getByLabel('First day').fill('2031-05-01');
  await page.getByLabel('Last day').fill('2031-05-02');
  await check.scrollIntoViewIfNeeded();
  await shot(page, 'check');
  assert.deepEqual(await faults(page), []);

  // Not connected yet. Closing that changes nothing, and going through with it carries on here.
  await check.click();
  await page.getByText('What you typed on the page stays there.').waitFor();
  await button('Cancel').last().click();
  await check.click();
  await page.locator('dialog').getByRole('button', { name: 'Connect to Photos' }).click();
  await button('Not now').click();
  await check.click();
  await page.locator('dialog').getByRole('button', { name: 'Connect to Photos' }).click();
  await button('Continue').waitFor();
  lib.set({ items });
  await button('Continue').click();
  await page.getByRole('heading', { name: 'Taken on those days (450)' }).waitFor();
  assert.equal(await page.locator('.offer').count(), 200);
  await button('Show 200 more').click();
  assert.equal(await page.locator('.offer').count(), 400);
  await button('Show 50 more').click();
  await button('Tick all').waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.offer img')?.naturalWidth);
  await page.locator('.offer input').first().check();
  await page.locator('.offer input').nth(1).check();
  await shot(page, 'check-found');
  assert.deepEqual(await faults(page), []);
  await button('Add 2 photos and videos').click();
  await page.getByText('2 photos and videos chosen, added when you press Save.').waitFor();
  assert.equal(await page.getByLabel('Town or village').inputValue(), 'Nowhere Much', 'the form is as it was');
  assert.deepEqual(await places(), before, 'nothing is made yet');

  // Those that were chosen aren't offered again. Other days are other photos.
  await check.click();
  await page.getByRole('heading', { name: 'Taken on those days (448)' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByLabel('Last day').fill('2032-01-02');
  await page.getByLabel('First day').fill('2032-01-01');
  await check.click();
  await page.getByText('There are no photos in Photos from 1 to 2 January 2032.').waitFor();
  await button('Close').last().click();
  await page.getByLabel('First day').fill('2030-02-03');
  await page.getByLabel('Last day').fill('2030-02-03');
  await check.click();
  await page.getByRole('heading', { name: 'Already in another entry (1)' }).waitFor();
  await page.getByText('Also in Little Marrow').waitFor();
  await page.keyboard.press('Escape');

  // Leaving drops them.
  await button('Cancel').last().click();
  await button('Leave without saving').click();
  await page.waitForSelector('main.globe-page');
  assert.deepEqual(await places(), before);

  // And saving keeps them.
  await button('Add new').click();
  await page.getByText('Set the first and the last day to look in Photos.').waitFor();
  await page.getByLabel('First day').fill('2031-05-01');
  await page.getByLabel('Last day').fill('2031-05-02');
  await page.getByLabel('Town or village').fill('Nowhere Much');
  await page.keyboard.press('Escape');
  await page.locator('#country').fill('Wales');
  await page.keyboard.press('Escape');
  await check.click();
  await page.locator('.offer input').first().check();
  await page.locator('.offer input').nth(1).check();
  await button('Add 2 photos and videos').click();
  await button('Don’t add').first().click();
  await page.getByText('1 photo or video chosen, added when you press Save.').waitFor();
  await page.getByRole('textbox', { name: /^Caption for / }).fill('The gate');
  await button('Save').click();
  await page.locator('.story-page').waitFor();
  assert.deepEqual(
    (await places()).filter((f) => !before.includes(f)),
    ['Nowhere Much'],
  );
  assert.deepEqual(
    fromStore(
      p,
      `SELECT s.country, p.cloud, p.caption FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.place = 'Nowhere Much'`,
    ),
    [{ country: 'Wales', cloud: 'n1', caption: 'The gate' }],
  );
});
