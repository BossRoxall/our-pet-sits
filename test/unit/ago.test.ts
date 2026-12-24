// How long ago something happened, in the words the family reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkedAgo } from '../../src/ui/core/words.ts';

test('a check says how long ago in minutes, then hours, then days', () => {
  const now = new Date(2030, 1, 24, 12, 0);
  const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  assert.equal(checkedAgo(before(1), now), 'just now');
  assert.equal(checkedAgo(before(5), now), '5 minutes ago');
  assert.equal(checkedAgo(before(60), now), '1 hour ago');
  assert.equal(checkedAgo(before(119), now), '1 hour ago');
  assert.equal(checkedAgo(before(180), now), '3 hours ago');
  assert.equal(checkedAgo(before(26 * 60), now), 'yesterday');
  assert.equal(checkedAgo(before(4 * 24 * 60), now), '4 days ago');
});

test('a check just before midnight is an hour ago, not yesterday', () => {
  const now = new Date(2030, 1, 24, 0, 30);
  assert.equal(checkedAgo(new Date(2030, 1, 23, 23, 30).toISOString(), now), '1 hour ago');
});
