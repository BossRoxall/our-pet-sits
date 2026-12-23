// The strip of map at the top of a story, and the larger map it opens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStory, type Running, start } from './app.ts';

const strip = ({ page }: Running) => page.locator('.place-map');
const maps = ({ page }: Running) => page.locator('.maplibregl-canvas').count();

test('every way of showing a story has the map, and one map serves them all', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const warnings: string[] = [];
  page.on('console', (m) => /webgl|context/i.test(m.text()) && warnings.push(m.text()));
  await openStory(r);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.place-map .maplibregl-canvas')!.dataset.first = 'yes';
  });
  const first = () => page.locator('.place-map .maplibregl-canvas[data-first]').count();
  for (const view of ['Side by side', 'Photos only', 'Easy reader', 'Story, then photos']) {
    await button(view).click();
    const [map, bar] = await Promise.all([strip(r).boundingBox(), page.locator('.story-bar').boundingBox()]);
    assert.ok(Math.abs(map!.y - (bar!.y + bar!.height)) < 1, `${view}: directly under the bar`);
    if (view !== 'Side by side') assert.ok(map!.width > bar!.width - 20, `${view}: as wide as the page`);
    assert.equal(await first(), 1, view);
    assert.equal(await maps(r), 1, view);
  }
  // To the next stories and back, one of which has no place on the map.
  await page.keyboard.press('ArrowRight');
  await page.locator('h1', { hasText: 'North Coast' }).waitFor();
  assert.equal(await first(), 1, 'the same map, moved');
  await button('Larger map of where North Coast, Denbury is').waitFor();
  await page.keyboard.press('ArrowRight');
  await page.locator('h1', { hasText: 'Millbrook' }).waitFor();
  assert.equal(await strip(r).count(), 0, 'no empty box');
  await page.keyboard.press('ArrowRight');
  await page.locator('h1', { hasText: 'Dusty Creek' }).waitFor();
  assert.equal(await maps(r), 1);
  // Far more often than a browser allows maps at once.
  for (let i = 0; i < 12; i++) {
    await button('Larger map').click();
    await page.locator('dialog .maplibregl-canvas').waitFor();
    assert.equal(await maps(r), 2);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({ state: 'detached' });
    await button('Back to the timeline').click();
    await page.waitForSelector('main.timeline-page');
    assert.equal(await maps(r), 0, 'nothing is left behind');
    await openStory(r);
  }
  assert.deepEqual(warnings, []);
});

test('the strip lets the page scroll, and a click anywhere on it opens the larger map', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await page.setViewportSize({ width: 1000, height: 560 });
  await openStory(r);
  const box = (await strip(r).boundingBox())!;
  const middle = [box.x + box.width / 3, box.y + box.height / 2] as const;
  await page.mouse.move(...middle);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => document.querySelector('.scroller')!.scrollTop > 50);
  await page.mouse.wheel(0, -500);
  await page.waitForFunction(() => document.querySelector('.scroller')!.scrollTop === 0);

  await page.mouse.click(...middle);
  const dialog = page.locator('dialog.map-dialog');
  await dialog.getByRole('heading', { name: 'Little Marrow' }).waitFor();
  assert.ok(
    await page.evaluate(() => document.activeElement?.matches('dialog .maplibregl-canvas')),
    'the arrow keys move the map at once',
  );
  /** The pointer turns into a hand over the pin. */
  const canvas = dialog.locator('.maplibregl-canvas');
  const pinned = async () => {
    const c = (await canvas.boundingBox())!;
    await page.mouse.move(c.x + c.width / 2 + 1, c.y + c.height / 2);
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    return (await canvas.evaluate((el) => el.style.cursor)) === 'pointer';
  };
  const until = async (want: boolean, what: string) => {
    for (let i = 0; i < 40; i++) {
      if ((await pinned()) === want) return;
      await page.waitForTimeout(100);
    }
    assert.fail(what);
  };
  await until(true, 'the place is in the middle');
  await page.keyboard.press('ArrowRight');
  await until(false, 'the arrow moved the map and left the story alone');
  await dialog.getByRole('button', { name: 'Back to Little Marrow' }).click();
  await until(true, 'back in the middle');
  for (const name of ['Zoom in', 'Zoom out', 'All']) {
    await dialog.getByRole('button', { name, exact: true }).click();
    await until(true, name);
  }
  await dialog.getByRole('button', { name: 'Flat' }).click();
  await dialog.locator('.globe-wrap[data-shape="flat"]').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.match((await page.evaluate(() => document.activeElement?.textContent)) || '', /Larger map/);
  assert.equal(await page.locator('h1').textContent(), 'Little Marrow');
  // A click outside closes it too, and the shape that was chosen is the Globe page's as well.
  await button('Larger map').click();
  await page.mouse.click(5, 300);
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('navigation').getByRole('button', { name: 'Globe' }).click();
  await page.locator('.globe-wrap[data-shape="flat"]').waitFor();
});
