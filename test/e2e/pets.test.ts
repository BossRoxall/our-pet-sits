import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { launch, prepare, saved } from './app.ts';

test('pets: a card for each, joined only when asked, and a page with sits and photos', async (t) => {
  const again = '2031-02-01 to 2031-02-06 - England - Little Marrow';
  const p = await prepare(t, {
    store: true,
    // The same dog, in the same place, a year later.
    family: (f) => {
      fs.appendFileSync(
        path.join(f.root, 'timeline.csv'),
        `5,Sit,2031-02-01,2031-02-06,Little Marrow,England,"Dogs (Pip, dachshund, and one other)",,3,No,,"${again}"\r\n`,
      );
      fs.mkdirSync(path.join(f.timeline, again));
    },
  });
  const r = await launch(t, p);
  const { page, button } = r;
  const before = (await saved(r)).pets;
  await button('Pets').click();
  const cards = page.locator('.pet-card');
  assert.equal(await cards.count(), 5); // Pip, Moss, Biscuit, Pip again, and one other
  assert.deepEqual((await saved(r)).pets, before, 'looking saves nothing');

  await button('Oldest first').click();
  assert.match((await cards.last().textContent()) || '', /2031/);
  await button('By name').click();
  await page.getByPlaceholder(/pet’s name/).fill('bisc');
  assert.equal(await cards.count(), 1);
  await page.keyboard.press('Escape');
  const type = page.getByRole('group', { name: 'Type of pet' });
  await type.getByText('Tortoise').click();
  assert.equal(await cards.count(), 1);
  await type.getByText('All').click();

  await page.getByRole('heading', { name: 'Is it the same Pip each time?' }).waitFor();
  await button('The same pet').click();
  await page.locator('.question').waitFor({ state: 'detached' });
  assert.equal(await cards.count(), 4);
  assert.equal(await cards.filter({ hasText: 'Pip' }).locator('.stays li').count(), 2);

  // Its page, and from there to the story and back.
  await cards.filter({ hasText: 'Pip' }).locator('.open').click();
  await page.locator('.pet-stays mark', { hasText: 'Pip' }).waitFor();
  await page.locator('button.stay').first().click();
  await page.waitForSelector('main.story-page');
  await page.locator('.tile .open').first().click();
  const viewer = page.locator('.viewer');
  await viewer.getByRole('button', { name: 'Tags and pets' }).click();
  await viewer.locator('.chip.toggle', { hasText: 'Pip' }).click();
  await viewer.locator('.chip.toggle[aria-pressed="true"]').waitFor();
  await page.keyboard.press('ArrowRight');
  await viewer.getByText('2 of 6').waitFor();
  await viewer.locator('.chip.toggle', { hasText: 'Pip' }).click();
  await viewer.locator('.chip.toggle[aria-pressed="true"]').waitFor();
  await viewer.locator('.top').getByRole('button', { name: 'Close' }).click();
  await button('Back to Pip').click();
  assert.equal(await page.locator('.tile').count(), 2);
  await button('Use as main picture').click();
  await page.locator('.tile').nth(1).getByRole('button', { name: 'Main picture', exact: true }).waitFor();

  // Taking one sit off again.
  await page.getByRole('button', { name: /^A different Pip, in Little Marrow, February 2031/ }).click();
  await page.getByRole('heading', { name: 'The sit' }).waitFor();
  await button('Back to all pets').click();
  assert.equal(await cards.count(), 5);
  assert.equal(await page.locator('.question').count(), 0, 'an answer is not asked for twice');
});
