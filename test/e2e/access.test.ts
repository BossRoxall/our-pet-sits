// Runs axe-core over every view, in a light and a dark theme.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faults, openStory, start } from './app.ts';

for (const [theme, spacing] of [
  ['landranger', 'comfortable'],
  ['lantern', 'compact'],
] as const)
  test(`every view passes the accessibility checks in ${theme}, ${spacing}`, async (t) => {
    const r = await start(t);
    const { page, button } = r;
    await page.evaluate(
      ([id, room]) =>
        window.petsits!.setPrefs({
          theme: id,
          textSize: 'normal',
          spacing: room,
          journeySeconds: 5,
          mapType: 'simple',
          mapShape: room === 'compact' ? 'flat' : 'globe',
          storyView: 'above',
          singleKeys: true,
        }),
      [theme, spacing] as const,
    );
    await page.reload();
    await page.waitForSelector('main.globe-page');
    const wrong: string[] = [];
    const check = async (view: string) => {
      const found = await faults(page);
      wrong.push(...found.map((f) => `${view}: ${f}`));
    };
    const shut = () => page.keyboard.press('Escape');
    await check('globe');
    await button('Start at the first sit').click();
    await check('a stop');
    await button('Choose dates').click();
    await check('dates');
    await page.getByRole('combobox', { name: 'From, month' }).click();
    await check('a list');
    await page.keyboard.type('zz');
    await check('a list with no match');
    await shut();
    await shut();
    await button('Play the journey').click();
    await check('journey');
    await shut();
    await button('Settings').click();
    await check('settings');
    await shut();
    await page.keyboard.press('?');
    await check('shortcuts');
    await shut();
    await button('Publish').click();
    await check('connecting to the site');
    await button('Save an offline copy instead').click();
    await check('sharing');
    await shut();
    await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
    await check('timeline');
    await button('Filters').click();
    await page.getByLabel('Has photos').check();
    await check('filters');
    await shut();
    await button('Remove: Has photos').click();
    await page.locator('#find').fill('zebra');
    await page.locator('.nothing').waitFor();
    await check('nothing found');
    await button('Show everything').click();
    await openStory(r);
    for (const name of ['Side by side', 'Photos only', 'Easy reader', 'Story, then photos']) {
      await button(name).click();
      await check(name);
    }
    await button('Larger map').click();
    await check('larger map');
    await shut();
    await page.locator('.tile .open').first().click();
    await check('photo');
    await shut();
    await button('Slideshow').click();
    await check('slideshow');
    await shut();
    await button('Find duplicates').click();
    await page.locator('.dupe-set').first().waitFor();
    await check('duplicates');
    await shut();
    await button('Edit').click();
    await check('form');
    await page.getByRole('combobox', { name: 'Kind' }).first().click();
    await check('kinds of pet');
    await shut();
    await button('Delete this entry').click();
    await check('deleting');
    assert.deepEqual(wrong, []);
  });
