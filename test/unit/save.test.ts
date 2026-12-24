import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { parse, serialize } from '../../src/main/csv.ts';
import { takenAt } from '../../src/main/facts.ts';
import { readLibrary } from '../../src/main/library.ts';
import { writeSafely } from '../../src/main/safely.ts';
import {
  addPhotos,
  compareFiles,
  removeEntry,
  saveEntry,
  setSelected,
  setStatus,
  trashPhotos,
} from '../../src/main/save.ts';
import type { OwnedEntry, SaveResult } from '../../src/shared/types.ts';
import { tempDir } from '../tmp.ts';
import { CSV, F1, F2, makeFamily } from './family.ts';

const entriesOf = async (root: string) => (await readLibrary(root))!.entries;
const was = (e: OwnedEntry) => ({ folder: e.folder, row: e.row, storyHash: e.storyHash });
const saved = (r: SaveResult) => {
  assert.ok(!r.conflict, 'unexpected conflict');
  return r.folder;
};
const backups = (root: string) =>
  fs.existsSync(path.join(root, 'Backups')) ? fs.readdirSync(path.join(root, 'Backups')) : [];
const tmpFiles = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));

test('csv: reading and writing changes nothing, whatever the file looks like', () => {
  for (const s of [
    CSV,
    CSV.replace(/\r/g, ''),
    CSV.replace(/\r\n$/, ''),
    'a;b\n1;"x;y"\n\n',
    'a\tb\r1\t2\r',
    '',
    '\uFEFFa,b\r\n"un""quoted" ,  spaced \r\n',
  ])
    assert.equal(serialize(parse(s)), s);
});

test('saving with no edits leaves every file as it was', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  assert.equal(saved(await saveEntry(f.library, { was: was(e), fields: {} })), F1);
  assert.equal(f.csv(), CSV);
  assert.deepEqual(backups(f.root), []);
});

test('a new story keeps the old line endings and leaves the list alone', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  await saveEntry(f.library, { was: was(e), fields: {}, story: 'One\nTwo' });
  assert.equal(f.story(), '\uFEFFOne\r\nTwo\r\n');
  assert.equal(f.csv(), CSV);
  const [stamp] = backups(f.root);
  assert.match(fs.readFileSync(path.join(f.root, 'Backups', stamp, `${F1} - Our story.txt`), 'utf8'), /Pip dug a hole/);
  assert.equal(fs.readFileSync(path.join(f.root, 'Backups', stamp, 'timeline.csv'), 'utf8'), CSV);
});

test('changing one value changes only that row, and new columns go at the end', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  await saveEntry(f.library, { was: was(e), fields: { pets: 'Dog (Pip)', arrived: 'Train' } });
  const lines = f.csv().split('\r\n');
  const old = CSV.split('\r\n');
  assert.equal(lines[0], `${old[0]},Latitude,Longitude,Arrived by`);
  assert.equal(
    lines[1],
    `1,Sit,2030-02-01,2030-02-06,Little Marrow,England,Dog (Pip),Quillfeather,1,Yes,,${F1},52.31,-0.62,Train`,
  );
  assert.equal(lines[2], `${old[2]},,,`);
  assert.equal(lines[3], 'something odd,"left, by hand"');
  assert.equal((await entriesOf(f.root))[0].arrived, 'Train');
});

test('new dates or places rename the folder and keep what is in it', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  const folder = saved(
    await saveEntry(f.library, { was: was(e), fields: { end: '2030-02-08', place: 'Great Marrow' } }),
  );
  assert.equal(folder, '2030-02-01 to 2030-02-08 - England - Great Marrow');
  assert.ok(!fs.existsSync(f.dir));
  const [now] = await entriesOf(f.root);
  assert.equal(now.folder, folder);
  assert.equal(now.media.length, 1);
  assert.match(now.story, /Pip/);
});

test('a folder that already exists is never replaced', async (t) => {
  const f = makeFamily(t);
  fs.mkdirSync(path.join(f.timeline, '2030-02-01 to 2030-02-06 - England - Great Marrow'));
  const [e] = await entriesOf(f.root);
  await assert.rejects(saveEntry(f.library, { was: was(e), fields: { place: 'Great Marrow' } }), /already an entry/);
  assert.ok(fs.existsSync(f.dir));
  assert.equal(f.csv(), CSV);
});

test('changing only capital letters renames the folder', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  await saveEntry(f.library, { was: was(e), fields: { place: 'Little marrow' } });
  assert.ok(fs.readdirSync(f.timeline).includes(F1.replace('Marrow', 'marrow')));
});

test('if the list cannot be saved, the folder and story go back', { skip: process.platform === 'win32' }, async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  fs.mkdirSync(path.join(f.root, 'Backups'));
  fs.chmodSync(f.root, 0o555);
  try {
    await assert.rejects(
      saveEntry(f.library, { was: was(e), fields: { place: 'Great Marrow' }, story: 'New words' }),
      /Nothing was saved/,
    );
  } finally {
    fs.chmodSync(f.root, 0o755);
  }
  assert.ok(fs.existsSync(f.dir));
  assert.match(f.story(), /Pip dug a hole/);
  assert.equal(f.csv(), CSV);
  assert.deepEqual([...tmpFiles(f.root), ...tmpFiles(f.dir)], []);
});

test('a story edited elsewhere stops the save and offers both versions', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  fs.writeFileSync(path.join(f.dir, 'Our story.txt'), 'From TextEdit');
  const r = await saveEntry(f.library, { was: was(e), fields: { pets: 'Dog (Pip)' }, story: 'From the form' });
  assert.equal(r.conflict?.story?.text, 'From TextEdit');
  assert.equal(f.story(), 'From TextEdit');
  assert.equal(f.csv(), CSV);
  // Choosing "mine" sends the version that was just seen.
  saved(
    await saveEntry(f.library, {
      was: { ...was(e), storyHash: r.conflict!.story!.hash },
      fields: {},
      story: 'From the form',
    }),
  );
  assert.match(f.story(), /From the form/);
});

test('a row edited elsewhere stops the save; other rows do not', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  fs.writeFileSync(
    path.join(f.root, 'timeline.csv'),
    CSV.replace('Millbrook', 'Oakbrook').replace('1,Sit', '0,Sit,x\r\n1,Sit'),
  );
  saved(await saveEntry(f.library, { was: was(e), fields: { pets: 'Dog (Pip)' } }));
  assert.match(f.csv(), /Oakbrook/);
  const [again] = await entriesOf(f.root);
  fs.writeFileSync(path.join(f.root, 'timeline.csv'), f.csv().replace('Dog (Pip)', 'Dog (Moss)'));
  const before = f.csv();
  const r = await saveEntry(f.library, { was: was(again), fields: { pets: 'Dog (Tansy)' } });
  assert.equal(r.conflict?.details?.values.pets, 'Dog (Moss)');
  assert.equal(f.csv(), before);
});

test('a new entry gets a row in date order, a folder and a story', async (t) => {
  const f = makeFamily(t);
  const fields = {
    type: 'Sit',
    start: '2030-02-20',
    end: '2030-02-25',
    place: 'Sandy Bottom',
    country: 'Wales',
    pets: 'Cat (Fig), fish',
    arrived: 'Car',
    lat: '51.98765',
    lng: '-4.01234',
  };
  const folder = saved(await saveEntry(f.library, { was: null, fields, story: 'Fig hid.' }))!;
  assert.ok(fs.existsSync(path.join(f.timeline, folder, 'All images')));
  assert.match(f.story(folder), /Fig hid/);
  const list = await entriesOf(f.root);
  const e = list.find((x) => x.folder === folder)!;
  assert.deepEqual(
    [e.place, e.country, e.pets, e.arrived, e.at],
    ['Sandy Bottom', 'Wales', 'Cat (Fig), fish', 'Car', [51.99, -4.01]],
  );
  assert.match(f.csv().split('\r\n')[2], /^4,Sit,2030-02-20/);
});

test('time at home gets a folder only when it needs one', async (t) => {
  const f = makeFamily(t);
  const fields = { type: 'Home', start: '2030-06-01', end: '2030-06-05', place: 'Millbrook' };
  assert.equal(saved(await saveEntry(f.library, { was: null, fields })), null);
  const e = (await entriesOf(f.root)).at(-1)!;
  const folder = saved(await saveEntry(f.library, { was: was(e), fields: {}, story: 'Quiet weeks.' }));
  assert.equal(folder, '2030-06-01 to 2030-06-05 - At home - Millbrook');
  const now = (await entriesOf(f.root)).at(-1)!;
  assert.deepEqual([now.type, now.folder, now.story], ['Home', folder, 'Quiet weeks.']);
});

test('refuses names that would not work as folders on a Mac or on Windows', async (t) => {
  const f = makeFamily(t);
  const good = { type: 'Sit', start: '2030-06-01', end: '2030-06-05', place: 'Whitby', country: 'England' };
  for (const bad of [
    { place: 'a/b' },
    { place: 'a:b' },
    { place: 'who?' },
    { place: 'St.' },
    { place: '' },
    { country: '' },
    { end: '2030-05-01' },
    { start: '2030-02-30' },
    { place: 'x'.repeat(90) },
  ])
    await assert.rejects(saveEntry(f.library, { was: null, fields: { ...good, ...bad } }), JSON.stringify(bad));
  assert.equal(f.csv(), CSV);
});

test('a list re-saved by Excel with other dates and separators still works', async (t) => {
  const f = makeFamily(t);
  const excel = CSV.slice(1)
    .replace(/"[^"]*"/g, (q) => q)
    .replace(/(\d{4})-(\d\d)-(\d\d)(?=,)/g, '$3/$2/$1');
  fs.writeFileSync(path.join(f.root, 'timeline.csv'), excel);
  const list = await entriesOf(f.root);
  assert.deepEqual(
    list.map((e) => [e.start, e.folder]),
    [
      ['2030-02-01', F1],
      ['2030-03-01', F2],
      ['2030-04-01', null],
    ],
  );
  saved(await saveEntry(f.library, { was: was(list[2]), fields: { place: 'Oakbrook' } }));
  assert.match(f.csv(), /3,Home,01\/04\/2030,04\/05\/2030,Oakbrook/);
});

test('added photos are copied, dated and never replace one another', async (t) => {
  const f = makeFamily(t);
  const from = path.join(f.root, 'from');
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, 'a?.jpg'.replace('?', '')), 'one');
  fs.writeFileSync(path.join(from, 'notes.txt'), 'no');
  const files = [path.join(from, 'a.jpg'), path.join(from, 'a.jpg'), path.join(from, 'notes.txt')];
  const r = await addPhotos(f.library, F1, files);
  assert.deepEqual(r.added, ['a.jpg', 'a (2).jpg']);
  assert.deepEqual(
    r.failed.map((x) => x.name),
    ['notes.txt'],
  );
  assert.ok(fs.existsSync(files[0]));
});

test('reads the date taken, not the date changed', () => {
  const tiff = Buffer.alloc(120);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0132, 10);
  tiff.writeUInt32LE(60, 18);
  tiff.writeUInt16LE(0x8769, 22);
  tiff.writeUInt32LE(40, 30);
  tiff.writeUInt16LE(1, 40);
  tiff.writeUInt16LE(0x9003, 42);
  tiff.writeUInt32LE(90, 50);
  tiff.write('2031:09:09 09:09:09', 60, 'latin1');
  tiff.write('2030:02:03 10:11:12', 90, 'latin1');
  assert.equal(takenAt(Buffer.concat([Buffer.from('....Exif\0\0', 'latin1'), tiff]), 'a.jpg'), '2030-02-03 10.11.12');
  assert.equal(takenAt(Buffer.from('com.apple 2030-02-03T10:11:12+0100'), 'a.mov'), '2030-02-03 10.11.12');
  assert.equal(takenAt(Buffer.from('nothing'), 'a.jpg'), null);
});

test('removing a duplicate goes through the Trash and hands its selection to the keeper', async (t) => {
  const f = makeFamily(t);
  const all = path.join(f.dir, 'All images'),
    sel = path.join(f.dir, 'Selected images');
  fs.writeFileSync(path.join(all, 'copy.jpg'), 'a');
  fs.writeFileSync(path.join(sel, 'copy.jpg'), 'a');
  const { exact } = await compareFiles(f.library, F1);
  assert.deepEqual(
    exact.map((g) => g.sort()),
    [['2030-02-02 10.58.21 A.JPG', 'copy.jpg']],
  );
  const trashed: string[] = [];
  const trash = async (p: string) => {
    trashed.push(p);
    fs.renameSync(p, path.join(f.root, `trash-${trashed.length}`));
  };
  const r = await trashPhotos(f.library, F1, ['copy.jpg'], trash, '2030-02-02 10.58.21 A.JPG');
  assert.deepEqual(r, { done: ['copy.jpg'], failed: [] });
  assert.deepEqual(trashed, [path.join(all, 'copy.jpg'), path.join(sel, 'copy.jpg')]);
  assert.deepEqual(fs.readdirSync(sel), ['2030-02-02 10.58.21 A.JPG']);
});

/** A photo that is only in Photos, and a share of it that waits on iCloud until `release`. */
function slowShare(t: TestContext) {
  const f = makeFamily(t);
  const name = '2030-02-02 11.00.00 Photos only.jpg';
  fs.writeFileSync(
    path.join(f.dir, 'Photos library.json'),
    JSON.stringify({ format: 1, photos: { [name]: { cloud: 'c1' } } }),
  );
  const cached = path.join(tempDir(t, 'fetched-'), name);
  fs.writeFileSync(cached, 'big');
  let release!: () => void;
  const slow = new Promise<void>((r) => {
    release = r;
  });
  const sharing = setSelected(f.library, F1, name, true, async () => {
    await slow;
    return cached;
  });
  return { f, name, sharing, release, sel: path.join(f.dir, 'Selected images') };
}
/** What `p` comes to, as long as it doesn't wait for the share. */
const soon = <T>(p: Promise<T>) =>
  Promise.race([
    p,
    new Promise<never>((_, no) => setTimeout(() => no(new Error('it waited for the share')), 1000).unref()),
  ]);

test('a removal made while a share is fetching goes first, and the photo doesn’t come back as shared', async (t) => {
  const { f, name, sharing, release, sel } = slowShare(t);
  const trashed: string[] = [];
  const r = await soon(
    trashPhotos(f.library, F1, [name], async (p) => {
      trashed.push(p);
      fs.rmSync(p);
    }),
  );
  assert.deepEqual(r, { done: [name], failed: [] });
  assert.deepEqual(trashed, []);
  release();
  await assert.rejects(sharing, /taken out of this entry/);
  assert.deepEqual(fs.existsSync(sel) ? fs.readdirSync(sel) : [], []);
  assert.ok(!(await entriesOf(f.root))[0].media.some((m) => m.name === name));
});

test('a status change made while a share is fetching doesn’t wait for it', async (t) => {
  const { f, name, sharing, release, sel } = slowShare(t);
  const [e] = await entriesOf(f.root);
  await soon(setStatus(f.library, was(e), 'done', '2030-02-24'));
  assert.equal((await entriesOf(f.root))[0].status, 'done');
  release();
  await sharing;
  assert.deepEqual(fs.readdirSync(sel), [name]);
});

test('keepShared leaves a photo that is shared', async (t) => {
  const f = makeFamily(t);
  const A = '2030-02-02 10.58.21 A.JPG';
  const all = path.join(f.dir, 'All images'),
    sel = path.join(f.dir, 'Selected images');
  fs.writeFileSync(path.join(all, 'b.jpg'), 'b');
  await setSelected(f.library, F1, A, true);
  const trashed: string[] = [];
  const trash = async (p: string) => {
    trashed.push(p);
    fs.renameSync(p, path.join(f.root, `trash-${trashed.length}`));
  };
  const r = await trashPhotos(f.library, F1, [A, 'b.jpg'], trash, undefined, true);
  assert.deepEqual(r, { done: ['b.jpg'], failed: [{ name: A, why: 'It is shared now, so it was left.' }] });
  assert.deepEqual(trashed, [path.join(all, 'b.jpg')]);
  assert.ok(fs.existsSync(path.join(all, A)));
  assert.ok(fs.existsSync(path.join(sel, A)));
});

test('two writes of one file at the same moment both finish', async (t) => {
  const { root } = makeFamily(t);
  const file = path.join(root, 'x.txt');
  await Promise.all(Array.from({ length: 20 }, () => writeSafely(file, 'same')));
  assert.equal(fs.readFileSync(file, 'utf8'), 'same');
  assert.deepEqual(
    fs.readdirSync(root).filter((n) => n.endsWith('.tmp')),
    [],
  );
});

test('deleting an entry takes out its line, keeps a backup and moves the folder', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  const gone: string[] = [];
  await removeEntry(f.library, was(e), async (p) => {
    gone.push(path.basename(p));
    fs.rmSync(p, { recursive: true });
  });
  assert.deepEqual(gone, [F1]);
  assert.equal(
    f.csv(),
    CSV.split('\r\n')
      .filter((l) => !l.includes('Little Marrow'))
      .join('\r\n'),
  );
  const [stamp] = backups(f.root);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'Backups', stamp)).sort(), [
    `${F1} - Our story.txt`,
    'timeline.csv',
  ]);
});

test('if the Trash refuses the folder, or the line has changed, nothing is deleted', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  await assert.rejects(
    removeEntry(f.library, was(e), async () => {
      throw new Error('No room.');
    }),
    /Nothing was deleted.*No room/,
  );
  assert.equal(f.csv(), CSV);
  assert.ok(fs.existsSync(f.dir));
  fs.writeFileSync(path.join(f.root, 'timeline.csv'), CSV.replace('Quillfeather', 'Quill'));
  await assert.rejects(
    removeEntry(f.library, was(e), async () => assert.fail('not reached')),
    /nothing was deleted/,
  );
  assert.ok(fs.existsSync(f.dir));
});

test('an entry can be kept just for us, in a column of its own', async (t) => {
  const f = makeFamily(t);
  const [e, trip] = await entriesOf(f.root);
  assert.deepEqual([e.ours, trip.ours], [false, false]);
  await saveEntry(f.library, { was: was(e), fields: { ours: 'Yes' } });
  // The point of this place was only in places.json, so it moves into the list as well.
  assert.match(f.csv().split('\r\n')[0], /,Folder,Latitude,Longitude,Arrived by,Just for us$/);
  assert.equal((await entriesOf(f.root))[0].ours, true);
  // However someone typed it by hand: only a clear no shares it.
  for (const [typed, ours] of [
    ['yes', true],
    ['x', true],
    ['private', true],
    ['No', false],
    ['0', false],
  ] as const) {
    fs.writeFileSync(path.join(f.root, 'timeline.csv'), f.csv().replace(/(52\.31,-0\.62,,)[^\r]*/, `$1${typed}`));
    assert.equal((await entriesOf(f.root))[0].ours, ours, typed);
  }
  const [now] = await entriesOf(f.root);
  await saveEntry(f.library, { was: was(now), fields: { ours: '' } });
  assert.equal((await entriesOf(f.root))[0].ours, false);
});

test('a status goes in its own column and comes back', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  assert.deepEqual([e.status, e.statusOn], ['pending', '']);
  await setStatus(f.library, was(e), 'done', '2030-02-24');
  const [now] = await entriesOf(f.root);
  assert.deepEqual([now.status, now.statusOn], ['done', '2030-02-24']);
  const lines = f.csv().split('\r\n');
  const old = CSV.split('\r\n');
  assert.equal(lines[0], `${old[0]},Status`);
  assert.equal(lines[1], `${old[1]},Done 2030-02-24`);
  assert.deepEqual(lines.slice(2), old.slice(2), 'no other line changes');
  assert.equal(backups(f.root).length, 1);
  assert.equal(fs.readFileSync(path.join(f.root, 'Backups', backups(f.root)[0], 'timeline.csv'), 'utf8'), CSV);
  await setStatus(f.library, was(now), 'pending', '');
  assert.equal((await entriesOf(f.root))[0].status, 'pending');
});

test('two sits in a row from one read', async (t) => {
  const f = makeFamily(t);
  const [one, two] = await entriesOf(f.root);
  await setStatus(f.library, was(one), 'done', '2030-02-24');
  await setStatus(f.library, was(two), 'skipped', '2030-03-02');
  const [a, b] = await entriesOf(f.root);
  assert.deepEqual([a.status, b.status, b.statusOn], ['done', 'skipped', '2030-03-02']);
});

test('a status change then an edit save: no clash', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  const key = await setStatus(f.library, was(e), 'done', '2030-02-24');
  const result = await saveEntry(f.library, { was: { ...was(e), row: key }, fields: { place: 'Great Marrow' } });
  assert.ok(!result.conflict);
  assert.ok(f.csv().includes('Great Marrow'));
  assert.equal((await entriesOf(f.root)).find((x) => x.place === 'Great Marrow')!.status, 'done');

  const g = makeFamily(t);
  const [old] = await entriesOf(g.root);
  await setStatus(g.library, was(old), 'done', '2030-02-24');
  const clash = await saveEntry(g.library, { was: was(old), fields: { place: 'Great Marrow' } });
  assert.ok(clash.conflict, 'the old key is stale now');
});

test('a folder without a row can’t be given a status', async (t) => {
  const f = makeFamily(t);
  await assert.rejects(
    setStatus(f.library, { folder: F1, row: null }, 'done', '2030-02-24'),
    /changed somewhere else, so its status wasn’t saved/,
  );
  await assert.rejects(
    setStatus(f.library, { folder: F1, row: { i: 1, raw: 'not the line' } }, 'done', '2030-02-24'),
    /changed somewhere else, so its status wasn’t saved/,
  );
  assert.equal(f.csv(), CSV);
  assert.deepEqual(backups(f.root), []);
});

test('a change made elsewhere during the save isn’t overwritten', async (t) => {
  const f = makeFamily(t);
  const [e] = await entriesOf(f.root);
  const file = path.join(f.root, 'timeline.csv');
  const elsewhere = CSV.replace('Millbrook', 'Millbrook Hall');
  // Someone else's change lands just after the list is read, before the status is written.
  const read = fsp.readFile;
  let first = true;
  t.mock.method(fsp, 'readFile', async (...args: Parameters<typeof read>) => {
    const data = await read(...args);
    if (first && args[0] === file) {
      first = false;
      fs.writeFileSync(file, elsewhere);
    }
    return data;
  });
  await assert.rejects(
    setStatus(f.library, was(e), 'done', '2030-02-24'),
    /timeline\.csv was changed somewhere else while saving, so the status wasn’t saved\. Please try again\./,
  );
  t.mock.restoreAll();
  assert.equal(f.csv(), elsewhere);
});

test('backups: one per ten minutes', async (t) => {
  const f = makeFamily(t);
  const [one, two] = await entriesOf(f.root);
  const k1 = await setStatus(f.library, was(one), 'done', '2030-02-24');
  await setStatus(f.library, was(two), 'done', '2030-03-02');
  await setStatus(f.library, { ...was(one), row: k1 }, 'skipped', '2030-02-25');
  assert.equal(backups(f.root).length, 1);
});

test('a cell typed past the last column stays where it is', async (t) => {
  const f = makeFamily(t);
  const stray = '3,Home,2030-04-01,2030-05-04,Millbrook,,,,,No,,,Done by Ann';
  fs.writeFileSync(
    path.join(f.root, 'timeline.csv'),
    CSV.replace('3,Home,2030-04-01,2030-05-04,Millbrook,,,,,No,,', stray),
  );
  const [one, , home] = (await entriesOf(f.root)).filter((e) => e.row);
  assert.equal(home.status, 'pending', 'text past the columns is not a status');
  await setStatus(f.library, was(one), 'done', '2030-02-24');
  let [a, , h] = (await entriesOf(f.root)).filter((e) => e.row);
  assert.deepEqual([a.status, h.status], ['done', 'pending']);
  assert.ok(f.csv().includes(`${stray}\r\n`), 'the other line is as it was');
  await setStatus(f.library, was(h), 'skipped', '2030-05-05');
  [a, , h] = (await entriesOf(f.root)).filter((e) => e.row);
  assert.deepEqual([a.status, h.status, h.statusOn], ['done', 'skipped', '2030-05-05']);
  assert.ok(f.csv().includes('Done by Ann'), 'the typed text is kept');
});

test('setting pending where there is no status cell changes nothing', async (t) => {
  const f = makeFamily(t);
  const [one, two] = await entriesOf(f.root);
  await setStatus(f.library, was(one), 'done', '2030-02-24');
  const text = f.csv();
  const count = backups(f.root).length;
  const key = await setStatus(f.library, was(two), 'pending', '');
  assert.deepEqual(key, two.row);
  assert.equal(f.csv(), text);
  assert.equal(backups(f.root).length, count);
});

test('a status that makes no sense is refused', async (t) => {
  const f = makeFamily(t);
  const [one] = await entriesOf(f.root);
  await assert.rejects(setStatus(f.library, was(one), 'finished' as 'done', ''), /isn’t a status/);
  await assert.rejects(setStatus(f.library, was(one), 'done', 'yesterday'), /isn’t a day/);
  assert.equal(f.csv(), CSV);
});
