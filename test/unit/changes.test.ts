import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changesBetween, howMany } from '../../src/shared/changes.ts';
import type { Entry, MediaItem, ShareData } from '../../src/shared/types.ts';

const photo = (file: string, more: Partial<MediaItem> = {}): MediaItem => ({
  name: file,
  file,
  thumb: file,
  kind: 'photo',
  day: null,
  time: null,
  selected: true,
  from: 'Selected images',
  ...more,
});
const entry = (id: string, start: string, place: string, more: Partial<Entry> = {}): Entry => ({
  id,
  start,
  end: start,
  place,
  type: 'Sit',
  country: 'England',
  pets: '',
  arrived: '',
  at: null,
  story: 'A story.',
  who: [],
  media: [],
  ...more,
});
const data = (entries: Entry[], pets: ShareData['pets'] = []): ShareData => ({ made: '2030-01-01', entries, pets });

test('changes since publishing: what is new, different and gone, in words', () => {
  const pip = { id: 'p1', type: 'Dog', name: 'Pip' };
  const before = data(
    [
      entry('1', '2030-01-01', 'Hidden Coast', { media: [photo('a'), photo('b', { pets: ['p1'] })] }),
      entry('2', '2030-02-01', 'Dusty Creek'),
      entry('3', '2030-03-01', 'Mistake'),
      entry('4', '2030-04-01', 'Old Mill'),
    ],
    [pip],
  );
  // The same again, with other numbers for entries and pets: nothing has changed.
  const renumbered = structuredClone(before);
  for (const [i, e] of renumbered.entries.entries()) e.id = `${i + 7}`;
  renumbered.entries[0].media[1].pets = ['p9'];
  renumbered.pets![0].id = 'p9';
  renumbered.made = '2031-01-01';
  assert.equal(howMany(changesBetween(before, renumbered)), 0);

  const after = structuredClone(before);
  after.entries = after.entries.filter((e) => e.id !== '4');
  after.entries[0].media = [
    photo('b', { pets: ['p1'], caption: 'Hello' }),
    photo('c'),
    photo('d.mp4', { kind: 'video' }),
  ];
  after.entries[1].story = '';
  after.entries[2].place = 'Put right';
  after.entries.push(entry('5', '2030-05-01', 'New Barn'));
  const c = changesBetween(before, after);
  assert.deepEqual(
    c.added.map((e) => e.place),
    ['New Barn'],
  );
  assert.deepEqual(
    c.removed.map((e) => e.place),
    ['Old Mill'],
  );
  assert.deepEqual(
    c.updated.map((u) => [u.entry.place, ...u.what]),
    [
      ['Hidden Coast', '1 photo and 1 video added', '1 photo taken out', 'what is said about 1 photo'],
      ['Dusty Creek', 'story taken out'],
      ['Put right', 'details'],
    ],
  );
  assert.equal(changesBetween(null, after).added.length, 4);
  // Two at one place on one day don't get mixed up into more changes than there are.
  const twice = data([entry('1', '2030-01-01', 'Here'), entry('2', '2030-01-01', 'Here', { story: 'Second.' })]);
  assert.equal(howMany(changesBetween(twice, structuredClone(twice))), 0);
});
