// Removing photos from a sit's page: its own mode, with a red bar, until Done.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { closing, F1, faults, openStory, type Running, start } from './app.ts';

/** Little Marrow, with its second photo shared. */
async function ready(t: TestContext, enter = true) {
  const r = await start(t);
  await openStory(r);
  await r.page.locator('.tile').nth(1).getByRole('button', { name: 'Share', exact: true }).click();
  await r.page.locator('.tile.shared').waitFor();
  if (enter) await removing(r);
  return r;
}
const removing = (r: Running) => r.page.locator('.photos-head').getByRole('button', { name: 'Remove photos' }).click();
const tiles = (r: Running) => r.page.locator('.tile .open');
const says = (r: Running, text: string) =>
  r.page.locator('.photos-head.removing [role="status"]', { hasText: new RegExp(`^${text}$`) }).waitFor();
const nameOf = async (r: Running, n: number) =>
  decodeURIComponent(
    ((await r.page.locator('.tile img').nth(n).getAttribute('data-src')) || '').split('/').pop() || '',
  );
const noViewer = async (r: Running) => assert.equal(await r.page.locator('dialog.viewer-dialog[open]').count(), 0);
const LEAVE = /^Leave without removing the \d+ marked photos?\?$/;

test('removing photos: marking, runs and the shared photo', async (t) => {
  const r = await ready(t, false);
  const { page, button } = r;
  // Whichever list was showing, the mode shows them all.
  await button(/^Shared \(/).click();
  assert.equal(await tiles(r).count(), 1);
  const slideshow = page.locator('.story-bar').getByRole('button', { name: 'Slideshow' });
  assert.equal(await slideshow.isEnabled(), true);
  await removing(r);
  await says(r, 'Removing photos: 0 marked');
  assert.equal(await tiles(r).count(), 6);
  // Nothing opens full size in the mode.
  assert.equal(await slideshow.isDisabled(), true);
  await page
    .locator('.photos-head.removing .hint', {
      hasText: 'Click photos to mark them. Hold Shift for a whole run. Click again to unmark.',
    })
    .waitFor();

  await tiles(r).nth(0).click();
  await tiles(r)
    .nth(3)
    .click({ modifiers: ['Shift'] });
  await says(r, 'Removing photos: 3 marked');
  // The shared one is passed over, and says why.
  const shared = page.locator('.tile').nth(1);
  assert.equal(await shared.locator('.open').getAttribute('aria-disabled'), 'true');
  assert.equal(await shared.locator('.open').getAttribute('aria-pressed'), 'false');
  assert.ok(!(await shared.getAttribute('class'))?.includes('marked-remove'));
  await shared.getByText('Shared, can’t remove').waitFor();
  // Pressed all the same: Playwright won't, as it is aria-disabled.
  await shared.locator('.open').click({ force: true });
  await says(r, 'Removing photos: 3 marked');
  assert.equal(await page.locator('.tile.marked-remove').count(), 3);
  assert.deepEqual(await faults(page), []);

  // A click on a marked one unmarks it.
  await tiles(r).nth(0).click();
  await says(r, 'Removing photos: 2 marked');
  await page.keyboard.press('Space');
  await says(r, 'Removing photos: 3 marked');
  await noViewer(r);

  // All or none goes by the photos that can be marked.
  await button('All or none').click();
  await says(r, 'Removing photos: 5 marked');
  await button('All or none').click();
  await says(r, 'Removing photos: 0 marked');
  await noViewer(r);

  // Done with nothing marked asks nothing, and the slideshow is back.
  await page.locator('.photos-head.removing').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.photos-head.removing').waitFor({ state: 'detached' });
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await slideshow.isEnabled(), true);
});

test('removing photos: moving to the Trash', async (t) => {
  const r = await ready(t);
  const { page, button, family } = r;
  const names = [await nameOf(r, 0), await nameOf(r, 2)];
  await tiles(r).nth(0).click();
  await tiles(r).nth(2).click();
  await says(r, 'Removing photos: 2 marked');
  await button('Move 2 to the Trash').click();
  const ask = page.getByRole('dialog', { name: 'Move 2 photos to the Trash?' });
  for (const n of names) await ask.getByText(n, { exact: true }).waitFor();
  await ask.getByText('You can get them back from the Trash.').waitFor();
  assert.ok(!((await ask.textContent()) || '').includes('before you press Save'));
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await ask.waitFor({ state: 'detached' });
  await says(r, 'Removing photos: 2 marked');
  assert.deepEqual(fs.readdirSync(path.join(family.root, 'Trash')), []);

  await button('Move 2 to the Trash').click();
  await ask.getByRole('button', { name: 'Move to the Trash' }).click();
  await page.locator('.note', { hasText: '2 photos moved to the Trash' }).waitFor();
  await says(r, 'Removing photos: 0 marked');
  assert.deepEqual(fs.readdirSync(path.join(family.root, 'Trash')).sort(), [...names].sort());
  assert.equal(await tiles(r).count(), 4);
  assert.equal(await page.locator('.photos-head.removing .btn.danger').isHidden(), true);
});

test('removing photos: a photo shared meanwhile is kept', async (t) => {
  const r = await ready(t);
  const { page, button, family } = r;
  const name = await nameOf(r, 2);
  await tiles(r).nth(2).click();
  await says(r, 'Removing photos: 1 marked');
  // Shared from somewhere else while the question is up.
  await button('Move 1 to the Trash').click();
  const ask = page.getByRole('dialog', { name: 'Move 1 photo to the Trash?' });
  await ask.waitFor();
  await page.evaluate(([f, n]) => window.petsits!.setSelected(f, n, true), [F1, name]);
  await ask.getByRole('button', { name: 'Move to the Trash' }).click();
  await page.locator('.note', { hasText: `${name}: It is shared now, so it was left.` }).waitFor();
  assert.ok(fs.existsSync(path.join(family.all, name)));
  assert.ok(fs.existsSync(path.join(family.dir, 'Selected images', name)));
  assert.deepEqual(fs.readdirSync(path.join(family.root, 'Trash')), []);
  await says(r, 'Removing photos: 0 marked');
  assert.equal(await tiles(r).nth(2).getAttribute('aria-disabled'), 'true');
});

test('removing photos: leaving with marks asks first', async (t) => {
  const r = await ready(t);
  const { page, button } = r;
  const keep = async () => {
    const ask = page.getByRole('dialog', { name: LEAVE });
    await ask.getByRole('button', { name: 'Keep them marked' }).click();
    await ask.waitFor({ state: 'detached' });
    await says(r, 'Removing photos: 1 marked');
  };
  await tiles(r).nth(0).click();
  await says(r, 'Removing photos: 1 marked');
  const heading = page.getByRole('heading', { level: 1, name: 'Little Marrow' });

  // The arrow keys don't go to the next sit.
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await heading.waitFor();
  await says(r, 'Removing photos: 1 marked');

  // Coming back to the window doesn't redraw the page, even with the story changed elsewhere.
  fs.writeFileSync(path.join(r.family.dir, 'Our story.txt'), 'Written in another program.\r\n');
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('focus'));
  await page.waitForTimeout(500);
  await says(r, 'Removing photos: 1 marked');
  assert.equal(await page.getByText('Written in another program.').count(), 0);

  // The app bar asks.
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('dialog', { name: 'Leave without removing the 1 marked photo?' }).waitFor();
  await keep();
  await heading.waitFor();

  // The view can't be changed here, and from Settings it asks.
  const views = page.getByRole('group', { name: 'How to show this story' }).getByRole('button');
  for (const b of await views.all()) assert.equal(await b.isDisabled(), true);
  await button('Settings').click();
  const side = page.getByRole('group', { name: 'Open stories as' }).getByRole('button', { name: 'Side by side' });
  await side.click();
  await keep();
  // Kept marked, so the choice stays as it was.
  assert.equal(await side.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  await says(r, 'Removing photos: 1 marked');
  await button('Settings').click();
  assert.equal(await side.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });

  // Escape and Done ask the same.
  await tiles(r).nth(3).focus();
  await page.keyboard.press('Escape');
  await keep();
  await button(/^Done$/).click();
  await keep();

  // Yes, leave.
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('dialog', { name: LEAVE }).getByRole('button', { name: 'Leave' }).click();
  await page.waitForSelector('main.timeline-page');
  assert.equal(fs.readdirSync(path.join(r.family.root, 'Trash')).length, 0);

  // Done with marks, and yes: the mode ends.
  await openStory(r);
  await removing(r);
  await tiles(r).nth(0).click();
  await button(/^Done$/).click();
  await page.getByRole('dialog', { name: LEAVE }).getByRole('button', { name: 'Leave' }).click();
  await page.locator('.photos-head.removing').waitFor({ state: 'detached' });
  await page.locator('.photos-head').getByRole('button', { name: 'Remove photos' }).waitFor();
});

const closeAsks = (n: number) => [
  {
    message: `Leave without removing the ${n === 1 ? '1 marked photo' : `${n} marked photos`}?`,
    detail: 'Nothing has been removed. Only the marks are forgotten.',
    buttons: ['Keep them marked', 'Leave'],
  },
];

test('removing photos: closing the window with marks asks first', async (t) => {
  const r = await ready(t);
  const { page, button } = r;
  assert.deepEqual(await closing(r), [], 'nothing marked, nothing to ask');
  await tiles(r).nth(0).click();
  await tiles(r).nth(2).click();
  await tiles(r).nth(3).click();
  await says(r, 'Removing photos: 3 marked');
  assert.deepEqual(await closing(r), closeAsks(3));
  await says(r, 'Removing photos: 3 marked');
  await tiles(r).nth(3).click();
  await says(r, 'Removing photos: 2 marked');
  assert.deepEqual(await closing(r), closeAsks(2));

  // Moved to the Trash: nothing is marked any more.
  await button('Move 2 to the Trash').click();
  await page
    .getByRole('dialog', { name: 'Move 2 photos to the Trash?' })
    .getByRole('button', { name: 'Move to the Trash' })
    .click();
  await page.locator('.note', { hasText: '2 photos moved to the Trash' }).waitFor();
  await says(r, 'Removing photos: 0 marked');
  assert.deepEqual(await closing(r), []);

  // Done, and yes, leave. The first is the shared one now.
  await tiles(r).nth(1).click();
  assert.deepEqual(await closing(r), closeAsks(1));
  await button(/^Done$/).click();
  await page.getByRole('dialog', { name: LEAVE }).getByRole('button', { name: 'Leave' }).click();
  await page.locator('.photos-head.removing').waitFor({ state: 'detached' });
  assert.deepEqual(await closing(r), []);

  // Gone to another page.
  await removing(r);
  await tiles(r).nth(1).click();
  assert.deepEqual(await closing(r), closeAsks(1));
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('dialog', { name: LEAVE }).getByRole('button', { name: 'Leave' }).click();
  await page.waitForSelector('main.timeline-page');
  assert.deepEqual(await closing(r), []);
});

test('removing photos: every photo shared, nothing to mark', async (t) => {
  const r = await start(t);
  const { page, button, family } = r;
  const names = fs.readdirSync(family.all).filter((n) => !n.startsWith('.'));
  await page.evaluate(
    async ({ f, list }) => {
      for (const n of list) await window.petsits!.setSelected(f, n, true);
    },
    { f: F1, list: names },
  );
  await page.reload();
  await openStory(r);
  await removing(r);
  await page
    .locator('.photos-head.removing .hint', { hasText: 'Every photo here is shared. Stop sharing one to remove it.' })
    .waitFor();
  await button('All or none').click();
  await says(r, 'Removing photos: 0 marked');
  await tiles(r).nth(0).click({ force: true });
  await says(r, 'Removing photos: 0 marked');
  assert.equal(await page.locator('.photos-head.removing .btn.danger').isHidden(), true);
});

test('removing photos: keyboard', async (t) => {
  const r = await ready(t);
  const { page } = r;
  const list = async () => {
    await page.keyboard.press('?');
    const d = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const text = (await d.textContent()) || '';
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });
    return text;
  };
  // Done has the focus; the first photo is next.
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('open')), true);
  await page.keyboard.press('Space');
  await says(r, 'Removing photos: 1 marked');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Enter');
  await says(r, 'Removing photos: 3 marked');
  await noViewer(r);
  assert.match(await list(), /Removing photos.*Mark or unmark this photo.*Mark or unmark the run/);
  // Back to none from the first, then Escape leaves without asking.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Space');
  await says(r, 'Removing photos: 0 marked');
  await noViewer(r);
  await page.keyboard.press('Escape');
  await page.locator('.photos-head.removing').waitFor({ state: 'detached' });
  assert.equal(await page.locator('dialog[open]').count(), 0);
  // The focus is back on the button that started it.
  const focused = () => page.evaluate(() => document.activeElement?.textContent);
  assert.equal(await focused(), 'Remove photos');
  assert.doesNotMatch(await list(), /Removing photos/);
  // And the same from Done, and from Tags and pets.
  await removing(r);
  await page.locator('.photos-head.removing').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.photos-head.removing').waitFor({ state: 'detached' });
  assert.equal(await focused(), 'Remove photos');
  await page.locator('.photos-head').getByRole('button', { name: 'Tags and pets' }).click();
  await page.locator('.photos-head.marking').getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.photos-head.marking').waitFor({ state: 'detached' });
  assert.equal(await focused(), 'Tags and pets');
});
