// Everything is opened with the mouse, and the next thing that happens is a key: no other click, no focus().
//
// Playwright hands keys straight to the page and tells it that it always has the focus, so by itself it
// can't see a window that has lost the keyboard. The window is asked too, which is why this test comes to
// the front. Leave the computer alone while it runs.
// If someone has used it in the last minute this is left out, and says so.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { openStory, start } from './app.ts';

/** Seconds since anyone touched the mouse or the keyboard. */
const idle = () =>
  process.platform === 'darwin'
    ? Number(/HIDIdleTime" = (\d+)/.exec(spawnSync('ioreg', ['-c', 'IOHIDSystem'], { encoding: 'utf8' }).stdout)?.[1]) /
      1e9
    : Infinity;

test('keys work as soon as something is opened with the mouse', async (t) => {
  if (idle() < 60 && !process.env.PETSITS_KEYS)
    return t.skip('someone is using this computer: run it with PETSITS_KEYS=1');
  const r = await start(t, { PETSITS_BACKGROUND: '' });
  const { app, page, button } = r;
  const listening = () =>
    app.evaluate(({ BrowserWindow }) => {
      const [w] = BrowserWindow.getAllWindows();
      return w.isFocused() && w.webContents.isFocused();
    });
  const filled = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  const until = async (want: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 40; i++) {
      if (await want()) return;
      await page.waitForTimeout(100);
    }
    assert.fail(what);
  };
  const press = async (key: string, where: string) => {
    assert.ok(await listening(), `${where}: the window has the keyboard`);
    await page.keyboard.press(key);
  };
  const inDialog = (name: string | RegExp) => page.locator('dialog').getByRole('button', { name });
  const gone = (what: string) => page.locator(what).waitFor({ state: 'detached' });
  const back = async (name: string) =>
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), name, 'back where it was');
  await until(async () => {
    if (await listening()) return true;
    await app.evaluate(({ app: a, BrowserWindow }) => {
      a.focus({ steal: true });
      BrowserWindow.getAllWindows()[0].focus();
    });
    return false;
  }, 'the app could not come to the front');

  // The journey
  await button('Play the journey').click();
  await button('Pause').waitFor();
  await press(' ', 'journey');
  await button('Pause').waitFor({ state: 'detached' });
  const stop = () => page.locator('.card h2').textContent();
  const was = await stop();
  await press('ArrowRight', 'journey');
  await until(async () => (await stop()) !== was, 'the right arrow goes to the next stop');
  await button('Flat').click();
  await press('ArrowLeft', 'flat map');
  await until(async () => (await stop()) === was, 'the left arrow goes back');

  // Panels and dialogs that any page has
  for (const name of ['Settings', 'Publish', 'Make a book', 'Keyboard shortcuts']) {
    await button(name).click();
    await page.locator('dialog[open]').waitFor();
    await press('Escape', name);
    await gone('dialog');
  }
  await button('Choose dates').click();
  await page.locator('.panel').waitFor();
  await press('Escape', 'dates');
  await gone('.panel');

  // The book
  await button('Make a book').click();
  await inDialog('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });
  await press('ArrowRight', 'book');
  await page.locator('dialog .count-line', { hasText: /^Pages? 2/ }).waitFor();
  await press('Escape', 'book');
  await gone('dialog');

  // The other pages
  for (const name of ['Pets', 'Timeline']) {
    await page.getByRole('navigation').getByRole('button', { name }).click();
    await page.locator('#find').waitFor();
    await press('/', name);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'find', name);
  }
  await button('Filters').click();
  await page.locator('.panel').waitFor();
  await press('Escape', 'filters');
  await gone('.panel');

  // A story, in every view
  await openStory(r);
  const title = (name: string) => page.getByRole('heading', { level: 1, name }).waitFor();
  for (const name of ['Side by side', 'Photos only', 'Easy reader', 'Story, then photos']) {
    await button(name).click();
    await press('ArrowRight', name);
    await title('North Coast, Denbury');
    await press('ArrowLeft', name);
    await title('Little Marrow');
  }
  await button('Larger map').click();
  await page.locator('dialog .maplibregl-canvas').waitFor();
  await press('+', 'larger map');
  await press('Escape', 'larger map');
  await gone('dialog');
  await press('ArrowRight', 'after the larger map');
  await title('North Coast, Denbury');
  await press('ArrowLeft', 'after the larger map');
  await title('Little Marrow');
  await button('Find duplicates').click();
  await page.locator('dialog[open]').waitFor();
  await press('Escape', 'duplicates');
  await gone('dialog');

  // One photo. While a caption is being typed the arrows belong to the words.
  await page.locator('.tile .open').first().click();
  await page.locator('.viewer img').waitFor();
  await press('ArrowRight', 'photo');
  await page.locator('.viewer').getByText('2 of 6').waitFor();
  await page.locator('.viewer').getByRole('textbox', { name: 'Caption' }).click();
  await press('ArrowRight', 'caption');
  await page.waitForTimeout(200);
  assert.ok(await page.locator('.viewer').getByText('2 of 6').isVisible());
  await press('Escape', 'caption');
  if (await page.locator('.viewer').count()) await press('Escape', 'photo');
  await gone('.viewer');

  // The slideshow fills the screen, and macOS takes the keyboard away as it does.
  const showing = (n: number) => page.locator('.viewer.slides').getByText(`${n} of 6`).waitFor();
  await button('Slideshow').click();
  await until(filled, 'the slideshow fills the screen');
  await page.waitForTimeout(1000);
  await showing(1);
  await press('ArrowRight', 'slideshow');
  await showing(2);
  await press('ArrowLeft', 'slideshow');
  await showing(1);
  await press(' ', 'slideshow');
  await button('Carry on').waitFor();
  // Past the video, whose own controls use the arrows too
  await press('ArrowLeft', 'slideshow');
  await showing(6);
  await page.locator('.viewer video').waitFor();
  await press('ArrowLeft', 'a video');
  await showing(5);
  await page.locator('.viewer').getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await page.locator('dialog.help').waitFor();
  await press('Escape', 'shortcuts in the slideshow');
  await gone('dialog.help');
  await press('ArrowRight', 'after the shortcuts');
  await showing(6);
  await press('Escape', 'slideshow');
  await gone('.viewer');
  await back('Slideshow');
  await until(async () => !(await filled()), 'the screen is given back');
  await press('ArrowRight', 'after the slideshow');
  await title('North Coast, Denbury');
});
