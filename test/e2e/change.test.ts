import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { F1, FIXTURES, openStory, start } from './app.ts';

test('adding a sit, with photos, makes its folder, its row and its point', async (t) => {
  const r = await start(t);
  const { page, button, family } = r;
  await button('Add new').click();
  await button('Save').click();
  assert.notEqual(await page.locator('.wrong').textContent(), '', 'says what is missing');
  await page.getByLabel('First day').fill('2030-05-05');
  await page.getByLabel('Last day').fill('2030-05-09');
  await page.getByLabel('Town or village').fill('Ludlow');
  // Two countries have a Ludlow.
  await page.locator('.suggestions > div', { hasText: 'England' }).first().click();
  assert.equal(await page.locator('#country').inputValue(), 'England');
  await button('Add a pet').click();
  await page.getByLabel(/^Name/).fill('Mabel');
  await page.locator('#story').fill('Mabel ate the post.');
  await page.locator('input[type=file]').setInputFiles([path.join(FIXTURES, 'picture-4.jpg')]);
  await button('Save').click();
  await page.getByRole('heading', { level: 1, name: 'Ludlow' }).waitFor();
  const folder = '2030-05-05 to 2030-05-09 - England - Ludlow';
  assert.equal(family.story(folder).replace('\uFEFF', '').trim(), 'Mabel ate the post.');
  assert.equal(fs.readdirSync(path.join(family.timeline, folder, 'All images')).length, 1);
  const line = family
    .csv()
    .split('\r\n')
    .find((l) => l.includes('Ludlow'))!;
  assert.match(line, /Sit,2030-05-05,2030-05-09,Ludlow,England/);
  assert.match(line, /52\.37,-2\.71/);
  assert.match(line, /Dog \(Mabel\)/);
  assert.ok(family.csv().includes('something odd,"left, by hand"'), 'odd rows are kept');
});

test('editing the place renames the folder and keeps a backup', async (t) => {
  const r = await start(t);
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
  const { page, button, family } = r;
  const before = family.csv();
  await openStory(r);
  await button('Edit').click();
  await page.locator('#story').fill('Half a thought');
  await page.getByRole('navigation').getByRole('button', { name: 'Globe' }).click();
  await button('Keep editing').click();
  assert.equal(await page.locator('#story').inputValue(), 'Half a thought');
  await button('Cancel').click();
  await button('Leave without saving').click();
  await page.waitForSelector('main.story-page');
  assert.match(family.story(), /Pip dug a hole/);
  assert.equal(family.csv(), before);
});

test('a story changed elsewhere is never overwritten without asking', async (t) => {
  const r = await start(t);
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

test('duplicates: the exact copy is ticked, the near one is not, and removing asks first', async (t) => {
  const r = await start(t);
  const { page, button, family } = r;
  await openStory(r);
  await button('Find duplicate photos').click();
  await page.locator('.dupe-set').first().waitFor();
  assert.deepEqual(await page.locator('.dupe-set h3').allTextContents(), ['Exactly the same', 'Nearly the same']);
  await button('Move 1 photo to the').click();
  await page.locator('dialog .names', { hasText: 'ONE copy' }).waitFor();
  assert.equal(
    fs.readdirSync(family.all).filter((n) => n.includes(' ONE')).length,
    3,
    'nothing goes before the answer',
  );
  await button(/^Move to the/).click();
  await page.getByText('1 photo moved').waitFor();
  assert.deepEqual(fs.readdirSync(path.join(family.root, 'Trash')), ['2030-02-02 10.00.00 ONE copy.jpg']);
});
