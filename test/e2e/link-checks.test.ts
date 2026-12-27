// The check of the store's Photos links, which runs once a launch in the background, against an invented library.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import type { LoadResult, OwnedEntry } from '../../src/shared/types.ts';
import { tempDir } from '../tmp.ts';
import { F1, FIXTURES, launch, type Prepared, prepare, type Running } from './app.ts';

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

/** A store whose F1 has four links, to c1, c2, c3 and c9, and an invented library that has c1 to c3. */
async function linked(t: TestContext, o: { links?: Record<string, object>; items?: Item[]; may?: string } = {}) {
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
    family: (f) =>
      fs.writeFileSync(path.join(f.dir, 'Photos library.json'), JSON.stringify({ format: 1, photos: links })),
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
async function marks(r: Running) {
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(l.ok, 'it loads');
  const e = l.entries.find((x) => x.folder === F1) as OwnedEntry;
  return Object.fromEntries(e.media.map((m) => [m.name, m.notFound]));
}

test('a photo missing from Photos on two launches a day apart is marked, and found again it isn’t', async (t) => {
  const { p, lib, set, env } = await linked(t);
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  assert.match(await r.said(/^links: /m), /^links: 4 checked, 1 missed, 0 found again$/);
  const m = await marks(r);
  assert.equal(m[N.c9], 'missed');
  assert.equal(m[N.c1], undefined);
  await r.quit();

  set({ items: [item('c1'), item('c2'), item('c3'), item('c9')] });
  const again = await launch(t, p, { env });
  assert.match(await again.said(/^links: /m), /^links: 4 checked, 0 missed, 0 found again$/);
  assert.equal((await marks(again))[N.c9], undefined);
  assert.equal(row(p, N.c9).last, null, 'its row of misses is gone');
  assert.ok(fs.existsSync(path.join(lib, 'asked.txt')), 'Photos was asked');
});

test('a photo given a new cloud id in Photos is found again by its name, time and size', async (t) => {
  const { p, env } = await linked(t, { items: [item('c1'), item('c2'), item('c3'), item('c9', { cloud: 'c9b' })] });
  seedMiss(p, N.c9, 'c9');
  const r = await launch(t, p, { env });
  assert.match(await r.said(/^links: /m), /^links: 4 checked, 1 missed, 1 found again$/);
  assert.equal((await marks(r))[N.c9], undefined);
  const now = row(p, N.c9);
  assert.equal(now.cloud, 'c9b');
  assert.equal(now.last, null, 'it has no row of misses now');
});

test('with Photos not allowed, nothing is checked, until it is', async (t) => {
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

test('Connect to Photos in the store asks about near ones and connects one', async (t) => {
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
