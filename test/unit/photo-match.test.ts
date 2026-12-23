import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Asset, match, type Wanted } from '../../src/shared/photo-match.ts';

const at = (s: string) => Date.parse(`${s}Z`) / 1000;
const want = (name: string, more: Partial<Wanted> = {}): Wanted => ({
  name,
  kind: /mov$/i.test(name) ? 'video' : 'photo',
  size: [4032, 3024],
  ...more,
});
const item = (id: string, name: string, taken: string, more: Partial<Asset> = {}): Asset => ({
  id,
  name,
  kind: /mov$/i.test(name) ? 'video' : 'photo',
  taken: at(taken),
  size: [4032, 3024],
  ...more,
});
const one = (w: Wanted, ...assets: Asset[]) => {
  const m = match([w], assets);
  return (
    m.sure.get(w.name) ||
    m.near
      .get(w.name)
      ?.map((n) => `${n.why} ${n.id}`)
      .join() ||
    'none'
  );
};
const W = '2030-02-04 17.31.00 IMG_0041.HEIC';

test('name, time and size together are enough, whatever the time zone', () => {
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00')), 'a');
  // On the clock in Nevada, in Nepal, and two seconds out.
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2030-02-05T01:31:00')), 'a');
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2030-02-04T11:46:02')), 'a');
  // On its side, and saved again as a JPG.
  assert.equal(one(want(W), item('a', 'IMG_0041.JPG', '2030-02-04T17:31:00', { size: [3024, 4032] })), 'a');
  assert.equal(one(want('2030-02-04 17.31.00 IMG_E0041.JPG'), item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00')), 'a');
});

test('anything less is for a person', () => {
  // The camera started again at 0001, years later or the same afternoon.
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2033-02-04T17:31:00')), 'none');
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2030-02-04T18:07:00')), 'none');
  // Cropped in Photos.
  assert.equal(one(want(W), item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00', { size: [2000, 1500] })), 'size a');
  // A size nobody knows isn't an agreement.
  assert.equal(one(want(W, { size: undefined }), item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00')), 'size a');
  // Another name: from a message, for one.
  assert.equal(one(want(W), item('a', 'B7E1.HEIC', '2030-02-04T17:31:00')), 'name a');
  // Another place altogether.
  assert.equal(
    one(want(W, { at: [51.5, 0] }), item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00', { at: [36.1, -115.1] })),
    'size a',
  );
  // A video is never a photo.
  assert.equal(one(want(W), item('a', 'IMG_0041.MOV', '2030-02-04T17:31:00')), 'none');
});

test('two that fit are both shown and neither is chosen', () => {
  const [a, b] = ['a', 'b'].map((id) => item(id, 'IMG_0041.HEIC', '2030-02-04T17:31:00'));
  assert.equal(one(want(W), a, b), 'two a,two b');
  // And two files for one item.
  const m = match([want(W), want('2030-02-04 17.31.00 IMG_0041 (1).HEIC')], [a]);
  assert.equal(m.sure.size, 0);
  assert.equal(m.near.size, 2);
});

test('a HEIC and a JPG of one picture each find their own', () => {
  const jpg = W.replace('HEIC', 'JPG');
  const m = match(
    [want(W), want(jpg)],
    [item('h', 'IMG_0041.HEIC', '2030-02-04T17:31:00'), item('j', 'IMG_0041.jpeg', '2030-02-04T17:31:00')],
  );
  assert.deepEqual(
    [...m.sure],
    [
      [W, 'h'],
      [jpg, 'j'],
    ],
  );
});

test('what is already spoken for is not offered to another', () => {
  const m = match(
    [want(W), want('2030-02-04 17.31.00 B7E1.HEIC')],
    [item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00')],
  );
  assert.equal(m.sure.get(W), 'a');
  assert.deepEqual(m.none, ['2030-02-04 17.31.00 B7E1.HEIC']);
});

test('thirty thousand at once, bursts included, take a moment and none is wrong', () => {
  const wanted: Wanted[] = [];
  const assets: Asset[] = [];
  for (let i = 0; i < 30_000; i++) {
    const t = new Date(Date.UTC(2019, 0, 1) + Math.floor(i / 3) * 7_013_000);
    const s = t.toISOString();
    const n = `IMG_${String(i % 10_000).padStart(4, '0')}.HEIC`;
    wanted.push(want(`${s.slice(0, 10)} ${s.slice(11, 19).replaceAll(':', '.')} ${n}`));
    assets.push({ ...item(`id-${i}`, n, '2030-01-01T00:00:00'), taken: t.getTime() / 1000 - 3600 * ((i % 24) - 11) });
  }
  const from = performance.now();
  const m = match(wanted, assets.reverse());
  assert.ok(performance.now() - from < 3000);
  assert.equal(m.sure.size, 30_000);
  wanted.forEach((w, i) => {
    assert.equal(m.sure.get(w.name), `id-${i}`);
  });
});
