import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStory, start } from './app.ts';

test('search: clicked and typed filters are the same chips, and photos can be the results', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  // A tag on two photos in England and on the one in the USA.
  await openStory(r);
  const mark = async (n: number) => {
    await page.locator('.photos-head').getByRole('button', { name: 'Tags and pets' }).click();
    await page.locator('.tile .open').first().click();
    if (n > 1)
      await page
        .locator('.tile .open')
        .nth(n - 1)
        .click({ modifiers: ['Shift'] });
    await page.getByRole('combobox', { name: 'Add a tag' }).fill('garden');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'garden, take this tag off' }).waitFor();
    await page.locator('.photos-head').getByRole('button', { name: 'Done', exact: true }).click();
  };
  await mark(2);
  await button('Back to the timeline').click();
  await page.locator('button.row', { hasText: 'Dusty Creek' }).click();
  await mark(1);
  await button('Back to the timeline').click();

  // Clicked.
  const count = page.locator('.count-line');
  await button('Filters').click();
  const choose = async (list: string, text: string) => {
    await page.getByRole('combobox', { name: list }).fill(text);
    await page.keyboard.press('Enter');
  };
  await choose('Tag', 'gard');
  await choose('Country', 'usa');
  await page.getByRole('group', { name: 'USA' }).getByRole('button', { name: 'Exclude' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Show what was found as' }).getByRole('button', { name: 'Photos' }).click();
  assert.equal(await count.textContent(), '2 photos tagged garden, not in the USA');
  assert.equal(await page.locator('.timeline .tile').count(), 2);
  await button('Clear all').click();

  // Typed.
  const box = page.locator('#find');
  await box.fill('#garden not in the united states');
  await page.getByText('2 photos tagged garden, not in the USA').waitFor();
  await page.keyboard.press('Enter');
  await button('Remove: Tagged garden').waitFor();
  await button('Remove: Not USA').waitFor();
  assert.equal(await box.inputValue(), '');
  await page.locator('.timeline .tile .open').first().click();
  await page.locator('.viewer').getByText('1 of 2').waitFor();
  await page.keyboard.press('Escape');
  await button('Clear all').click();

  // Any of them will do.
  await page.getByRole('button', { name: 'Filters' }).click();
  await choose('Type of pet', 'dog');
  await choose('Type of pet', 'tortoise');
  assert.match((await count.textContent()) || '', /^No|^0/);
  await button('Match any').click();
  await page.keyboard.press('Escape');
  assert.match((await count.textContent()) || '', /with a dog or a tortoise$/);
  await page.getByRole('group', { name: 'Show what was found as' }).getByRole('button', { name: 'Entries' }).click();
  assert.equal(await page.locator('button.row').count(), 2);
});
