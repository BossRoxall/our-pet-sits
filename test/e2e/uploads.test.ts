// Photos added from outside, looked for in Photos once they are in the store: linked when they are there, asked about
// once when they aren't, and offered once after the move. An invented library stands in for Photos.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import { takenAt } from '../../src/main/facts.ts';
import { NEAR, SURE } from '../../src/shared/similar.ts';
import { flip, rgbaFor } from '../prints.ts';
import { tempDir } from '../tmp.ts';
import {
  F_USA,
  F1,
  FIXTURES,
  fakePhotos,
  faults,
  launch,
  openStory,
  type Prepared,
  prepare,
  prepareLight,
  type Running,
} from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const HEIC = path.join(FIXTURES, 'phone-on-its-side.heic');
/** The moment the HEIC was taken, as Photos would have it. */
const AT = Date.parse('2030-02-04T17:31:00Z') / 1000;
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const b64 = (rgba: Uint8ClampedArray) => Buffer.from(rgba).toString('base64');
/** A print, and one that is between SURE and NEAR from it, whatever those are set to. */
const BITS = Uint8Array.from({ length: 256 }, (_, i) => ((i * 7) % 3 === 0 ? 1 : 0));
const PRINT = b64(rgbaFor(BITS));
const NEARBY = b64(rgbaFor(flip(BITS, Math.round((SURE.bits + NEAR.bits) / 2))));

type Item = Record<string, unknown>;
/** An item at the HEIC's moment, with a small picture to show. Its size fits none of the undated files. */
const item = (o: Item = {}): Item => ({
  id: 'h1',
  cloud: 'c1',
  name: 'IMG_0101.HEIC',
  kind: 'photo',
  taken: AT,
  size: [50, 50],
  file: 'picture-3.jpg',
  small: 'picture-2.jpg',
  ...o,
});
function library(t: TestContext, o: { may?: string; items?: Item[]; prints?: Record<string, string> } = {}) {
  const dir = tempDir(t, 'pets-library-');
  for (const f of ['picture-2.jpg', 'picture-3.jpg']) fs.copyFileSync(path.join(FIXTURES, f), path.join(dir, f));
  const file = path.join(dir, 'library.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')) as { items: Item[]; [k: string]: unknown };
  fs.writeFileSync(file, JSON.stringify({ may: 'yes', items: [], ...o }));
  return {
    read,
    set: (more: object) => fs.writeFileSync(file, JSON.stringify({ ...read(), ...more })),
    env: { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, dir]) },
  };
}
/** Copies of fixtures, under these names, to choose on the form. */
function files(t: TestContext, ...some: [name: string, from: string][]) {
  const dir = tempDir(t, 'pets-new-');
  return some.map(([name, from]) => {
    const to = path.join(dir, name);
    fs.copyFileSync(from.includes('/') ? from : path.join(FIXTURES, from), to);
    return to;
  });
}
/** Chooses them on the entry's form and saves it. */
async function addTo(r: Running, chosen: string[], place = 'Dusty Creek') {
  await openStory(r, place);
  await r.button('Edit').first().click();
  await r.page.locator('input[type=file]').setInputFiles(chosen);
  await r.button('Save').click();
  await r.page.waitForSelector('main.story-page');
}
interface Row {
  name: string;
  cloud: string | null;
  own: string | null;
  small: string | null;
  app_only: number;
  linked: number;
}
/** The store's rows of an entry whose names have `part` in them. */
function rows(p: Prepared, part: string, folder = F_USA): Row[] {
  const db = new DatabaseSync(path.join(p.store, 'pets.db'));
  try {
    return db
      .prepare(
        `SELECT p.name, p.cloud, p.own, p.small, p.app_only, p.linked FROM photos p JOIN sits s ON s.id = p.sit_id
         WHERE s.key = ? AND p.name LIKE ? ORDER BY p.name`,
      )
      .all(folder, `%${part}%`)
      .map((r) => ({ ...(r as unknown as Row) }));
  } finally {
    db.close();
  }
}
const one = (p: Prepared, part: string, folder = F_USA) => {
  const all = rows(p, part, folder);
  assert.equal(all.length, 1, `one photo with ${part}`);
  return all[0];
};
/** The app's log line, or a failure once the page would have stopped waiting. */
const heard = (r: Running, line: RegExp) =>
  Promise.race([
    r.said(line),
    new Promise<never>((_ok, no) =>
      setTimeout(() => no(new Error(`never said ${line}`)), Number(process.env.PETSITS_WAIT || 8) * 1000),
    ),
  ]);
/** Waits for what the app writes in its own time: a link after its window has closed, a setting. */
async function until(what: string, yes: () => boolean) {
  const by = Date.now() + Number(process.env.PETSITS_WAIT || 8) * 1000;
  while (!yes()) {
    if (Date.now() > by) throw new Error(`never ${what}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
}
const waitingRow = (r: Row) => !!r.own && !r.cloud && !r.linked && !r.app_only;
const question = (r: Running) => r.page.getByRole('dialog', { name: 'Add to Photos?' });
const offer = (r: Running) => r.page.getByRole('dialog', { name: 'Look for these in Photos?' });
const WAITING_LINE = /only in this app, not in Photos\./;
/** Connect to Photos, from Settings, once it has said what it has to say. */
async function connect(r: Running) {
  await r.button('Settings').click();
  await r.page.getByRole('dialog').getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  await r.button('Connect to Photos').click();
  const d = r.page.getByRole('dialog', { name: 'Connect to Photos' });
  await d.locator('.actions .btn.main').waitFor();
  return d;
}
/** Every question the window would ask on its own has been asked by the time Settings has opened and closed. */
async function settled(r: Running) {
  await r.button('Settings').click();
  await r.page.getByRole('dialog').getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  await r.page.keyboard.press('Escape');
  await r.page.evaluate(() => window.petsits!.versionSince());
}

test('an upload that is in Photos becomes a link and keeps no copy', fakePhotos, async (t) => {
  assert.equal(takenAt(fs.readFileSync(HEIC), 'x.heic'), '2030-02-04 17.31.00');
  const lib = library(t, { items: [item({ print: PRINT })], prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await r.page.getByText('1 photo or video found in Photos.').waitFor();
  assert.equal(await question(r).count(), 0, 'nothing is asked');
  const row = one(p, 'phone-on-its-side');
  assert.equal(row.cloud, 'c1');
  assert.equal(row.own, null);
  assert.ok(row.small);
  const from = await r.page.evaluate(async () => {
    const all = await window.petsits!.load();
    return all.ok ? all.entries.flatMap((e) => e.media.filter((m) => m.name.includes('phone-on-its-side'))) : [];
  });
  assert.deepEqual(
    from.map((m) => m.from),
    ['Photos'],
  );
  const shown = () =>
    r.page.waitForFunction(() => {
      const i = document.querySelector<HTMLImageElement>('.tile img[data-src*="phone-on-its-side"]');
      return i?.complete && i.naturalWidth > 0;
    });
  await shown();

  // Without Photos, its small picture is all there is, and it is there.
  await r.quit();
  lib.set({ may: 'no' });
  const again = await launch(t, p, { env: lib.env });
  await openStory(again, 'Dusty Creek');
  await again.page.waitForFunction(() => {
    const i = document.querySelector<HTMLImageElement>('.tile img[data-src*="phone-on-its-side"]');
    return i?.complete && i.naturalWidth > 0;
  });
});

test('one not in Photos is asked about once, and Add to Photos adds it', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg'], ['beach.jpg', 'picture-4.jpg']));
  const q = question(r);
  await q.getByText('The app looked in Photos and didn’t find these 2.').waitFor();
  await q
    .getByText(
      'Added to Photos, they’re kept with the rest of your photos and on your other devices. Kept in this app only, they stay here and nowhere else.',
    )
    .waitFor();
  await q.getByRole('button', { name: 'Keep them in this app only' }).waitFor();
  const add = q.getByRole('button', { name: /^Add to Photos/ });
  assert.equal(await add.locator('.tag').innerText(), 'Recommended');
  assert.match((await add.getAttribute('class')) ?? '', /\bmain\b/);
  await r.page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('dialog .ph img')].every((i) => i.complete && i.naturalWidth > 0),
  );
  assert.deepEqual(await faults(r.page), []);
  await add.click();
  await q.waitFor({ state: 'detached' });
  await heard(r, /^uploads: 2 added to Photos, 0 not added, 0 not known$/);
  assert.equal(lib.read().items.length, 2);
  const linked = rows(p, '.jpg').filter((x) => /park|beach/.test(x.name));
  assert.deepEqual(linked.map((x) => [x.name, !!x.cloud?.startsWith('added-cloud-'), x.own]).sort(), [
    ['beach.jpg', true, null],
    ['park.jpg', true, null],
  ]);
  const d = await connect(r);
  assert.equal(await d.getByText(WAITING_LINE).count(), 0);
  assert.equal(await question(r).count(), 0, 'asked once');
});

test('Keep it in this app only keeps the file and doesn’t ask again', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg']));
  const q = question(r);
  await q.getByText('The app looked in Photos and didn’t find this one.').waitFor();
  await q
    .getByText(
      'Added to Photos, it’s kept with the rest of your photos and on your other devices. Kept in this app only, it stays here and nowhere else.',
    )
    .waitFor();
  await q.getByRole('button', { name: 'Keep it in this app only' }).click();
  await q.waitFor({ state: 'detached' });
  await heard(r, /^uploads: 1 kept in this app only$/);
  const row = one(p, 'park');
  assert.equal(row.app_only, 1);
  assert.ok(row.own && fs.existsSync(path.join(p.store, row.own)));
  assert.equal(lib.read().items.length, 0);

  await r.quit();
  const again = await launch(t, p, { env: lib.env });
  await settled(again);
  assert.equal(await question(again).count(), 0);
  assert.equal(await offer(again).count(), 0);
  const d = await connect(again);
  assert.equal(await d.getByText(WAITING_LINE).count(), 0);
});

/** The HEIC near one item, and a JPEG near two: one at a time, the HEIC first. */
function nearLibrary(t: TestContext) {
  const jpeg = path.join(FIXTURES, 'picture-4.jpg');
  return library(t, {
    items: [
      item({ print: NEARBY }),
      item({ id: 'h2', cloud: 'c2', name: 'IMG_0102.JPG', taken: null, size: [40, 30], print: NEARBY }),
      item({ id: 'h3', cloud: 'c3', name: 'IMG_0103.JPG', taken: null, size: [40, 30], print: NEARBY }),
    ],
    prints: { [sha(HEIC)]: PRINT, [sha(jpeg)]: PRINT },
  });
}
const which = async (r: Running) => {
  await r.page.getByRole('heading', { name: 'Which one is it?' }).waitFor();
  await r.page.waitForFunction(() =>
    ['.which section:first-child img', '.like img'].every((s) => {
      const i = document.querySelector<HTMLImageElement>(s);
      return i?.complete && i.naturalWidth > 0;
    }),
  );
};

test('a near one is shown side by side', fakePhotos, async (t) => {
  const lib = library(t, { items: [item({ print: NEARBY })], prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await which(r);
  assert.equal(await r.page.locator('.like').count(), 1);
  assert.deepEqual(await faults(r.page), []);
  await r.page.getByRole('button', { name: 'It’s this one' }).click();
  await r.page.getByRole('heading', { name: 'Which one is it?' }).waitFor({ state: 'detached' });
  await heard(r, /^uploads: 1 looked for, 0 in Photos, 1 maybe, 0 not found, 0 unsure$/);
  await until('linked', () => one(p, 'phone-on-its-side').cloud === 'c1');
  const row = one(p, 'phone-on-its-side');
  assert.equal(row.cloud, 'c1');
  assert.equal(row.own, null);
  assert.equal(await question(r).count(), 0);
});

test('a near one that is none of these is asked about', fakePhotos, async (t) => {
  const lib = library(t, { items: [item({ print: NEARBY })], prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await which(r);
  await r.button('None of these').click();
  await question(r).getByText('The app looked in Photos and didn’t find this one.').waitFor();
  assert.ok(waitingRow(one(p, 'phone-on-its-side')));
});

test('a near one whose add was lost, and is none of these, is never offered for adding', fakePhotos, async (t) => {
  const lib = library(t, { prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await question(r).getByText('The app looked in Photos and didn’t find this one.').waitFor();
  await r.page.keyboard.press('Escape');
  await question(r).waitFor({ state: 'detached' });
  // An add of it was sent and its answer never came, and Photos has one like it now.
  const db = new DatabaseSync(path.join(p.store, 'pets.db'));
  try {
    db.prepare("INSERT INTO photo_adds(sum, started, outcome) VALUES (?, ?, 'unknown')").run(sha(HEIC), Date.now());
  } finally {
    db.close();
  }
  lib.set({ items: [item({ print: NEARBY })] });
  const d = await connect(r);
  await d.getByRole('button', { name: 'Look for them' }).click();
  await which(r);
  await r.button('None of these').click();
  await r.page
    .getByText('The app couldn’t tell whether 1 photo or video is in Photos already, so it isn’t added.')
    .waitFor();
  assert.equal(await question(r).count(), 0, 'never offered for adding');
  assert.ok(waitingRow(one(p, 'phone-on-its-side')));
});

test('a near one chosen before Escape is still linked', fakePhotos, async (t) => {
  const lib = nearLibrary(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC], ['garden.jpg', 'picture-4.jpg']));
  await which(r);
  await r.page.getByText('1 of 2.').waitFor();
  await r.page.getByRole('button', { name: 'It’s this one' }).click();
  await r.page.getByText('2 of 2.').waitFor();
  assert.equal(await r.page.locator('.like').count(), 2);
  await r.page.keyboard.press('Escape');
  await r.page.getByRole('heading', { name: 'Which one is it?' }).waitFor({ state: 'detached' });
  await until('linked', () => one(p, 'phone-on-its-side').cloud === 'c1');
  assert.ok(waitingRow(one(p, 'garden')), 'the one skipped stays waiting');
  assert.equal(await question(r).count(), 0);
});

test('Finish later goes on to the question, with those that are none of these', fakePhotos, async (t) => {
  const lib = nearLibrary(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(
    r,
    files(t, ['phone-on-its-side.heic', HEIC], ['garden.jpg', 'picture-4.jpg'], ['park.jpg', 'picture-2.jpg']),
  );
  await which(r);
  await r.page.getByText('1 of 2.').waitFor();
  await r.button('None of these').click();
  await r.page.getByText('2 of 2.').waitFor();
  await r.button('Finish later').click();
  // The one not found, and the one that is none of these. The one left for later isn't asked about.
  await question(r).getByText('The app looked in Photos and didn’t find these 2.').waitFor();
  assert.equal(await question(r).locator('.ph').count(), 2);
  for (const n of ['phone-on-its-side', 'garden', 'park']) assert.ok(waitingRow(one(p, n)), n);
});

test('an answer after the last one changes nothing', fakePhotos, async (t) => {
  const lib = library(t, { items: [item({ print: NEARBY })], prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await which(r);
  // A second press, as soon as the first has been taken in and while the link is still being made.
  const late = await r.page.evaluate(async () => {
    const press = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent === name);
    const like = document.querySelector<HTMLButtonElement>('dialog .like');
    if (!like) throw new Error('no item to choose');
    like.click();
    await new Promise((ok) => setTimeout(ok));
    const again = press('None of these');
    again?.click();
    return !!again;
  });
  assert.equal(late, false, 'the page was put away');
  await until('linked', () => one(p, 'phone-on-its-side').cloud === 'c1');
  await settled(r);
  assert.equal(await question(r).count(), 0);
});

test('Keep with Photos gone keeps nothing, and says so', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg']));
  const q = question(r);
  await q.getByText('The app looked in Photos and didn’t find this one.').waitFor();
  lib.set({ may: 'no' });
  await q.getByRole('button', { name: 'Keep it in this app only' }).click();
  await r.page
    .getByText('Nothing was changed. Photos can’t be reached just now, so the app will ask again later.')
    .waitFor();
  await q.waitFor({ state: 'detached' });
  assert.ok(waitingRow(one(p, 'park')));
});

test('adding in chunks with one that fails looks up the rest', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  const chosen = files(
    t,
    ['a.jpg', 'picture-1.jpg'],
    ['b.jpg', 'picture-2.jpg'],
    ['c.jpg', 'picture-4.jpg'],
    ['d.jpg', 'picture-5.jpg'],
    ['gone.jpg', 'picture-2.jpg'],
    ['phone-on-its-side.heic', HEIC],
    ['clip.mp4', 'clip.mp4'],
  );
  await openStory(r, 'Dusty Creek');
  await r.button('Edit').first().click();
  await r.page.locator('input[type=file]').setInputFiles(chosen);
  // Chosen, then gone before Save: it can't be added.
  fs.rmSync(chosen[4]);
  await r.button('Save').click();
  const failed = r.page.getByRole('dialog', { name: 'Some photos weren’t added' });
  await failed.getByText('gone.jpg').waitFor();
  await failed.getByRole('button', { name: 'OK' }).click();
  await question(r).getByText('The app looked in Photos and didn’t find these 6.').waitFor();
  await heard(r, /^uploads: 6 looked for, 0 in Photos, 0 maybe, 6 not found, 0 unsure$/);
  assert.equal(await question(r).locator('.ph').count(), 6);
});

test('closing the question leaves them waiting', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg']));
  await question(r).getByText('The app looked in Photos and didn’t find this one.').waitFor();
  await r.page.keyboard.press('Escape');
  await question(r).waitFor({ state: 'detached' });
  assert.ok(waitingRow(one(p, 'park')));
  const d = await connect(r);
  await d.getByText('1 photo or video is only in this app, not in Photos.').waitFor();
  await d.getByRole('button', { name: 'Look for them' }).click();
  await question(r).getByText('The app looked in Photos and didn’t find this one.').waitFor();
});

test('one the app can’t tell about can be kept', fakePhotos, async (t) => {
  const lib = library(t, { items: [item({ unreadable: true })], prints: { [sha(HEIC)]: PRINT } });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['phone-on-its-side.heic', HEIC]));
  await r.page
    .getByText('The app couldn’t tell whether 1 photo or video is in Photos already, so it isn’t added.')
    .waitFor();
  await r.button('Look again later').waitFor();
  assert.equal(await question(r).count(), 0, 'never offered for adding');
  await r.button('Keep it in this app only').click();
  await heard(r, /^uploads: 1 kept in this app only$/);
  const row = one(p, 'phone-on-its-side');
  assert.equal(row.app_only, 1);
  assert.ok(row.own);
});

test('without full access nothing is asked', fakePhotos, async (t) => {
  const lib = library(t, { may: 'some' });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg']));
  await heard(r, /^uploads: not looked for, Photos not allowed$/);
  assert.equal(await question(r).count(), 0);
  assert.ok(waitingRow(one(p, 'park')));
  const d = await connect(r);
  await d.getByText('Only some of your photos are allowed').waitFor();
  assert.equal(await d.getByText(WAITING_LINE).count(), 0);
});

/** A light folder whose F1 has a file of its own in All images, with no link, unless `plain`. */
async function lightWithFile(t: TestContext, plain = false) {
  return prepareLight(t, {
    family: (f) => {
      if (plain) return;
      fs.mkdirSync(path.join(f.dir, 'All images'), { recursive: true });
      fs.copyFileSync(
        path.join(FIXTURES, 'picture-2.jpg'),
        path.join(f.dir, 'All images', '2030-02-02 12.00.00 EXTRA.jpg'),
      );
    },
  });
}
async function move(t: TestContext, p: Prepared, env: Record<string, string>) {
  const r = await launch(t, p, { env, expect: 'main.welcome' });
  await r.button('Move my sits').click();
  await r.page.getByText('All done! Your sits are in the app.').waitFor({ timeout: 60_000 });
  await r.button('Carry on').click();
  await r.page.waitForSelector('main.globe-page');
  return r;
}
const offered = (p: Prepared) => {
  const file = path.join(p.userData, 'settings.json');
  return fs.existsSync(file) && !!JSON.parse(fs.readFileSync(file, 'utf8')).lookOffered;
};
const OFFER_LINE =
  '1 photo or video in your entries is a file kept only in this app, not in Photos. The app can look for it in Photos now. Nothing is added to Photos unless you say so.';

test('after the move, the app offers once to look', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await lightWithFile(t);
  const r = await move(t, p, lib.env);
  const o = offer(r);
  await o.getByText(OFFER_LINE).waitFor();
  await o.getByRole('button', { name: 'Look for them' }).waitFor();
  assert.deepEqual(await faults(r.page), []);
  await o.getByRole('button', { name: 'Not now' }).click();
  await o.waitFor({ state: 'detached' });
  assert.ok(waitingRow(one(p, 'EXTRA', F1)));
  await until('offered', () => offered(p));

  await r.quit();
  const again = await launch(t, p, { env: lib.env });
  await settled(again);
  assert.equal(await offer(again).count(), 0);
  const d = await connect(again);
  await d.getByText('1 photo or video is only in this app, not in Photos.').waitFor();
});

test('the offer that was never answered is made again', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await lightWithFile(t);
  const r = await move(t, p, lib.env);
  await offer(r).getByText(OFFER_LINE).waitFor();
  await r.quit();
  assert.ok(!offered(p));
  const again = await launch(t, p, { env: lib.env });
  await offer(again).getByText(OFFER_LINE).waitFor();
  await offer(again).getByRole('button', { name: 'Look for them' }).click();
  await question(again).getByText('The app looked in Photos and didn’t find this one.').waitFor();
  await until('offered', () => offered(p));
});

test('a move with nothing to look for offers nothing, then or later', fakePhotos, async (t) => {
  const lib = library(t);
  const p = await lightWithFile(t, true);
  const r = await move(t, p, lib.env);
  await settled(r);
  assert.equal(await offer(r).count(), 0);
  await until('offered', () => offered(p));
  await addTo(r, files(t, ['park.jpg', 'picture-2.jpg']));
  await question(r).getByText('The app looked in Photos and didn’t find this one.').waitFor();
  await r.page.keyboard.press('Escape');
  await question(r).waitFor({ state: 'detached' });
  await r.quit();
  const again = await launch(t, p, { env: lib.env });
  await settled(again);
  assert.equal(await offer(again).count(), 0);
});

test('Connect to Photos asks with the new words', fakePhotos, async (t) => {
  const lib = library(t, { may: 'ask' });
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: lib.env });
  await r.button('Settings').click();
  await r.page.getByRole('dialog').getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  await r.button('Connect to Photos').click();
  await r.page
    .getByText(
      'Your Mac will ask whether Our Pet Sits may see your photos. Choose “Allow Full Access”. That is what Apple calls it. The app looks, and adds a photo to Photos only when you choose Add to Photos. It never changes or deletes anything there.',
      { exact: true },
    )
    .waitFor();
});
