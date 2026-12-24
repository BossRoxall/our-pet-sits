import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { changePhotos, changeTag, forgetKept, samePets, splitPet } from '../../src/main/change-details.ts';
import { readLibrary } from '../../src/main/library.ts';
import { saveEntry, trashPhotos } from '../../src/main/save.ts';
import { cleanTag, tagKey } from '../../src/shared/details.ts';
import type { DetailsResult, OwnedEntry } from '../../src/shared/types.ts';
import { kindOf, lookAlikes, petList, petsIn } from '../../src/shared/who.ts';
import { F1, makeFamily } from './family.ts';

const F3 = '2031-02-01 to 2031-02-06 - England - Little Marrow';
const F4 = '2031-05-01 to 2031-05-06 - Wales - Penfold';
const A = '2030-02-02 10.58.21 A.JPG';
const DETAILS = 'Photo details.json';
/** The invented family, with a second visit to Little Marrow and a third sit with another Pip. */
function family(t: TestContext) {
  forgetKept();
  const f = makeFamily(t);
  for (const [folder, pets] of [
    [F3, '"Dogs (Pip and Moss, dachshunds), cats"'],
    [F4, 'Dog (Pip)'],
  ]) {
    fs.mkdirSync(path.join(f.timeline, folder, 'All images'), { recursive: true });
    fs.writeFileSync(path.join(f.timeline, folder, 'All images', 'b.jpg'), `picture ${folder}`);
    const [, start, end, country, place] = /^(\S+) to (\S+) - (.+) - (.+)$/.exec(folder)!;
    fs.appendFileSync(
      path.join(f.root, 'timeline.csv'),
      `9,Sit,${start},${end},${place},${country},${pets},,,,,${folder}\r\n`,
    );
  }
  const file = (folder = F1) => path.join(f.timeline, folder, DETAILS);
  return {
    ...f,
    file,
    json: (folder = F1) => JSON.parse(fs.readFileSync(file(folder), 'utf8')),
    pets: () => JSON.parse(fs.readFileSync(path.join(f.root, 'Pets.json'), 'utf8')).pets,
    all: async () => (await readLibrary(f.root))!,
    async entry(folder = F1) {
      return (await readLibrary(f.root))!.entries.find((e) => e.folder === folder)!;
    },
    async list() {
      const r = (await readLibrary(f.root))!;
      return petList(r.entries, r.pets);
    },
    backups: () =>
      fs.existsSync(path.join(f.root, 'Backups')) ? fs.readdirSync(path.join(f.root, 'Backups')).sort() : [],
  };
}
const good = (r: DetailsResult) => {
  assert.ok(!r.conflict, 'no conflict');
  return r;
};

test('reading never makes a file', async (t) => {
  const f = family(t);
  const before = f.csv();
  const { entries, pets } = await f.all();
  petList(entries, pets);
  assert.ok(!fs.existsSync(f.file()) && !fs.existsSync(path.join(f.root, 'Pets.json')));
  assert.deepEqual([f.csv(), f.backups()], [before, []]);
});

test('captions and tags are written once saved, and an earlier version is kept', async (t) => {
  const f = family(t);
  const r = good(
    await changePhotos(f.library, F1, [A], { caption: '  Pip,  digging ', addTags: ['Front  garden', '#mud'] }),
  );
  assert.deepEqual(r.photos[A], { caption: 'Pip, digging', tags: ['Front garden', 'mud'] });
  assert.deepEqual(f.backups(), [], 'there was nothing to keep yet');
  assert.ok(!fs.existsSync(path.join(f.root, 'Pets.json')), 'and no pets to list');
  const m = (await f.entry()).media[0];
  assert.deepEqual([m.caption, m.tags], ['Pip, digging', ['Front garden', 'mud']]);

  await changePhotos(f.library, F1, [A], { addTags: ['front-garden', 'bone'], removeTags: ['MUD'] });
  assert.deepEqual((await f.entry()).media[0].tags, ['Front garden', 'bone'], 'one tag, however it is typed');
  assert.equal(f.backups().length, 1);
  await changePhotos(f.library, F1, [A], { caption: '' });
  assert.equal(f.backups().length, 1, 'many small changes share a backup');
  const kept = path.join(f.root, 'Backups', f.backups()[0], `${F1} - ${DETAILS}`);
  assert.equal(JSON.parse(fs.readFileSync(kept, 'utf8')).photos[A].caption, 'Pip, digging');
  assert.equal((await f.entry()).media[0].caption, undefined);
  assert.deepEqual(
    fs.readdirSync(f.dir).filter((n) => n.endsWith('.tmp')),
    [],
  );
});

test('what a newer version wrote is not lost', async (t) => {
  const f = family(t);
  await changePhotos(f.library, F1, [A], { caption: 'One' });
  const data = f.json();
  data.mood = { sunny: true };
  data.photos[A].stars = 5;
  data.photos['gone.jpg'] = { caption: 'Not here now', stars: 1 };
  fs.writeFileSync(f.file(), JSON.stringify(data));
  await changePhotos(f.library, F1, [A], { addTags: ['mud'], caption: '' });
  await changePhotos(f.library, F1, [A], { removeTags: ['mud'] });
  const now = f.json();
  assert.deepEqual(
    [now.mood, now.photos[A].stars, now.photos['gone.jpg']],
    [{ sunny: true }, 5, data.photos['gone.jpg']],
  );

  await changePhotos(f.library, F1, [A], { addPets: [(await f.entry()).who[0].id] });
  const pets = path.join(f.root, 'Pets.json');
  const list = JSON.parse(fs.readFileSync(pets, 'utf8'));
  list.pets[0].birthday = '2020-01-01';
  list.pets.push('from the future');
  list.vet = 'x';
  fs.writeFileSync(pets, JSON.stringify(list));
  await changePhotos(f.library, F1, [A], { addPets: [(await f.entry()).who[1].id] });
  const after = JSON.parse(fs.readFileSync(pets, 'utf8'));
  assert.equal(after.vet, 'x');
  assert.equal(after.pets.find((p: { name: string }) => p.name === 'Pip').birthday, '2020-01-01');
  assert.ok(after.pets.includes('from the future'));
});

test('a caption changed somewhere else is shown rather than written over', async (t) => {
  const f = family(t);
  await changePhotos(f.library, F1, [A], { caption: 'Theirs' });
  const r = await changePhotos(f.library, F1, [A], { caption: 'Mine', captionWas: '' });
  assert.deepEqual(r.conflict, { name: A, caption: 'Theirs' });
  assert.equal((await f.entry()).media[0].caption, 'Theirs');
  good(await changePhotos(f.library, F1, [A], { caption: 'Mine', captionWas: 'Theirs' }));
  assert.equal((await f.entry()).media[0].caption, 'Mine');
});

test('a file that can’t be read is reported, left alone and never replaced', async (t) => {
  const f = family(t);
  fs.writeFileSync(f.file(), '{ "photos": { oops');
  const { entries, problems } = await f.all();
  assert.equal(entries.length, 5);
  assert.match(problems.join(), /Photo details\.json.*can’t be read/);
  await assert.rejects(changePhotos(f.library, F1, [A], { caption: 'x' }), /left as it is/);
  assert.equal(fs.readFileSync(f.file(), 'utf8'), '{ "photos": { oops');
});

test('details follow a photo that is renamed, selected, or whose folder is renamed', async (t) => {
  const f = family(t);
  await changePhotos(f.library, F1, [A], { caption: 'Pip', addTags: ['mud'] });
  const all = path.join(f.dir, 'All images');
  fs.writeFileSync(path.join(all, 'other.jpg'), 'b'); // the same size, but another picture
  fs.renameSync(path.join(all, A), path.join(all, 'Best.jpg'));
  const now = await f.entry();
  const find = (e: typeof now, n: string) => e.media.find((m) => m.name === n)!;
  assert.equal(find(now, 'Best.jpg').caption, 'Pip');
  assert.equal(find(now, 'other.jpg').caption, undefined);
  await changePhotos(f.library, F1, ['Best.jpg'], { addTags: ['sun'] });
  assert.deepEqual(Object.keys(f.json().photos), ['Best.jpg'], 'the record takes the new name');
  assert.deepEqual(find(await f.entry(), 'Best.jpg').tags, ['mud', 'sun']);

  fs.renameSync(path.join(all, 'Best.jpg'), path.join(f.dir, 'Selected images', 'Best.jpg'));
  assert.equal(find(await f.entry(), 'Best.jpg').caption, 'Pip', 'moved to Selected by hand');

  const e = await f.entry();
  const r = await saveEntry(f.library, {
    was: { folder: e.folder, row: e.row, storyHash: e.storyHash },
    fields: { place: 'Great Marrow' },
  });
  assert.ok(!r.conflict);
  assert.equal(find(await f.entry(r.folder!), 'Best.jpg').caption, 'Pip');
});

test('when one of two copies goes, the one that stays has both their details', async (t) => {
  const f = family(t);
  const all = path.join(f.dir, 'All images');
  fs.copyFileSync(path.join(all, A), path.join(all, 'copy.jpg'));
  const [pip, moss] = (await f.entry()).who;
  await changePhotos(f.library, F1, [A], { caption: 'By the gate', addTags: ['mud'], addPets: [pip.id] });
  await changePhotos(f.library, F1, ['copy.jpg'], {
    caption: 'Moss too',
    addTags: ['Mud', 'gate'],
    addPets: [moss.id],
    addCard: [moss.id],
  });
  const bin = path.join(f.root, 'bin.jpg');
  await trashPhotos(f.library, F1, ['copy.jpg'], async (p) => fs.renameSync(p, bin), A);
  let e = await f.entry();
  assert.equal(e.media.length, 1);
  const [m] = e.media;
  assert.deepEqual([m.caption, m.tags], ['By the gate / Moss too', ['mud', 'gate']]);
  assert.deepEqual([m.pets, m.cardFor], [e.who.map((w) => w.id), [e.who[1].id]]);
  // Taken back out of the Trash, the copy still has its own.
  fs.renameSync(bin, path.join(all, 'copy.jpg'));
  e = await f.entry();
  assert.equal(e.media.find((x) => x.name === 'copy.jpg')!.caption, 'Moss too');
});

test('a tag is renamed, joined or removed everywhere at once', async (t) => {
  const f = family(t);
  await changePhotos(f.library, F1, [A], { addTags: ['Garden', 'mud'] });
  await changePhotos(f.library, F3, ['b.jpg'], { addTags: ['yard'] });
  await changePhotos(f.library, F4, ['b.jpg'], { addTags: ['yard', 'garden'] });
  const tags = async () => (await f.all()).entries.flatMap((e) => e.media.map((m) => m.tags)).filter(Boolean);
  assert.equal(await changeTag(f.library, 'Yard', 'garden'), 2);
  assert.deepEqual(await tags(), [['Garden', 'mud'], ['Garden'], ['Garden']]);
  assert.equal(await changeTag(f.library, 'garden', 'GARDEN'), 3);
  assert.equal(await changeTag(f.library, 'mud', null), 1);
  assert.deepEqual(await tags(), [['GARDEN'], ['GARDEN'], ['GARDEN']]);
  await assert.rejects(changeTag(f.library, 'garden', ' '), /Type a name/);
  assert.equal(tagKey(' Front_Garden '), tagKey('front  garden'));
  assert.equal(cleanTag('# big  tree '), 'big tree');
});

test('every pet starts apart; the app suggests, and only a person joins them', async (t) => {
  const f = family(t);
  let list = await f.list();
  assert.deepEqual(list.map((p) => p.title).sort(), ['Cats in Little Marrow', 'Moss', 'Moss', 'Pip', 'Pip', 'Pip']);
  let r = await f.all();
  let alike = lookAlikes(petList(r.entries, r.pets), r.pets);
  assert.deepEqual(
    alike.map((g) => g.map((p) => `${p.name} ${p.stays[0].place}`)),
    [
      ['Pip Little Marrow', 'Pip Little Marrow'],
      ['Moss Little Marrow', 'Moss Little Marrow'],
    ],
    'Pip in Penfold isn’t suggested',
  );

  await samePets(
    f.library,
    alike[0].map((p) => p.id),
    true,
  );
  await samePets(
    f.library,
    alike[1].map((p) => p.id),
    false,
  );
  r = await f.all();
  list = petList(r.entries, r.pets);
  alike = lookAlikes(list, r.pets);
  assert.deepEqual(alike, [], 'neither is asked about again');
  const pip = list.find((p) => p.name === 'Pip' && p.stays.length === 2)!;
  assert.deepEqual(
    pip.stays.map((e) => e.start),
    ['2030-02-01', '2031-02-01'],
  );
  assert.equal(list.filter((p) => p.name === 'Moss').length, 2);
  assert.match(pip.id, /^pet-[0-9a-f]{8}$/);

  // Photos from both sits belong to the one pet, and go their own ways if it was two after all.
  await changePhotos(f.library, F1, [A], { addPets: [pip.id], addCard: [pip.id] });
  await changePhotos(f.library, F3, ['b.jpg'], { addPets: [pip.id] });
  const again = (await f.list()).find((p) => p.id === pip.id)!;
  assert.equal(again.photos.length, 2);
  assert.equal(again.card!.m.name, A);
  await splitPet(f.library, pip.id, F3);
  const two = (await f.list()).filter((p) => p.name === 'Pip' && p.stays[0].place === 'Little Marrow');
  assert.deepEqual(
    two.map((p) => [p.stays.length, p.photos.length, (p.photos[0].e as OwnedEntry).folder]),
    [
      [1, 1, F1],
      [1, 1, F3],
    ] as never,
  );
  r = await f.all();
  assert.deepEqual(lookAlikes(petList(r.entries, r.pets), r.pets), []);
});

test('splitting the sit the record came from keeps the others together', async (t) => {
  const f = family(t);
  const pips = (await f.list()).filter((p) => p.name === 'Pip').map((p) => p.id);
  await samePets(f.library, pips, true);
  const one = (await f.list()).find((p) => p.name === 'Pip')!;
  assert.equal(one.stays.length, 3);
  await splitPet(f.library, one.id, F1);
  assert.deepEqual(
    (await f.list())
      .filter((p) => p.name === 'Pip')
      .map((p) => p.stays.length)
      .sort(),
    [1, 2],
  );
});

test('a pet keeps its photos when its name is put right in the list', async (t) => {
  const f = family(t);
  await changePhotos(f.library, F4, ['b.jpg'], { addPets: [(await f.entry(F4)).who[0].id] });
  const { id } = (await f.entry(F4)).who[0];
  const e = await f.entry(F4);
  await saveEntry(f.library, {
    was: { folder: F4, row: e.row, storyHash: null },
    fields: { pets: 'Dog (Pippa, whippet)' },
  });
  const now = (await f.list()).find((p) => p.id === id)!;
  assert.deepEqual([now.name, now.breed, now.photos.length], ['Pippa', 'whippet', 1]);
  assert.equal(f.json(F4).pets[0].name, 'Pippa');
});

test('choosing a card photo lets go of the one before, wherever it was', async (t) => {
  const f = family(t);
  const list = (await f.list()).filter((p) => p.name === 'Pip');
  await samePets(
    f.library,
    list.map((p) => p.id),
    true,
  );
  const { id } = (await f.list()).find((p) => p.name === 'Pip')!;
  await changePhotos(f.library, F1, [A], { addCard: [id] });
  await changePhotos(f.library, F4, ['b.jpg'], { addCard: [id] });
  assert.equal((await f.entry()).media[0].cardFor, undefined);
  assert.equal(((await f.list()).find((p) => p.id === id)!.card!.e as OwnedEntry).folder, F4);
});

test('pets without names, and wording that can’t be split, still make sense', () => {
  const short = (raw: string) => petsIn(raw).map((p) => [p.name, kindOf(p)].filter(Boolean).join(': '));
  assert.deepEqual(short('Dogs (Tansy, poodle, and one other)'), ['Tansy: Dog, poodle', 'Dog']);
  assert.deepEqual(short('Dogs (probably Moss and Fig, beagles)'), ['Moss: Dog, beagle', 'Fig: Dog, beagle']);
  assert.deepEqual(short('Dogs (names not given)'), ['Dogs']);
  assert.deepEqual(short('Dogs (4 black poodles)'), ['4 dogs, black poodles']);
  assert.deepEqual(short('Dog (Pebble, collie), second visit'), ['Pebble: Dog, collie']);
  assert.deepEqual(short('Dog (Pip), cat (Juniper), 3 miniature donkeys, chickens'), [
    'Pip: Dog',
    'Juniper: Cat',
    '3 miniature donkeys',
    'Chickens',
  ]);
  assert.deepEqual(short('House only'), []);
  assert.deepEqual(short(''), []);
});

test('joining pets whose sit has no folder yet says what to do', async (t) => {
  const f = makeFamily(t);
  fs.appendFileSync(
    path.join(f.root, 'timeline.csv'),
    '9,Sit,2031-02-01,2031-02-06,Little Marrow,England,Dog (Pip),,3,No,,\r\n',
  );
  const { entries } = (await readLibrary(f.root))!;
  const ids = entries.flatMap((e) => e.who.filter((w) => w.name === 'Pip').map((w) => w.id));
  assert.equal(ids.length, 2);
  await assert.rejects(samePets(f.library, ids, true), /Press Edit on Little Marrow and save it once/);
  assert.ok(!fs.existsSync(path.join(f.root, 'Pets.json')), 'and writes nothing');
});
