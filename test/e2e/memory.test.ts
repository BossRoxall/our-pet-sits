// A page that was left has to leave memory too. On a small Mac, with thousands of photos, it matters.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './app.ts';

test('a story that was closed is let go of, even while its pictures are still being made', async (t) => {
  const r = await start(t);
  const { app, page, button } = r;
  // Pictures that never come.
  await app.evaluate(({ nativeImage }) => {
    nativeImage.createThumbnailFromPath = () => new Promise(() => {});
  });
  // Clicked from inside the page: the test's own clicks hold on to what they touched.
  const click = (what: string, text: string) =>
    page.evaluate(
      ([w, x]) => {
        const all = [...document.querySelectorAll<HTMLElement>(w)];
        all.find((b) => b.textContent?.includes(x))!.click();
      },
      [what, text],
    );
  await button('Timeline').first().waitFor();
  await click('nav button', 'Timeline');
  await click('button.row', 'Little Marrow');
  await page.waitForFunction(() => !!document.querySelector('.tile img[src]'));
  await page.evaluate(() => {
    const w = window as unknown as { left: WeakRef<Element> };
    w.left = new WeakRef(document.querySelector('main.story-page')!);
  });
  await click('nav button', 'Globe');
  const cdp = await page.context().newCDPSession(page);
  let there = true;
  for (let i = 0; there && i < 20; i++) {
    await page.waitForTimeout(200);
    await cdp.send('HeapProfiler.collectGarbage');
    there = await page.evaluate(() => !!(window as unknown as { left: WeakRef<Element> }).left.deref());
  }
  assert.equal(there, false);
});
