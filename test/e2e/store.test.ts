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
import { stored } from '../site/stand-in.ts';
import { tempDir } from '../tmp.ts';
import {
  connected,
  F1,
  FIXTURES,
  fakePhotos,
  launch,
  makeStore,
  offlineCopy,
  openStory,
  type Prepared,
  prepare,
  prepareFolder,
  prepareLight,
  type Running,
  siteFaults,
  startFolder,
} from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');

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
});

test('Advanced in store mode explains moving and shows the old folder', async (t) => {
  const p = await prepareLight(t);
  const r = await launch(t, p, { expect: 'main.welcome' });
  const { page, button } = r;
  await r.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { shown: string[] };
    g.shown = [];
    shell.showItemInFolder = (f) => {
      g.shown.push(f);
    };
  });
  await button('Move my sits').click();
  await page.getByText('All done! Your sits are in the app.').waitFor();
  await button('Carry on').click();
  await page.waitForSelector('main.globe-page');
  await button('Settings').click();
  await page.locator('dialog summary').filter({ hasText: 'Advanced' }).click();
  await page.getByRole('heading', { name: 'Moving to a new Mac', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Your old PetSits folder', exact: true }).waitFor();
  const text = (await page.locator('dialog.settings').innerText()).replace(/\s+/g, ' ');
  assert.match(
    text,
    /If you use Apple’s Migration Assistant, your stories and photos come across with everything else/,
  );
  assert.match(
    text,
    /The app doesn’t use it any more\. It is kept as it was on \d{1,2} [A-Z][a-z]+ \d{4}, in case you need it\./,
  );
  assert.equal(await button('Make a light folder').count(), 0);
  assert.equal(await button('Show the PetSits folder').count(), 0);
  await button('Show it in Finder').click();
  const shownSoFar = () => r.app.evaluate(() => (globalThis as unknown as { shown: string[] }).shown);
  for (const until = Date.now() + 5000; !(await shownSoFar()).length; ) {
    assert.ok(Date.now() < until, 'Finder was never asked to show it');
    await page.waitForTimeout(50);
  }
  assert.deepEqual(await shownSoFar(), [fs.realpathSync(p.family.root)]);
});

test('the Photos card speaks of the app, not a folder', fakePhotos, async (t) => {
  // Photos lets the app look, so the card offers to connect.
  const lib = tempDir(t, 'pets-library-');
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items: [] }));
  const r = await onStore(t, await prepare(t, { store: true }), {
    env: { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) },
  });
  const { page, button } = r;
  await button('Settings').click();
  const card = page.locator('dialog.settings .setting', {
    has: page.getByRole('heading', { name: 'Your Photos library' }),
  });
  await card.waitFor();
  const said = (await card.locator('.hint').innerText()).replace(/\s+/g, ' ');
  assert.equal(
    said,
    'The app keeps a small picture of every photo. The full photos come from the Photos app on this Mac.',
  );
  assert.doesNotMatch(said, /folder/);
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

  const r = await startFolder(t);
  assert.equal((await loaded(r)).where, 'folder');
  await openStory(r);
  await describe(r, 0, 'Pip on the lawn', 'garden');
  const details = fs.readFileSync(path.join(r.family.dir, 'Photo details.json'), 'utf8');
  assert.match(details, /Pip on the lawn/, 'the caption went to the folder');
  assert.deepEqual(snapshot(sentinel), before, 'the exported store is as it was');
});

type Publishing = Awaited<ReturnType<typeof connected>>;
/** From the bar's Publish button to the list of what will go, with a password chosen and the future held back off. */
async function toTheList({ bar, connect, inside, dialog }: Publishing) {
  await bar.click();
  await connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
}
const onTheSite = async (at: string) => (await stored(at)).filter((f) => f.startsWith('photos/'));

test('publishing from the store keeps what the folder published', async (t) => {
  // The first publish, from the folder.
  const folder = await connected(t, { prepared: await prepareFolder(t) });
  await openStory(folder.r);
  for (const n of [5, 4, 3]) await folder.page.locator('.tile .tick').nth(n).click(); // the video, the HEIC and one JPEG
  await folder.page.getByText('Shared (3)').waitFor();
  await toTheList(folder);
  await folder.inside('Publish now').click();
  await folder.title('Published');
  const { site } = folder;
  const names = await onTheSite(site.at);
  assert.ok(names.length >= 3, 'the photos and the video are on the site');
  const uploads = site.uploads;
  assert.ok(uploads >= 3);
  const prepared: Prepared = folder.r;
  await folder.r.quit();

  // The same folder, imported and opened as a store, with the site out of reach.
  await makeStore(prepared);
  const c = await connected(t, { prepared, site });
  assert.equal((await loaded(c.r)).where, 'store');
  const faults = await siteFaults(c.r);
  await faults.mode('offline');
  // It knows what was published without asking the site, so published.json came across.
  await c.page.locator('.bar .since', { hasText: /^Published .*, no changes since$/ }).waitFor();
  await c.bar.click();
  await c.title('The site can’t be reached');
  await c.dialog.locator('.btn', { hasText: /^Close$/ }).click();

  // The site is back. A change to the story is the only thing to publish.
  await faults.mode('');
  await openStory(c.r);
  await c.r.button('Edit').click();
  await c.page.locator('#story').click();
  await c.page.keyboard.press('ControlOrMeta+End');
  await c.page.keyboard.type(' Moss watched.');
  await c.r.button('Save').click();
  await c.page.waitForSelector('main.story-page');
  await c.bar.click();
  await c.dialog.getByRole('heading', { name: 'Publishing now will:', exact: true }).waitFor();
  await c.dialog.getByText(/^Little Marrow, .*: story$/).waitFor(); // the story, and no photo
  await c.inside('Publish 1 change').click();
  await c.title('Published');
  assert.deepEqual(await onTheSite(site.at), names, 'the site has the same photo names');
  assert.equal(site.uploads, uploads, 'no photo or video was sent again');
});

test('a shared video publishes from the store', async (t) => {
  const c = await connected(t, { prepared: await prepare(t, { store: true }) });
  assert.equal((await loaded(c.r)).where, 'store');
  await openStory(c.r);
  const video = (await first(c.r)).media.findIndex((m) => m.kind === 'video');
  assert.ok(video >= 0, 'the story has a video');
  await c.page.locator('.tile .tick').nth(video).click();
  await c.page.getByText('Shared (1)').waitFor();
  await toTheList(c);
  await c.dialog.getByRole('heading', { name: /^Publishing now will add 1 entry with 1 video/ }).waitFor();
  await c.inside('Publish now').click();
  await c.title('Published');
  const sent = await onTheSite(c.site.at);
  assert.ok(
    sent.some((f) => /\.(mp4|mov|m4v|webm)$/i.test(f)),
    `the video is on the site: ${sent}`,
  );
  assert.equal(c.site.uploads, sent.length, 'the video and its poster were sent');
});

test('the preview shows a shared photo from the store', async (t) => {
  const c = await connected(t, { prepared: await prepare(t, { store: true }) });
  assert.equal((await loaded(c.r)).where, 'store');
  await openStory(c.r);
  const jpeg = (await first(c.r)).media.findIndex((m) => m.kind === 'photo' && /\.jpg$/i.test(m.name));
  await c.page.locator('.tile .tick').nth(jpeg).click();
  await c.page.getByText('Shared (1)').waitFor();
  await toTheList(c);
  const [preview] = await Promise.all([c.r.app.waitForEvent('window'), c.inside('Preview').click()]);
  await preview.waitForSelector('main.globe-page .maplibregl-canvas');
  await preview.getByRole('button', { name: 'Timeline', exact: true }).click();
  await preview.locator('button.row').click();
  await preview.waitForFunction(() => document.querySelector<HTMLImageElement>('.tile img')?.naturalWidth);
  await preview.close();
});

test('unsharing a photo Photos can give back shows it from Photos at once', fakePhotos, async (t) => {
  const NAME = '2030-02-03 11.05.00 IMG_0105.JPG';
  const lib = tempDir(t, 'pets-library-');
  for (const f of ['picture-2.jpg', 'picture-3.jpg']) fs.copyFileSync(path.join(FIXTURES, f), path.join(lib, f));
  const item = {
    id: 'h5',
    cloud: 'c5',
    name: 'IMG_0105.JPG',
    kind: 'photo',
    file: 'picture-3.jpg',
    small: 'picture-2.jpg',
  };
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items: [item] }));
  // Shared from Photos: its only file is the shared copy, and Photos has it.
  const p = await prepare(t, {
    store: true,
    family: (f) => {
      fs.mkdirSync(path.join(f.dir, 'Selected images'), { recursive: true });
      fs.copyFileSync(path.join(FIXTURES, 'picture-3.jpg'), path.join(f.dir, 'Selected images', NAME));
      fs.writeFileSync(
        path.join(f.dir, 'Photos library.json'),
        JSON.stringify({ format: 1, photos: { [NAME]: { cloud: 'c5' } } }),
      );
    },
  });
  const r = await onStore(t, p, { env: { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) } });
  const { page } = r;
  await openStory(r);
  await r.button(/^All \(/).click();
  const tile = page.locator('.tile').filter({ has: page.locator('[data-src*="IMG_0105"]') });
  await tile.locator('.tick[aria-pressed="true"]').click();
  await tile.locator('.tick[aria-pressed="false"]').waitFor();
  const m = (await first(r)).media.find((x) => x.name === NAME);
  assert.deepEqual([m?.from, m?.selected], ['Photos', false], 'the store keeps it in Photos only');
  // Without a reload, the viewer shows it.
  await tile.locator('.open').click();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.stage > img')?.naturalWidth);
});

test('in folder mode, dated folders that move are read and written where they are now', async (t) => {
  const r = await startFolder(t);
  const { family, page } = r;
  assert.equal((await loaded(r)).where, 'folder');
  // The dated folders move out of Timeline, into the PetSits folder itself, while the app is open.
  for (const d of fs.readdirSync(family.timeline))
    fs.renameSync(path.join(family.timeline, d), path.join(family.root, d));
  fs.rmdirSync(family.timeline);
  const photo = (await first(r)).media.find((m) => !m.selected && m.from === 'All images');
  assert.ok(photo, 'one to share');
  await page.evaluate(([f, n]) => window.petsits!.setSelected(f, n, true), [F1, photo.name]);
  assert.ok(fs.existsSync(path.join(family.root, F1, 'Selected images', photo.name)), 'shared where it is now');
  assert.ok(!fs.existsSync(family.timeline), 'nothing was made where it was');
  assert.equal((await first(r)).media.find((m) => m.name === photo.name)?.selected, true);
});
