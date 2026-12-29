// The check of the store's Photos links, which runs once a launch in the background, against an invented library.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import type { LoadResult, OwnedEntry } from '../../src/shared/types.ts';
import { tempDir } from '../tmp.ts';
import { F1, FIXTURES, fakePhotos, launch, openStory, type Prepared, prepare, type Running } from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const DAY = 25 * 3600_000;
const N = {
  c1: '2030-02-03 11.00.00 IMG_0101.HEIC',
  c2: '2030-02-03 11.05.00 IMG_0102.JPG',
  c3: '2030-02-03 11.10.00 IMG_0103.MP4',
  c9: '2030-02-03 11.20.00 IMG_0109.JPG',
};
const clock = (name: string) => Date.parse(`${name.slice(0, 10)}T${name.slice(11, 19).replaceAll('.', ':')}Z`) / 1000;
type Item = Record<string, unknown>;
const item = (cloud: string, o: Item = {}): Item => ({
  id: `h${cloud}`,
  cloud,
  name: N[cloud as keyof typeof N]?.slice(20),
  kind: 'photo',
  taken: clock(N[cloud as keyof typeof N] ?? N.c9),
  size: [40, 30],
  file: 'picture-3.jpg',
  small: 'picture-2.jpg',
  ...o,
});

/**
 * A store whose F1 has four links, to c1, c2, c3 and c9, and an invented library that has c1 to c3. Those in `smalls`
 * have a small picture in the folder, and so in the store.
 */
async function linked(
  t: TestContext,
  o: { links?: Record<string, object>; items?: Item[]; may?: string; smalls?: string[] } = {},
) {
  const lib = tempDir(t, 'pets-library-');
  for (const f of ['picture-2.jpg', 'picture-3.jpg']) fs.copyFileSync(path.join(FIXTURES, f), path.join(lib, f));
  const set = (more: object = {}) =>
    fs.writeFileSync(
      path.join(lib, 'library.json'),
      JSON.stringify({ may: o.may ?? 'yes', items: o.items ?? [item('c1'), item('c2'), item('c3')], ...more }),
    );
  set();
  const links = o.links ?? {
    [N.c1]: { cloud: 'c1' },
    [N.c2]: { cloud: 'c2' },
    [N.c3]: { cloud: 'c3' },
    [N.c9]: { cloud: 'c9', size: [40, 30] },
  };
  const p = await prepare(t, {
    store: true,
    family: (f) => {
      fs.writeFileSync(path.join(f.dir, 'Photos library.json'), JSON.stringify({ format: 1, photos: links }));
      if (o.smalls) fs.mkdirSync(path.join(f.dir, 'Small pictures'));
      for (const n of o.smalls ?? [])
        fs.copyFileSync(path.join(FIXTURES, 'picture-2.jpg'), path.join(f.dir, 'Small pictures', `${n}.jpg`));
    },
  });
  return { p, lib, set, env: { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) } };
}
const db = (p: Prepared) => new DatabaseSync(path.join(p.store, 'pets.db'));
/** What the store says about one photo of F1: its cloud id, and its row of misses if it has one. */
function row(p: Prepared, name: string) {
  const raw = db(p);
  try {
    return raw
      .prepare(
        `SELECT p.cloud, m.since, m.last, m.last_launch FROM photos p JOIN sits s ON s.id = p.sit_id
         LEFT JOIN link_misses m ON m.photo_id = p.id WHERE s.key = ? AND p.name = ?`,
      )
      .get(F1, name) as { cloud: string | null; since: number | null; last: number | null; last_launch: string | null };
  } finally {
    raw.close();
  }
}
/** A miss from a check on an earlier launch, a day ago, made while the app is closed. */
function seedMiss(p: Prepared, name: string, cloud: string) {
  const raw = db(p);
  try {
    const at = Date.now() - DAY;
    const { id } = raw
      .prepare('SELECT p.id FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?')
      .get(F1, name) as { id: number };
    raw
      .prepare(
        "INSERT INTO link_misses(photo_id, cloud, since, since_launch, last, last_launch) VALUES (?, ?, ?, 'before', ?, 'before')",
      )
      .run(id, cloud, at, at);
  } finally {
    raw.close();
  }
}
/** Its row in the store: whether it is out of its entry, and where its small picture is. */
function photoRow(p: Prepared, name: string) {
  const raw = db(p);
  try {
    return raw
      .prepare('SELECT p.is_out, p.small FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?')
      .get(F1, name) as { is_out: number; small: string | null };
  } finally {
    raw.close();
  }
}
const MISSED_WORDS =
  'Not found in Photos. It may have been deleted there, or iCloud may not have brought it to this Mac yet. The app keeps its small picture.';
const NEVER_WORDS = 'Only a small picture of this is here. It hasn’t been found in Photos.';
const WASNT = 'It wasn’t found in Photos, so only its small picture is here. Nothing changes in Photos.';
/**
 * The tile of a photo on the story page, by part of its name. It is found by its picture, so a photo missing from
 * Photos needs a small picture in the store (`smalls`), as one that was ever there has: without one, its picture goes.
 */
const tile = (r: Running, name: string) => r.page.locator('.tile', { has: r.page.locator(`img[data-src*="${name}"]`) });
const viewer = (r: Running) => r.page.locator('dialog.viewer-dialog');
/** Opens it from its tile, and says what the note under it says straight away, before anything has loaded. */
async function open(r: Running, name: string) {
  await tile(r, name).waitFor();
  return r.page.evaluate((n) => {
    document.querySelector<HTMLElement>(`.tile:has(img[data-src*="${n}"]) .open`)!.click();
    return document.querySelector('.viewer .not-found-note')?.textContent ?? null;
  }, name);
}
/** Waits for the full picture to be drawn in the viewer. */
const drawn = (r: Running) =>
  r.page.waitForFunction(() => document.querySelector<HTMLImageElement>('.viewer .stage > img')?.naturalWidth);
async function marks(r: Running) {
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(l.ok, 'it loads');
  const e = l.entries.find((x) => x.folder === F1) as OwnedEntry;
  return Object.fromEntries(e.media.map((m) => [m.name, m.notFound]));
}

test(
  'a photo missing from Photos on two launches a day apart is marked, and found again it isn’t',
  fakePhotos,
  async (t) => {
    const { p, lib, set, env } = await linked(t, { smalls: [N.c9] });
    seedMiss(p, N.c9, 'c9');
    const r = await launch(t, p, { env });
    assert.match(await r.said(/^links: /m), /^links: 4 checked, 1 missed, 0 found again$/);
    const m = await marks(r);
    assert.equal(m[N.c9], 'missed');
    assert.equal(m[N.c1], undefined);
    await openStory(r);
    await tile(r, 'IMG_0109').locator('.not-found').waitFor();
    await r.quit();

    set({ items: [item('c1'), item('c2'), item('c3'), item('c9')] });
    fs.rmSync(path.join(lib, 'asked.txt'));
    const again = await launch(t, p, { env });
    assert.match(await again.said(/^links: /m), /^links: 4 checked, 0 missed, 0 found again$/);
    assert.equal((await marks(again))[N.c9], undefined);
    await openStory(again);
    await tile(again, 'IMG_0109').waitFor();
    await tile(again, 'IMG_0109').locator('.not-found').waitFor({ state: 'detached' });
    assert.equal(row(p, N.c9).last, null, 'its row of misses is gone');
    assert.ok(fs.existsSync(path.join(lib, 'asked.txt')), 'Photos was asked');
  },
);

test('a photo given a new cloud id in Photos is found again by its name, time and size', fakePhotos, async (t) => {
  const { p, env } = await linked(t, { items: [item('c1'), item('c2'), item('c3'), item('c9', { cloud: 'c9b' })] });
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  assert.match(await r.said(/^links: /m), /^links: 4 checked, 1 missed, 1 found again$/);
  assert.equal((await marks(r))[N.c9], undefined);
  const now = row(p, N.c9);
  assert.equal(now.cloud, 'c9b');
  assert.equal(now.last, null, 'it has no row of misses now');
});

test('with Photos not allowed, nothing is checked, until it is', fakePhotos, async (t) => {
  const { p, set, env } = await linked(t, { may: 'no' });
  seedMiss(p, N.c9, 'c9');
  const before = row(p, N.c9);
  const r = await launch(t, p, { env });
  assert.equal(await r.said(/^links: /m), 'links: not checked, Photos not allowed');
  assert.deepEqual(row(p, N.c9), before);
  assert.equal((await marks(r))[N.c9], undefined);

  await r.button('Settings').click();
  await r.page.getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  await r.button('Connect to Photos').click();
  await r.button('Look again').waitFor();
  set({ may: 'yes' });
  await r.button('Look again').click();
  assert.equal(await r.said(/^links: \d+ checked/m), 'links: 4 checked, 1 missed, 0 found again');
  assert.equal((await marks(r))[N.c9], 'missed');
});

test('Connect to Photos in the store asks about near ones and connects one', fakePhotos, async (t) => {
  const near = item('c5', { id: 'h5', name: 'IMG_7777.JPG', taken: clock('2030-02-03 11.15.00 x') });
  const name = '2030-02-03 11.15.00 IMG_0104.JPG';
  const { p, env } = await linked(t, { items: [near], links: { [name]: { size: [40, 30] } } });
  const r = await launch(t, p, { env });
  await r.button('Settings').click();
  await r.page.getByRole('heading', { name: 'Photos', exact: true }).waitFor();
  await r.button('Connect to Photos').click();
  await r.button('Look for all of them').click();
  await r.page.getByText('1 photo or video might be there.').waitFor();
  await r.page.getByRole('button', { name: 'Choose', exact: true }).click();
  await r.page.getByRole('heading', { name: 'Which one is it?' }).waitFor();
  await r.page.getByRole('button', { name: /^It’s this one/ }).click();
  await r.page.getByText('That was the last one.').waitFor();
  assert.equal(row(p, name).cloud, 'c5');
});

test('the mark explains itself, and the viewer offers to take the photo out', fakePhotos, async (t) => {
  const { p, set, env } = await linked(t);
  // On the first launch c9 is in Photos, and opening it keeps its original in the app's cache.
  set({ items: [item('c1'), item('c2'), item('c3'), item('c9')] });
  const first = await launch(t, p, { env });
  await openStory(first);
  await open(first, 'IMG_0109');
  await drawn(first);
  await first.page.keyboard.press('Escape');
  await viewer(first).waitFor({ state: 'detached' });
  // Its small picture came from Photos too, and the store keeps it, without the page waiting for that.
  for (let i = 0; i < 80 && !photoRow(p, N.c9).small; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.ok(photoRow(p, N.c9).small, 'the store keeps its small picture');
  await first.quit();

  set();
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  await r.said(/^links: /m);
  await openStory(r);
  const mark = tile(r, 'IMG_0109').getByRole('img', { name: 'Not found in Photos', exact: true });
  await mark.waitFor();
  assert.equal(await mark.getAttribute('class'), 'not-found');
  assert.equal(await mark.getAttribute('data-tip'), MISSED_WORDS);

  // The note is there as soon as the viewer is, though the original from the cache is drawn too.
  assert.match((await open(r, 'IMG_0109')) ?? '', /^Not found in Photos\. /);
  await drawn(r);
  const note = viewer(r).locator('.not-found-note');
  assert.equal(await note.locator('.btn').count(), 1);
  await note.getByRole('button', { name: 'Take it out of this entry' }).click();
  const ask = r.page.getByRole('dialog', { name: 'Take 1 photo out of this entry?' });
  await ask.getByText(WASNT, { exact: true }).waitFor();
  assert.equal(await ask.getByText('only in Photos').count(), 0);
  await ask.getByRole('button', { name: 'Take out' }).click();
  await viewer(r).waitFor({ state: 'detached' });
  await tile(r, 'IMG_0109').waitFor({ state: 'detached' });
  await tile(r, 'IMG_0101').waitFor();
  await r.quit();

  const again = await launch(t, p, { env });
  await openStory(again);
  await tile(again, 'IMG_0101').waitFor();
  assert.equal(await tile(again, 'IMG_0109').count(), 0);
  const row = photoRow(p, N.c9);
  assert.equal(row.is_out, 1);
  assert.ok(row.small && fs.existsSync(path.join(p.store, row.small)), 'its small picture is still in the store');
});

test('a photo never found in Photos has the same kind of mark', fakePhotos, async (t) => {
  const { p, env } = await linked(t, {
    links: { [N.c1]: { cloud: 'c1' }, [N.c2]: { cloud: 'c2' }, [N.c3]: { cloud: 'c3' }, [N.c9]: { size: [40, 30] } },
    smalls: [N.c9],
  });
  const r = await launch(t, p, { env });
  await openStory(r);
  const mark = tile(r, 'IMG_0109').getByRole('img', { name: 'Not found in Photos', exact: true });
  await mark.waitFor();
  assert.equal(await mark.getAttribute('data-tip'), NEVER_WORDS);
  assert.match((await open(r, 'IMG_0109')) ?? '', /^Only a small picture of this is here\. /);
  await viewer(r).locator('.not-found-note').getByRole('button', { name: 'Take it out of this entry' }).waitFor();
});

test('a click on the mark does what a click on its tile does', fakePhotos, async (t) => {
  const { p, env } = await linked(t, {
    links: { [N.c1]: { cloud: 'c1' }, [N.c2]: { cloud: 'c2' }, [N.c3]: { cloud: 'c3' }, [N.c9]: { size: [40, 30] } },
    smalls: [N.c9],
  });
  const r = await launch(t, p, { env });
  await openStory(r);
  const mark = () => tile(r, 'IMG_0109').locator('.not-found');
  await mark().click();
  await viewer(r).locator('.not-found-note').waitFor();
  await r.page.keyboard.press('Escape');
  await viewer(r).waitFor({ state: 'detached' });

  await r.page.locator('.photos-head').getByRole('button', { name: 'Remove photos' }).click();
  await mark().click();
  await r.page.locator('.tile.marked-remove').waitFor();
  assert.equal(await tile(r, 'IMG_0109').getAttribute('class'), 'tile marked-remove');
  await r.page.getByText('Removing photos: 1 marked').waitFor();
});

test('a photo that is found shows no mark', fakePhotos, async (t) => {
  const { p, env } = await linked(t);
  const r = await launch(t, p, { env });
  await r.said(/^links: /m);
  await openStory(r);
  await tile(r, 'IMG_0101').waitFor();
  assert.equal(await tile(r, 'IMG_0101').locator('.not-found').count(), 0);
  assert.equal(await open(r, 'IMG_0101'), null);
  await viewer(r).waitFor();
  assert.equal(await viewer(r).locator('.not-found-note').count(), 0);
});

test('when the fetch fails too, the words show once', fakePhotos, async (t) => {
  const { p, env } = await linked(t, { smalls: [N.c9] });
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  await r.said(/^links: /m);
  await openStory(r);
  await tile(r, 'IMG_0109').locator('.not-found').waitFor();
  await open(r, 'IMG_0109');
  const getting = viewer(r).locator('.getting');
  await getting.getByRole('button', { name: 'Try again' }).waitFor();
  assert.equal(await getting.textContent(), 'Try again');
  assert.equal(await viewer(r).getByText(MISSED_WORDS).count(), 1);
});

test('taken out from the edit form, the tile goes and typed captions stay', fakePhotos, async (t) => {
  const { p, env } = await linked(t, { smalls: [N.c9] });
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  await r.said(/^links: /m);
  await openStory(r);
  await tile(r, 'IMG_0109').locator('.not-found').waitFor();
  await r.button('Edit').click();
  const caption = r.page.getByRole('textbox', { name: `Caption for ${N.c1}` });
  await caption.fill('Pip asleep by the fire');
  await r.button(`Open ${N.c9}`).click();
  await viewer(r).locator('.not-found-note').getByRole('button', { name: 'Take it out of this entry' }).click();
  await r.page
    .getByRole('dialog', { name: 'Take 1 photo out of this entry?' })
    .getByRole('button', { name: 'Take out' })
    .click();
  await viewer(r).waitFor({ state: 'detached' });
  await r.button(`Open ${N.c9}`).waitFor({ state: 'detached' });
  await r.button(`Open ${N.c1}`).waitFor();
  assert.equal(await caption.inputValue(), 'Pip asleep by the fire');
});

test('a check that changes marks behind an open viewer shows them once it closes', fakePhotos, async (t) => {
  const { p, set, env } = await linked(t, { smalls: [N.c9] });
  // The check looks for c9 again in Photos before it is done, and that waits.
  set({ slow: 4000 });
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  await openStory(r);
  await open(r, 'IMG_0101');
  await viewer(r).waitFor();
  const early = await Promise.race([r.said(/^links: /m), new Promise<string>((ok) => setTimeout(ok, 0, 'not yet'))]);
  assert.equal(early, 'not yet', 'the viewer opened while the check was held');
  await r.said(/^links: /m);
  // A round trip after the check's word to the window, so that it has arrived.
  await r.page.evaluate(() => window.petsits!.versionSince());
  assert.equal(await tile(r, 'IMG_0109').locator('.not-found').count(), 0, 'nothing is redrawn behind the viewer');
  await viewer(r).getByRole('button', { name: 'Close', exact: true }).click();
  await viewer(r).waitFor({ state: 'detached' });
  await tile(r, 'IMG_0109').locator('.not-found').waitFor();
});
