import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { openStory, start } from './app.ts';

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });

test('a shared copy opens from the disk, only looks, and holds nothing private', async (t) => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-share-'));
  t.after(() => fs.rmSync(box, { recursive: true, force: true }));
  const to = path.join(box, 'Our Pet Sits copy');
  const r = await start(t, { PETSITS_SHARE_TO: to });
  const { app, page, button } = r;
  await openStory(r);
  for (const n of [5, 4, 3]) await page.locator('.tile .tick').nth(n).click(); // the video, the HEIC and one JPEG
  await page.getByText('Selected (3)').waitFor();
  await button('Make a copy to share').click();
  await button('Make the copy').click();
  await page.getByText('Your copy is ready').waitFor({ timeout: 20000 });
  await button('Done').click();

  const files = walk(to);
  assert.equal(files.filter((f) => /photos.*\.jpg$/.test(f)).length, 5);
  assert.equal(files.filter((f) => f.endsWith('.mp4')).length, 1);
  const text = files
    .filter((f) => /\.(js|html|css)$/.test(f))
    .map((f) => fs.readFileSync(f, 'utf8'))
    .join('\n');
  for (const word of [
    'Quillfeather',
    r.family.root,
    'All images',
    'Find duplicate',
    'Add a new entry',
    'saveEntry',
    'trashPhotos',
    'timeline.csv',
    'ProseMirror',
    'Delete this entry',
  ])
    assert.ok(!text.includes(word), `the copy does not contain "${word}"`);
  for (const f of files.filter((f) => /\.jpg$/.test(f)))
    assert.ok(!fs.readFileSync(f).includes('Exif'), 'no camera details in the photos');

  // Open it the way a friend would: a plain page from the disk, with none of the app behind it.
  const opened = app.waitForEvent('window');
  await app.evaluate(
    ({ BrowserWindow }, url) => {
      const w = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { partition: 'friend' } });
      w.loadURL(url);
    },
    pathToFileURL(path.join(to, 'Open me.html')).href,
  );
  const friend = await opened;
  friend.setDefaultTimeout(8000);
  const errors: string[] = [];
  friend.on('pageerror', (e) => errors.push(String(e)));
  await friend.waitForSelector('main.globe-page .maplibregl-canvas');
  assert.match((await friend.locator('.card').textContent()) || '', /1 pet sit in 1 country/);
  for (const name of [/Add new/, /Make a copy/, /Edit/, /Finder|Explorer/])
    assert.equal(await friend.getByRole('button', { name }).count(), 0);
  await friend.getByRole('button', { name: 'Start at the first sit' }).click();
  await friend.getByRole('button', { name: 'Read the story' }).click();
  assert.match((await friend.locator('main').textContent()) || '', /Pip dug a hole/);
  assert.equal(await friend.locator('.tile').count(), 3);
  assert.equal(await friend.locator('.tick').count(), 0);
  await friend.waitForFunction(() => document.querySelector<HTMLImageElement>('.tile img')?.naturalWidth);
  await friend.getByRole('button', { name: 'Settings' }).click();
  await friend.getByText('Night ferry').click();
  assert.deepEqual(errors, []);
});
