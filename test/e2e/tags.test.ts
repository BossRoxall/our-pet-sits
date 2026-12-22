import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { openStory, start } from './app.ts';

test('pets and tags: one photo in the viewer, many in the grid, and one place to change a tag', async (t) => {
  const r = await start(t);
  const { page, button, family } = r;
  const read = () => {
    const { photos } = JSON.parse(fs.readFileSync(path.join(family.dir, 'Photo details.json'), 'utf8'));
    return Object.values(photos) as { tags?: string[]; pets?: string[] }[];
  };
  const with_ = (tag: string) => read().filter((p) => p.tags?.includes(tag)).length;
  await openStory(r);
  await page.locator('.tile .open').first().click();
  const viewer = page.locator('.viewer');
  await viewer.getByRole('button', { name: 'Tags and pets' }).click();

  // A pet of this sit is one press, and is told apart by its id.
  const pet = viewer.locator('.chip.toggle').first();
  await pet.click();
  await viewer.locator('.chip.toggle[aria-pressed="true"]').waitFor();
  assert.equal(read()[0].pets?.length, 1);
  assert.ok(fs.existsSync(path.join(family.root, 'Pets.json')));
  await viewer.getByRole('button', { name: /^Use as .* picture$/ }).click();
  await viewer.getByText(/^This is .* picture$/).waitFor();

  // A new tag by typing, once and only once.
  const tag = viewer.getByRole('combobox', { name: 'Add a tag' });
  await tag.fill('garden');
  await page.keyboard.press('Enter');
  await viewer.getByRole('button', { name: 'garden, take this tag off' }).waitFor();
  assert.ok(await tag.evaluate((el) => el === document.activeElement), 'ready for the next tag');
  // The same word another way round is the same tag, on the next photo too.
  await page.keyboard.press('Escape');
  await viewer.getByRole('button', { name: 'Next photo' }).click();
  await tag.fill(' GARDEN ');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await viewer.getByRole('button', { name: 'garden, take this tag off' }).waitFor();
  assert.equal(with_('garden'), 2);
  // Typed and not added is asked about.
  await tag.fill('snow');
  await viewer.locator('.top').getByRole('button', { name: 'Close' }).click();
  await button('Don’t add it').click();
  await viewer.waitFor({ state: 'detached' });

  // Many at once.
  await page.locator('.photos-head').getByRole('button', { name: 'Tags and pets' }).click();
  await page.locator('.tile .open').nth(1).click();
  await page
    .locator('.tile .open')
    .nth(3)
    .click({ modifiers: ['Shift'] });
  await page.getByText('3 photos marked').waitFor();
  await page.getByRole('button', { name: 'garden 1 of 3, take this tag off' }).waitFor();
  await page.getByRole('combobox', { name: 'Add a tag' }).fill('winter walk');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'winter walk, take this tag off' }).waitFor();
  assert.equal(with_('winter walk'), 3);

  // Give one the name of another, and they are one.
  await button('Change tags everywhere').click();
  await button('Rename winter walk').click();
  await page.getByLabel('New name for winter walk').fill('Garden');
  await button('Join with “garden”').click();
  await page.getByText('is part of “garden” now').waitFor();
  assert.equal(with_('garden'), 4);
  assert.equal(with_('winter walk'), 0);
  await button('Remove garden').click();
  await button('Remove the tag').click();
  await page.getByText('No photo has a tag yet').waitFor();
  assert.equal(with_('garden'), 0);
});
