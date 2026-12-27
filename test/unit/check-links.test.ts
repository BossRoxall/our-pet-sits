// The check of the Photos links that runs once a launch: what it asks Photos, what it looks for again, and when it
// counts misses at all. Against the fake Photos library, on rich(f) imported into a store with seven more links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { checkLinks } from '../../src/main/check-links.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import type { Linked } from '../../src/main/links.ts';
import { type Item, Photos } from '../../src/main/photos.ts';
import { openReadOnly } from '../../src/main/store/db.ts';
import { MARK_AFTER } from '../../src/main/store/misses.ts';
import { clock } from '../../src/shared/photo-match.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { inStore, R, rich } from './backends.ts';
import { F1, F2 } from './family.ts';

const T = Date.parse('2031-01-01T09:00:00Z');
const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const HOURS = 15 * 3600;
const two = (n: number) => String(n).padStart(2, '0');

/** A library item for the photo of this name, taken when its name says. */
const itemOf = (name: string, cloud: string, size: [number, number]): Item & { cloud: string } => ({
  id: `here-${cloud}`,
  cloud,
  name: name.slice(20),
  kind: 'photo',
  taken: clock(name),
  size,
});
/** Seven more of F1's, all in the library. */
const MORE = [1, 2, 3, 4, 5, 6, 7].map((n) =>
  itemOf(`2030-02-03 12.0${n}.00 IMG_200${n}.JPG`, `more-${n}`, [4000 + n, 3000]),
);
const ITEMS = [
  itemOf(R.cloud, 'cloud-1', [4032, 3024]),
  { ...itemOf(R.cafe, 'cloud-4', [640, 480]), name: 'Café.JPG' },
  ...MORE,
];
const without = (cloud: string) => ITEMS.filter((i) => i.cloud !== cloud);
/** cloud-1's photo under another cloud id, as after a restore. */
const moved = [...without('cloud-1'), { ...itemOf(R.cloud, 'cloud-1b', [4032, 3024]), id: 'l1b' }];
const linkOf = (i: Item & { cloud: string }): [string, Linked] => [
  `${new Date(i.taken! * 1000).toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '.')} ${i.name}`,
  { cloud: i.cloud, size: i.size },
];

async function store(t: TestContext) {
  const { b, f } = await inStore(t, rich);
  const book = b.links;
  await book.add(F1, MORE.map(linkOf));
  const lib = tempDir(t, 'pets-library-');
  const set = (more: { items?: Item[]; unsure?: string[]; may?: string } = {}) =>
    fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items: ITEMS, ...more }));
  set();
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());
  const db = openReadOnly(path.join(b.dir, 'pets.db'));
  stopAtEnd(t, () => db.close());
  const asked = (): { do: string; cloud?: string[] }[] => {
    const file = path.join(lib, 'asked.txt');
    return fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l))
      : [];
  };
  const misses = () =>
    db
      .all<Record<string, unknown>>(
        `SELECT p.name, m.cloud, m.since, m.since_launch, m.last, m.last_launch FROM link_misses m
         JOIN photos p ON p.id = m.photo_id ORDER BY p.name`,
      )
      .map((r) => ({ ...r }));
  const notFound = async (name: string, folder = F1) =>
    (await b.load())!.entries.find((e) => e.folder === folder)!.media.find((m) => m.name === name)?.notFound;
  return { b, f, book, lib, set, photos, asked, misses, notFound };
}

/** Counts what is asked of Photos, and when each list starts and ends. */
function spy(photos: Pick<Photos, 'may' | 'here' | 'list'>) {
  const seen: string[] = [];
  const spans: [number, number][] = [];
  const p: Pick<Photos, 'may' | 'here' | 'list'> = {
    may: () => {
      seen.push('may');
      return photos.may();
    },
    here: (cloud) => {
      seen.push('here');
      return photos.here(cloud);
    },
    list: async (from, until, heard, signal) => {
      seen.push('list');
      spans.push([from, until]);
      const items = await photos.list(from, until, heard, signal);
      seen.push('listed');
      return items;
    },
  };
  return { p, seen, spans, count: (what: string) => seen.filter((s) => s === what).length };
}

test('every link is checked once, in batches', async (t) => {
  const { book, photos, asked } = await store(t);
  const r = await checkLinks(book, photos, 'a', { now: T, batch: 3 });
  const heres = asked().filter((q) => q.do === 'here');
  const n = 2 + MORE.length;
  assert.deepEqual(r, { checked: n, missed: 0, relinked: 0, recorded: true, changed: false });
  assert.equal(heres.length, Math.ceil(n / 3));
  const all = heres.flatMap((q) => q.cloud!);
  assert.equal(all.length, n);
  assert.deepEqual(new Set(all), new Set(['cloud-1', 'cloud-4', ...MORE.map((i) => i.cloud)]));
});

test('a link that misses is marked only after a second launch a day later', async (t) => {
  const { book, photos, set, notFound } = await store(t);
  set({ items: without('cloud-1') });
  assert.deepEqual(await checkLinks(book, photos, 'a', { now: T }), {
    checked: 9,
    missed: 1,
    relinked: 0,
    recorded: true,
    changed: false,
  });
  assert.equal(await notFound(R.cloud), undefined);
  const r = await checkLinks(book, photos, 'b', { now: T + MARK_AFTER });
  assert.equal('changed' in r && r.changed, true);
  assert.equal(await notFound(R.cloud), 'missed');
});

test('a link that misses but has a sure match is relinked, not marked', async (t) => {
  const { book, photos, set, misses, notFound } = await store(t);
  set({ items: moved });
  const r = await checkLinks(book, photos, 'a', { now: T });
  assert.equal('relinked' in r && r.relinked, 1);
  assert.equal((await book.links(F1)).get(R.cloud)?.cloud, 'cloud-1b');
  assert.deepEqual(misses(), []);
  assert.equal(await notFound(R.cloud), undefined);
});

test('a relink isn’t made when another unmatched photo of the sit fits the same item', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: moved });
  // The same name, time and size, with no cloud id.
  const [other] = await book.add(F1, [[R.cloud, { size: [4032, 3024] }]]);
  assert.notEqual(other, R.cloud);
  const r = await checkLinks(book, photos, 'a', { now: T });
  assert.equal('relinked' in r && r.relinked, 0);
  const links = await book.links(F1);
  assert.equal(links.get(R.cloud)?.cloud, 'cloud-1');
  assert.equal(links.get(other)?.cloud, undefined);
  assert.deepEqual(
    misses().map((m) => [m.name, m.cloud]),
    [[R.cloud, 'cloud-1']],
  );
});

test('only the sits that need it are listed, each over its own days, one after another', async (t) => {
  const { book, photos, set, notFound } = await store(t);
  const f2 = '2030-03-02 10.00.00 IMG_0400.JPG';
  await book.add(F2, [[f2, { cloud: 'cloud-f2', size: [4000, 3000] }]]);
  set({ items: without('cloud-1') });
  const s = spy(photos);
  await checkLinks(book, s.p, 'a', { now: T });
  assert.deepEqual(
    s.seen.filter((x) => x.startsWith('list')),
    ['list', 'listed', 'list', 'listed'],
  );
  // F1's cloudless LIGHT photo is looked for with its missed CLOUD one.
  assert.deepEqual(s.spans, [
    [clock(R.light)! - HOURS, clock(R.cloud)! + HOURS],
    [clock(f2)! - HOURS, clock(f2)! + HOURS],
  ]);

  // Marked a day later: then neither is looked for again. Nor is one with no time in its name.
  await checkLinks(book, photos, 'b', { now: T + MARK_AFTER });
  assert.equal(await notFound(R.cloud), 'missed');
  assert.equal(await notFound(f2, F2), 'missed');
  await book.add(F2, [['IMG_0500.JPG', { cloud: 'cloud-undated', size: [4000, 3000] }]]);
  const later = spy(photos);
  const r = await checkLinks(book, later.p, 'c', { now: T + 2 * MARK_AFTER });
  assert.equal('missed' in r && r.missed, 3);
  assert.equal(later.count('list'), 0);
  assert.equal(later.count('here'), 1);

  // An undated photo with no cloud id in F1 doesn't stop its dated miss from being looked for, and found.
  const other = await store(t);
  await other.book.add(F1, [['IMG_0600.JPG', { size: [4000, 3000] }]]);
  other.set({ items: moved });
  const look = spy(other.photos);
  const found = await checkLinks(other.book, look.p, 'a', { now: T });
  assert.equal('relinked' in found && found.relinked, 1);
  assert.deepEqual(look.spans, [[clock(R.light)! - HOURS, clock(R.cloud)! + HOURS]]);
  assert.equal((await other.book.links(F1)).get(R.cloud)?.cloud, 'cloud-1b');
});

test('one that Photos has twice is found', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: [...ITEMS, { ...ITEMS[0], id: 'l1-again' }] });
  const r = await checkLinks(book, photos, 'a', { now: T });
  assert.equal('missed' in r && r.missed, 0);
  assert.deepEqual(misses(), []);
  assert.equal((await book.links(F1)).get(R.cloud)?.cloud, 'cloud-1');
});

test('one Photos can’t answer for is neither found nor missed', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: without('cloud-1'), unsure: ['cloud-1'] });
  const first = await checkLinks(book, photos, 'a', { now: T });
  assert.equal('missed' in first && first.missed, 0);
  assert.deepEqual(misses(), []);
  set({ items: without('cloud-1') });
  await checkLinks(book, photos, 'b', { now: T + MARK_AFTER });
  const row = misses();
  assert.deepEqual(
    row.map((m) => [m.name, m.since_launch, m.last_launch]),
    [[R.cloud, 'b', 'b']],
  );
  // Unsure again a day later: its row stays as it was, neither cleared nor counted.
  set({ items: without('cloud-1'), unsure: ['cloud-1'] });
  const r = await checkLinks(book, photos, 'c', { now: T + 2 * MARK_AFTER });
  assert.equal('missed' in r && r.missed, 0);
  assert.deepEqual(misses(), row);
});

test('when most links miss, no misses are counted and nothing is looked for', async (t) => {
  const { book, photos, set, misses, notFound } = await store(t);
  // cloud-1's photo is marked first.
  set({ items: without('cloud-1') });
  await checkLinks(book, photos, 'a', { now: T });
  await checkLinks(book, photos, 'b', { now: T + MARK_AFTER });
  assert.equal(await notFound(R.cloud), 'missed');

  // Then twelve links whose cloud ids this library hasn't got, one of them with a sure match under another.
  const lost = Array.from({ length: 12 }, (_, n) =>
    itemOf(`2030-02-03 14.${two(n)}.00 IMG_30${two(n)}.JPG`, `lost-${n}`, [3000 + n, 2000]),
  );
  await book.add(F1, lost.map(linkOf));
  set({ items: [...ITEMS, { ...lost[0], cloud: 'lost-0b', id: 'lost-0b' }] });
  for (const [n, launch] of ['c', 'd'].entries()) {
    const s = spy(photos);
    const r = await checkLinks(book, s.p, launch, { now: T + (2 + n) * MARK_AFTER });
    assert.equal('recorded' in r && r.recorded, false);
    assert.equal('relinked' in r && r.relinked, 0);
    assert.equal(s.count('list'), 0);
    assert.deepEqual(misses(), []);
  }
  assert.equal((await book.links(F1)).get(linkOf(lost[0])[0])?.cloud, 'lost-0');
  // Found by them, so it loses its mark.
  assert.equal(await notFound(R.cloud), undefined);
});

test('with nothing found at all, no misses are counted', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: [] });
  assert.deepEqual(await checkLinks(book, photos, 'a', { now: T }), {
    checked: 9,
    missed: 9,
    relinked: 0,
    recorded: false,
    changed: false,
  });
  assert.deepEqual(misses(), []);
});

test('with few clear answers, no misses are counted', async (t) => {
  const { book, photos, set, misses } = await store(t);
  const extra = Array.from({ length: 11 }, (_, n) =>
    itemOf(`2030-03-02 10.${two(n)}.00 IMG_40${two(n)}.JPG`, `f2-${n}`, [4000, 3000]),
  );
  await book.add(F2, extra.map(linkOf));
  // Of the 20: two found, three missing, and fifteen Photos can't answer for.
  const all = [...ITEMS, ...extra].map((i) => i.cloud);
  const found = ['cloud-4', 'more-1'];
  const missing = ['cloud-1', 'more-2', 'more-3'];
  set({
    items: ITEMS.filter((i) => found.includes(i.cloud)),
    unsure: all.filter((c) => !found.includes(c) && !missing.includes(c)),
  });
  assert.deepEqual(await checkLinks(book, photos, 'a', { now: T }), {
    checked: 20,
    missed: 3,
    relinked: 0,
    recorded: false,
    changed: false,
  });
  assert.deepEqual(misses(), []);
});

test('11 misses among many clear answers are counted', async (t) => {
  const { book, photos, set, misses } = await store(t);
  const extra = Array.from({ length: 121 }, (_, n) =>
    itemOf(
      `2030-03-0${2 + Math.floor(n / 60)} 10.${two(n % 60)}.00 IMG_5${String(n).padStart(3, '0')}.JPG`,
      `f2-${n}`,
      [4000, 3000],
    ),
  );
  await book.add(F2, extra.map(linkOf));
  const gone = extra.slice(0, 11);
  set({ items: [...ITEMS, ...extra.slice(11)] });
  const r = await checkLinks(book, photos, 'a', { now: T });
  assert.deepEqual(r, { checked: 130, missed: 11, relinked: 0, recorded: true, changed: false });
  assert.deepEqual(
    misses()
      .map((m) => m.cloud)
      .sort(),
    gone.map((i) => i.cloud).sort(),
  );
});

test('with access to some photos only, nothing is asked', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ may: 'some' });
  const s = spy(photos);
  assert.deepEqual(await checkLinks(book, s.p, 'a', { now: T }), { skipped: 'not allowed' });
  assert.equal(s.count('here'), 0);
  assert.deepEqual(misses(), []);
});

test('access taken away part way records nothing', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: without('cloud-1') });
  await checkLinks(book, photos, 'a', { now: T });
  const before = misses();
  assert.equal(before.length, 1);
  const s = spy(photos);
  let asks = 0;
  s.p.may = async () => (asks++ ? 'no' : 'yes');
  assert.deepEqual(await checkLinks(book, s.p, 'b', { now: T + MARK_AFTER }), { skipped: 'not allowed' });
  assert.equal(asks, 2);
  assert.deepEqual(misses(), before);
});

test('a check that is stopped records nothing', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: moved });
  const before = await book.links(F1);
  const stop = new AbortController();
  const s = spy(photos);
  s.p.here = async (cloud) => {
    const r = await photos.here(cloud);
    stop.abort();
    return r;
  };
  assert.deepEqual(await checkLinks(book, s.p, 'a', { now: T, batch: 3, signal: stop.signal }), {
    skipped: 'stopped',
  });
  assert.deepEqual(misses(), []);
  assert.deepEqual(await book.links(F1), before);
});

test('Photos failing part way records nothing', async (t) => {
  const { book, photos, set, misses } = await store(t);
  set({ items: without('cloud-1') });
  let heres = 0;
  const stub: Pick<Photos, 'may' | 'here' | 'list'> = {
    may: () => photos.may(),
    here: async (cloud) => {
      if (heres++) throw new Error('Photos: failed');
      return photos.here(cloud);
    },
    list: (...args) => photos.list(...args),
  };
  assert.deepEqual(await checkLinks(book, stub, 'a', { now: T, batch: 3 }), {
    skipped: 'failed',
    why: 'Photos: failed',
  });
  assert.deepEqual(misses(), []);
});

test('a folder is never checked', async (t) => {
  const { f, photos } = await store(t);
  const s = spy(photos);
  assert.deepEqual(await checkLinks(new FolderBackend(f.library).links, s.p, 'a', { now: T }), {
    skipped: 'not a store',
  });
  assert.deepEqual(s.seen, []);
});
