// Captions, tags and pets: the store gives what the folder gives for the same changes. The folder's own tests, of
// its files and backups, are in details.test.ts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Backend } from '../../src/main/data/backend.ts';
import { cleanTag, tagKey } from '../../src/shared/details.ts';
import type { DetailsResult, OwnedEntry } from '../../src/shared/types.ts';
import { lookAlikes, petList } from '../../src/shared/who.ts';
import { tempDir } from '../tmp.ts';
import { both, type Family } from './backends.ts';
import { F1 } from './family.ts';

const F3 = '2031-02-01 to 2031-02-06 - England - Little Marrow';
const F4 = '2031-05-01 to 2031-05-06 - Wales - Penfold';
const A = '2030-02-02 10.58.21 A.JPG';

/** The invented family, with a second visit to Little Marrow and a third sit with another Pip. */
function more(f: Family) {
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
}
const all = async (b: Backend) => (await b.load())!;
const entry = async (b: Backend, folder = F1) => (await all(b)).entries.find((e) => e.folder === folder)!;
const list = async (b: Backend) => {
  const r = await all(b);
  return petList(r.entries, r.pets);
};
const good = (r: DetailsResult) => {
  assert.ok(!r.conflict, 'no conflict');
  return r;
};

both('captions and tags are written once saved', async (_t, b) => {
  const r = good(await b.changePhotos(F1, [A], { caption: '  Pip,  digging ', addTags: ['Front  garden', '#mud'] }));
  assert.deepEqual(r.photos[A], { caption: 'Pip, digging', tags: ['Front garden', 'mud'] });
  assert.deepEqual([r.ids, r.pets], [{}, []], 'and no pets to list');
  const m = (await entry(b)).media[0];
  assert.deepEqual([m.caption, m.tags], ['Pip, digging', ['Front garden', 'mud']]);

  await b.changePhotos(F1, [A], { addTags: ['front-garden', 'bone'], removeTags: ['MUD'] });
  assert.deepEqual((await entry(b)).media[0].tags, ['Front garden', 'bone'], 'one tag, however it is typed');
  const gone = good(await b.changePhotos(F1, [A], { caption: '' }));
  assert.deepEqual(gone.photos[A], { tags: ['Front garden', 'bone'] });
  assert.equal((await entry(b)).media[0].caption, undefined);
  await assert.rejects(b.changePhotos(F1, ['not here.jpg'], { caption: 'x' }), /isn’t in the folder any more/);
});

both('a caption changed somewhere else is shown rather than written over', async (_t, b) => {
  await b.changePhotos(F1, [A], { caption: 'Theirs' });
  const r = await b.changePhotos(F1, [A], { caption: 'Mine', captionWas: '' });
  assert.deepEqual(r.conflict, { name: A, caption: 'Theirs' });
  assert.equal((await entry(b)).media[0].caption, 'Theirs');
  good(await b.changePhotos(F1, [A], { caption: 'Mine', captionWas: 'Theirs' }));
  assert.equal((await entry(b)).media[0].caption, 'Mine');
});

both(
  'when one of two copies goes, the one that stays has both their details',
  async (t, b) => {
    const [pip, moss] = (await entry(b)).who;
    const r = good(await b.changePhotos(F1, [A], { caption: 'By the gate', addTags: ['mud'], addPets: [pip.id] }));
    assert.match(r.ids[pip.id], /^pet-[0-9a-f]{8}$/);
    assert.deepEqual(r.photos[A].pets, [r.ids[pip.id]]);
    assert.deepEqual(
      r.pets.map((p) => [p.id, p.type, p.name]),
      [[r.ids[pip.id], 'Dog', 'Pip']],
    );
    await b.changePhotos(F1, ['copy.jpg'], {
      caption: 'Moss too',
      addTags: ['Mud', 'gate'],
      addPets: [moss.id],
      addCard: [moss.id],
    });
    const bin = tempDir(t, 'pets-bin-');
    await b.trashPhotos(F1, ['copy.jpg'], async (p) => fsp.rename(p, path.join(bin, path.basename(p))), A);
    const e = await entry(b);
    assert.equal(e.media.length, 1);
    const [m] = e.media;
    assert.deepEqual([m.caption, m.tags], ['By the gate / Moss too', ['mud', 'gate']]);
    assert.deepEqual([m.pets, m.cardFor], [e.who.map((w) => w.id), [e.who[1].id]]);
  },
  {
    family: (f) => {
      const dir = path.join(f.dir, 'All images');
      fs.copyFileSync(path.join(dir, A), path.join(dir, 'copy.jpg'));
    },
  },
);

both(
  'a tag is renamed, joined or removed everywhere at once',
  async (_t, b) => {
    await b.changePhotos(F1, [A], { addTags: ['Garden', 'mud'] });
    await b.changePhotos(F3, ['b.jpg'], { addTags: ['yard'] });
    await b.changePhotos(F4, ['b.jpg'], { addTags: ['yard', 'garden'] });
    const tags = async () => (await all(b)).entries.flatMap((e) => e.media.map((m) => m.tags)).filter(Boolean);
    assert.equal(await b.changeTag('Yard', 'garden'), 2);
    assert.deepEqual(await tags(), [['Garden', 'mud'], ['Garden'], ['Garden']]);
    assert.equal(await b.changeTag('garden', 'GARDEN'), 3);
    assert.equal(await b.changeTag('mud', null), 1);
    assert.deepEqual(await tags(), [['GARDEN'], ['GARDEN'], ['GARDEN']]);
    await assert.rejects(b.changeTag('garden', ' '), /Type a name/);
    assert.equal(tagKey(' Front_Garden '), tagKey('front  garden'));
    assert.equal(cleanTag('# big  tree '), 'big tree');
  },
  { family: more },
);

both(
  'every pet starts apart; the app suggests, and only a person joins them',
  async (_t, b) => {
    let pets = await list(b);
    assert.deepEqual(pets.map((p) => p.title).sort(), ['Cats in Little Marrow', 'Moss', 'Moss', 'Pip', 'Pip', 'Pip']);
    let r = await all(b);
    let alike = lookAlikes(petList(r.entries, r.pets), r.pets);
    assert.deepEqual(
      alike.map((g) => g.map((p) => `${p.name} ${p.stays[0].place}`)),
      [
        ['Pip Little Marrow', 'Pip Little Marrow'],
        ['Moss Little Marrow', 'Moss Little Marrow'],
      ],
      'Pip in Penfold isn’t suggested',
    );

    await b.samePets(
      alike[0].map((p) => p.id),
      true,
    );
    await b.samePets(
      alike[1].map((p) => p.id),
      false,
    );
    r = await all(b);
    pets = petList(r.entries, r.pets);
    alike = lookAlikes(pets, r.pets);
    assert.deepEqual(alike, [], 'neither is asked about again');
    const pip = pets.find((p) => p.name === 'Pip' && p.stays.length === 2)!;
    assert.deepEqual(
      pip.stays.map((e) => e.start),
      ['2030-02-01', '2031-02-01'],
    );
    assert.equal(pets.filter((p) => p.name === 'Moss').length, 2);
    assert.match(pip.id, /^pet-[0-9a-f]{8}$/);

    // Photos from both sits belong to the one pet, and go their own ways if it was two after all.
    await b.changePhotos(F1, [A], { addPets: [pip.id], addCard: [pip.id] });
    const res = good(await b.changePhotos(F3, ['b.jpg'], { addPets: [pip.id] }));
    assert.deepEqual(res.photos['b.jpg'].pets, [pip.id], 'the window is sent the pet that stands for both');
    const again = (await list(b)).find((p) => p.id === pip.id)!;
    assert.equal(again.photos.length, 2);
    assert.equal(again.card!.m.name, A);
    await b.splitPet(pip.id, F3);
    const two = (await list(b)).filter((p) => p.name === 'Pip' && p.stays[0].place === 'Little Marrow');
    assert.deepEqual(
      two.map((p) => [p.stays.length, p.photos.length, (p.photos[0].e as OwnedEntry).folder]),
      [
        [1, 1, F1],
        [1, 1, F3],
      ] as never,
    );
    r = await all(b);
    assert.deepEqual(lookAlikes(petList(r.entries, r.pets), r.pets), []);
  },
  { family: more },
);

both(
  'splitting the sit the record came from keeps the others together',
  async (_t, b) => {
    const pips = (await list(b)).filter((p) => p.name === 'Pip').map((p) => p.id);
    await b.samePets(pips, true);
    const one = (await list(b)).find((p) => p.name === 'Pip')!;
    assert.equal(one.stays.length, 3);
    await b.splitPet(one.id, F1);
    assert.deepEqual(
      (await list(b))
        .filter((p) => p.name === 'Pip')
        .map((p) => p.stays.length)
        .sort(),
      [1, 2],
    );
    await assert.rejects(b.splitPet(one.id, F4), /only sit this pet was at/);
  },
  { family: more },
);

both(
  'choosing a card photo lets go of the one before, wherever it was',
  async (_t, b) => {
    const pips = (await list(b)).filter((p) => p.name === 'Pip');
    await b.samePets(
      pips.map((p) => p.id),
      true,
    );
    const { id } = (await list(b)).find((p) => p.name === 'Pip')!;
    await b.changePhotos(F1, [A], { addCard: [id] });
    await b.changePhotos(F4, ['b.jpg'], { addCard: [id] });
    assert.equal((await entry(b)).media[0].cardFor, undefined);
    assert.equal(((await list(b)).find((p) => p.id === id)!.card!.e as OwnedEntry).folder, F4);
  },
  { family: more },
);

const FORTY = Array.from({ length: 40 }, (_, i) => `2030-02-03 10.00.${String(i).padStart(2, '0')} P${i}.jpg`);
both(
  'forty captions in quick succession all land',
  async (_t, b) => {
    const results = await Promise.all(FORTY.map((n, i) => b.changePhotos(F1, [n], { caption: `Caption ${i}` })));
    for (const [i, r] of results.entries()) assert.equal(good(r).photos[FORTY[i]].caption, `Caption ${i}`);
    const media = (await entry(b)).media;
    for (const [i, n] of FORTY.entries())
      assert.equal(media.find((m) => m.name === n)?.caption, `Caption ${i}`, `the caption of ${n}`);
  },
  {
    family: (f) => {
      for (const [i, n] of FORTY.entries()) fs.writeFileSync(path.join(f.dir, 'All images', n), `photo ${i}`);
    },
  },
);

both(
  'after new dates or places, a caption saved with the returned folder lands on the right photo',
  async (_t, b) => {
    await b.changePhotos(F1, [A], { caption: 'Before', addTags: ['mud'] });
    const e = await entry(b);
    const saved = await b.saveEntry({
      was: { folder: e.folder, row: e.row, storyHash: e.storyHash },
      fields: { place: 'Great Marrow', start: '2030-02-02' },
    });
    assert.ok(!saved.conflict && saved.folder);
    // The form's follow-up, with the folder the save gave back.
    good(await b.changePhotos(saved.folder, [A], { caption: 'After' }));
    const now = await entry(b, saved.folder);
    assert.deepEqual([now.place, now.start], ['Great Marrow', '2030-02-02']);
    const find = (n: string) => now.media.find((m) => m.name === n)!;
    assert.deepEqual([find(A).caption, find(A).tags], ['After', ['mud']]);
    assert.equal(find('b.jpg').caption, undefined, 'the other photo is left as it was');
  },
  {
    family: (f) => fs.writeFileSync(path.join(f.dir, 'All images', 'b.jpg'), 'another'),
  },
);
