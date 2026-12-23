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
  // Another size or none, and a name that many photos could have.
  const saved = '2030-02-04 17.31.00 image.jpg';
  assert.equal(one(want(saved), item('a', 'image.jpg', '2030-02-04T17:31:00', { size: [2000, 1500] })), 'size a');
  assert.equal(one(want(saved, { size: undefined }), item('a', 'image.jpg', '2030-02-04T17:31:00')), 'size a');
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

test('an edited photo is known by the size it has now, or had, or by its name and time alone', () => {
  const small: [number, number] = [2000, 1500];
  const cropped = (more: Partial<Asset> = {}) =>
    item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00', { size: small, before: [4032, 3024], edited: true, ...more });
  assert.equal(one(want(W, { size: small }), cropped()), 'a');
  assert.equal(one(want(W), cropped()), 'a'); // the file is from before the crop
  assert.equal(one(want(W, { size: [3000, 3000] }), cropped()), 'a'); // cropped again since then
  // The edited one came as a JPG, from a camera that says JPEG or HEIC.
  assert.equal(one(want('2030-02-04 17.31.00 IMG_0041.JPG', { size: small }), cropped()), 'a');
  assert.equal(one(want('2030-02-04 17.31.00 IMG_0041.JPEG'), item('a', 'IMG_0041.JPG', '2030-02-05T01:31:00')), 'a');
  // Still not without the time, and not from another place.
  assert.equal(one(want(W, { size: [3000, 3000] }), cropped({ taken: at('2030-02-04T18:07:00') })), 'none');
  assert.equal(one(want(W, { size: small, at: [51.5, 0] }), cropped({ at: [36.1, -115.1] })), 'size a');
  // Two of that name and time, and the size says neither.
  assert.equal(
    one(want(W, { size: [3000, 3000] }), cropped(), item('b', 'IMG_0041.HEIC', '2030-02-04T17:31:00')),
    'size a,size b',
  );
});

test('a photo and its cropped copy each find their own', () => {
  const copy = W.replace('.HEIC', ' (2).HEIC');
  const items = [
    item('crop', 'IMG_0041.HEIC', '2030-02-04T17:31:00', { size: [2000, 1500], before: [4032, 3024], edited: true }),
    item('whole', 'IMG_0041.HEIC', '2030-02-04T17:31:00'),
  ];
  const m = match([want(W), want(copy, { size: [2000, 1500] })], items);
  assert.equal(m.sure.get(W), 'whole');
  assert.equal(m.sure.get(copy), 'crop');
});

test('marks and odd characters in a name make no difference, unless they tell two apart', () => {
  const t = '2030-02-04T17:31:00';
  assert.equal(one(want(W.replace('.HEIC', ' (2).HEIC')), item('a', 'IMG_0041.HEIC', t)), 'a');
  // Photos has "(1)" in its own name for it, and the download added another.
  assert.equal(one(want(W.replace('.HEIC', ' (1) (2).HEIC')), item('a', 'IMG_0041 (1).HEIC', t)), 'a');
  assert.equal(one(want('2030-02-04 17.31.00 Cafe\u0301_ 5_31.JPG'), item('a', 'Caf\u00e9: 5/31.JPG', t)), 'a');
  const second = W.replace('.HEIC', ' (1).HEIC');
  const m = match([want(W), want(second)], [item('b', 'IMG_0041 (1).HEIC', t), item('a', 'IMG_0041.HEIC', t)]);
  assert.equal(m.sure.get(W), 'a');
  assert.equal(m.sure.get(second), 'b');
});

test('with a camera’s own name and time, another size is still the same photo', () => {
  const small = item('a', 'IMG_0041.HEIC', '2030-02-04T17:31:00', { size: [2000, 1500] });
  assert.equal(one(want(W), small), 'a');
  assert.equal(one(want(W, { size: undefined }), small), 'a');
  // Not if it fits another file exactly: that one gets it, and the other isn't there.
  const crop = '2030-02-04 17.31.00 IMG_0041 (2).HEIC';
  const m = match([want(W, { size: [2000, 1500] }), want(crop)], [small]);
  assert.equal(m.sure.get(W), 'a');
  assert.deepEqual(m.none, [crop]);
});

test('the same photo twice in Photos is no question, and two that only look alike are', () => {
  const t = '2030-02-04T17:31:00';
  const second = '2030-02-04 17.31.00 IMG_0041 (1).HEIC';
  const [a, b] = ['a', 'b'].map((id) => item(id, 'IMG_0041.HEIC', t));
  assert.equal(one(want(W), a, b), 'a');
  assert.deepEqual(
    [...match([want(second), want(W)], [b, a]).sure].sort(),
    [
      [second, 'b'],
      [W, 'a'],
    ].sort(),
  );
  // Twice here and once there: the first has it, and the other is asked about.
  const m = match([want(second), want(W)], [a]);
  assert.deepEqual([...m.sure], [[W, 'a']]);
  assert.deepEqual([...m.near.keys()], [second]);
  // One of them was edited, so they may not look the same.
  assert.equal(one(want(W), a, { ...b, edited: true }), 'two a,two b');
  // From a message: several saved in one second have the same name, and are different pictures.
  const [x, y] = ['x', 'y'].map((id) => item(id, 'image.jpg', t));
  assert.equal(one(want('2030-02-04 17.31.00 image.jpg'), x, y), 'two x,two y');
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
