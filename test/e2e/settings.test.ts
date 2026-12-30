// The Settings window: headed groups, a line of help on each setting, two columns when there is room.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { tempDir } from '../tmp.ts';
import {
  connected,
  FIXTURES,
  fakeKeychain,
  fakePhotos,
  faults,
  launch,
  prepare,
  type Running,
  siteFaults,
  start,
  startFolder,
} from './app.ts';

/** A Photos library with one picture in it, as photos-library.test.ts makes one. */
function library(t: TestContext) {
  const dir = tempDir(t, 'pets-library-');
  fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(dir, 'picture-2.jpg'));
  const items = [{ id: 'h1', cloud: 'c1', name: 'IMG_0101.JPG', kind: 'photo', file: 'picture-2.jpg' }];
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ may: 'yes', items }));
  const fake = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
  return { PETSITS_PHOTOS: JSON.stringify([process.execPath, fake, dir]) };
}

/** The Photos group shows itself once the app has looked in Photos, as it always does for its own store. */
const photosShown = (page: Page) =>
  page.locator('dialog .group', { has: page.getByRole('heading', { name: 'Photos', exact: true }) }).waitFor();
/** The headings of the groups that can be seen. */
const titles = (page: Page) =>
  page
    .locator('dialog .group')
    .evaluateAll((all) =>
      all.filter((g) => g.getClientRects().length).map((g) => g.querySelector('h3')?.textContent || ''),
    );

test('settings come in groups, each setting with its help', async (t) => {
  const { page, button } = await start(t);
  await button('Settings').click();
  await photosShown(page);
  assert.deepEqual(await titles(page), [
    'Text and colours',
    'Your web site',
    'Updates',
    'Maps and stories',
    'Photos',
    'Keyboard',
    'Advanced',
  ]);
  const bare = await page
    .locator('dialog .setting')
    .evaluateAll((all) =>
      all
        .filter((s) => s.getClientRects().length && !s.querySelector('.hint')?.textContent?.trim())
        .map((s) => s.textContent),
    );
  assert.deepEqual(bare, [], 'every setting that can be seen has its help');
  const size = page.locator('dialog .setting', { has: page.getByRole('heading', { name: 'Text size', exact: true }) });
  assert.match((await size.locator('.hint').textContent()) || '', /⌘\+/);
});

/** The cards in the columns, then Advanced, with where each sits on the screen and how far apart cards in a column are meant to be. */
const position = (page: Page) =>
  page.evaluate(() => {
    const box = (g: Element) => {
      const r = g.getBoundingClientRect();
      return { name: g.querySelector('h3')?.textContent || '', top: r.top, left: Math.round(r.left), bottom: r.bottom };
    };
    const shown = (g: Element) => g.getClientRects().length > 0;
    const gap = parseFloat(getComputedStyle(document.querySelector('dialog .group')!).marginBottom);
    return {
      gap,
      cards: [...document.querySelectorAll('dialog .groups .group')].filter(shown).map(box),
      advanced: [...document.querySelectorAll('dialog .advanced-group')].filter(shown).map(box),
    };
  });

test('two columns when wide, one when narrow', async (t) => {
  const { page, button } = await start(t);
  await button('Settings').click();
  await page.locator('dialog .group').first().waitFor();
  const wide = await position(page);
  const lefts = [...new Set(wide.cards.map((c) => c.left))].sort((a, b) => a - b);
  assert.equal(lefts.length, 2, 'two columns');
  assert.ok(wide.gap > 0, 'a gap between cards in a column');
  for (const left of lefts) {
    const column = wide.cards.filter((c) => c.left === left).sort((a, b) => a.top - b.top);
    for (const [i, card] of column.entries()) {
      if (i === 0) continue;
      const above = column[i - 1];
      assert.ok(card.top >= above.bottom, `${card.name} starts below ${above.name}`);
      assert.ok(card.top - above.bottom <= wide.gap + 1, `${card.name} starts no lower than it has to`);
    }
  }
  const lowest = Math.max(...wide.cards.map((c) => c.bottom));
  for (const a of wide.advanced) assert.ok(a.top - lowest >= 8, 'Advanced is below both columns, with room between');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 900, height: 620 });
  await button('Settings').click();
  await page.locator('dialog .group').first().waitFor();
  const narrow = await position(page);
  assert.equal(new Set([...narrow.cards, ...narrow.advanced].map((c) => c.left)).size, 1);
  const above = Math.max(...narrow.cards.map((c) => c.bottom));
  for (const a of narrow.advanced) {
    const gap = a.top - above;
    assert.ok(gap >= 8 && gap <= 30, `one gap above Advanced, not none or two: ${gap}`);
  }
});

/** Tab round the window once, and say which groups the focus went through, in order. */
async function tabbed(page: Page) {
  const first = await page.evaluate(() => {
    const d = document.querySelector('dialog[open]')!;
    const el = d.querySelector<HTMLElement>('button, input, summary, a[href]')!;
    el.focus();
    return el.outerHTML;
  });
  const seen: string[] = [];
  for (let n = 0; n < 80; n++) {
    await page.keyboard.press('Tab');
    const now = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      return { html: el.outerHTML, group: el.closest('.group')?.querySelector('h3')?.textContent ?? null };
    });
    if (now.html === first) break;
    if (now.group && seen[seen.length - 1] !== now.group) seen.push(now.group);
  }
  return seen;
}
/**
 * The groups that hold something to tab to, in the order the screen reads them: the left column from top to bottom,
 * then the next column, then Advanced, which runs across the bottom.
 */
const byScreen = async (page: Page) => {
  const { cards, advanced } = await position(page);
  const withTabs = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('dialog .group')]
      .filter(
        (g) =>
          g.getClientRects().length &&
          [...g.querySelectorAll('button, input, summary')].some((x) => x.getClientRects().length),
      )
      .map((g) => g.querySelector('h3')!.textContent!),
  );
  const lefts = [...new Set(cards.map((c) => c.left))].sort((a, b) => a - b);
  const ordered = [
    ...lefts.flatMap((left) => cards.filter((c) => c.left === left).sort((a, b) => a.top - b.top)),
    ...advanced,
  ];
  return ordered.map((c) => c.name).filter((name) => withTabs.includes(name));
};

test('tab order follows what is on screen', async (t) => {
  const { page, button } = await start(t);
  await button('Settings').click();
  await photosShown(page);
  for (const size of [
    { width: 1360, height: 848 },
    { width: 900, height: 620 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(100);
    assert.deepEqual(await tabbed(page), await byScreen(page), `at ${size.width} wide`);
  }
});

test('tab order follows what is on screen, with Photos', fakePhotos, async (t) => {
  const p = await prepare(t, {
    store: true,
    family: (f) =>
      fs.writeFileSync(
        path.join(f.dir, 'Photos library.json'),
        JSON.stringify({ format: 1, photos: { '2030-02-03 11.00.00 IMG_0101.JPG': { cloud: 'c1' } } }),
      ),
  });
  const { page, button } = await launch(t, p, { env: library(t) });
  await button('Settings').click();
  await photosShown(page);
  for (const size of [
    { width: 1360, height: 848 },
    { width: 900, height: 620 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(100);
    assert.deepEqual(await tabbed(page), await byScreen(page), `at ${size.width} wide`);
  }
});

test('make a light folder is under advanced', async (t) => {
  const { page, button } = await startFolder(t);
  await button('Settings').click();
  const make = page.getByRole('button', { name: 'Make a light folder', exact: true });
  await page.locator('dialog .group').first().waitFor();
  assert.equal(await make.isVisible(), false);
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await make.waitFor();
});

test('a full folder is told why it stays a folder', async (t) => {
  const { page, button } = await startFolder(t);
  await button('Settings').click();
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await page
    .getByText(
      'This folder keeps every photo as a file, so it stays as it is. The app can move a light folder into its own store.',
    )
    .waitFor();
});

// ---------- the web site ----------
const press = (where: Locator, name: string) => where.getByRole('button', { name, exact: true }).click();
/** Settings, opened afresh. Its line about the web site, and the button beside it. */
async function siteLine({ page }: Running) {
  const open = page.locator('dialog.settings');
  if (await open.count()) {
    await page.keyboard.press('Escape');
    await open.waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const line = open.locator('.site-status');
  return { line, says: line.locator('.site-says') };
}
/** Waits for the line to say this, and nothing else. */
async function reads(says: Locator, text: string, timeout?: number) {
  await says.filter({ hasText: text }).waitFor({ timeout });
  assert.equal(await says.textContent(), text);
}
/** Connected through Publish, with the friends' password chosen, and the Publish window closed again. */
async function ready(t: TestContext) {
  const c = await connected(t);
  await c.bar.click();
  await c.connect();
  await c.title('A password for your friends');
  await press(c.dialog, 'Use this password');
  await c.dialog.getByText('There is nothing to publish.').waitFor({ timeout: 40_000 });
  await c.page.keyboard.press('Escape');
  await c.dialog.waitFor({ state: 'detached' });
  return c;
}
const CONNECTED = (at: string) => `Connected to ${at}. Checked just now. Nothing to set up before publishing.`;
const AWAY = 'The site can’t be reached just now. Is the internet on? Your settings are kept.';

test('the site line says connected', async (t) => {
  const { site, r } = await ready(t);
  const { line, says } = await siteLine(r);
  await reads(says, CONNECTED(site.at));
  assert.deepEqual(await line.getByRole('button').allTextContents(), ['Change the address or key']);
  assert.equal(await line.getByRole('button').getAttribute('class'), 'btn small');
  assert.equal(await says.getAttribute('role'), 'status');
});

test('connected but no password yet', async (t) => {
  const { site, r, dialog, bar, connect, title } = await connected(t);
  await bar.click();
  await connect();
  await title('A password for your friends');
  await press(dialog, 'Cancel');
  await dialog.waitFor({ state: 'detached' });
  const { line, says } = await siteLine(r);
  await reads(says, `Connected to ${site.at}, but your friends’ password isn’t chosen yet. Publish asks for it.`);
  await press(line, 'Choose the password');
  await title('A password for your friends');
});

test('the site line when nothing is set up', async (t) => {
  const r = await start(t);
  const { line, says } = await siteLine(r);
  await reads(says, 'There’s no web site yet. You can still save an offline copy for friends.');
  await press(line, 'Set up the site');
  await r.page.locator('dialog.publish-dialog').getByLabel('Address of the site').waitFor();
});

test('the site line for each problem', async (t) => {
  const { site, r, dialog } = await ready(t);
  const f = await siteFaults(r);
  const address = dialog.getByLabel('Address of the site');

  await f.mode('key');
  let { line, says } = await siteLine(r);
  await reads(says, 'The site is there, but it didn’t accept the publish key.');
  await press(line, 'Enter the key again');
  await address.waitFor();
  assert.equal(await address.inputValue(), site.at);
  await press(dialog, 'Cancel');
  await dialog.waitFor({ state: 'detached' });

  await f.mode('offline');
  ({ line, says } = await siteLine(r));
  await reads(says, AWAY);
  await f.mode('');
  await press(line, 'Try again');
  await reads(says, CONNECTED(site.at));

  await r.app.evaluate(({ safeStorage }) => {
    safeStorage.decryptStringAsync = async () => {
      throw new Error('The keychain said no');
    };
  });
  ({ line, says } = await siteLine(r));
  await reads(says, 'The publish key isn’t in this Mac’s Keychain any more, or the Keychain didn’t hand it over.');
  await fakeKeychain(r);

  // Something that answers everything, but isn't the site.
  const other = http.createServer((_q, a) => a.end('hello'));
  await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
  t.after(() => other.close());
  const elsewhere = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const file = path.join(r.userData, 'site.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), at: elsewhere }));
  ({ line, says } = await siteLine(r));
  await reads(says, 'Something answered, but it isn’t the site for Our Pet Sits.');
  await press(line, 'Change the address');
  await address.waitFor();
  assert.equal(await address.inputValue(), elsewhere);
});

test('the site check gives up after ten seconds, and shows a late answer', async (t) => {
  const { site, r, page } = await ready(t);
  const f = await siteFaults(r);
  await f.mode('wait');
  const began = Date.now();
  const { says } = await siteLine(r);
  await reads(says, 'Checking the connection to the site...');
  const size = page.locator('dialog.settings .setting', {
    has: page.getByRole('heading', { name: 'Text size', exact: true }),
  });
  await press(size, 'Large');
  await size.getByRole('button', { name: 'Large', exact: true, pressed: true }).waitFor();
  await reads(says, AWAY, 12_000 - (Date.now() - began));
  assert.ok(Date.now() - began >= 9_000, 'it waits for the site first');
  // The same question is still out, and its answer is shown when it comes, as after a Keychain prompt.
  await f.mode('');
  await f.release('ok');
  await reads(says, CONNECTED(site.at));
});

test('the site line when the site is newer than the app', async (t) => {
  const { r, dialog, bar, connect, title } = await connected(t);
  await bar.click();
  await connect();
  await title('A password for your friends');
  await press(dialog, 'Cancel');
  await dialog.waitFor({ state: 'detached' });
  const f = await siteFaults(r);
  await f.mode('newer');
  const told = 'This app needs an update. The site is newer than this app. Install the newest Our Pet Sits first.';
  let { line, says } = await siteLine(r);
  await reads(says, told);
  assert.equal(await line.getByRole('button').count(), 0);
  // Pointed at Check now only when there is one to press.
  await r.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('update-state');
    ipcMain.handle('update-state', () => ({ is: 'latest' }));
  });
  ({ line, says } = await siteLine(r));
  await reads(says, `${told} Use Check now under Updates.`);
});

// Each opening of Settings has a line of its own, so an answer meant for a closed one goes nowhere.
test('an answer after settings closes changes nothing', async (t) => {
  const { site, r, page } = await ready(t);
  const f = await siteFaults(r);
  await f.mode('wait');
  const { says: first } = await siteLine(r);
  await reads(first, 'Checking the connection to the site...');
  for (const until = Date.now() + 5000; (await f.asked()) < 1; ) {
    assert.ok(Date.now() < until, 'the check never asked the site');
    await page.waitForTimeout(50);
  }
  await page.keyboard.press('Escape');
  await page.locator('dialog.settings').waitFor({ state: 'detached' });
  await f.mode('');
  const { says } = await siteLine(r);
  await reads(says, CONNECTED(site.at));
  await f.release('key');
  await page.waitForTimeout(500);
  assert.equal(await says.textContent(), CONNECTED(site.at));
  assert.deepEqual(await faults(page), []);
});

test('cancelling the connection step checks again', async (t) => {
  const { r, dialog } = await ready(t);
  const f = await siteFaults(r);
  await f.mode('key');
  const { line, says } = await siteLine(r);
  await reads(says, 'The site is there, but it didn’t accept the publish key.');
  await press(line, 'Enter the key again');
  await dialog.getByLabel('Address of the site').waitFor();
  await f.mode('offline');
  const before = await f.asked();
  await press(dialog, 'Cancel');
  await reads(says, AWAY);
  assert.equal(await f.asked(), before + 1);
});

// ---------- moving to a new Mac ----------
const MOVING = {
  migration:
    'If you use Apple’s Migration Assistant, the PetSits folder and your photos come across with everything else, and there is nothing to do here.',
  drive:
    'This PetSits folder is on another drive, not on this Mac. Migration Assistant doesn’t bring it across. Plug the drive into the new Mac, or copy the folder from it.',
  scratch:
    'Setting up the new Mac from scratch? Copy the PetSits folder to its home folder, beside Documents and not in it, then open Our Pet Sits. If it asks where the folder is, choose it.',
  light: 'This is a light folder.',
  cloud: 'This folder is in iCloud Drive. Move it to your home folder before copying it',
};

/** Settings, opened afresh with Advanced open, once the note on moving has been drawn. */
async function moving({ page }: Running) {
  const open = page.locator('dialog.settings');
  if (await open.count()) {
    await page.keyboard.press('Escape');
    await open.waitFor({ state: 'detached' });
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await page.getByRole('heading', { name: 'Moving to a new Mac', exact: true }).waitFor();
  const note = open.locator('.setting', { has: page.getByRole('heading', { name: 'Moving to a new Mac' }) });
  return { note, has: (text: string) => note.getByText(text, { exact: false }).count() };
}

test('moving to a new mac from a folder: the note, its button, and what changes it', async (t) => {
  const r = await startFolder(t);
  await r.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { shown: string[] };
    g.shown = [];
    shell.showItemInFolder = (p) => {
      g.shown.push(p);
    };
  });
  let m = await moving(r);
  assert.equal(await m.has(MOVING.migration), 1);
  assert.equal(await m.has(MOVING.scratch), 1);
  assert.equal(await m.has(MOVING.drive), 0);
  assert.equal(await m.has(MOVING.light), 0);
  assert.equal(await m.has(MOVING.cloud), 0);
  assert.equal(await m.note.locator('.hint').first().isVisible(), true);
  await m.note.getByRole('button', { name: 'Show the PetSits folder', exact: true }).click();
  const shown = await r.app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown);
  assert.deepEqual(shown, [r.family.root]);

  await r.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('on-other-drive');
    ipcMain.handle('on-other-drive', () => true);
    ipcMain.removeHandler('in-cloud');
    ipcMain.handle('in-cloud', () => true);
  });
  m = await moving(r);
  assert.equal(await m.has(MOVING.drive), 1);
  assert.equal(await m.has(MOVING.migration), 0);
  assert.equal(await m.has(MOVING.scratch), 1);
  assert.equal(await m.has(MOVING.cloud), 1);
  assert.equal(await m.has(MOVING.light), 0);
  assert.deepEqual(await faults(r.page), []);
});

test('a PetSits folder in the home folder, as the note says, opens without being asked for', async (t) => {
  const r = await startFolder(t);
  const home = fs.realpathSync(tempDir(t, 'pets-home-'));
  const documents = path.join(home, 'Documents');
  fs.mkdirSync(documents);
  const there = path.join(home, 'PetSits');
  fs.renameSync(r.family.root, there);
  // A Mac with nothing chosen yet, and the folder copied beside Documents.
  await r.app.evaluate(
    ({ app }, to) => {
      app.setPath('home', to.home);
      app.setPath('documents', to.documents);
      delete process.env.PETSITS_DIR;
    },
    { home, documents },
  );
  await r.page.reload();
  await r.page.waitForSelector('main.globe-page');
  await r.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { shown: string[] };
    g.shown = [];
    shell.showItemInFolder = (p) => {
      g.shown.push(p);
    };
  });
  const m = await moving(r);
  await m.note.getByRole('button', { name: 'Show the PetSits folder', exact: true }).click();
  assert.deepEqual(await r.app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown), [there]);
});

test('a folder’s Advanced has no safety copies', async (t) => {
  const { page, button } = await startFolder(t);
  await button('Settings').click();
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await page.getByRole('button', { name: 'Make a light folder', exact: true }).waitFor();
  assert.equal(await page.getByText('Safety copies', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Restore to a previous version', exact: true }).count(), 0);
});
