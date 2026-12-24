// The Settings window: headed groups, a line of help on each setting, two columns when there is room.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Page } from 'playwright-core';
import { tempDir } from '../tmp.ts';
import { FIXTURES, start } from './app.ts';

/** A Photos library with one picture in it, as photos-library.test.ts makes one. */
function library(t: TestContext) {
  const dir = tempDir(t, 'pets-library-');
  fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(dir, 'picture-2.jpg'));
  const items = [{ id: 'h1', cloud: 'c1', name: 'IMG_0101.JPG', kind: 'photo', file: 'picture-2.jpg' }];
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify({ may: 'yes', items }));
  const fake = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
  return { PETSITS_PHOTOS: JSON.stringify([process.execPath, fake, dir]) };
}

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
  await page.locator('dialog .group').first().waitFor();
  assert.deepEqual(await titles(page), [
    'Easy to see',
    'Your web site',
    'Updates',
    'Maps and stories',
    'Keyboard',
    'Advanced',
  ]);
  const bare = await page
    .locator('dialog .setting')
    .evaluateAll((all) => all.filter((s) => !s.querySelector('.hint')?.textContent?.trim()).map((s) => s.textContent));
  assert.deepEqual(bare, [], 'every setting has its help');
  const size = page.locator('dialog .setting', { has: page.getByRole('heading', { name: 'Text size', exact: true }) });
  assert.match((await size.locator('.hint').textContent()) || '', /⌘\+/);
});

const position = (page: Page) =>
  page.locator('dialog .group').evaluateAll((all) =>
    all
      .filter((g) => g.getClientRects().length)
      .map((g) => {
        const r = g.getBoundingClientRect();
        return { top: Math.round(r.top), left: Math.round(r.left) };
      }),
  );

test('two columns when wide, one when narrow', async (t) => {
  const { page, button } = await start(t);
  await button('Settings').click();
  await page.locator('dialog .group').first().waitFor();
  const wide = await position(page);
  assert.equal(wide[0].top, wide[1].top);
  assert.notEqual(wide[0].left, wide[1].left);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 900, height: 620 });
  await button('Settings').click();
  await page.locator('dialog .group').first().waitFor();
  const narrow = await position(page);
  assert.equal(new Set(narrow.map((p) => p.left)).size, 1);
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
/** The groups that hold something to tab to, as they are laid out on the screen. */
const byScreen = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('dialog .group')]
      .filter((g) => g.getClientRects().length && g.querySelector('button, input, summary'))
      .map((g) => ({ name: g.querySelector('h3')!.textContent!, r: g.getBoundingClientRect() }))
      .sort((a, b) => Math.round(a.r.top) - Math.round(b.r.top) || a.r.left - b.r.left)
      .map((g) => g.name),
  );

test('tab order follows what is on screen', async (t) => {
  const { page, button } = await start(t);
  await button('Settings').click();
  await page.locator('dialog .group').first().waitFor();
  for (const size of [
    { width: 1360, height: 848 },
    { width: 900, height: 620 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(100);
    assert.deepEqual(await tabbed(page), await byScreen(page), `at ${size.width} wide`);
  }
});

test('tab order follows what is on screen, with Photos', async (t) => {
  const { page, button, family } = await start(t, library(t));
  fs.writeFileSync(
    path.join(family.dir, 'Photos library.json'),
    JSON.stringify({ format: 1, photos: { '2030-02-03 11.00.00 IMG_0101.JPG': { cloud: 'c1' } } }),
  );
  await page.reload();
  await page.waitForSelector('main.globe-page');
  await button('Settings').click();
  await page.locator('dialog .group', { has: page.getByRole('heading', { name: 'Photos', exact: true }) }).waitFor();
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
  const { page, button } = await start(t);
  await button('Settings').click();
  const make = page.getByRole('button', { name: 'Make a light folder', exact: true });
  await page.locator('dialog .group').first().waitFor();
  assert.equal(await make.isVisible(), false);
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await make.waitFor();
});
