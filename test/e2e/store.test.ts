// The app on a store: what it shows and saves is in <userData>/store, and the PetSits folder is left alone.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import { readPdf } from '../../src/main/pdf.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { LATEST } from '../../src/main/store/migrations/index.ts';
import type { LoadResult, OwnedEntry } from '../../src/shared/types.ts';
import { tempDir } from '../tmp.ts';
import { F1, launch, offlineCopy, openStory, type Prepared, prepare, type Running, start } from './app.ts';

/** Every file under `dir`, with a hash of its bytes. */
function snapshot(dir: string) {
  const out: Record<string, string> = {};
  const walk = (at: string) => {
    for (const d of fs.readdirSync(at, { withFileTypes: true })) {
      const p = path.join(at, d.name);
      if (d.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(dir);
  return out;
}
const loaded = async (r: Running) => {
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(l.ok, 'it loads');
  return l;
};
/** Launches on a store, and checks that it is the store that opened. */
async function onStore(t: TestContext, p: Prepared, o: Parameters<typeof launch>[2] = {}) {
  const r = await launch(t, p, o);
  assert.equal((await loaded(r)).where, 'store');
  return r;
}
const first = async (r: Running) => (await loaded(r)).entries.find((e) => e.folder === F1) as OwnedEntry;

/** A caption, a pet and a tag on the nth photo, in the viewer. */
async function describe({ page }: Running, n: number, caption: string, tag: string) {
  const viewer = page.locator('.viewer');
  await page.locator('.tile .open').nth(n).click();
  await viewer.getByLabel('Caption', { exact: true }).fill(caption);
  await viewer.getByRole('button', { name: 'Save' }).click();
  await viewer.getByText('Saved', { exact: true }).waitFor();
  if (await viewer.locator('.labels').isHidden()) await viewer.getByRole('button', { name: 'Tags and pets' }).click();
  await viewer.locator('.chip.toggle', { hasText: 'Pip' }).click();
  await viewer.locator('.chip.toggle[aria-pressed="true"]').waitFor();
  await viewer.getByRole('combobox', { name: 'Add a tag' }).fill(tag);
  await page.keyboard.press('Enter');
  await viewer.getByRole('button', { name: `${tag}, take this tag off` }).waitFor();
  await viewer.locator('.top').getByRole('button', { name: 'Close' }).click();
  await viewer.waitFor({ state: 'detached' });
}

test('the timeline and a story show from the store', async (t) => {
  const p = await prepare(t, { store: true });
  // Changed in the folder after the import, so only the folder has it.
  fs.writeFileSync(path.join(p.family.dir, 'Our story.txt'), 'Only the folder says this.\r\n');
  const r = await onStore(t, p);
  await openStory(r);
  await r.page.locator('.story', { hasText: 'Pip dug a hole.' }).waitFor();
  assert.equal(await r.page.getByText('Only the folder says this.').count(), 0);
  await r.page.locator('.tile img').first().waitFor();
  await r.button('Back to the timeline').click();
  await r.page.locator('button.row', { hasText: 'Dusty Creek' }).waitFor();
});

test('a story saved in the store is there after a restart, and the folder is unchanged', async (t) => {
  const p = await prepare(t, { store: true });
  const before = snapshot(p.family.root);
  const r = await onStore(t, p);
  await openStory(r);
  await r.button('Edit').click();
  await r.page.locator('#story').click();
  await r.page.keyboard.press('ControlOrMeta+End');
  await r.page.keyboard.type(' Moss watched.');
  await r.button('Save').click();
  await r.page.waitForSelector('main.story-page');
  const saved = (await first(r)).story;
  assert.match(saved, /Pip dug a hole\. Moss watched\.$/);
  await r.quit();

  const again = await onStore(t, p);
  assert.equal((await first(again)).story, saved);
  await openStory(again);
  await again.page.locator('.story', { hasText: 'Moss watched.' }).waitFor();
  assert.deepEqual(snapshot(p.family.root), before, 'nothing in the folder changed');
});

test('a status, a caption, a tag and a pet survive a restart', async (t) => {
  const p = await prepare(t, { store: true });
  const r = await onStore(t, p);
  await openStory(r);
  await r.button('Mark as done').click();
  await r.page
    .locator('.status-bar')
    .getByText(/^Done on /)
    .waitFor();
  await describe(r, 0, 'Pip on the lawn', 'garden');
  const was = await first(r);
  const photo = was.media.find((m) => m.caption === 'Pip on the lawn');
  assert.ok(photo, 'the caption is on a photo');
  assert.deepEqual(photo.tags, ['garden']);
  assert.equal(photo.pets?.length, 1);
  await r.quit();

  const again = await onStore(t, p);
  const now = await first(again);
  assert.equal(now.status, 'done');
  assert.deepEqual(
    now.media.find((m) => m.name === photo.name),
    photo,
  );
  await openStory(again);
  await again.page
    .locator('.status-bar')
    .getByText(/^Done on /)
    .waitFor();
  await again.page.locator('.tile .caption', { hasText: 'Pip on the lawn' }).waitFor();
});

test('sharing and unsharing a photo works, and the offline copy has the shared photo', async (t) => {
  const to = path.join(tempDir(t, 'pets-share-'), 'copy');
  const p = await prepare(t, { store: true });
  const r = await onStore(t, p, { env: { PETSITS_SHARE_TO: to } });
  const { page, button } = r;
  await openStory(r);
  const ticks = page.locator('.tile .tick');
  await ticks.nth(0).click();
  await page.getByText('Shared (1)').waitFor();
  await ticks.nth(1).click();
  await page.getByText('Shared (2)').waitFor();
  await ticks.nth(1).click();
  await page.getByText('Shared (1)').waitFor();
  const shared = (await first(r)).media.filter((m) => m.selected);
  assert.equal(shared.length, 1);

  await offlineCopy(r);
  await page.getByLabel(/isn’t over yet/).uncheck(); // the invented family lives in the future
  await button('Make the copy').click();
  await page.getByText('Your copy is ready').waitFor({ timeout: 20000 });
  await button(/^Done$/).click();
  const files = Object.keys(snapshot(to));
  assert.ok(
    files.some((f) => /photos.*\.jpg$/.test(f)),
    'the shared photo is in the copy',
  );
  await r.quit();

  const again = await onStore(t, p);
  assert.deepEqual(
    (await first(again)).media.filter((m) => m.selected).map((m) => m.name),
    shared.map((m) => m.name),
  );
});

test('deleting an entry and pressing Undo brings it back', async (t) => {
  const p = await prepare(t, { store: true });
  const r = await onStore(t, p);
  const { page, button } = r;
  await openStory(r);
  await button('Edit').click();
  await button('Delete this entry').click();
  await page.locator('dialog').getByRole('button', { name: 'Delete this entry' }).click();
  await page.getByText('Little Marrow was deleted.').waitFor();
  assert.equal(await page.locator('button.row', { hasText: 'Little Marrow' }).count(), 0);
  await button('Undo').click();
  await page.locator('button.row', { hasText: 'Little Marrow' }).waitFor();
  await r.quit();

  const again = await onStore(t, p);
  assert.ok(await first(again), 'still there after a restart');
  assert.deepEqual(fs.readdirSync(p.trash), [], 'nothing went to the Trash');
});

test('a newer store shows the update page', async (t) => {
  const p = await prepare(t, { store: true });
  const raw = new DatabaseSync(path.join(p.store, 'pets.db'));
  raw.exec(`PRAGMA user_version = ${LATEST + 1}`);
  raw.close();
  const before = snapshot(p.family.root);
  const r = await launch(t, p, { expect: 'main.welcome' });
  await r.page.getByRole('heading', { name: 'Our Pet Sits needs updating' }).waitFor();
  await r.button('Check for updates').waitFor();
  assert.equal(await r.button('Choose the folder').count(), 0, 'never the folder instead');
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(!l.ok && l.reason === 'store' && l.problem === 'newer');
  await r.button('Check for updates').click();
  await r.page.getByRole('heading', { name: 'Updates' }).waitFor();
  assert.deepEqual(snapshot(p.family.root), before);
});

test('Show folder isn’t offered', async (t) => {
  const r = await onStore(t, await prepare(t, { store: true }));
  const { page, button } = r;
  await openStory(r);
  await button('Edit').waitFor();
  assert.equal(await button(/^Show (in Finder|in File Explorer|the folder)$/).count(), 0);
  const refused = await page.evaluate(() =>
    window.petsits!.showFolder('anything').then(
      () => false,
      () => true,
    ),
  );
  assert.ok(refused, 'and the app refuses to show one');
  await button('Settings').click();
  await page.locator('dialog.settings').waitFor();
  assert.equal(await page.locator('dialog summary').filter({ hasText: 'Advanced' }).count(), 0);
  assert.equal(await page.getByText('Moving to a new Mac').count(), 0);
  assert.equal(await button('Make a light folder').count(), 0);
  assert.equal(await button('Show the PetSits folder').count(), 0);
});

test('the book is made from the store', async (t) => {
  const to = path.join(tempDir(t, 'pets-book-'), 'Book.pdf');
  const r = await onStore(t, await prepare(t, { store: true }), { env: { PETSITS_BOOK_TO: to } });
  const { page } = r;
  const button = (name: string) => page.locator('dialog').getByRole('button', { name, exact: true });
  await openStory(r);
  const jpegs = (await first(r)).media.flatMap((m, i) => (/\.jpg$/i.test(m.name) && m.kind === 'photo' ? [i] : []));
  for (const i of jpegs.slice(0, 2)) await page.locator('.tile .tick').nth(i).click();
  await page.getByText('Shared (2)').waitFor();
  await page.getByRole('button', { name: 'Make a book', exact: true }).click();
  await page.locator('dialog .count-line', { hasText: '1 entry with 2 shared photos' }).waitFor();
  await button('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });
  const pages = Number((await page.locator('dialog .count-line').textContent())!.split(' ').at(-1));
  await button('Save the book').click();
  await page.locator('.note', { hasText: `It has ${pages} pages` }).waitFor({ timeout: 30_000 });
  const book = readPdf(fs.readFileSync(to));
  assert.equal(book.pages.length, pages);
  const pictures = [...book.objects.values()].filter((o) => o.head.includes('/DCTDecode'));
  assert.equal(pictures.length, 3, 'two photos and the cover');
});

test('folder tests never touch an exported store', async (t) => {
  // A store where the tests run, as a developer might have one exported.
  const other = await prepare(t);
  const sentinel = path.join(tempDir(t, 'pets-sentinel-'), 'store');
  await importFolder(other.family.root, sentinel, { ready: true });
  const before = snapshot(sentinel);
  const was = process.env.PETSITS_STORE;
  process.env.PETSITS_STORE = sentinel;
  t.after(() => {
    if (was === undefined) delete process.env.PETSITS_STORE;
    else process.env.PETSITS_STORE = was;
  });

  const r = await start(t);
  assert.equal((await loaded(r)).where, 'folder');
  await openStory(r);
  await describe(r, 0, 'Pip on the lawn', 'garden');
  const details = fs.readFileSync(path.join(r.family.dir, 'Photo details.json'), 'utf8');
  assert.match(details, /Pip on the lawn/, 'the caption went to the folder');
  assert.deepEqual(snapshot(sentinel), before, 'the exported store is as it was');
});
