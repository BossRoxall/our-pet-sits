// A status for each sit: the bar on its page, the mark on the Timeline and Go to the next pending sit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { launch, offlineCopy, openStory, prepare, type Running, saved, savedEntry, start, startFolder } from './app.ts';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const longToday = () =>
  new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/^0/, '');
const bar = (r: Running) => r.page.locator('.status-bar');
const timeline = (r: Running) => r.page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
const row = (r: Running, place: string) => r.page.locator('button.row', { hasText: place });
const statusOf = async (r: Running) => {
  const e = await savedEntry(r);
  return [e.status, e.statusOn];
};

/** The family, plus a third sit with no folder yet. */
async function withThird(t: TestContext) {
  const p = await prepare(t, {
    store: true,
    family: (f) =>
      fs.appendFileSync(
        path.join(f.root, 'timeline.csv'),
        '5,Sit,2030-09-01,2030-09-05,Ludlow,England,Dog (Mabel),,3,No,,\r\n',
      ),
  });
  return launch(t, p);
}

test('marking a sit done and back', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const others = async () => (await saved(r)).entries.filter((e) => e.place !== 'Little Marrow');
  const before = await others();
  await openStory(r);
  await bar(r).getByRole('button', { name: 'Skip for now' }).waitFor();
  await button('Mark as done').click();
  await bar(r).getByText(`Done on ${longToday()}`).waitFor();
  assert.equal(await bar(r).getByRole('button', { name: 'Set back to pending' }).count(), 1);
  assert.deepEqual(await statusOf(r), ['done', today()]);
  assert.deepEqual(await others(), before, 'no other entry changes');
  // The focus goes on to the next pending sit, so a second Enter doesn't undo it.
  const focused = () =>
    page.evaluate(() => document.activeElement?.closest('.status-bar') && document.activeElement.textContent);
  assert.equal(await focused(), 'Go to the next pending sit');
  await timeline(r);
  await row(r, 'Little Marrow').locator('.sit-status', { hasText: 'Done' }).waitFor();
  assert.equal(await row(r, 'Dusty Creek').locator('.sit-status', { hasText: 'To do' }).count(), 1);
  // The words fit in the mark's box: nothing else's styles reach it.
  const fits = (n: string) =>
    row(r, n)
      .locator('.sit-status')
      .evaluate((x) => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().width > 20);
  assert.ok((await fits('Little Marrow')) && (await fits('Dusty Creek')));
  await row(r, 'Little Marrow').click();
  await button('Set back to pending').click();
  await bar(r).getByRole('button', { name: 'Mark as done' }).waitFor();
  assert.equal(await focused(), 'Mark as done');
  assert.deepEqual(await statusOf(r), ['pending', '']);
  // Skipping goes on to the next one in the same way.
  await button('Skip for now').click();
  await bar(r).getByText('Skipped for now').waitFor();
  assert.equal(await focused(), 'Go to the next pending sit');
  await button('Set back to pending').click();
  await bar(r).getByRole('button', { name: 'Mark as done' }).waitFor();
  await timeline(r);
  await row(r, 'Little Marrow').locator('.sit-status', { hasText: 'To do' }).waitFor();
});

test('mark two, then edit a third and delete one', async (t) => {
  const r = await withThird(t);
  const { page, button } = r;
  await openStory(r);
  await button('Mark as done').click();
  await bar(r).getByText('Done on').waitFor();
  await button('Go to the next pending sit').click();
  await page.getByRole('heading', { level: 1, name: 'Dusty Creek, Nevada' }).waitFor();
  await button('Mark as done').click();
  await bar(r).getByText('Done on').waitFor();
  // Marked sits are edited and deleted before anything reloads the keys, so a stale key would clash.
  await timeline(r);
  await row(r, 'Dusty Creek').click();
  await button('Edit').click();
  await page.getByLabel('Last day').fill('2030-06-21');
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Dusty Creek, Nevada' }).waitFor();
  await bar(r).getByText('Done on').waitFor();
  assert.equal(await page.getByText(/changed somewhere else/).count(), 0);
  await timeline(r);
  await row(r, 'Little Marrow').click();
  await button('Edit').click();
  await button('Delete this entry').click();
  await page.locator('dialog').getByRole('button', { name: 'Delete this entry' }).click();
  await page.getByText('Little Marrow was deleted.').waitFor();
  assert.equal(await page.getByText(/changed somewhere else/).count(), 0);
  assert.equal(await row(r, 'Little Marrow').count(), 0);
  await timeline(r);
  await row(r, 'Ludlow').click();
  await button('Edit').click();
  await page.getByLabel('Town or village').fill('Ludlow Heath');
  await page.keyboard.press('Escape');
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Ludlow Heath' }).waitFor();
  assert.equal(await page.getByText(/changed somewhere else/).count(), 0);
  assert.equal(r.problems.length, 0);
});

test('in folder mode, a status that could not be saved says so and changes nothing', async (t) => {
  const r = await startFolder(t);
  const { page, button, family } = r;
  await openStory(r);
  fs.writeFileSync(
    path.join(family.root, 'timeline.csv'),
    family.csv().replace('Quillfeather,1,Yes,,', 'Quillfeather,1,Yes,changed by hand,'),
  );
  await button('Mark as done').click();
  await page
    .getByText(/changed somewhere else/)
    .first()
    .waitFor();
  await bar(r).getByRole('button', { name: 'Skip for now' }).waitFor();
  assert.equal(await bar(r).getByText(/^Done/).count(), 0);
  assert.equal(
    await page.evaluate(() => document.activeElement === document.querySelector('.status-bar button')),
    true,
  );
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Mark as done');
  assert.doesNotMatch(family.csv(), /Done/);
});

test('skipped is passed over by next pending', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await timeline(r);
  await page.getByText('2 of 2 still to do').waitFor();
  await row(r, 'Little Marrow').click();
  await button('Skip for now').click();
  await bar(r).getByText('Skipped for now').waitFor();
  assert.deepEqual(await statusOf(r), ['skipped', today()]);
  // The bar offers the next one too, with the focus on it.
  const next = bar(r).getByRole('button', { name: 'Go to the next pending sit' });
  await next.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Go to the next pending sit');
  await next.click();
  await page.getByRole('heading', { level: 1, name: 'Dusty Creek, Nevada' }).waitFor();
  await timeline(r);
  await row(r, 'Little Marrow').locator('.sit-status', { hasText: 'Skipped' }).waitFor();
  await page.getByText('1 of 2 still to do').waitFor();
  await button('Go to the next pending sit').click();
  await page.getByRole('heading', { level: 1, name: 'Dusty Creek, Nevada' }).waitFor();
  await button('Mark as done').click();
  await bar(r).getByText('Done on').waitFor();
  // None is left to go to, so the focus is on the first button.
  assert.equal(await next.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Set back to pending');
  await timeline(r);
  await page.getByText('Every sit is done or skipped.').waitFor();
  assert.equal(await button('Go to the next pending sit').count(), 0);
});

test('entries with nothing to sort have no status', async (t) => {
  const r = await start(t);
  const { page } = r;
  await timeline(r);
  assert.equal(await page.locator('.row .sit-status').count(), 2, 'only the two sits');
  assert.equal(await row(r, 'North Coast').locator('.sit-status').count(), 0);
  assert.equal(await row(r, 'Millbrook').locator('.sit-status').count(), 0);
  await page.getByText('2 of 2 still to do').waitFor();
  for (const place of ['North Coast', 'Millbrook']) {
    await row(r, place).click();
    await page.waitForSelector('main.story-page');
    assert.equal(await bar(r).count(), 0);
    await timeline(r);
  }
});

test('status never reaches friends', async (t) => {
  const box = tempDir(t, 'pets-status-');
  const to = path.join(box, 'Our Pet Sits copy');
  const r = await start(t, { PETSITS_SHARE_TO: to });
  const { page, button } = r;
  await openStory(r);
  await page.locator('.tile .tick').nth(3).click();
  await page.getByText('Shared (1)').waitFor();
  await button('Mark as done').click();
  await bar(r).getByText('Done on').waitFor();
  await offlineCopy(r);
  await page.getByLabel(/isn’t over yet/).uncheck();
  await button('Make the copy').click();
  await page.getByText('Your copy is ready').waitFor({ timeout: 20000 });
  await button(/^Done$/).click();

  const data = fs.readFileSync(path.join(to, 'files', 'data.js'), 'utf8');
  assert.ok(data.includes('Little Marrow'), 'the marked sit is in the copy');
  assert.doesNotMatch(data, /status/i);
  assert.ok(!data.includes(`Done ${today()}`));

  const browser = await chromium.launch({ channel: 'chrome' }).catch((e) => {
    throw new Error('This test needs Google Chrome', { cause: e });
  });
  stopAtEnd(t, () => browser.close());
  const friend = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  friend.setDefaultTimeout(8000);
  await friend.route(/^https?:/, (route) => route.abort());
  await friend.goto(pathToFileURL(path.join(to, 'Open me.html')).href);
  await friend.waitForSelector('main.globe-page');
  await friend.getByRole('button', { name: 'Timeline', exact: true }).click();
  await friend.locator('button.row', { hasText: 'Little Marrow' }).waitFor();
  assert.equal(await friend.locator('.sit-status, .status-bar').count(), 0);
  await friend.locator('button.row', { hasText: 'Little Marrow' }).click();
  await friend.waitForSelector('main.story-page');
  assert.equal(await friend.locator('.sit-status, .status-bar').count(), 0);
  assert.doesNotMatch((await friend.locator('body').textContent()) || '', /Mark as done|still to do/);
});

test('the status filter', async (t) => {
  const r = await withThird(t);
  const { page, button } = r;
  const count = page.locator('.count-line');
  const status = page.getByRole('group', { name: 'Status', exact: true });
  const pick = (name: string) => status.getByRole('button', { name, exact: true }).click();
  const showAs = (name: string) =>
    page.getByRole('group', { name: 'Show what was found as' }).getByRole('button', { name, exact: true }).click();
  // Dusty Creek is done, Ludlow is skipped, and Little Marrow (the one with photos) is still to do.
  await timeline(r);
  await row(r, 'Dusty Creek').click();
  await button('Mark as done').click();
  await bar(r).getByText('Done on').waitFor();
  await timeline(r);
  await row(r, 'Ludlow').click();
  await button('Skip for now').click();
  await bar(r).getByText('Skipped for now').waitFor();
  await timeline(r);

  await button('Filters').click();
  assert.equal(await status.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed'), 'true');
  await status.getByRole('button', { name: 'Pending (1)', exact: true }).waitFor();
  await status.getByRole('button', { name: 'Done (1)', exact: true }).waitFor();
  await status.getByRole('button', { name: 'Skipped (1)', exact: true }).waitFor();
  // Pressing a choice keeps the focus on it.
  const done = status.getByRole('button', { name: 'Done (1)', exact: true });
  await done.focus();
  await page.keyboard.press('Space');
  assert.equal(await done.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Done (1)');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Done (1)');
  await pick('Pending (1)');
  await page.keyboard.press('Escape');
  await button('Remove: Status: Pending').waitFor();
  assert.equal(await page.locator('button.row').count(), 1, 'entries with no status are never kept');
  await row(r, 'Little Marrow').waitFor();
  assert.match((await count.textContent())!, /still to do/);
  await showAs('Photos');
  await page.locator('.timeline .tile').first().waitFor();
  assert.deepEqual(
    await page.locator('.timeline .day h2').evaluateAll((l) => l.map((x) => x.firstChild?.textContent)),
    ['Little Marrow'],
  );
  assert.match((await count.textContent())!, /still to do/);
  await showAs('Entries');
  await page.locator('#find').fill('Dusty');
  await page.getByText('Nothing found', { exact: true }).waitFor();
  await button('Show everything').click();
  assert.equal(await page.locator('button.row').count(), 5);
  assert.equal(await button('Remove: Status: Pending').count(), 0);
  await button('Filters').click();
  assert.equal(await status.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed'), 'true');

  // Done with a search word.
  await pick('Done (1)');
  await page.keyboard.press('Escape');
  await button('Remove: Status: Done').waitFor();
  await row(r, 'Dusty Creek').waitFor();
  assert.equal(await page.locator('button.row').count(), 1);
  assert.match((await count.textContent())!, /marked done/);
  await page.locator('#find').fill('Marrow');
  await page.getByText('Nothing found', { exact: true }).waitFor();
  await page.locator('#find').fill('Dusty');
  await row(r, 'Dusty Creek').waitFor();
  // Joined to the other words as they would be said.
  assert.match((await count.textContent())!, /\S, marked done/);
  await button('Clear all').click();
  assert.equal(await page.locator('button.row').count(), 5);
  assert.equal(await button('Remove: Status: Done').count(), 0);
  await button('Filters').click();
  assert.equal(await status.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed'), 'true');
  await pick('Skipped (1)');
  await page.keyboard.press('Escape');
  await row(r, 'Ludlow').waitFor();
  assert.equal(await page.locator('button.row').count(), 1);
  // The chip alone takes it off, and the choice is kept across pages.
  await button('Remove: Status: Skipped').click();
  assert.equal(await page.locator('button.row').count(), 5);
  await button('Filters').click();
  await pick('Done (1)');
  await page.keyboard.press('Escape');
  await row(r, 'Dusty Creek').click();
  await timeline(r);
  await button('Remove: Status: Done').waitFor();
  assert.equal(r.problems.length, 0);
});
