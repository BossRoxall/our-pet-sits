import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Clause,
  type Filters,
  knownIn,
  matches,
  NO_FILTERS,
  photoMatches,
  readQuery,
  sayAll,
} from '../../src/shared/search.ts';
import type { Entry, MediaItem } from '../../src/shared/types.ts';

const pic = (name: string, part: Partial<MediaItem> = {}): MediaItem =>
  ({ name, kind: 'photo', selected: true, day: '2030-05-01', time: '', ...part }) as MediaItem;
const entry = (id: string, country: string, pets: string, story: string, media: MediaItem[] = []): Entry => ({
  id,
  type: 'Sit',
  start: '2030-05-01',
  end: '2030-05-09',
  place: id,
  country,
  pets,
  story,
  media,
  arrived: '',
  at: null,
  who: [],
});
const all = [
  entry('Ashford', 'England', 'Dog (Pip)', 'A quiet village green.', [
    pic('1', { tags: ['Garden'] }),
    pic('2', { tags: ['snow'], caption: 'Pip by the ferry' }),
  ]),
  entry('Dusty Creek', 'USA', 'Cat (Fig)', 'Nothing like England. The green village shop.', [
    pic('3', { tags: ['garden', 'winter walk'] }),
  ]),
  entry('Bala', 'Wales', 'Rabbit (Dot)', 'We went to America once, with a dog.', [pic('4')]),
  entry('Lyon', 'France', 'Dog (Moss), cat (Juniper)', 'Ash trees.'),
];
const known = knownIn(all);
const f = (part: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...part });
const typed = (text: string, any = false) => {
  const q = readQuery(text, known);
  return all.filter((e) => matches(e, f({ any }), q)).map((e) => e.id);
};
const photos = (text: string) => {
  const q = readQuery(text, known);
  return all.flatMap((e) => e.media.filter((m) => photoMatches(e, m, f({}), q)).map((m) => m.name));
};
const say = (text: string, manner: 'photos' | 'entries' = 'photos') =>
  sayAll(f({}), readQuery(text, known), { pet: () => '', countries: known.countries }, manner);

test('tagged garden but not in the United States, however it is typed', () => {
  const want: Clause[] = [
    { not: false, any: [{ kind: 'tag', value: 'Garden' }] },
    { not: true, any: [{ kind: 'country', value: 'usa' }] },
  ];
  for (const text of [
    'tagged garden not in the United States',
    'tagged garden, not in the USA',
    '#garden -usa',
    '#GARDEN NOT America',
    'photos tagged garden not in the United States of America',
  ]) {
    assert.deepEqual(readQuery(text, known).clauses, want, text);
    assert.deepEqual(typed(text), ['Ashford'], text);
    assert.deepEqual(photos(text), ['1'], text);
  }
  assert.equal(say('#garden -us'), 'tagged Garden, not in the USA');
  // The words on the page can be typed back in.
  assert.deepEqual(readQuery(say('#garden -us'), known).clauses, want);
});
test('dog or cat, typed as one chip or chosen as two', () => {
  assert.deepEqual(typed('dog or cat'), ['Ashford', 'Dusty Creek', 'Lyon']);
  assert.deepEqual(typed('dogs OR kittens'), typed('dog or cat'));
  assert.deepEqual(typed('dog cat', true), typed('dog or cat'));
  assert.deepEqual(typed('dog cat'), ['Lyon']);
  assert.deepEqual(typed('dog or cat not france'), ['Ashford', 'Dusty Creek']);
  assert.deepEqual(typed('not dog or cat'), ['Bala']);
  assert.equal(say('dog or cat -usa'), 'with a dog or a cat, not in the USA');
  assert.equal(say('not dog or cat', 'entries'), 'without a dog or a cat');
});
test('the UK has its nations in it, and a nation has only itself', () => {
  assert.deepEqual(typed('uk'), ['Ashford', 'Bala']);
  assert.deepEqual(typed('Great Britain'), typed('united kingdom'));
  assert.deepEqual(typed('england'), ['Ashford'], 'not where a story only mentions it');
  assert.deepEqual(typed('-uk'), ['Dusty Creek', 'Lyon']);
  assert.deepEqual(typed('"england"'), ['Ashford', 'Dusty Creek'], 'in quotes it is only a word');
});
test('phrases, tags of two words, and leaving a word out', () => {
  assert.deepEqual(typed('"village green"'), ['Ashford']);
  assert.deepEqual(typed('“village green”'), ['Ashford']);
  assert.deepEqual(typed('village green'), ['Ashford', 'Dusty Creek']);
  assert.deepEqual(typed('tagged winter walk'), ['Dusty Creek']);
  assert.deepEqual(typed('#"winter walk"'), ['Dusty Creek']);
  assert.deepEqual(typed('-ash'), ['Ashford', 'Dusty Creek', 'Bala'], 'Ashford stays');
  assert.deepEqual(photos('ferry'), ['2'], 'captions are looked in');
  assert.deepEqual(photos('-#snow'), ['1', '3', '4']);
  assert.deepEqual(typed('-#snow'), ['Dusty Creek', 'Bala', 'Lyon']);
});
test('half-typed and odd things never throw or hide everything', () => {
  for (const text of ['', ' ', '"', '-', '#', '""', 'or', 'not', 'dog or', 'dog not', 'in', '-"', '#"a', 'tagged'])
    assert.doesNotThrow(() => typed(text), text);
  assert.deepEqual(typed('dog or'), typed('dog'));
  assert.deepEqual(typed('dog -'), typed('dog'));
  assert.equal(typed('"').length, all.length);
});
