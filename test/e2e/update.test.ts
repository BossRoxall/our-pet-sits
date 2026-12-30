import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { UpdateState } from '../../src/shared/updates.ts';
import { removeAtEnd } from '../tmp.ts';
import { F1, faults, openStory, type Running, start, startFolder } from './app.ts';

const say = (r: Running, s: UpdateState) =>
  r.app.evaluate(({ BrowserWindow }, state) => BrowserWindow.getAllWindows()[0].webContents.send('update', state), s);
const ready: UpdateState = { is: 'ready', version: '9.0.0' };
const notice = (r: Running) => r.page.getByRole('region', { name: 'New version' });

test('a new version waits for a quiet moment, and Later means later', async (t) => {
  const r = await start(t);
  await r.page.locator('.card').first().waitFor();
  await say(r, ready);
  await notice(r).waitFor();
  assert.deepEqual(await faults(r.page), []);

  // Someone starts to write: it goes away, and comes back when they are done.
  await openStory(r);
  await r.button('Edit').click();
  await r.page.locator('form').waitFor();
  await notice(r).waitFor({ state: 'detached' });
  await r.page.waitForTimeout(2500);
  assert.equal(await notice(r).count(), 0);
  await r.button('Cancel').first().click();
  await notice(r).waitFor();

  // And while photos are being picked out to remove.
  await r.page.locator('.photos-head').getByRole('button', { name: 'Remove photos' }).click();
  await notice(r).waitFor({ state: 'detached' });
  await r.page.waitForTimeout(2500);
  assert.equal(await notice(r).count(), 0);
  await r.button(/^Done$/).click();
  await notice(r).waitFor();

  await r.button('Later').click();
  await r.page.waitForTimeout(2500);
  assert.equal(await notice(r).count(), 0);
});

test('checking by hand from the app menu says what it found', async (t) => {
  const r = await start(t);
  await r.page.locator('.card').first().waitFor();
  await r.app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu()!.items[0].submenu!.items;
    items.find((i) => i.label.startsWith('Check for Updates'))!.click();
  });
  const box = r.page.getByRole('dialog', { name: 'Updates' });
  await box.getByText('doesn’t update itself').waitFor();
  await r.page.waitForTimeout(500);
  await box.getByText('doesn’t update itself').waitFor(); // and it stays that way
  for (const [s, words] of [
    [{ is: 'checking' }, 'Looking for a new version'],
    [{ is: 'latest' }, 'You have the newest version'],
    [{ is: 'getting', version: '9.0.0' }, 'on its way'],
    [{ is: 'failed' }, 'Check the internet connection'],
    [ready, 'Version 9.0.0 is ready'],
  ] as [UpdateState, string][]) {
    await say(r, s);
    await box.getByText(words).waitFor();
  }
  assert.deepEqual(await faults(r.page), []);
  await box.getByRole('button', { name: 'Later' }).click();
});

test('Settings says whether the app is up to date, and Check now asks', async (t) => {
  const r = await start(t);
  await r.page.locator('.card').first().waitFor();
  const asked = 0;
  await r.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('update-check');
    const g = globalThis as { asked?: number };
    ipcMain.handle('update-check', () => {
      g.asked = (g.asked || 0) + 1;
    });
  });
  const count = () => r.app.evaluate(() => (globalThis as { asked?: number }).asked || 0);
  const version = await r.app.evaluate(({ app }) => app.getVersion());
  await r.button('Settings').click();
  const dialog = r.page.locator('dialog.settings');
  const line = dialog.locator('.update-says');
  await line.getByText('This copy doesn’t update itself.').waitFor();
  // The same words as the Updates window, after the version this is.
  assert.equal(await line.textContent(), `This is version ${version}. This copy doesn’t update itself.`);
  assert.equal(await dialog.getByRole('button', { name: 'Check now' }).count(), 0);
  assert.equal(await dialog.getByText('looks by itself every six hours').count(), 0);
  assert.equal(await r.page.getByRole('dialog', { name: 'Updates' }).count(), 0);
  assert.equal(await count(), asked);

  await say(r, { is: 'idle' });
  await line.getByText('Not checked yet.').waitFor();
  await say(r, { is: 'latest', checked: new Date().toISOString() });
  await line.getByText('You have the newest version. Checked just now.').waitFor();
  await dialog.getByText('looks by itself every six hours').waitFor();
  await dialog.getByRole('button', { name: 'Check now' }).click();
  await r.page.waitForTimeout(300);
  assert.equal(await count(), asked + 1);
  assert.equal(await r.page.getByRole('dialog', { name: 'Updates' }).count(), 0);
  await say(r, { is: 'getting', version: '9.9.9' });
  await line.getByText('Version 9.9.9 is on its way.').waitFor();
  assert.equal(await line.textContent(), `This is version ${version}. Version 9.9.9 is on its way.`);
  assert.equal(await dialog.getByRole('button', { name: 'Check now' }).count(), 0);
  await say(r, ready);
  await line.getByText('Version 9.0.0 is ready.').waitFor();
  await dialog.getByRole('button', { name: 'Restart and update' }).waitFor();
  await say(r, { is: 'failed' });
  await line.getByText('It wasn’t possible to look for a new version. Last tried a while ago.').waitFor();
  await dialog.getByRole('button', { name: 'Check now' }).waitFor();
  assert.deepEqual(await faults(r.page), []);
});

/** A place to ask that answers however a test likes. */
async function feed(t: TestContext, answer: (a: http.ServerResponse) => void) {
  const asked: string[] = [];
  const s = http.createServer((q, a) => {
    asked.push(q.url!);
    answer(a);
  });
  await new Promise<void>((ok) => s.listen(0, 'localhost', ok));
  t.after(() => s.close());
  return { asked, at: `http://localhost:${(s.address() as { port: number }).port}` };
}
const entry = (version: string, at: string) => ({
  currentRelease: version,
  releases: [
    {
      version,
      updateTo: { version, name: version, pub_date: '', url: `${at}/a.zip`, sha256: 'a'.repeat(64), size: 9 },
    },
  ],
});

test('it looks by itself; nothing is said when there is nothing new or the answer is odd', async (t) => {
  let body = '';
  const { asked, at } = await feed(t, (a) => a.end(body));
  body = JSON.stringify(entry('0.0.1', at)); // older than any: never go back
  const r = await start(t, { PETSITS_FEED: at, PETSITS_FEED_WAIT: '300' });
  if (process.env.PETSITS_APP) return t.skip('a finished app asks only its own address');
  const is = () => r.page.evaluate(async () => (await window.petsits!.updateState()).is);
  const until = async (what: string) => {
    for (let i = 0; i < 50 && (await is()) !== what; i++) await r.page.waitForTimeout(100);
    assert.equal(await is(), what);
  };
  await until('latest');
  assert.equal(asked.length, 1);
  for (const odd of ['<html>', '{}', JSON.stringify(entry('99.0.0', 'https://elsewhere.example'))]) {
    body = odd;
    await r.page.evaluate(() => window.petsits!.updateCheck());
    await until('failed');
  }
  assert.ok(!asked.some((u) => u.endsWith('.zip')));
  assert.equal(await r.page.locator('dialog[open], .update-notice, .note').count(), 0);
});

test('a folder that isn’t there: what is said, and choosing another', async (t) => {
  const r = await startFolder(t);
  await r.page.locator('.card').first().waitFor();
  const { root } = r.family;
  const away = `${root}-moved`;
  removeAtEnd(t, away);
  fs.renameSync(root, away);
  await r.page.reload();
  await r.page.getByRole('heading', { name: /Where is the PetSits folder|has moved/ }).waitFor();
  assert.deepEqual(await faults(r.page), []);
  const pick = (dir: string) =>
    r.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] });
    }, dir);
  await pick(path.join(away, 'Timeline', F1));
  await r.button('Choose the folder').click();
  await r.page.getByRole('heading', { name: 'That isn’t the PetSits folder' }).waitFor();
  fs.renameSync(away, root);
  await r.button('Try again').click();
  await r.page.locator('.card').first().waitFor();
});
