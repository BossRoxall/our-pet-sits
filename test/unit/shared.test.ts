import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fillPoints } from '../../src/main/save.ts';
import { nextIndex, vehicle } from '../../src/shared/journey.ts';
import { readPrefs } from '../../src/shared/prefs.ts';
import { matches, NO_FILTERS, petKinds, readQuery, snippet } from '../../src/shared/search.ts';
import { shareData } from '../../src/shared/share-data.ts';
import { fingerprint, groups, type Look, SIDE, sharpness } from '../../src/shared/similar.ts';
import type { Entry, MediaItem, OwnedEntry, Point } from '../../src/shared/types.ts';
import { makeFamily } from './family.ts';

const entry = (part: Partial<Entry> = {}): Entry => ({
  id: 'x',
  type: 'Sit',
  start: '2030-05-28',
  end: '2030-06-03',
  place: "St Piran's Well",
  country: 'England',
  pets: 'Dogs (Pip and Moss, labradors), cat (Juniper)',
  arrived: '',
  at: null,
  story: 'We walked to the lighthouse in Whitby. The washing blew away.',
  media: [],
  who: [],
  ...part,
});
const finds = (text: string, part?: Partial<Entry>) => !!matches(entry(part), { ...NO_FILTERS, text });

test('search finds places, pets, kinds, breeds and story words', () => {
  for (const q of [
    'piran',
    'st pirans',
    'juniper',
    'cats',
    'kitten',
    'dog',
    'lab',
    'labrador',
    'lighthouse',
    'uk',
    'moss 2030',
  ])
    assert.ok(finds(q), q);
  for (const q of ['wales', 'rabbit', 'house', 'moss 2031', 'pip zebra']) assert.ok(!finds(q), q);
});
test('search reads months and years as dates', () => {
  assert.deepEqual(readQuery('ludlow may 2022'), {
    clauses: [{ not: false, any: [{ kind: 'text', value: 'ludlow' }] }],
    range: { from: '2022-05', to: '2022-05' },
  });
  assert.deepEqual(readQuery('march 2021 to june 2022').range, { from: '2021-03', to: '2022-06' });
  assert.equal(readQuery('mayor').range, null);
  assert.ok(finds('june 2030'), 'a stay counts in every month it touches');
  assert.ok(!finds('july 2030'));
});
test('filters narrow by month, country and photos', () => {
  const inC = (value: string) => [{ not: false, any: [{ kind: 'country', value: value.toLowerCase() }] }];
  const ok = (f: object) => !!matches(entry(), { ...NO_FILTERS, ...f });
  assert.ok(ok({ from: '2030-06' }) && ok({ to: '2030-05' }) && ok({ clauses: inC('England') }));
  assert.ok(
    !ok({ from: '2030-07' }) && !ok({ to: '2030-04' }) && !ok({ clauses: inC('Wales') }) && !ok({ photos: true }),
  );
});
test('search says where in the story a word was found', () => {
  assert.equal(matches(entry(), { ...NO_FILTERS, text: 'lighthouse' })!.inStory, 'lighthouse');
  assert.equal(matches(entry(), { ...NO_FILTERS, text: 'juniper' })!.inStory, null);
  assert.deepEqual(snippet('We went to Whitby today.', 'whitby'), ['We went to ', 'Whitby', ' today.']);
  assert.deepEqual([...petKinds('2 donkeys, hens, cat (Dog Star)')], ['donkey', 'chicken', 'cat']);
});

const LONDON: Point = [51.5, -0.12];
const CORK: Point = [51.9, -8.47];
const CHICAGO: Point = [41.88, -87.63];
test('the journey guesses car or plane, and the list can say otherwise', () => {
  assert.equal(vehicle(LONDON, [53.48, -2.24], ''), 'Car');
  assert.equal(vehicle(LONDON, CHICAGO, ''), 'Plane');
  assert.equal(vehicle(LONDON, CORK, ''), 'Plane');
  assert.equal(vehicle(LONDON, CORK, ' ferry '), 'Ferry');
  assert.equal(vehicle(LONDON, CHICAGO, 'by camel'), 'Plane');
});
test('next and previous skip what is filtered out and stop at the ends', () => {
  const list = [entry(), entry({ type: 'Between' }), entry()];
  const sit = (e: Entry) => e.type === 'Sit';
  assert.equal(nextIndex(list, 0, 1, sit), 2);
  assert.equal(nextIndex(list, 2, 1, sit), -1);
  assert.equal(nextIndex(list, 2, -1, sit), 0);
  assert.equal(nextIndex(list, -1, 1, sit), 0);
});

/** A picture from a function of position, as RGBA. */
const picture = (w: number, h: number, f: (x: number, y: number) => number) =>
  Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : f(((i / 4) | 0) % w, ((i / 4) | 0) / w),
  );
test('near-identical photos are grouped, different ones are not', () => {
  const look = (name: string, f: (x: number, y: number) => number): Look => ({
    name,
    sharp: 1,
    ...fingerprint(picture(SIDE + 1, SIDE, f)),
  });
  const wave = (x: number, y: number) => 120 + 80 * Math.sin(x * 1.3 + Math.floor(y));
  const looks = [
    look('a', wave),
    look('a, a little brighter', (x, y) => wave(x, y) + 6),
    look('b', (x, y) => 120 + 80 * Math.cos(x * 2.9 - Math.floor(y) * 2)),
    look('a at night', (x, y) => wave(x, y) - 60),
  ];
  assert.deepEqual(groups(looks), [['a', 'a, a little brighter']]);
});
test('a sharp photo scores above a soft one', () => {
  const sharp = picture(40, 40, (x) => (x % 2 ? 255 : 0));
  const soft = picture(40, 40, (x) => 128 + 20 * Math.sin(x / 8));
  assert.ok(sharpness(sharp, 40, 40) > sharpness(soft, 40, 40) * 10);
});

test('a shared copy has only what is listed', () => {
  const kept: MediaItem = {
    name: 'secret.jpg',
    kind: 'photo',
    day: null,
    time: null,
    selected: true,
    from: 'All images',
  };
  const other = { ...kept, name: 'other.jpg', selected: false };
  const e = Object.assign(entry({ media: [kept, other], at: [51.123456, -1.98765] }), {
    host: 'Someone Private',
    folder: 'private folder',
    row: { i: 1, raw: 'raw' },
    petsRaw: 'x',
    storyHash: 'y',
  });
  const files = new Map([[kept, { file: '001.jpg', thumb: '001-small.jpg' }]]);
  const out = shareData([e, entry()], files, { only: true, stories: false });
  assert.equal(out.entries.length, 1);
  assert.doesNotMatch(JSON.stringify(out), /Private|private|secret|other|raw|lighthouse|storyHash|51\.123/);
  assert.equal(out.entries[0].media.length, 1);
  assert.equal(shareData([e, entry()], files, { only: false, stories: true }).entries.length, 2);

  // Captions, tags and pets go with the photos that are in it, and with no others.
  const [yes, no] = e.media;
  Object.assign(yes, {
    caption: 'At the gate',
    tags: ['mud'],
    pets: ['new:Private folder|dog|pip|0', 'pet-1'],
    cardFor: ['pet-1'],
  });
  Object.assign(no, { caption: 'Hidden words', tags: ['hidden'], pets: ['pet-2'] });
  e.who = [{ id: 'new:Private folder|dog|pip|0', type: 'Dog', name: 'Pip', breed: '', count: 1 }];
  const records = ['1', '2'].map((n) => ({ id: `pet-${n}`, type: 'Cat', name: `Cat ${n}`, vet: 'secret' }));
  const copy = shareData([e, entry()], files, { only: true, stories: true }, records);
  assert.doesNotMatch(JSON.stringify(copy), /Private|[Hh]idden|secret|Cat 2|pet-|new:/);
  assert.deepEqual(copy.pets, [
    { id: 'p1', type: 'Dog', name: 'Pip', breed: '' },
    { id: 'p2', type: 'Cat', name: 'Cat 1', breed: '' },
  ]);
  const [shown] = copy.entries[0].media;
  assert.deepEqual(
    [shown.caption, shown.tags, shown.pets, shown.cardFor],
    ['At the gate', ['mud'], ['p1', 'p2'], ['p2']],
  );
});

test('settings that make no sense fall back to the usual ones', () => {
  const usual = readPrefs(null);
  assert.deepEqual(readPrefs({ theme: 'pink', journeySeconds: 7, mapType: 3, text: {}, storyView: 'x' }), usual);
  assert.equal(readPrefs({ journeySeconds: 30 }).journeySeconds, 30);
});

test('moving points into the list changes only those cells, once, after a backup', async (t) => {
  const { root, csv } = makeFamily(t);
  const before = csv();
  assert.equal((await fillPoints(root, false)).filled, 1);
  assert.equal(csv(), before, 'a dry run writes nothing');
  const r = await fillPoints(root, true);
  assert.deepEqual([r.filled, r.missing], [1, ['North Coast, Denbury', 'Millbrook']]);
  assert.equal(fs.readFileSync(path.join(r.backup, 'timeline.csv'), 'utf8'), before);
  assert.match(csv(), /Little Marrow.*,52\.31,-0\.62\r\n/);
  assert.equal(
    csv()
      .split('\r\n')
      .map((l) => l.replace(/,52\.31,-0\.62$|,Latitude,Longitude$/, '').replace(/,,$/, '')).length,
    before.split('\r\n').length,
  );
  assert.ok(csv().includes('something odd,"left, by hand"\r\n'));
  assert.equal((await fillPoints(root, true)).filled, 0);
});

test('status never reaches a shared copy', () => {
  const e: OwnedEntry = {
    ...entry(),
    petsRaw: '',
    host: '',
    folder: null,
    row: { i: 1, raw: '' },
    storyHash: null,
    ours: false,
    status: 'done',
    statusOn: '2030-02-24',
  };
  const out = shareData([e, entry()], new Map(), { only: false, stories: true });
  const keys = (v: unknown): string[] =>
    v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : [];
  assert.equal(out.entries.length, 2);
  assert.ok(!keys(out).some((k) => /status/i.test(k)));
  assert.doesNotMatch(JSON.stringify(out), /Done 2030-02-24|2030-02-24/);
});
