import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { removeAtEnd } from '../tmp.ts';
import { openStory, pick, savedEntry, start, startFolder } from './app.ts';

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
  await pick(page, 'From, month', 'feb');
  await pick(page, 'From, year', '30');
  await pick(page, 'To, month', 'mar');
  await pick(page, 'To, year', '30');
  await page.keyboard.press('Escape');
  assert.match((await card.textContent()) || '', /February to March 2030|February 2030 to March 2030/);
  assert.match((await card.textContent()) || '', /1 pet sit in 1 country/);
  await button('Clear').click();
  assert.match((await card.textContent()) || '', /2 pet sits in 2 countries/);

  await button('Play the journey').click();
  const journey = page.getByRole('group', { name: 'Journey controls' });
  await journey.getByRole('button', { name: 'Pause' }).click();
  const width = () => page.locator('.progress i').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await page.waitForTimeout(100); // the frame that was being drawn when it was pressed
  const before = await width();
  await page.waitForTimeout(900);
  assert.equal(await width(), before, 'the line stays still while paused');
  await journey.getByRole('button', { name: 'Carry on' }).click();
  await page.waitForTimeout(900);
  assert.ok((await width()) > before, 'it goes up');
  await page.locator('.card').hover();
  await page.locator('.progress.waiting').waitFor();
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

test('sharing a photo does not move the page', async (t) => {
  const r = await start(t);
  const { page } = r;
  await openStory(r);
  await page.setViewportSize({ width: 900, height: 620 });
  const tick = page.locator('.tile .tick').last();
  await tick.scrollIntoViewIfNeeded();
  const top = () => page.locator('.scroller').evaluate((e) => e.scrollTop);
  const before = await top();
  await tick.click();
  await page.getByText('Shared (1)').waitFor();
  assert.equal(await top(), before);
  const shared = (await savedEntry(r)).media.filter((m) => m.selected).map((m) => m.name);
  assert.deepEqual(shared, ['2030-02-05 12.00.00 CLIP.mp4']);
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

test('the map can be flat: the place in the middle stays, and so does the choice', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await button('Start at the first sit').click();
  const canvas = page.locator('.maplibregl-canvas');
  const box = (await canvas.boundingBox())!;
  /** The pointer turns into a hand over a pin. */
  const pinInTheMiddle = async () => {
    for (let i = 0; i < 40; i++) {
      await page.mouse.move(box.x + box.width / 2 + (i % 2), box.y + box.height / 2);
      if ((await canvas.evaluate((el) => el.style.cursor)) === 'pointer') return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  assert.ok(await pinInTheMiddle());
  await page.waitForTimeout(1200); // the end of the flight there
  for (const shape of ['Flat', 'Globe', 'Flat']) {
    await page.getByRole('group', { name: 'Shape of the map' }).getByText(shape).click();
    await page.locator(`.globe-wrap[data-shape="${shape.toLowerCase()}"]`).waitFor();
    await page.waitForTimeout(200);
    assert.ok(await pinInTheMiddle(), shape);
  }
  await page.reload();
  await page.locator('.globe-wrap[data-shape="flat"]').waitFor();
  // A journey still arrives.
  await button('Start at the first sit').click();
  await button('Play the journey').click();
  await page.getByRole('button', { name: 'Next stop' }).click();
  await page.locator('.card').getByText('by car').waitFor();
});

test('with larger text in a small window everything is still inside it', async (t) => {
  const { page, button } = await start(t);
  await page.setViewportSize({ width: 1000, height: 680 });
  await page.evaluate(() =>
    window.petsits!.setPrefs({
      theme: 'landranger',
      textSize: 'large',
      spacing: 'comfortable',
      journeySeconds: 5,
      mapType: 'simple',
      mapShape: 'globe',
      storyView: 'above',
      singleKeys: true,
    }),
  );
  await page.reload();
  await page.waitForSelector('main.globe-page');
  const inside = async (where: string) =>
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, input, a, .panel, dialog')]
          .filter((x) => x.checkVisibility() && !x.closest('.rail, .maplibregl-map'))
          .filter((x) => {
            const b = x.getBoundingClientRect();
            return b.width && (b.left < 0 || b.right > innerWidth);
          })
          .map((x) => x.textContent || x.ariaLabel || x.className),
      ),
      [],
      where,
    );
  await inside('globe');
  await button('Choose dates').click();
  await inside('dates');
  await page.keyboard.press('Escape');
  await button('Settings').click();
  await inside('settings');
  await page.keyboard.press('Escape');
  await button('Make a book').click();
  await inside('book');
  await page.keyboard.press('Escape');
  await page.locator('nav').getByRole('button', { name: 'Pets' }).click();
  await inside('pets');
  await page.locator('nav').getByRole('button', { name: 'Timeline' }).click();
  await inside('timeline');
  await button('Filters').click();
  await inside('filters');
});

// It was a grid as tall as the window, so its rows spread apart and the buttons grew with them.
test('the page that asks where the folder is keeps together', async (t) => {
  const { page, family } = await startFolder(t);
  const away = `${family.root}-moved`;
  removeAtEnd(t, away);
  fs.renameSync(family.root, away);
  await page.reload();
  await page.getByRole('heading', { name: 'Where is the PetSits folder?' }).waitFor();
  // Where each part's words and buttons are, whatever the size of its box.
  const parts = await page.locator('main.welcome > *').evaluateAll((all) =>
    all.map((x) => {
      const r = document.createRange();
      r.selectNodeContents(x);
      const b = r.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom };
    }),
  );
  for (let i = 1; i < parts.length; i++)
    assert.ok(parts[i].top - parts[i - 1].bottom < 60, `part ${i + 1} is close to the one before it`);
  const heights = await page
    .locator('main.welcome .btn')
    .evaluateAll((all) => all.map((x) => Math.round(x.getBoundingClientRect().height)));
  assert.equal(heights.length, 2);
  for (const height of heights) assert.ok(height < 80, `a button is ${height}px tall`);
});
