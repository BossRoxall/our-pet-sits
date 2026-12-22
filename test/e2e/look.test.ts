import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStory, start } from './app.ts';

test('globe: pick, step, filter by dates and play', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await button('Start at the first sit').click();
  const card = page.locator('.card');
  assert.equal(await card.locator('h2').textContent(), 'Little Marrow');
  assert.ok(await button('Previous sit').isDisabled());
  await button('Next sit').click();
  assert.equal(await card.locator('h2').textContent(), 'Dusty Creek, Nevada');
  assert.ok(await button('Next sit').isDisabled());

  await button('Choose dates').click();
  await page.getByLabel('From, month').selectOption('February');
  await page.getByLabel('From, year').selectOption('2030');
  await page.getByLabel('To, month').selectOption('March');
  await page.getByLabel('To, year').selectOption('2030');
  await page.keyboard.press('Escape');
  assert.match((await card.textContent()) || '', /February to March 2030|February 2030 to March 2030/);
  assert.match((await card.textContent()) || '', /1 pet sit in 1 country/);
  await button('Clear').click();
  assert.match((await card.textContent()) || '', /2 pet sits in 2 countries/);

  await button('Play the journey').click();
  const journey = page.getByRole('group', { name: 'Journey controls' });
  await journey.getByRole('button', { name: 'Pause' }).click();
  const width = () => page.locator('.countdown i').evaluate((el) => (el as HTMLElement).style.transform);
  const before = await width();
  await page.waitForTimeout(900);
  assert.equal(await width(), before, 'the countdown stays still while paused');
  await journey.getByRole('button', { name: 'Carry on' }).click();
  await page.waitForTimeout(900);
  assert.notEqual(await width(), before);
  await page.locator('.card').hover();
  await page.locator('.countdown.waiting').waitFor();
  await page.locator('.bar .title').hover();
  await journey.getByRole('button', { name: '5s' }).click();
  await journey.getByRole('button', { name: 'Next' }).click();
  await card.getByText('by car').waitFor();
  await journey.getByRole('button', { name: 'Stop', exact: true }).click();
  await journey.getByRole('button', { name: 'Play the journey' }).waitFor();
});

test('timeline: search by place, pet, kind and dates', async (t) => {
  const r = await start(t);
  const { page } = r;
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  const box = page.locator('.find-box input');
  const found = async (words: string) => {
    await box.fill(words);
    await page.waitForTimeout(350);
    return page.locator('button.row .place').allTextContents();
  };
  assert.deepEqual(await found('marrow'), ['Little Marrow']);
  assert.deepEqual(await found('biscuit'), ['Dusty Creek, Nevada']);
  assert.deepEqual(await found('dachshund'), ['Little Marrow']);
  assert.deepEqual(await found('dug a hole'), ['Little Marrow']);
  assert.deepEqual(await found('june 2030'), ['Dusty Creek, Nevada']);
  assert.deepEqual(await found('zebra'), []);
  assert.ok(await page.locator('.nothing').isVisible());
});

test('stories: every view, arrow keys, viewer and slideshow', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await openStory(r);
  for (const [name, cls] of [
    ['Side by side', 'side'],
    ['Photos only', 'gallery'],
    ['Easy reader', 'reader'],
    ['Story, then photos', 'above'],
  ]) {
    await button(name).click();
    await page.waitForSelector(`main.story-page.${cls}`);
    assert.equal(await page.locator('.photos .tile').count(), cls === 'reader' ? 0 : 6);
    const text = await page.locator('main').textContent();
    assert.equal(/Pip dug a hole/.test(text || ''), cls !== 'gallery');
  }
  // Every picture, the HEIC and the video included, gets a small version.
  await page.waitForFunction(() => {
    const all = [...document.querySelectorAll<HTMLImageElement>('.tile img')];
    return all.length === 6 && all.every((i) => i.complete && i.naturalWidth > 0);
  });
  const next = page.getByRole('button', { name: /^Next / });
  assert.ok(await next.isVisible(), 'next is there without scrolling');
  await page.keyboard.press('ArrowRight');
  await page.getByRole('heading', { level: 1, name: 'North Coast, Denbury' }).waitFor();
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('heading', { level: 1, name: 'Little Marrow' }).waitFor();

  await page.locator('.tile .open').first().click();
  await page.locator('.viewer img').waitFor();
  await page.keyboard.press('ArrowRight');
  await page.getByText('2 of 6').waitFor();
  await page.keyboard.press('Escape');
  await button('Slideshow').click();
  await page.locator('.viewer.slides').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.viewer').count(), 0);
});

test('selecting a photo does not move the page', async (t) => {
  const r = await start(t);
  const { page, family } = r;
  await openStory(r);
  await page.setViewportSize({ width: 900, height: 620 });
  const tick = page.locator('.tile .tick').last();
  await tick.scrollIntoViewIfNeeded();
  const top = () => page.locator('.scroller').evaluate((e) => e.scrollTop);
  const before = await top();
  await tick.click();
  await page.getByText('Selected (1)').waitFor();
  assert.equal(await top(), before);
  const { readdirSync } = await import('node:fs');
  assert.deepEqual(readdirSync(`${family.dir}/Selected images`), ['2030-02-05 12.00.00 CLIP.mp4']);
});

test('settings: themes and text size apply and are remembered', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await button('Settings').click();
  await page.getByText('Lantern').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Larger' }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('main.globe-page');
  const look = await page.evaluate(() => ({
    size: getComputedStyle(document.documentElement).fontSize,
    dark: getComputedStyle(document.body).backgroundColor,
  }));
  assert.equal(look.size, '22px');
  assert.ok(
    (look.dark.match(/\d+/g) || []).slice(0, 3).every((n) => Number(n) < 70),
    look.dark,
  );
});

test('pages that were left are let go', async (t) => {
  const { page, button } = await start(t);
  const cdp = await page.context().newCDPSession(page);
  const nodes = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Memory.getDOMCounters')).nodes;
  };
  const visit = async () => {
    await button('Timeline').click();
    await page.waitForFunction(() => [...document.querySelectorAll('img')].some((i) => i.naturalWidth));
    await button('Globe').click();
    await page.waitForTimeout(300);
  };
  await visit();
  const before = await nodes();
  for (let i = 0; i < 5; i++) await visit();
  const more = (await nodes()) - before;
  assert.ok(more < 100, `${more} elements were kept`);
});
