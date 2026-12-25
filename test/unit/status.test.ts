import assert from 'node:assert/strict';
import test from 'node:test';
import { hasStatus, nextPending, readStatus, type Status, statusCell, statusCount } from '../../src/shared/status.ts';
import type { MediaItem, OwnedEntry } from '../../src/shared/types.ts';

const entry = (part: Partial<OwnedEntry>): OwnedEntry => ({
  id: 'x',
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
  story: '',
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

test('reading and writing a status', () => {
  assert.deepEqual(readStatus('Done 2030-02-24'), { status: 'done', on: '2030-02-24' });
  assert.deepEqual(readStatus('done 2030-02-24'), { status: 'done', on: '2030-02-24' });
  assert.deepEqual(readStatus('SKIPPED 2030-03-01'), { status: 'skipped', on: '2030-03-01' });
  assert.deepEqual(readStatus('skipped'), { status: 'skipped', on: '' });
  assert.deepEqual(readStatus('Done'), { status: 'done', on: '' });
  for (const other of ['', 'Pending', 'finished', 'Yes', 'Done-ish', 'Done, mostly', 'skipped?', 'Done by Ann'])
    assert.deepEqual(readStatus(other), { status: 'pending', on: '' });
  assert.equal(statusCell('done', '2030-02-24'), 'Done 2030-02-24');
  assert.equal(statusCell('skipped', '2030-02-24'), 'Skipped 2030-02-24');
  assert.equal(statusCell('done', ''), 'Done');
  assert.equal(statusCell('skipped', ''), 'Skipped');
  assert.equal(statusCell('pending', '2030-02-24'), '');
  assert.deepEqual(readStatus(statusCell('skipped', '2030-02-24')), { status: 'skipped', on: '2030-02-24' });
});

test('which entries have a status, and which is next', () => {
  const sit = entry({ type: 'Sit', start: '2030-02-01' });
  const home = entry({ type: 'Home', start: '2030-04-01' });
  const between = entry({ type: 'Between', start: '2030-03-01', story: 'A long drive.' });
  const rowless = entry({ type: 'Sit', start: '2030-05-01', row: null });
  assert.deepEqual([sit, home, between, rowless].map(hasStatus), [true, false, true, false]);
  assert.equal(hasStatus(entry({ type: 'Home', story: '  \n' })), false);
  assert.equal(hasStatus(entry({ type: 'Home', media: [{ name: 'a.jpg' } as MediaItem] })), true);

  const later = entry({ start: '2030-06-01', end: '2030-06-05' });
  const sameStart = entry({ start: '2030-06-01', end: '2030-06-03' });
  const done = entry({ start: '2030-01-01', status: 'done', statusOn: '2030-01-09' });
  const skipped = entry({ start: '2030-01-05', status: 'skipped' });
  const nothing = entry({ type: 'Home', start: '2029-01-01' });
  assert.equal(nextPending([later, sameStart, done, skipped, nothing, rowless]), sameStart);
  assert.equal(nextPending([later, sameStart]), sameStart);
  assert.equal(nextPending([done, skipped]), null);
  assert.equal(nextPending([]), null);

  const counts: Record<Status, number> = statusCount([sit, home, between, rowless, done, skipped, later]);
  assert.deepEqual(counts, { pending: 3, done: 1, skipped: 1 });
});
