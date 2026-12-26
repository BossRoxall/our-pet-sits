// Saving entries, statuses and deletions: the store does what the folder does, and a deletion can always be got
// back from the Trash.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Backend, Trash } from '../../src/main/data/backend.ts';
import * as L from '../../src/main/library.ts';
import { SMALL } from '../../src/main/links.ts';
import type { StoreBackend } from '../../src/main/store/backend.ts';
import { openReadOnly } from '../../src/main/store/db.ts';
import { folderName } from '../../src/shared/names.ts';
import type { OwnedEntry, SaveResult, Was } from '../../src/shared/types.ts';
import { petList } from '../../src/shared/who.ts';
import { tempDir } from '../tmp.ts';
import { both, type Family, inStore, R, rich } from './backends.ts';
import { F1, F2 } from './family.ts';

const F4 = '2031-05-01 to 2031-05-06 - Wales - Penfold';
/** A folder put in Timeline by hand, so it has no line in the list. */
const LONE = '2030-08-01 to 2030-08-03 - Wales - Hay';
const SLASHES = 'Town/../../files';

const was = (e: OwnedEntry): Was => ({ folder: e.folder, row: e.row, storyHash: e.storyHash });
const saved = (r: SaveResult) => {
  assert.ok(!r.conflict, 'unexpected conflict');
  return r.folder;
};
const entries = async (b: Backend) => (await b.load())!.entries;
const find = async (b: Backend, folder: string) => {
  const e = (await entries(b)).find((x) => x.folder === folder);
  assert.ok(e, `no entry ${folder}`);
  return e;
};
const store = (b: Backend) => b as StoreBackend;

/** A Trash that keeps what it is sent in a folder of its own, and says what it was sent. */
function trashIn(t: TestContext) {
  const bin = tempDir(t, 'pets-trash-');
  const calls: string[] = [];
  const trash: Trash = async (file) => {
    calls.push(file);
    await fsp.rename(file, path.join(bin, path.basename(file)));
  };
  return { bin, calls, trash };
}

/** Every file under `dir`, by where it is, and what is in it. The database is compared through load(). */
function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const at = path.join(e.parentPath, e.name);
    const rel = path.relative(dir, at);
    if (/^pets\.db/.test(rel)) continue;
    out[rel] = crypto.createHash('sha256').update(fs.readFileSync(at)).digest('hex');
  }
  return out;
}

both('saving with no edits changes nothing', async (_t, b) => {
  const before = await entries(b);
  const e = before.find((x) => x.folder === F1)!;
  assert.equal(saved(await b.saveEntry({ was: was(e), fields: {} })), F1);
  assert.equal(saved(await b.saveEntry({ was: was(e), fields: {}, story: e.story })), F1);
  assert.deepEqual(await entries(b), before);
});

both('a new story is saved and comes back as the folder shows it', async (_t, b) => {
  const text = [
    'Café by the green \u{1F436}\r\n',
    '\r\n',
    '    Indented, with a word⁠joined and a mid﻿dle mark\r\n',
    '[[Just for us: the key is under the pot]]\r\n',
    'The end.\r\n',
  ].join('');
  const e = await find(b, F1);
  saved(await b.saveEntry({ was: was(e), fields: {}, story: text }));
  const now = await find(b, F1);
  assert.equal(now.story, L.plainText(text));
  assert.ok(now.story.includes('Café'), 'the letters are as they were typed');
  assert.notEqual(now.storyHash, e.storyHash);
  // The window sends the hash it was given, and the story saves again.
  saved(await b.saveEntry({ was: was(now), fields: {}, story: 'Shorter.' }));
  assert.equal((await find(b, F1)).story, 'Shorter.');
  if (b.kind === 'store') {
    saved(await b.saveEntry({ was: was(await find(b, F1)), fields: {}, story: text }));
    const db = openReadOnly(path.join(store(b).dir, 'pets.db'));
    try {
      const { body } = db.get<{ body: string }>(
        'SELECT body FROM stories JOIN sits ON sits.id = stories.sit_id WHERE key = ?',
        [F1],
      )!;
      assert.equal(body, text.replace(/\r\n/g, '\n'), 'the store keeps the text as sent');
    } finally {
      db.close();
    }
  }
});

both('changing one value changes only that entry', async (_t, b) => {
  const before = await entries(b);
  const e = before.find((x) => x.folder === F1)!;
  saved(await b.saveEntry({ was: was(e), fields: { arrived: 'Train' } }));
  const after = await entries(b);
  // In the folder, a new column pads every line, so the other lines' keys change there.
  const rest = ({ row, ...x }: OwnedEntry) => (b.kind === 'store' ? { row, ...x } : x);
  assert.deepEqual(after.filter((x) => x.folder !== F1).map(rest), before.filter((x) => x.folder !== F1).map(rest));
  const now = after.find((x) => x.folder === F1)!;
  assert.equal(now.arrived, 'Train');
  assert.deepEqual({ ...now, arrived: '', row: null }, { ...e, arrived: '', row: null });
  if (b.kind === 'store') assert.deepEqual(now.row, { i: e.row!.i, raw: String(Number(e.row!.raw) + 1) });
});

both('a point is rounded, and a place with none takes it from the places list', async (_t, b) => {
  const e = await find(b, F1);
  saved(await b.saveEntry({ was: was(e), fields: { lat: '51.98765', lng: '-4.01234' } }));
  assert.deepEqual((await find(b, F1)).at, [51.99, -4.01]);
  await assert.rejects(
    b.saveEntry({ was: was(await find(b, F1)), fields: { lat: '95', lng: '0' } }),
    /isn’t on the map/,
  );
  // A new entry from the form sends an empty point.
  const fields = { type: 'Sit', start: '2031-01-01', end: '2031-01-05', place: 'Little Marrow', country: 'England' };
  const made = saved(await b.saveEntry({ was: null, fields: { ...fields, lat: '', lng: '' } }))!;
  assert.deepEqual((await find(b, made)).at, [52.31, -0.62]);
  // And one that moves to a place on the list.
  const moved = saved(await b.saveEntry({ was: was(await find(b, F2)), fields: { place: 'Little Marrow' } }))!;
  assert.deepEqual((await find(b, moved)).at, [52.31, -0.62]);
  await assert.rejects(
    b.saveEntry({ was: null, fields: { ...fields, start: '2031-02-01', end: '2031-02-02', place: 'A/B' } }),
    /can’t contain the character \//,
  );
});

/** A third sit with one dog, whose photo is of her. */
async function penfold(f: Family) {
  const dir = path.join(f.timeline, F4);
  fs.mkdirSync(path.join(dir, 'All images'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'All images', 'b.jpg'), 'picture of Pip');
  fs.writeFileSync(
    path.join(dir, 'Photo details.json'),
    JSON.stringify({
      format: 1,
      pets: [{ id: 'pet-pip', type: 'Dog', name: 'Pip' }],
      photos: { 'b.jpg': { pets: ['pet-pip'] } },
    }),
  );
  fs.appendFileSync(
    path.join(f.root, 'timeline.csv'),
    `9,Sit,2031-05-01,2031-05-06,Penfold,Wales,Dog (Pip),,,,,${F4}\r\n`,
  );
}

both(
  'changing the pets list keeps each pet’s photos',
  async (_t, b) => {
    const pip = async () => {
      const r = (await b.load())!;
      return petList(r.entries, r.pets).find((p) => p.id === 'pet-pip');
    };
    assert.equal((await pip())?.photos.length, 1);
    saved(await b.saveEntry({ was: was(await find(b, F4)), fields: { pets: 'Dog (Pippa, whippet)' } }));
    const now = (await pip())!;
    assert.deepEqual([now.name, now.breed, now.photos.length], ['Pippa', 'whippet', 1]);
    // Her link took the new name: with a second dog beside her, she is still known by it.
    saved(await b.saveEntry({ was: was(await find(b, F4)), fields: { pets: 'Dogs (Pippa and Moss, whippets)' } }));
    assert.deepEqual([(await pip())?.name, (await pip())?.photos.length], ['Pippa', 1]);
  },
  { family: penfold },
);

both(
  'new dates or places keep the entry’s photos, captions, shares and status',
  async (_t, b) => {
    const e = await find(b, F1);
    const folder = saved(await b.saveEntry({ was: was(e), fields: { end: '2030-02-08', place: 'Great Marrow' } }))!;
    assert.equal(folder, b.kind === 'store' ? F1 : '2030-02-01 to 2030-02-08 - England - Great Marrow');
    const now = await find(b, folder);
    assert.deepEqual(
      [now.end, now.place, now.status, now.statusOn, now.story],
      ['2030-02-08', 'Great Marrow', 'done', '2030-02-07', e.story],
    );
    assert.deepEqual(now.media, e.media);
    assert.ok(now.media.some((m) => m.caption && m.selected));
  },
  { family: rich },
);

both('a story edited since the form opened stops the save and offers both versions', async (_t, b) => {
  const e = await find(b, F1);
  saved(await b.saveEntry({ was: was(e), fields: {}, story: 'From elsewhere' }));
  const r = await b.saveEntry({ was: was(e), fields: { pets: 'Dog (Pip)' }, story: 'From the form' });
  assert.equal(r.conflict?.story?.text, 'From elsewhere');
  assert.equal(r.conflict?.details, undefined);
  const now = await find(b, F1);
  assert.deepEqual([now.story, now.petsRaw], ['From elsewhere', e.petsRaw]);
  // Choosing "mine" sends the version that was just seen.
  saved(
    await b.saveEntry({ was: { ...was(e), storyHash: r.conflict!.story!.hash }, fields: {}, story: 'From the form' }),
  );
  assert.equal((await find(b, F1)).story, 'From the form');
});

both('a row changed since the form opened stops a save of fields, but not a save of the story', async (_t, b) => {
  const e = await find(b, F1);
  saved(await b.saveEntry({ was: was(e), fields: { pets: 'Dog (Moss)' } }));
  const r = await b.saveEntry({ was: was(e), fields: { pets: 'Dog (Tansy)' } });
  assert.equal(r.conflict?.details?.values.pets, 'Dog (Moss)');
  assert.equal(r.conflict?.story, undefined);
  assert.equal((await find(b, F1)).petsRaw, 'Dog (Moss)');
  saved(await b.saveEntry({ was: was(e), fields: {}, story: 'Still mine' }));
  assert.equal((await find(b, F1)).story, 'Still mine');
  // A status changed since is no reason to stop a story either.
  const s = await find(b, F1);
  await b.setStatus(was(s), 'done', '2030-02-24');
  saved(await b.saveEntry({ was: was(s), fields: {}, story: 'And again' }));
  const now = await find(b, F1);
  assert.deepEqual([now.story, now.status], ['And again', 'done']);
});

both('an old status or delete for a row that has changed since is refused', async (t, b) => {
  const e = await find(b, F1);
  saved(await b.saveEntry({ was: was(e), fields: { arrived: 'Train' } }));
  const before = await entries(b);
  await assert.rejects(b.setStatus(was(e), 'done', '2030-02-24'), /changed somewhere else/);
  const { trash, calls } = trashIn(t);
  await assert.rejects(b.removeEntry(was(e), trash), /changed somewhere else/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await entries(b), before);
});

const two = (n: number) => String(n).padStart(2, '0');
both('forty new entries saved in quick succession all appear, in date order', async (_t, b) => {
  const days = Array.from({ length: 40 }, (_, i) => `2032-${two(1 + (i % 12))}-${two(1 + Math.floor(i / 12))}`);
  const results = await Promise.all(
    days.map((d) =>
      b.saveEntry({ was: null, fields: { type: 'Sit', start: d, end: d, place: 'Sandy Bottom', country: 'Wales' } }),
    ),
  );
  const folders = results.map(saved);
  assert.equal(new Set(folders).size, 40);
  const all = await entries(b);
  const made = all.filter((e) => e.place === 'Sandy Bottom');
  assert.deepEqual(
    made.map((e) => e.start),
    [...days].sort(),
  );
  assert.deepEqual(
    made.map((e) => e.folder),
    folders.slice().sort((x, y) => x!.localeCompare(y!)),
  );
  assert.deepEqual(
    all.map((e) => e.start),
    all.map((e) => e.start).sort(),
  );
});

both('forty saves of one entry, each with the result of the last, all land', async (_t, b) => {
  let folder = F1;
  for (let n = 0; n < 40; n++) {
    const e = await find(b, folder);
    folder = saved(
      await b.saveEntry({ was: was(e), fields: { place: `Marrow ${n}`, arrived: `Car ${n}` }, story: `Day ${n}` }),
    )!;
  }
  const e = await find(b, folder);
  assert.deepEqual([e.place, e.arrived, e.story], ['Marrow 39', 'Car 39', 'Day 39']);
  if (b.kind === 'store') assert.deepEqual([folder, e.row?.raw], [F1, '41']);
});

both(
  'a status comes back, and one that makes no sense is refused',
  async (_t, b) => {
    const e = await find(b, F1);
    assert.deepEqual([e.status, e.statusOn], ['pending', '']);
    const key = await b.setStatus(was(e), 'done', '2030-02-24');
    const now = await find(b, F1);
    assert.deepEqual([now.status, now.statusOn], ['done', '2030-02-24']);
    assert.deepEqual(key, now.row);
    assert.deepEqual(await b.setStatus(was(now), 'done', '2030-02-24'), now.row, 'nothing to change');
    await b.setStatus(was(now), 'pending', '');
    const back = await find(b, F1);
    assert.deepEqual([back.status, back.statusOn], ['pending', '']);
    await assert.rejects(b.setStatus(was(back), 'finished' as 'done', ''), /isn’t a status/);
    await assert.rejects(b.setStatus(was(back), 'done', 'yesterday'), /isn’t a day/);
    assert.deepEqual(await find(b, F1), back);

    // A folder with no line in the list has no status, until saving gives it a line.
    const lone = await find(b, LONE);
    assert.equal(lone.row, null);
    await assert.rejects(b.setStatus(was(lone), 'done', '2030-08-03'), /changed somewhere else/);
    saved(await b.saveEntry({ was: was(lone), fields: { pets: 'Cat (Tom)' } }));
    const listed = await find(b, LONE);
    assert.ok(listed.row);
    await b.setStatus(was(listed), 'skipped', '');
    assert.equal((await find(b, LONE)).status, 'skipped');
  },
  { family: (f) => fs.mkdirSync(path.join(f.timeline, LONE)) },
);

test('deleting an entry puts one folder in the Trash with its story and files under their own names (store)', async (t) => {
  const { b, f } = await inStore(t, async (f) => {
    await rich(f);
    // A photo whose own, shared and small files all exist.
    fs.writeFileSync(path.join(f.dir, SMALL, `${R.again}.jpg`), 'the small picture of again');
  });
  const e = await find(b, F1);
  const { bin, calls, trash } = trashIn(t);
  await b.removeEntry(was(e), trash);

  assert.equal(calls.length, 1);
  assert.equal(path.dirname(calls[0]), path.join(b.dir, '.incoming'));
  assert.deepEqual(fs.readdirSync(bin), [F1]);
  const out = path.join(bin, F1);
  assert.deepEqual(fs.readdirSync(out).sort(), [
    'All images',
    'Our story.txt',
    'Selected images',
    'Small pictures',
    'entry.json',
  ]);
  for (const sub of ['All images', 'Selected images', SMALL]) {
    const want = fs
      .readdirSync(path.join(f.dir, sub))
      .filter((n) => !n.startsWith('.'))
      .sort();
    assert.deepEqual(fs.readdirSync(path.join(out, sub)).sort(), want, sub);
    for (const n of want)
      assert.ok(fs.readFileSync(path.join(out, sub, n)).equals(fs.readFileSync(path.join(f.dir, sub, n))), n);
  }
  assert.ok(fs.existsSync(path.join(out, 'All images', R.again)));
  assert.ok(fs.existsSync(path.join(out, 'Selected images', R.again)));
  assert.ok(fs.existsSync(path.join(out, SMALL, `${R.again}.jpg`)));
  const story = fs.readFileSync(path.join(out, 'Our story.txt'));
  assert.equal(L.decode(story), L.decode(fs.readFileSync(path.join(f.dir, 'Our story.txt'))).replace(/\r\n?/g, '\n'));
  assert.equal(L.decodeText(story), e.story);
  const kept = JSON.parse(fs.readFileSync(path.join(out, 'entry.json'), 'utf8'));
  assert.equal(kept.key, F1);
  assert.equal(kept.sits[0].status, 'done');
  assert.equal(kept.photos.length, 13);
  assert.ok(kept.photo_tags.length > 0 && kept.sit_pets.length > 0 && kept.photo_pets.length > 0);
  assert.ok(Array.isArray(kept.odd_details));

  assert.equal(
    (await entries(b)).find((x) => x.folder === F1),
    undefined,
  );
  // Only this entry had photos, so the store keeps no picture files now. The folder's own files stay in kept/.
  assert.deepEqual(
    Object.keys(files(b.dir)).filter((rel) => !rel.startsWith(`kept${path.sep}`)),
    [],
  );
});

test('deleting an entry whose place has slashes in it touches no other entry (store)', async (t) => {
  const { b } = await inStore(t, async (f) => {
    await rich(f);
    fs.appendFileSync(path.join(f.root, 'timeline.csv'), `9,Sit,2030-09-01,2030-09-03,${SLASHES},England,,,,No,,\r\n`);
  });
  const before = await entries(b);
  const e = before.find((x) => x.place === SLASHES)!;
  assert.equal(e.folder, folderName(e));
  const kept = files(b.dir);
  assert.ok(Object.keys(kept).length > 10);
  const { bin, calls, trash } = trashIn(t);
  await b.removeEntry(was(e), trash);
  assert.equal(calls.length, 1);
  assert.equal(path.dirname(calls[0]), path.join(b.dir, '.incoming'));
  assert.ok(!path.basename(calls[0]).includes('/'));
  assert.deepEqual(fs.readdirSync(bin), [path.basename(calls[0])]);
  assert.deepEqual(fs.readdirSync(path.join(bin, path.basename(calls[0]))), ['entry.json']);
  assert.deepEqual(
    await entries(b),
    before.filter((x) => x !== e),
  );
  assert.deepEqual(files(b.dir), kept);
});

both('a stale request can’t reach an entry made after a delete', async (t, b) => {
  const e = await find(b, F1);
  const { trash, calls } = trashIn(t);
  await b.removeEntry(was(e), trash);
  const made = saved(
    await b.saveEntry({
      was: null,
      fields: { type: 'Sit', start: '2030-02-01', end: '2030-02-06', place: 'Little Marrow', country: 'England' },
    }),
  );
  assert.equal(made, F1);
  const before = await entries(b);
  const fresh = before.find((x) => x.folder === F1)!;
  const old = was(e);
  if (b.kind === 'store') {
    // A conflict would offer "Keep mine", which would write the old form into the new entry, so it is refused.
    const removed = /^Error: This entry was removed since it was opened, so nothing was saved\.$/;
    const message = (p: Promise<unknown>) => assert.rejects(p, (x: Error) => removed.test(String(x)));
    await message(b.saveEntry({ was: old, fields: { arrived: 'Train' } }));
    await message(b.saveEntry({ was: old, fields: {}, story: 'Old words' }));
    await message(b.setStatus(old, 'done', '2030-02-24'));
    await message(b.removeEntry(old, trash));
  } else {
    // The folder knows the entry only by its folder, so it can say no more than that the line has changed.
    assert.ok((await b.saveEntry({ was: old, fields: { arrived: 'Train' } })).conflict);
    assert.ok((await b.saveEntry({ was: old, fields: {}, story: 'Old words' })).conflict);
    await assert.rejects(b.setStatus(old, 'done', '2030-02-24'));
    await assert.rejects(b.removeEntry(old, trash));
  }
  assert.equal(calls.length, 1, 'only the first delete reached the Trash');
  assert.deepEqual(await entries(b), before);
  assert.deepEqual(await find(b, F1), fresh, 'the new entry is as it was made');
});

both(
  'if the Trash refuses, nothing is deleted',
  async (_t, b, f) => {
    const where = b.kind === 'store' ? store(b).dir : f.timeline;
    const before = await entries(b);
    const kept = files(where);
    const e = before.find((x) => x.folder === F1)!;
    await assert.rejects(
      b.removeEntry(was(e), async () => {
        throw new Error('The Trash is full.');
      }),
      /Nothing was deleted, because the folder couldn’t be moved to the Trash. The Trash is full./,
    );
    assert.deepEqual(await entries(b), before);
    assert.deepEqual(files(where), kept);
    if (b.kind === 'store') assert.deepEqual(fs.readdirSync(path.join(where, '.incoming')), []);
  },
  { family: rich },
);
