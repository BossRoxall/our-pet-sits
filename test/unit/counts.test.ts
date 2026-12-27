// Counts and time left, as the move page writes them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { count, pacer, plural, timeLeft } from '../../src/ui/core/words.ts';

test('counts are written with commas', () => {
  assert.equal(count(27725), '27,725');
  assert.equal(count(999), '999');
  assert.equal(plural(27725, 'photo'), '27,725 photos');
  assert.equal(plural(1, 'story', 'stories'), '1 story');
});

test('time left goes by the pace so far, and says nothing too early or once done', () => {
  assert.equal(timeLeft(4999, 100, 1000), null, 'not in the first 5 seconds');
  assert.equal(timeLeft(10_000, 0, 1000), null, 'not before anything is done');
  assert.equal(timeLeft(10_000, 1000, 1000), null, 'not once all of it is');
  assert.equal(timeLeft(10_000, 500, 1000), 'less than a minute left');
  assert.equal(timeLeft(60_000, 100, 1000), 'about 9 minutes left');
  assert.equal(timeLeft(60_000, 500, 1000), 'about 1 minute left');
});

test('the pace carries on across redraws, and starts again for a new step or a new look', () => {
  const left = pacer();
  assert.equal(left({ step: 'copying', done: 100, of: 1000 }, 0), null, 'the first count only marks the start');
  assert.equal(left({ step: 'copying', done: 200, of: 1000 }, 60_000), 'about 8 minutes left');
  // A page drawn again hears the next count from the same pacer, and keeps the pace.
  assert.equal(left({ step: 'copying', done: 300, of: 1000 }, 120_000), 'about 7 minutes left');
  assert.equal(left({ step: 'checking', done: 10, of: 1000 }, 121_000), null, 'a new step starts again');
  assert.equal(left({ step: 'checking', done: 2, of: 1000 }, 130_000), null, 'and so does a count that goes back');
});
