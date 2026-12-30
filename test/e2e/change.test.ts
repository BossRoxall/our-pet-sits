import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { closing, F1, FIXTURES, openStory, savedEntry, start, startFolder } from './app.ts';

test('adding a sit, with photos, saves its details, its story, its photo and its point', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await button('Add new').click();
  await button('Save').click();
  assert.notEqual(await page.locator('.wrong').textContent(), '', 'says what is missing');
  await page.getByLabel('First day').fill('2030-05-05');
  await page.getByLabel('Last day').fill('2030-05-09');
  await page.getByLabel('Town or village').fill('Ludlow');
  // Two countries have a Ludlow.
  await page.locator('.choices [role="option"]', { hasText: 'England' }).first().click();
  assert.equal(await page.locator('#country').inputValue(), 'England');
  await button('Add a pet').click();
  await page.getByLabel(/^Name/).fill('Mabel');
  await page.locator('#story').fill('Mabel ate the post.');
  await page.locator('input[type=file]').setInputFiles([path.join(FIXTURES, 'picture-4.jpg')]);
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Ludlow' }).waitFor();
  const e = await savedEntry(r, 'Ludlow');
  assert.equal(e.story.trim(), 'Mabel ate the post.');
  assert.equal(e.media.length, 1);
  assert.deepEqual(
    [e.type, e.start, e.end, e.country, e.petsRaw],
    ['Sit', '2030-05-05', '2030-05-09', 'England', 'Dog (Mabel)'],
  );
  assert.deepEqual(
    e.at?.map((n) => n.toFixed(2)),
    ['52.37', '-2.71'],
  );
});

test('editing the place keeps the sit, its story and its photos', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const was = await savedEntry(r);
  await openStory(r);
  await button('Edit').click();
  await page.getByLabel('Town or village').fill('Great Marrow');
  await page.keyboard.press('Escape');
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Great Marrow' }).waitFor();
  const now = await savedEntry(r, 'Great Marrow');
  assert.deepEqual([now.story, now.media.length], [was.story, was.media.length]);
});

test('in folder mode, editing the place renames the folder and keeps a backup', async (t) => {
  const r = await startFolder(t);
  const { page, button, family } = r;
  await openStory(r);
  await button('Edit').click();
  await page.getByLabel('Town or village').fill('Great Marrow');
  await page.keyboard.press('Escape');
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Great Marrow' }).waitFor();
  assert.ok(fs.existsSync(path.join(family.timeline, F1.replace('Little', 'Great'))));
  assert.ok(!fs.existsSync(family.dir));
  const backups = path.join(family.root, 'Backups');
  assert.ok(fs.readdirSync(backups).length >= 1);
});

test('leaving with unsaved changes asks first', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const before = await savedEntry(r);
  await openStory(r);
  await button('Edit').click();
  await page.locator('#story').fill('Half a thought');
  // Closing the window asks too.
  assert.deepEqual(await closing(r), [
    {
      message: 'You have changes that aren’t saved.',
      detail: 'If you leave now, what you typed will be lost.',
      buttons: ['Keep editing', 'Leave without saving'],
    },
  ]);
  await page.getByRole('navigation').getByRole('button', { name: 'Globe' }).click();
  await button('Keep editing').click();
  assert.equal(await page.locator('#story').innerText(), 'Half a thought');
  await button('Cancel').click();
  await button('Leave without saving').click();
  await page.waitForSelector('main.story-page');
  assert.deepEqual(await savedEntry(r), before);
});

test('in folder mode, a story changed elsewhere is never overwritten without asking', async (t) => {
  const r = await startFolder(t);
  const { page, button, family } = r;
  await openStory(r);
  await button('Edit').click();
  await page.locator('#story').fill('Mine.');
  fs.writeFileSync(path.join(family.dir, 'Our story.txt'), 'Theirs.');
  await button('Save').click();
  await page.getByText('This story was changed somewhere else').waitFor();
  assert.equal(family.story(), 'Theirs.');
  await button('Put both in the story').click();
  await button('Save').click();
  await page.waitForSelector('main.story-page');
  assert.match(family.story(), /Theirs\.\r?\n\r?\nMine\./);
});

test('in folder mode, a story changed elsewhere while a panel is open shows once it closes', async (t) => {
  const r = await startFolder(t);
  const { page, button, family } = r;
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.waitForSelector('main.timeline-page');
  await button('Filters').click();
  const filters = page.getByRole('dialog', { name: 'Filters' });
  await filters.waitFor();
  fs.writeFileSync(path.join(family.dir, 'Our story.txt'), 'Written in another program.\r\n');
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('focus'));
  await page.waitForTimeout(500);
  assert.equal(await page.getByText('Written in another program.').count(), 0, 'nothing is redrawn behind the panel');
  await page.keyboard.press('Escape');
  await filters.waitFor({ state: 'detached' });
  await page.getByText('Written in another program.').waitFor({ timeout: 3000 });
});

test('duplicates: the exact copy is ticked, the near one is not, and removing asks first', async (t) => {
  const r = await start(t);
  const { page, button, trash } = r;
  await openStory(r);
  await button('Find duplicates').click();
  await page.locator('.dupe-set').first().waitFor();
  assert.deepEqual(await page.locator('.dupe-set h3').allTextContents(), ['Exactly the same', 'Nearly the same']);
  await button('Move 1 photo to the').click();
  await page.locator('dialog .names', { hasText: 'ONE copy' }).waitFor();
  assert.equal(
    (await savedEntry(r)).media.filter((m) => m.name.includes(' ONE')).length,
    3,
    'nothing goes before the answer',
  );
  await button(/^Move to the/).click();
  await page.getByText('1 photo moved').waitFor();
  assert.deepEqual(fs.readdirSync(trash), ['2030-02-02 10.00.00 ONE copy.jpg']);
});

test('captions: typed one after another in the viewer, and kept as the photo’s description', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const captions = async () => (await savedEntry(r)).media.flatMap((m) => m.caption ?? []);
  await openStory(r);
  await page.locator('.tile .open').first().click();
  assert.deepEqual(await captions(), [], 'looking saves nothing');
  const box = page.getByLabel('Caption', { exact: true });
  await page.keyboard.press('c');
  await page.keyboard.type('Pip by the gate');
  await page.keyboard.press('Enter');
  await page.getByText('2 of 6').waitFor();
  assert.equal(await box.inputValue(), '');
  await page.keyboard.type('The same again');
  await page.keyboard.press('Enter');
  await page.getByText('3 of 6').waitFor();
  assert.deepEqual(await captions(), ['Pip by the gate', 'The same again']);
  // Something typed and not saved is asked about, and Escape puts back what was there.
  await page.keyboard.type('Half a thou');
  await page.getByRole('button', { name: 'Next photo' }).click();
  await page.getByRole('heading', { name: 'Save this caption first?' }).waitFor();
  await button('Don’t save').click();
  await page.getByText('4 of 6').waitFor();
  await box.fill('Oops');
  await page.keyboard.press('Escape');
  assert.equal(await box.inputValue(), '');
  await page.locator('.viewer .top').getByRole('button', { name: 'Close' }).click();
  // In the gallery, as the photo's name, and in the slideshow.
  await page.locator('.tile .caption', { hasText: 'Pip by the gate' }).waitFor();
  await page.locator('.tile .caption', { hasText: 'The same again' }).waitFor();
  await page.getByRole('button', { name: /^Open photo.*: Pip by the gate$/ }).waitFor();
  assert.equal(await page.locator('.tile img').first().getAttribute('alt'), 'Pip by the gate');
  await button('Slideshow').click();
  await page.locator('.viewer.slides > .caption', { hasText: 'Pip by the gate' }).waitFor();
});

test('captions in the form go with Save, for photos here and for new ones', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const captioned = async () => (await savedEntry(r)).media.filter((m) => m.caption).length;
  await openStory(r);
  await button('Edit').click();
  await page.locator('input[type=file]').setInputFiles(path.join(FIXTURES, 'picture-3.jpg'));
  const boxes = page.getByPlaceholder('Caption');
  await boxes.first().fill('A new one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('The first of the old ones');
  await page.keyboard.press('Enter');
  assert.ok(await boxes.nth(2).evaluate((b) => b === document.activeElement));
  assert.equal(await captioned(), 0, 'nothing is saved before Save');
  await button('Save').click();
  await page.waitForSelector('main.story-page');
  await page.locator('.tile .caption', { hasText: 'A new one' }).waitFor({ state: 'attached' });
  await page.locator('.tile .caption', { hasText: 'The first of the old ones' }).waitFor({ state: 'attached' });
  assert.equal(await captioned(), 2);
});
