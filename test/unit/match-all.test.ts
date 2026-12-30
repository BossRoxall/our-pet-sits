// What Connect to Photos asks the library for: each entry's own days, and a photo with no time in its name by its
// size, so it never reads the whole library.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchAll } from '../../src/main/connect.ts';
import type { LinkBook } from '../../src/main/data/backend.ts';
import type { Linked } from '../../src/main/links.ts';
import type { Item, Photos } from '../../src/main/photos.ts';

const at = (s: string) => Date.parse(`${s}Z`) / 1000;
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16);
const item = (id: string, name: string, taken: string | null, size: [number, number] = [4032, 3024]): Item => ({
  id,
  cloud: `c-${id}`,
  name,
  kind: 'photo',
  taken: taken === null ? null : at(taken),
  size,
});

/** A book of entries with links that aren't matched yet, kept in memory. */
function bookOf(entries: Record<string, Record<string, Linked>>) {
  const book: Pick<LinkBook, 'folders' | 'links' | 'put'> = {
    folders: async () => Object.keys(entries),
    links: async (folder) => new Map(Object.entries(entries[folder])),
    put: async (changes) => {
      for (const [folder, some] of changes)
        for (const [name, l] of some) entries[folder][name] = { ...entries[folder][name], ...l };
    },
  };
  return book as LinkBook;
}

/** A library that writes down what it is asked for. */
function library(items: Item[]) {
  const asked: string[] = [];
  const same = (a: [number, number], b?: [number, number]) =>
    !!b && Math.max(...a) === Math.max(...b) && Math.min(...a) === Math.min(...b);
  const photos: Pick<Photos, 'here' | 'list' | 'find'> = {
    here: async () => ({ ids: {}, several: [], missing: [] }),
    list: async (from, until) => {
      asked.push(`list ${iso(from)} to ${iso(until)}`);
      return items.filter((i) => i.taken !== null && i.taken >= from && i.taken <= until);
    },
    find: async (only, limit, _signal, all) => {
      if (!('w' in only)) throw new Error('not a size');
      asked.push(`find ${only.w}x${only.h}${limit === undefined ? '' : ` up to ${limit}`}${all ? ' hidden too' : ''}`);
      return items.filter((i) => same([only.w, only.h], i.size));
    },
  };
  return { photos: photos as Photos, asked };
}

test('Connect to Photos lists each entry’s own days, not the years between them', async () => {
  const book = bookOf({
    A: { '2030-02-02 10.00.00 IMG_0001.JPG': { size: [4032, 3024] } },
    // Overlaps A's days, so they are listed together.
    B: { '2030-02-03 09.00.00 IMG_0002.JPG': { size: [4032, 3024] } },
    C: { '2034-06-10 18.30.00 IMG_0900.JPG': { size: [4032, 3024] } },
  });
  const { photos, asked } = library([
    item('1', 'IMG_0001.JPG', '2030-02-02T10:00:00'),
    item('2', 'IMG_0002.JPG', '2030-02-03T09:00:00'),
    item('900', 'IMG_0900.JPG', '2034-06-10T18:30:00'),
    item('500', 'IMG_0500.JPG', '2032-01-01T12:00:00'),
  ]);
  const r = await matchAll(book, photos);
  assert.deepEqual(r, { found: 3, near: [], none: 0 });
  assert.deepEqual(asked, ['list 2030-02-01T19:00 to 2030-02-04T00:00', 'list 2034-06-10T03:30 to 2034-06-11T09:30']);
});

test('a photo with no time in its name is looked for by its size, never across the whole library', async () => {
  const book = bookOf({
    A: {
      '2030-02-02 10.00.00 IMG_0001.JPG': { size: [4032, 3024] },
      // Added by hand, with the camera's name and nothing else.
      'IMG_0777.JPG': { size: [3024, 4032] },
      // Nothing to go on at all, so nothing is listed for it.
      'Scan.JPG': {},
    },
  });
  const { photos, asked } = library([
    item('1', 'IMG_0001.JPG', '2030-02-02T10:00:00'),
    item('777', 'IMG_0777.HEIC', '2029-07-07T07:07:07'),
    item('778', 'IMG_0778.HEIC', '2029-07-07T07:07:09', [640, 480]),
  ]);
  const r = await matchAll(book, photos);
  assert.equal(r.found, 1);
  assert.deepEqual(
    r.near.map((n) => [n.name, n.like.map((l) => [l.cloud, l.why])]),
    [['IMG_0777.JPG', [['c-777', 'time']]]],
  );
  assert.equal(r.none, 1);
  assert.deepEqual(asked, ['list 2030-02-01T19:00 to 2030-02-03T01:00', 'find 4032x3024']);
});

test('an entry whose photos all have no time asks only for their sizes', async () => {
  const book = bookOf({ A: { 'IMG_0777.JPG': { size: [4032, 3024] }, 'IMG_0778.JPG': { size: [3024, 4032] } } });
  const { photos, asked } = library([item('777', 'IMG_0777.HEIC', '2029-07-07T07:07:07')]);
  const r = await matchAll(book, photos);
  assert.deepEqual(
    r.near.map((n) => n.name),
    ['IMG_0777.JPG'],
  );
  assert.deepEqual(asked, ['find 4032x3024']);
});
