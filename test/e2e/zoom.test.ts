import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faults, start } from './app.ts';

type Running = Awaited<ReturnType<typeof start>>;
/** Clicks a View menu item, then waits for the page to show `after` as its text size; without `after`, for a moment. */
async function press(r: Running, id: string, after?: string) {
  await r.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id);
  if (after) await r.page.waitForFunction((x) => document.documentElement.dataset.text === x, after);
  else await r.page.waitForTimeout(100); // the message crosses to the page, and nothing should change
}
const size = (r: Running) => r.page.evaluate(() => document.documentElement.dataset.text);

test('zoom in and out change text size', async (t) => {
  const r = await start(t);
  const { page, app, button } = r;
  assert.equal(await size(r), 'normal');
  await button('Settings').click();
  const group = page.getByRole('dialog').getByRole('group', { name: 'Text size' });
  const pressed = () => group.locator('button[aria-pressed="true"]').allTextContents();

  await press(r, 'text-bigger', 'large');
  assert.equal(await size(r), 'large');
  assert.deepEqual(await pressed(), ['Large']);
  await press(r, 'text-bigger', 'larger');
  assert.equal(await size(r), 'larger');
  assert.deepEqual(await pressed(), ['Larger']);
  await press(r, 'text-smaller', 'large');
  assert.equal(await size(r), 'large');
  assert.deepEqual(await pressed(), ['Large']);
  await press(r, 'text-normal', 'normal');
  assert.equal(await size(r), 'normal');
  assert.deepEqual(await pressed(), ['Normal']);

  assert.equal(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()),
    1,
  );
  const hidden = await app.evaluate(({ Menu }) => {
    const found: { accelerator: string; visible: boolean }[] = [];
    const walk = (items: Electron.MenuItem[]) =>
      items.forEach((i) => {
        if (i.accelerator === 'CmdOrCtrl+=') found.push({ accelerator: i.accelerator, visible: i.visible });
        if (i.submenu) walk(i.submenu.items);
      });
    walk(Menu.getApplicationMenu()!.items);
    return found;
  });
  assert.deepEqual(hidden, [{ accelerator: 'CmdOrCtrl+=', visible: false }]);
});

test('text size stops at either end', async (t) => {
  const r = await start(t);
  await press(r, 'text-bigger', 'large');
  for (let i = 0; i < 3; i++) await press(r, 'text-bigger');
  assert.equal(await size(r), 'larger');
  await press(r, 'text-normal', 'normal');
  for (let i = 0; i < 3; i++) await press(r, 'text-smaller');
  assert.equal(await size(r), 'normal');
  assert.deepEqual(await faults(r.page), []);
});

test('a zoom left from before goes when the page loads', async (t) => {
  const r = await start(t);
  // As the old Zoom In left it: a zoom that Chromium keeps for the page and gives back on loading.
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5));
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.reload());
  await r.page.waitForLoadState('load');
  await r.page.waitForSelector('.bar');
  const factor = () =>
    r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  for (let i = 0; i < 20 && (await factor()) !== 1; i++) await r.page.waitForTimeout(100);
  assert.equal(await factor(), 1);
  assert.deepEqual(await faults(r.page), []);
});

// Such as the Preview of the site, which has no Text size of its own.
test('another window that has the focus zooms by itself', async (t) => {
  const r = await start(t);
  await r.app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { other: Electron.BrowserWindow };
    g.other = new BrowserWindow({ show: false });
    return g.other.loadURL('about:blank');
  });
  /** Clicks the item as macOS would with the other window in front, and says what that window's zoom is then. */
  const other = (id: string) =>
    r.app.evaluate(({ Menu }, id) => {
      const { other } = globalThis as unknown as { other: Electron.BrowserWindow };
      Menu.getApplicationMenu()!.getMenuItemById(id)!.click(undefined, other, other.webContents);
      return other.webContents.getZoomLevel();
    }, id);
  assert.equal(await other('text-bigger'), 0.5);
  assert.equal(await other('text-bigger-equals'), 1);
  assert.equal(await other('text-smaller'), 0.5);
  assert.equal(await other('text-normal'), 0);
  assert.equal(await other('text-smaller'), -0.5);
  await r.page.waitForTimeout(100);
  assert.equal(await size(r), 'normal');
  // And the app's own window still changes its text size.
  await press(r, 'text-bigger', 'large');
});
