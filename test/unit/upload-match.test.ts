import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEAR, type Print, SURE } from '../../src/shared/similar.ts';
import { type Candidate, type Incoming, matchUploads, type Verdict } from '../../src/shared/upload-match.ts';
import { flip } from '../prints.ts';

// Every distance here is counted from SURE and NEAR, so moving either never needs these changed.
const BASE = Uint8Array.from({ length: 256 }, (_, i) => ((i * 37 + (i >> 3)) % 5 < 2 ? 1 : 0));
const GREY: [number, number, number] = [120, 110, 100];
/** The upload's print with `n` bits the other way, and its colour moved by `tint` in red. */
const print = (n = 0, tint = 0): Print => ({ bits: flip(BASE, n), colour: [GREY[0] + tint, GREY[1], GREY[2]] });
const HALF = Math.floor(SURE.bits / 2);
const FAR = NEAR.bits + 20;

const at = (s: string) => Date.parse(`${s}Z`) / 1000;
const T = '2030-02-04T17:31:00';
const NAME = '2030-02-04 17.31.00 IMG_0041.HEIC';
const up = (more: Partial<Incoming> = {}): Incoming => ({
  key: 'u1',
  group: 'g1',
  name: NAME,
  kind: 'photo',
  still: true,
  size: [1600, 1200],
  print: print(),
  ...more,
});
const item = (id: string, more: Partial<Candidate> = {}): Candidate => ({
  id,
  cloud: `${id}-cloud`,
  name: 'IMG_0041.HEIC',
  kind: 'photo',
  taken: at(T),
  size: [4032, 3024],
  prints: [print(HALF)],
  ...more,
});
const word = (v: Verdict | undefined) =>
  !v
    ? 'missing'
    : 'sure' in v
      ? `sure ${v.sure}`
      : 'near' in v
        ? `near ${v.near.map((n) => `${n.why}:${n.id}`).join(',')}`
        : 'unsure' in v
          ? 'unsure'
          : 'none';
const one = (u: Incoming, ...pool: Candidate[]) => word(matchUploads([u], pool).get(u.key));

test('a resized photo with its time is sure', () => {
  // Half an hour later is a time zone away, so it fits too, and only its print tells them apart.
  assert.equal(one(up(), item('a'), item('b', { taken: at(T) + 1800, prints: [print(FAR)] })), 'sure a');
});

test('one whose only time is the plain date tag is looked for by its time and by its size', () => {
  // Photos may have dated the item by the file instead, so the same size at another time is it too.
  const later = { taken: at(T) + 86_400 * 30, size: [1600, 1200] as [number, number] };
  assert.equal(one(up({ plain: true }), item('a', later)), 'sure a');
  assert.equal(one(up(), item('a', later)), 'none');
  // And the time still finds a resized copy of one Photos did date by that tag.
  assert.equal(one(up({ plain: true }), item('a')), 'sure a');
});

test('a burst is never sure', () => {
  const frames = [item('a', { prints: [print(SURE.bits)] }), item('b', { prints: [print(HALF)] })];
  assert.equal(one(up(), ...frames), 'near two:b,two:a');
  // Nearest first, and never more than six.
  const many = Array.from({ length: 8 }, (_, i) => item(`f${i}`, { prints: [print(NEAR.bits - i)] }));
  assert.equal(one(up(), ...many), `near ${['f7', 'f6', 'f5', 'f4', 'f3', 'f2'].map((id) => `two:${id}`).join(',')}`);
});

test('the time decides which can fit', () => {
  assert.equal(one(up(), item('a', { taken: at(T) + 9 * 3600 + 30 * 60 })), 'sure a');
  assert.equal(one(up(), item('a', { taken: at(T) + 9 * 3600 + 7 * 60 })), 'none');
});

test('an undated photo needs the same size', () => {
  const undated = up({ name: 'IMG_0041.HEIC', size: [4032, 3024] });
  assert.equal(one(undated, item('a', { size: [3024, 4032], taken: null })), 'sure a');
  assert.equal(one(undated, item('a', { size: [4000, 3000] })), 'none');
  assert.equal(one(undated, item('a', { size: [3000, 2000], before: [4032, 3024] })), 'sure a');
});

test('between SURE and NEAR is near', () => {
  assert.equal(one(up(), item('a', { prints: [print(SURE.bits + 1)] })), 'near size:a');
  assert.equal(one(up({ size: [4032, 3024] }), item('a', { prints: [print(NEAR.bits)] })), 'near name:a');
  assert.equal(one(up({ size: [3024, 4032] }), item('a', { prints: [print(0, SURE.tint + 1)] })), 'near name:a');
  assert.equal(one(up(), item('a', { prints: [print(NEAR.bits + 1)] })), 'none');
});

test('colours apart are not alike', () => {
  assert.equal(one(up(), item('a', { prints: [print(0, NEAR.tint + 1)] })), 'none');
  assert.equal(one(up(), item('a', { prints: [print(0, -(NEAR.tint + 1))] })), 'none');
});

test('an edited item matches by its original too', () => {
  assert.equal(one(up(), item('a', { prints: [print(FAR), print(HALF)] })), 'sure a');
});

test('one already in the entry is near, never sure', () => {
  assert.equal(one(up(), item('a', { here: new Set(['g1']) })), 'near here:a');
  assert.equal(one(up(), item('a', { here: new Set(['other']) })), 'sure a');
  // The same file in another entry too: the item is linked there, so neither is offered it as sure.
  const twins = matchUploads([up(), up({ key: 'u2' })], [item('a', { here: new Set(['g1']) })]);
  assert.equal(word(twins.get('u1')), 'near here:a');
  assert.equal(word(twins.get('u2')), 'near here:a');
});

test('two uploads of one item are both near', () => {
  const both = matchUploads([up(), up({ key: 'u2', group: 'g2', print: print(1) })], [item('a')]);
  assert.equal(word(both.get('u1')), 'near two:a');
  assert.equal(word(both.get('u2')), 'near two:a');
  // Another item for one of them leaves the other sure.
  const apart = matchUploads(
    [up(), up({ key: 'u2', group: 'g2', print: print(FAR) })],
    [item('a'), item('b', { prints: [print(FAR + 1)] })],
  );
  assert.equal(word(apart.get('u1')), 'sure a');
  assert.equal(word(apart.get('u2')), 'sure b');
  // One that has it only as near, beside another, leaves the other upload sure of it.
  const b = HALF + NEAR.bits + 2;
  const between = matchUploads(
    [up(), up({ key: 'u2', group: 'g2', print: print(HALF + Math.ceil(NEAR.bits / 2) + 1) })],
    [item('a'), item('b', { prints: [print(b)] })],
  );
  assert.equal(word(between.get('u1')), 'sure a');
  assert.equal(word(between.get('u2')), 'near two:a,two:b');
});

test('camera names that disagree are never sure', () => {
  const u = up({ name: '2030-02-04 17.31.00 IMG_0041.JPG', size: [4032, 3024] });
  assert.equal(one(u, item('a', { name: 'IMG_0042.HEIC' })), 'near name:a');
  assert.equal(one(u, item('a', { name: 'IMG_0041.HEIC' })), 'sure a');
  // A name that isn't a camera's says nothing.
  assert.equal(one(u, item('a', { name: 'Holiday.JPG' })), 'sure a');
  assert.equal(one(u, item('a', { name: undefined })), 'sure a');
});

test("far places don't fit", () => {
  const u = up({ at: [51.5, -0.12] });
  assert.equal(one(u, item('a', { at: [48.86, 2.35] })), 'none');
  assert.equal(one(u, item('a', { at: [51.51, -0.12] })), 'sure a');
});

test("what can't be read is unsure", () => {
  assert.equal(one(up({ print: undefined }), item('a')), 'unsure');
  assert.equal(one(up({ name: 'IMG_0041.HEIC', size: undefined }), item('a')), 'unsure');
  assert.equal(one(up(), item('a', { unread: true, prints: [] })), 'unsure');
  assert.equal(one(up(), item('a', { cloud: undefined })), 'unsure');
  // One that doesn't fit changes nothing.
  assert.equal(one(up(), item('a'), item('b', { taken: at(T) + 600, unread: true, prints: [] })), 'sure a');
});

test('a video is never sure', () => {
  const clip = (more: Partial<Incoming> = {}) =>
    up({ name: '2030-02-04 17.31.00 IMG_0050.MOV', kind: 'video', print: undefined, duration: 12, ...more });
  const video = (id: string, more: Partial<Candidate> = {}) =>
    item(id, { name: 'IMG_0050.MOV', kind: 'video', prints: [], duration: 12.3, ...more });
  assert.equal(one(clip(), video('a')), 'near name:a');
  assert.equal(one(clip(), video('a', { duration: 13 })), 'none');
  assert.equal(one(clip(), video('a', { duration: undefined })), 'none');
  assert.equal(one(clip({ duration: undefined }), video('a')), 'unsure');
  // A photo of that moment is another kind.
  assert.equal(one(clip(), item('p')), 'none');
  const undated = clip({ name: 'clip.mp4', size: [1920, 1080] });
  const same = { taken: null, size: [1080, 1920] as [number, number], duration: 12 };
  assert.equal(one(undated, video('a', same), video('b', { ...same, duration: 12.4 })), 'near two:a,two:b');
  assert.equal(one(undated, video('a', { ...same, here: new Set(['g1']) })), 'near here:a');
});

test('an animated picture is never sure', () => {
  const moving = up({ still: false });
  assert.equal(one(moving, item('a', { prints: [print()] })), 'near name:a');
  // Only those that look like it, as for a still photo.
  assert.equal(one(moving, item('a', { prints: [print(FAR)] })), 'none');
  assert.equal(one(moving, item('a', { prints: [print(FAR)] }), item('b', { prints: [print(HALF)] })), 'near name:b');
});
