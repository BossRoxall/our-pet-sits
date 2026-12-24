import assert from 'node:assert/strict';
import test from 'node:test';
import { localDay, outgoing } from '../../src/shared/sharing.ts';
import type { OwnedEntry } from '../../src/shared/types.ts';

const entry = (part: Partial<OwnedEntry>): OwnedEntry => ({
  id: part.place || 'x',
  type: 'Sit',
  start: '2030-02-01',
  end: '2030-02-06',
  place: 'Little Marrow',
  country: 'England',
  pets: '',
  petsRaw: '',
  arrived: '',
  host: '',
  at: null,
  story: 'A walk. [[Just for us: zebraquartz]]',
  media: [],
  who: [],
  folder: null,
  row: { i: 1, raw: '' },
  storyHash: null,
  ours: false,
  status: 'pending',
  statusOn: '',
  ...part,
});

test('what may be shared: nothing private, nothing kept back, nothing that says who is away', () => {
  const all = [
    entry({ place: 'Over' }),
    entry({ place: 'Secret', ours: true }),
    entry({ place: 'Ends today', end: '2030-03-01' }),
    entry({ place: 'Later', start: '2030-04-01', end: '2030-04-09' }),
  ];
  const out = outgoing(all, { today: '2030-03-01' });
  assert.deepEqual(
    [out.entries, out.ours, out.away].map((l) => l.map((e) => e.place)),
    [['Over'], ['Secret'], ['Ends today', 'Later']],
  );
  assert.equal(out.entries[0].story, 'A walk.');
  for (const e of out.entries) assert.ok(!('status' in e) && !('statusOn' in e), 'no status in what is shared');
  assert.equal(all[0].story, 'A walk. [[Just for us: zebraquartz]]', 'the family’s own copy is as it was');
  assert.equal(outgoing(all, { today: '2030-03-02' }).entries.length, 2);
  assert.equal(outgoing(all).entries.length, 3);
  assert.equal(localDay(new Date(2030, 0, 9, 23, 59)), '2030-01-09');
});
test('a damaged mark is reported, unless its story isn’t going anywhere', () => {
  const bad = entry({ story: 'A walk.\n[[Just for us: zebraquartz]' });
  assert.deepEqual(outgoing([bad]).broken, [{ e: bad, lines: ['[[Just for us: zebraquartz]'] }]);
  assert.equal(outgoing([bad]).entries.length, 0);
  assert.equal(outgoing([bad], { stories: false }).entries[0].story, '');
  assert.equal(outgoing([{ ...bad, ours: true }]).broken.length, 0);
});

test('a folder without a row, and marks outside a story, are never shared', () => {
  const lost = entry({ row: null });
  assert.deepEqual([outgoing([lost]).stray, outgoing([lost]).entries], [[lost], []]);
  const mark = '[[Just for us: zebraquartz]]';
  const photo = { name: 'a.jpg', kind: 'photo', day: '', time: '', selected: true, from: 'Selected images' } as const;
  for (const e of [
    entry({ place: mark }),
    entry({ pets: mark }),
    entry({ who: [{ id: 'p', type: 'Dog', name: mark, breed: '', count: 1 }] }),
    entry({ media: [{ ...photo, caption: `Tea ${mark}` }] }),
    entry({ media: [{ ...photo, tags: [mark] }] }),
  ])
    for (const stories of [true, false]) {
      const out = outgoing([e], { stories });
      assert.deepEqual([out.entries.length, out.broken.length], [0, 1]);
    }
});
