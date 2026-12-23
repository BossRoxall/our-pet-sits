import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALL, decodeText, mediaPath, readLibrary, SELECTED, setSelected } from '../../src/main/library.ts';
import { stripVideo } from '../../src/main/strip-video.ts';
import { outgoing } from '../../src/shared/sharing.ts';
import { F1, makeFamily } from './family.ts';

const A = '2030-02-02 10.58.21 A.JPG';

test('reads the list, stories and photos', async () => {
  const { root } = makeFamily();
  const { entries } = (await readLibrary(root))!;
  assert.deepEqual(
    entries.map((e) => e.place),
    ['Little Marrow', 'North Coast, Denbury', 'Millbrook'],
  );
  assert.equal(entries[0].story, 'Hello\n\nPip dug a hole.');
  assert.deepEqual(
    entries[0].media.map((m) => [m.name, m.time, m.selected]),
    [[A, '10:58', false]],
  );
  assert.deepEqual(entries[0].at, [52.31, -0.62]);
});
test('renamed and newly added folders still show', async () => {
  const { root, timeline } = makeFamily();
  fs.renameSync(path.join(timeline, F1), path.join(timeline, `${F1} (Pip)`));
  fs.mkdirSync(path.join(timeline, '2031-01-01 to 2031-01-09 - England - Whitby'));
  const { entries } = (await readLibrary(root))!;
  assert.equal(entries.length, 4);
  assert.equal(entries[0].media.length, 1);
  assert.equal(entries[3].place, 'Whitby');
});
test('selecting copies, and de-selecting removes only the copy', async () => {
  const { dir, library } = makeFamily();
  await setSelected(library, F1, A, true);
  assert.ok(fs.existsSync(path.join(dir, SELECTED, A)));
  await setSelected(library, F1, A, false);
  assert.ok(!fs.existsSync(path.join(dir, SELECTED, A)));
  assert.ok(fs.existsSync(path.join(dir, ALL, A)));
});
test('de-selecting never loses the only copy or an edited one', async () => {
  const { dir, library } = makeFamily();
  fs.writeFileSync(path.join(dir, SELECTED, 'solo.jpg'), 's');
  await setSelected(library, F1, 'solo.jpg', false);
  assert.equal(fs.readFileSync(path.join(dir, ALL, 'solo.jpg'), 'utf8'), 's');
  fs.writeFileSync(path.join(dir, SELECTED, A), 'cropped');
  await assert.rejects(setSelected(library, F1, A, false));
  assert.equal(fs.readFileSync(path.join(dir, SELECTED, A), 'utf8'), 'cropped');
});
test('refuses paths outside an entry', () => {
  const t = { root: '/t', timeline: '/t' };
  assert.throws(() => mediaPath(t, '../x', ALL, 'a.jpg'));
  assert.throws(() => mediaPath(t, F1, ALL, '../../a.jpg'));
  assert.throws(() => mediaPath(t, F1, '..', 'a.jpg'));
});
test('reads stories saved in other encodings', () => {
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0x8e])), 'café');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x68, 0x69, 0x94])), 'café “hi”');
  assert.equal(decodeText(Buffer.from('\uFEFFhé', 'utf16le')), 'hé');
});

const box = (type: string, body: Buffer) => {
  const b = Buffer.alloc(8 + body.length);
  b.writeUInt32BE(b.length);
  b.write(type, 4, 'latin1');
  body.copy(b, 8);
  return b;
};
test('video location tags are blanked, wherever they are, and the frames are kept', () => {
  const meta = box(
    'meta',
    Buffer.from('....keys....mdtacom.apple.quicktime.location.ISO6709....+10.5800+020.9800+040/'),
  );
  const frames = Buffer.from('FRAMES');
  const input = Buffer.concat([box('mdat', Buffer.concat([frames, meta, frames])), box('moov', meta)]);
  const clean = stripVideo(input);
  assert.equal(clean.length, input.length);
  assert.ok(!clean.includes('10.58'));
  assert.equal(clean.toString('latin1').split('FRAMES').length, 3);
  assert.throws(() => stripVideo(box('mdat', Buffer.from('+10.5800+020.9800/'))));
});

test('an entry that is just for us never turns public because its row and folder came apart', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-apart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const timeline = path.join(root, 'Timeline');
  const name = '2020-01-01 to 2020-01-05 - England - Marrow';
  const list = (rows: string) =>
    fs.writeFileSync(path.join(timeline, 'timeline.csv'), `Type,Start,End,Place,Folder,Just for us\r\n${rows}`);
  const open = async (folder: string, rows: string | null) => {
    fs.rmSync(timeline, { recursive: true, force: true });
    fs.mkdirSync(path.join(timeline, folder), { recursive: true });
    fs.writeFileSync(path.join(timeline, folder, 'Our story.txt'), 'zebraquartz');
    if (rows !== null) list(rows);
    return outgoing((await readLibrary(root))!.entries).entries.map((e) => e.story);
  };
  const row = (start: string, folder = name) => `Sit,${start},2020-01-05,Marrow,${folder},Yes\r\n`;
  assert.deepEqual(await open(name, row('2020-01-01')), []);
  assert.deepEqual(await open(name.replace('01-01', '01-02'), row('2020-01-01')), []);
  assert.deepEqual(await open(name, row('some day')), []);
  assert.deepEqual(await open(name, row('2020-01-01', '')), []);
  assert.deepEqual(await open(name, null), []);
  // Another entry with the same dates, whose own folder is gone, doesn't pick up the private one.
  const other = 'Sit,2020-01-01,2020-01-05,Other,2020-01-01 to 2020-01-05 - England - Other,\r\n';
  assert.deepEqual(await open(name, row('2020-01-01') + other), ['']);
});
test('a video keeps its picture and sound, and loses any other track', () => {
  const box = (type: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const n = (...v: number[]) => {
    const b = Buffer.alloc(v.length * 4);
    v.forEach((x, i) => b.writeUInt32BE(x, i * 4));
    return b;
  };
  // Two pieces for each track, one after the other: PICT WHERE PICT WHERE.
  const data = Buffer.from('PICTWHEREPICTWHERE');
  const track = (kind: string, size: number, at: number[]) =>
    box(
      'trak',
      box(
        'mdia',
        box('hdlr', n(0, 0), Buffer.from(kind), Buffer.alloc(12)),
        box(
          'minf',
          box('stbl', box('stsz', n(0, 0, 2, size, size)), box('stsc', n(0, 1, 1, 1, 1)), box('stco', n(0, 2, ...at))),
        ),
      ),
    );
  const file = (at: number[]) =>
    Buffer.concat([box('mdat', data), box('moov', track('vide', 4, [8, 17]), track('meta', 5, at))]);
  const clean = stripVideo(file([12, 21]));
  assert.equal(clean.length, file([12, 21]).length);
  assert.equal(clean.toString('latin1').split('PICT').length, 3);
  assert.ok(!clean.includes('WHERE') && clean.includes('vide') && !clean.includes('hdlrmeta'));
  assert.throws(() => stripVideo(file([12, 99_999])), 'one that can’t be followed is refused');
});
