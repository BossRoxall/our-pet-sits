// Adding, sharing, unsharing and removing photos, and the files behind them. The store does what the folder does,
// never loses the only full copy of a photo, and never has a row that names a file that is missing or short.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Backend, Trash } from '../../src/main/data/backend.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { LINKS } from '../../src/main/links.ts';
import { StoreBackend, type StoreOptions } from '../../src/main/store/backend.ts';
import { openDb, openReadOnly } from '../../src/main/store/db.ts';
import { failNextPut, putFile, watchFlush } from '../../src/main/store/files.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { INCOMING } from '../../src/main/store/paths.ts';
import { join, readDetails } from '../../src/shared/details.ts';
import { type Comparison, type MediaItem, SHARED_NOW } from '../../src/shared/types.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { both, type Family, R, rich } from './backends.ts';
import { F1, F2, makeFamily } from './family.ts';

const ALL = 'All images';
const SELECTED = 'Selected images';
const fixture = (name: string) => path.join(import.meta.dirname, '..', 'fixtures', name);
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const media = async (b: Backend, folder = F1) => (await b.load())!.entries.find((e) => e.folder === folder)!.media;
const item = async (b: Backend, name: string, folder = F1) => {
  const m = (await media(b, folder)).find((x) => x.name === name);
  assert.ok(m, `no photo ${name}`);
  return m;
};
const fileOf = async (b: Backend, from: 'All images' | 'Selected images', name: string, folder = F1) => {
  const file = await b.mediaFile(folder, from, name);
  assert.ok(file, `no file for ${name} in ${from}`);
  return file;
};
const details = (m: MediaItem) => readDetails({ caption: m.caption, tags: m.tags, pets: m.pets, cardFor: m.cardFor });
/** What `p` comes to, as long as it doesn't wait for a share that is still fetching. */
const soon = <T>(p: Promise<T>) =>
  Promise.race([
    p,
    new Promise<never>((_, no) => setTimeout(() => no(new Error('it waited for the share')), 1000).unref()),
  ]);

/** A Trash that keeps each thing it is sent in a folder of its own, so two of one name are both kept. */
function trashIn(t: TestContext) {
  const bin = tempDir(t, 'pets-trash-');
  const sent: string[] = [];
  const trash: Trash = async (file) => {
    const to = path.join(bin, String(sent.length));
    fs.mkdirSync(to);
    await fsp.rename(file, path.join(to, path.basename(file)));
    sent.push(path.basename(file));
  };
  return { sent, trash, file: (i: number) => path.join(bin, String(i), sent[i]) };
}

/** A photo from Photos that someone shared: a file in Selected images only, and a link with a cloud id. */
const SHARED = '2030-02-06 09.00.00 SHARED.jpg';
async function withShared(f: Family) {
  await rich(f);
  fs.copyFileSync(fixture('picture-5.jpg'), path.join(f.dir, SELECTED, SHARED));
  const file = path.join(f.dir, LINKS);
  const links = JSON.parse(fs.readFileSync(file, 'utf8'));
  links.photos[SHARED] = { cloud: 'cloud-9' };
  fs.writeFileSync(file, JSON.stringify(links, null, 2));
}

/** Makes a small picture the way a test can: a small JPEG, written somewhere of its own. */
function smallPictures(t: TestContext) {
  const at = tempDir(t, 'pets-thumbs-');
  let n = 0;
  return async (_file: string) => {
    const out = path.join(at, `${++n}.jpg`);
    fs.copyFileSync(fixture('picture-3.jpg'), out);
    return out;
  };
}

interface Row {
  id: number;
  name: string;
  own: string | null;
  copy: string | null;
  small: string | null;
  shared: number;
  is_out: number;
  cloud: string | null;
}
/** A store filled from a new family's folder, which a test can close and open again. */
async function storeOf(t: TestContext, family: (f: Family) => Promise<void>, opts: StoreOptions = {}) {
  const f = makeFamily(t);
  await family(f);
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  await importFolder(f.root, dir, { ready: true });
  const s = {
    f,
    dir,
    b: new StoreBackend(dir, opts),
    reopen() {
      s.b.close();
      s.b = new StoreBackend(dir, opts);
    },
    rows(key = F1): Map<string, Row> {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        const all = db.all<Row>('SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ?', [key]);
        return new Map(all.map((r) => [r.name, r]));
      } finally {
        db.close();
      }
    },
    /** Every file a row names, and what is in it. Each must be there, whole. */
    named(): Record<string, string> {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        const out: Record<string, string> = {};
        for (const r of db.all<Row>('SELECT own, copy, small FROM photos'))
          for (const rel of [r.own, r.copy, r.small]) {
            if (!rel) continue;
            const file = path.join(dir, rel);
            assert.ok(fs.existsSync(file), `a row names ${rel}, which is missing`);
            out[rel] = sha(file);
          }
        return out;
      } finally {
        db.close();
      }
    },
    files: () => fs.readdirSync(path.join(dir, 'files')).sort(),
  };
  stopAtEnd(t, () => s.b.close());
  return s;
}

both(
  'added photos are copied, dated and never replace one another',
  async (t, b) => {
    const from = tempDir(t, 'pets-from-');
    for (const d of ['1', '2']) fs.mkdirSync(path.join(from, d));
    const a1 = path.join(from, '1', 'a.jpg');
    const a2 = path.join(from, '2', 'a.jpg');
    const phone = path.join(from, '1', 'phone.heic');
    const notes = path.join(from, '1', 'notes.txt');
    fs.copyFileSync(fixture('picture-1.jpg'), a1);
    fs.copyFileSync(fixture('picture-2.jpg'), a2);
    fs.copyFileSync(fixture('phone-on-its-side.heic'), phone);
    fs.writeFileSync(notes, 'not a photo');
    const dated = '2030-02-04 17.31.00 phone.heic';

    const r = await b.addPhotos(F1, [a1, a2, phone, notes]);
    assert.deepEqual(r.added, ['a.jpg', 'a (2).jpg', dated]);
    assert.deepEqual(r.names, ['a.jpg', 'a (2).jpg', dated, null]);
    assert.deepEqual(
      r.failed.map((x) => x.name),
      ['notes.txt'],
    );
    for (const [name, source] of [
      ['a.jpg', a1],
      ['a (2).jpg', a2],
      [dated, phone],
    ]) {
      assert.ok(fs.existsSync(source), 'the original stays where it was');
      const m = await item(b, name);
      assert.equal(m.from, ALL);
      assert.equal(m.selected, false);
      assert.equal(sha(await fileOf(b, ALL, name)), sha(source));
    }
    assert.equal((await item(b, dated)).day, '2030-02-04');

    // The same name in another sit is a photo of its own.
    assert.deepEqual((await b.addPhotos(F2, [a2])).added, ['a.jpg']);
    assert.equal(sha(await fileOf(b, ALL, 'a.jpg', F2)), sha(a2));
    assert.equal(sha(await fileOf(b, ALL, 'a.jpg')), sha(a1));

    // A link's name is taken in the store. The folder has no file of that name, so there the file takes the link's
    // place instead.
    const named = path.join(from, '2', R.cloud);
    fs.copyFileSync(fixture('picture-4.jpg'), named);
    const again = await b.addPhotos(F1, [named]);
    const want = b.kind === 'store' ? '2030-02-05 09.00.00 CLOUD (2).jpg' : R.cloud;
    assert.deepEqual(again.added, [want]);
    assert.equal(sha(await fileOf(b, ALL, want)), sha(named));
    if (b.kind === 'store') assert.equal((await item(b, R.cloud)).from, 'Photos');
  },
  { family: rich },
);

both(
  'de-selecting never loses the only copy or an edited one',
  async (_t, b) => {
    // Shared, with no file in All images: its only file.
    await b.setSelected(F1, R.light, false);
    const light = await item(b, R.light);
    assert.equal(light.from, ALL);
    assert.equal(light.selected, false);
    assert.equal(sha(await fileOf(b, ALL, R.light)), sha(fixture('picture-4.jpg')));

    // The shared copy was edited, so neither version goes.
    await assert.rejects(b.setSelected(F1, R.again, false), /The shared copy was edited/);
    assert.equal((await item(b, R.again)).selected, true);
    assert.equal(sha(await fileOf(b, SELECTED, R.again)), sha(fixture('picture-1.jpg')));
    assert.equal(sha(await fileOf(b, ALL, R.again)), sha(fixture('picture-1-smaller.jpg')));

    // Shared, and the same as its file: only the share goes.
    await b.setSelected(F1, R.two, false);
    const two = await item(b, R.two);
    assert.equal(two.selected, false);
    assert.equal(sha(await fileOf(b, ALL, R.two)), sha(fixture('picture-2.jpg')));
  },
  { family: rich },
);

test('unsharing in the store keeps the only full file, moving nothing, unless Photos has the photo', async (t) => {
  const tr = trashIn(t);
  const thumb = smallPictures(t);
  const yes = async (cloud: string) => cloud === 'cloud-9';

  // No cloud id: the copy is the only full file, and becomes the photo's own where it is.
  const s = await storeOf(t, withShared, { thumb, resolves: yes, trash: tr.trash });
  const was = s.rows().get(R.light)!;
  const files = s.files();
  await s.b.setSelected(F1, R.light, false);
  const light = s.rows().get(R.light)!;
  assert.deepEqual([light.own, light.copy, light.shared], [was.copy, null, 0]);
  assert.deepEqual(s.files(), files, 'no file moved');
  assert.equal((await item(s.b, R.light)).from, ALL);

  // Photos has it: it keeps a small picture, and its copy is in the Trash.
  const before = s.rows().get(SHARED)!;
  assert.ok(before.copy && !before.own && !before.small && before.shared);
  await s.b.setSelected(F1, SHARED, false);
  const after = s.rows().get(SHARED)!;
  assert.deepEqual([after.own, after.copy, after.shared], [null, null, 0]);
  assert.ok(after.small && fs.existsSync(path.join(s.dir, after.small)), 'it keeps a small picture');
  assert.equal(sha(path.join(s.dir, after.small)), sha(fixture('picture-3.jpg')));
  assert.deepEqual(tr.sent, [SHARED]);
  assert.equal(sha(tr.file(0)), sha(fixture('picture-5.jpg')));
  assert.ok(!fs.existsSync(path.join(s.dir, before.copy)));
  const m = await item(s.b, SHARED);
  assert.deepEqual([m.from, m.selected], ['Photos', false]);

  // The edited copy is refused, and both versions are still there.
  await assert.rejects(s.b.setSelected(F1, R.again, false), /The shared copy was edited/);
  const again = s.rows().get(R.again)!;
  assert.ok(again.own && again.copy && again.shared);
  assert.equal(sha(path.join(s.dir, again.own)), sha(fixture('picture-1-smaller.jpg')));
  assert.equal(sha(path.join(s.dir, again.copy)), sha(fixture('picture-1.jpg')));
  s.named();
});

test('unsharing a photo Photos can’t give back keeps its copy as its own', async (t) => {
  const thumb = smallPictures(t);
  const cases: [string, StoreOptions][] = [
    ['the cloud no longer resolves', { thumb, resolves: async () => false }],
    [
      'Photos can’t be asked',
      {
        thumb,
        resolves: async () => {
          throw new Error('no helper');
        },
      },
    ],
    ['nothing to ask', { thumb }],
    ['no small picture can be made', { thumb: async () => null, resolves: async () => true }],
  ];
  for (const [why, opts] of cases) {
    const tr = trashIn(t);
    const s = await storeOf(t, withShared, { ...opts, trash: tr.trash });
    const was = s.rows().get(SHARED)!;
    await s.b.setSelected(F1, SHARED, false);
    const now = s.rows().get(SHARED)!;
    assert.deepEqual([now.own, now.copy, now.shared], [was.copy, null, 0], why);
    assert.deepEqual(tr.sent, [], why);
    assert.equal(sha(path.join(s.dir, now.own!)), sha(fixture('picture-5.jpg')), why);
    assert.deepEqual([(await item(s.b, SHARED)).from, (await item(s.b, SHARED)).selected], [ALL, false], why);
  }
});

test('a relink during a share’s fetch never shares the wrong photo', async (t) => {
  const s = await storeOf(t, rich);
  const fetched = path.join(tempDir(t, 'pets-fetched-'), R.cloud);
  fs.copyFileSync(fixture('picture-3.jpg'), fetched);
  let release!: () => void;
  const held = new Promise<void>((ok) => {
    release = ok;
  });
  let asked!: () => void;
  const fetching = new Promise<void>((ok) => {
    asked = ok;
  });
  const sharing = s.b.setSelected(F1, R.cloud, true, async () => {
    asked();
    await held;
    return { file: fetched, cloud: 'cloud-1' };
  });
  await fetching;
  // Meanwhile it is put to another photo in Photos.
  const db = openDb(path.join(s.dir, 'pets.db'));
  try {
    db.run("UPDATE photos SET cloud = 'cloud-other' WHERE name = ?", [R.cloud]);
  } finally {
    db.close();
  }
  release();
  await assert.rejects(sharing, /changed while it was being fetched/);
  const row = s.rows().get(R.cloud)!;
  assert.deepEqual([row.copy, row.own, row.shared], [null, null, 0]);
  assert.equal((await item(s.b, R.cloud)).selected, false);
  assert.ok(!s.files().some((n) => n.includes('-shared') && n.startsWith(`${row.id}-`)));
});

both(
  'sharing a linked photo keeps a byte-for-byte copy',
  async (t, b) => {
    const fetched = path.join(tempDir(t, 'pets-fetched-'), 'original.jpg');
    fs.copyFileSync(fixture('picture-3.jpg'), fetched);
    let asked = 0;
    const fetch = async () => {
      asked++;
      return { file: fetched, cloud: 'cloud-1' };
    };
    await b.setSelected(F1, R.cloud, true, fetch);
    assert.equal(asked, 1);
    const m = await item(b, R.cloud);
    assert.deepEqual([m.from, m.selected], [SELECTED, true]);
    assert.equal(sha(await fileOf(b, SELECTED, R.cloud)), sha(fetched));
    // One with a file of its own isn't fetched.
    await b.setSelected(F1, R.cafe, true, fetch);
    assert.equal(asked, 1);
    assert.equal((await item(b, R.cafe)).selected, true);
    assert.equal(sha(await fileOf(b, SELECTED, R.cafe)), sha(fixture('picture-3.jpg')));
  },
  { family: rich },
);

both(
  'removing a duplicate hands its selection and details to the keeper',
  async (t, b) => {
    const before = await media(b);
    const one = before.find((m) => m.name === R.one)!;
    const two = before.find((m) => m.name === R.two)!;
    assert.ok(!one.selected && two.selected && two.caption, 'the family is as the test needs');
    const tr = trashIn(t);
    assert.deepEqual(await b.trashPhotos(F1, [R.two], tr.trash, R.one), { done: [R.two], failed: [] });
    const after = await media(b);
    assert.ok(!after.some((m) => m.name === R.two));
    const kept = after.find((m) => m.name === R.one)!;
    assert.equal(kept.selected, true);
    assert.deepEqual(details(kept), readDetails(join(details(one), details(two))));
    // What went is in the Trash, under its own name.
    assert.ok(tr.sent.length > 0 && tr.sent.every((n) => n === R.two));
    assert.equal(sha(tr.file(0)), sha(fixture('picture-2.jpg')));
    assert.deepEqual(await b.trashPhotos(F1, [R.one], tr.trash, R.one), {
      done: [],
      failed: [{ name: R.one, why: 'This is the one to keep.' }],
    });
  },
  { family: rich },
);

both(
  'keepShared leaves a photo that is shared',
  async (t, b) => {
    const tr = trashIn(t);
    const r = await b.trashPhotos(F1, [R.two, R.mp4], tr.trash, undefined, true);
    assert.deepEqual(r, { done: [R.mp4], failed: [{ name: R.two, why: SHARED_NOW }] });
    assert.deepEqual(tr.sent, [R.mp4]);
    assert.equal(sha(tr.file(0)), sha(fixture('clip.mp4')));
    const m = await media(b);
    assert.ok(!m.some((x) => x.name === R.mp4));
    assert.equal((await item(b, R.two)).selected, true);
    assert.equal(sha(await fileOf(b, ALL, R.two)), sha(fixture('picture-2.jpg')));
  },
  { family: rich },
);

both(
  'a removed Live Photo takes its clip with it',
  async (t, b) => {
    assert.equal((await item(b, R.live)).clip, R.liveClip);
    const tr = trashIn(t);
    assert.deepEqual(await b.trashPhotos(F1, [R.live], tr.trash), { done: [R.live], failed: [] });
    assert.deepEqual(tr.sent, [R.live, R.liveClip]);
    const names = (await media(b)).map((m) => m.name);
    assert.ok(!names.includes(R.live) && !names.includes(R.liveClip));
  },
  { family: rich },
);

both(
  'a removal made while a share is fetching goes first, and the photo doesn’t come back as shared',
  async (t, b) => {
    const fetched = path.join(tempDir(t, 'pets-fetched-'), R.cloud);
    fs.copyFileSync(fixture('picture-3.jpg'), fetched);
    let release!: () => void;
    const held = new Promise<void>((ok) => {
      release = ok;
    });
    let asked!: () => void;
    const fetching = new Promise<void>((ok) => {
      asked = ok;
    });
    const sharing = b.setSelected(F1, R.cloud, true, async () => {
      asked();
      await held;
      return { file: fetched, cloud: 'cloud-1' };
    });
    await fetching;
    const tr = trashIn(t);
    assert.deepEqual(await soon(b.trashPhotos(F1, [R.cloud], tr.trash)), { done: [R.cloud], failed: [] });
    assert.deepEqual(tr.sent, []);
    release();
    await assert.rejects(sharing, /taken out of this entry/);
    assert.ok(!(await media(b)).some((m) => m.name === R.cloud));
  },
  { family: rich },
);

test('a failed write leaves no row pointing at a missing file', async (t) => {
  const thumb = smallPictures(t);
  const from = tempDir(t, 'pets-from-');
  const added = path.join(from, 'new.jpg');
  fs.copyFileSync(fixture('picture-2.jpg'), added);
  const fetched = path.join(from, 'fetched.jpg');
  fs.copyFileSync(fixture('picture-3.jpg'), fetched);
  const fetch = async () => ({ file: fetched, cloud: 'cloud-1' });
  for (const step of ['copy', 'fsync', 'rename'] as const) {
    const tr = trashIn(t);
    const s = await storeOf(t, withShared, { thumb, resolves: async () => true, trash: tr.trash });
    const named = s.named();
    const check = (what: string) => {
      s.reopen();
      assert.deepEqual(s.named(), named, `${what} after the ${step}: the rows name the same whole files`);
      assert.deepEqual(fs.readdirSync(path.join(s.dir, INCOMING)), [], `${what} after the ${step}`);
    };

    failNextPut(step);
    const r = await s.b.addPhotos(F1, [added]);
    assert.deepEqual([r.added, r.failed.length], [[], 1], step);
    assert.ok(!s.rows().has('new.jpg'));
    check('adding');

    failNextPut(step);
    await assert.rejects(s.b.setSelected(F1, R.cloud, true, fetch));
    assert.equal(s.rows().get(R.cloud)!.copy, null);
    check('sharing');

    failNextPut(step);
    await assert.rejects(s.b.setSelected(F1, SHARED, false));
    assert.ok(s.rows().get(SHARED)!.copy);
    assert.deepEqual(tr.sent, []);
    check('unsharing');

    // Once nothing fails, each works, and its file is whole.
    assert.deepEqual((await s.b.addPhotos(F1, [added])).added, ['new.jpg']);
    await s.b.setSelected(F1, R.cloud, true, fetch);
    await s.b.setSelected(F1, SHARED, false);
    const rows = s.rows();
    assert.equal(sha(path.join(s.dir, rows.get('new.jpg')!.own!)), sha(added));
    assert.equal(sha(path.join(s.dir, rows.get(R.cloud)!.copy!)), sha(fetched));
    assert.equal(sha(path.join(s.dir, rows.get(SHARED)!.small!)), sha(fixture('picture-3.jpg')));
    s.named();
  }
});

both(
  'photo sizes and file comparisons agree between backends',
  async (_t, b, f) => {
    const folder = new FolderBackend(f.library);
    const sorted = (c: Comparison) => ({ info: c.info, exact: c.exact.map((g) => [...g].sort()).sort() });
    const sizes = await b.photoSizes(F1);
    assert.deepEqual(sizes, await folder.photoSizes(F1));
    assert.deepEqual(Object.keys(sizes).sort(), [R.again, R.light, R.two].sort());
    const c = await b.compareFiles(F1);
    assert.deepEqual(sorted(c), sorted(await folder.compareFiles(F1)));
    assert.deepEqual(sorted(c).exact, [[R.copy, R.one].sort()]);
    assert.equal(c.info[R.again].size, fs.statSync(fixture('picture-1-smaller.jpg')).size);
  },
  { family: rich },
);

both(
  'mediaFile serves what load() says is there',
  async (_t, b) => {
    let files = 0;
    for (const m of await media(b)) {
      if (m.from === 'Photos') {
        assert.equal(await b.mediaFile(F1, 'Photos', m.name), null);
        continue;
      }
      const want = [[m.from, m.name], ...(m.selected ? [[SELECTED, m.name]] : []), ...(m.clip ? [[ALL, m.clip]] : [])];
      for (const [from, name] of want) {
        const file = await fileOf(b, from as typeof ALL, name);
        assert.ok(fs.statSync(file).isFile(), `${from}/${name}`);
        files++;
      }
    }
    assert.ok(files >= 10);
    if (b.kind === 'store') await assert.rejects(b.mediaFile(F1, ALL, '2030-01-01 00.00.00 nothing.jpg'));
  },
  { family: rich },
);

both(
  'sharing and unsharing say where the photo is now, as load() then shows it',
  async (t, b) => {
    const fetched = path.join(tempDir(t, 'pets-fetched-'), R.cloud);
    fs.copyFileSync(fixture('picture-3.jpg'), fetched);
    const fetch = async () => ({ file: fetched, cloud: 'cloud-1' });
    const steps: [string, boolean][] = [
      [R.light, false],
      [R.two, false],
      [R.cloud, true],
      [R.cafe, true],
      [R.cafe, false],
      [R.cloud, false],
    ];
    for (const [name, on] of steps) {
      const from = await b.setSelected(F1, name, on, fetch);
      assert.equal(from, (await item(b, name)).from, `${on ? 'sharing' : 'unsharing'} ${name}`);
    }
  },
  { family: rich },
);

test('unsharing a photo Photos has says it is in Photos now', async (t) => {
  const tr = trashIn(t);
  const s = await storeOf(t, withShared, {
    thumb: smallPictures(t),
    resolves: async (cloud) => cloud === 'cloud-9',
    trash: tr.trash,
  });
  assert.equal(await s.b.setSelected(F1, SHARED, false), 'Photos');
  assert.equal((await item(s.b, SHARED)).from, 'Photos');
  assert.deepEqual(tr.sent, [SHARED]);
});

test('a copy fetched for another cloud id is never shared', async (t) => {
  const s = await storeOf(t, rich);
  const fetched = path.join(tempDir(t, 'pets-fetched-'), R.cloud);
  fs.copyFileSync(fixture('picture-3.jpg'), fetched);
  await assert.rejects(
    s.b.setSelected(F1, R.cloud, true, async () => ({ file: fetched, cloud: 'cloud-other' })),
    /changed while it was being fetched/,
  );
  const row = s.rows().get(R.cloud)!;
  assert.deepEqual([row.copy, row.own, row.shared], [null, null, 0]);
  await s.b.setSelected(F1, R.cloud, true, async () => ({ file: fetched, cloud: 'cloud-1' }));
  assert.equal(sha(path.join(s.dir, s.rows().get(R.cloud)!.copy!)), sha(fetched));
});

test('the last still of a Live Photo and its clip go together, or neither does', async (t) => {
  const bin = tempDir(t, 'pets-trash-');
  let refuse = true;
  const sent: string[] = [];
  const trash: Trash = async (file) => {
    if (refuse && path.basename(file) === R.liveClip) throw new Error('The Trash is full');
    const to = path.join(bin, String(sent.length));
    fs.mkdirSync(to);
    await fsp.rename(file, path.join(to, path.basename(file)));
    sent.push(path.basename(file));
  };
  const s = await storeOf(t, rich);
  const was = s.rows();
  const files = [was.get(R.live)!.own!, was.get(R.liveClip)!.own!];
  const r = await s.b.trashPhotos(F1, [R.live], trash);
  assert.deepEqual(r.done, []);
  assert.deepEqual(
    r.failed.map((x) => x.name),
    [R.live],
  );
  const kept = s.rows();
  assert.ok(kept.has(R.live) && kept.has(R.liveClip), 'both rows are there');
  for (const f of files) assert.ok(fs.existsSync(path.join(s.dir, f)), `${f} is there`);
  assert.equal((await item(s.b, R.live)).clip, R.liveClip);
  s.named();

  refuse = false;
  sent.length = 0;
  fs.rmSync(bin, { recursive: true, force: true });
  fs.mkdirSync(bin);
  assert.deepEqual(await s.b.trashPhotos(F1, [R.live], trash), { done: [R.live], failed: [] });
  assert.deepEqual(sent, [R.live, R.liveClip]);
  const left = s.rows();
  assert.ok(!left.has(R.live) && !left.has(R.liveClip), 'both rows are gone');
  for (const f of files) assert.ok(!fs.existsSync(path.join(s.dir, f)), `${f} is gone`);
  s.named();
});

test('a small picture made on unsharing never writes over a file that is there', async (t) => {
  const tr = trashIn(t);
  const s = await storeOf(t, withShared, {
    thumb: smallPictures(t),
    resolves: async () => true,
    trash: tr.trash,
  });
  const { id } = s.rows().get(SHARED)!;
  const planted = path.join(s.dir, 'small', `${id}.jpg`);
  fs.mkdirSync(path.dirname(planted), { recursive: true });
  fs.writeFileSync(planted, 'left behind');
  await s.b.setSelected(F1, SHARED, false);
  const row = s.rows().get(SHARED)!;
  assert.ok(row.small && path.join(s.dir, row.small) !== planted, 'a name of its own');
  assert.equal(sha(path.join(s.dir, row.small)), sha(fixture('picture-3.jpg')));
  assert.equal(fs.readFileSync(planted, 'utf8'), 'left behind');
});

test('a folder made for a file is flushed in the folder that names it', async (t) => {
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  fs.mkdirSync(dir);
  const flushed: string[] = [];
  watchFlush((file) => flushed.push(file));
  stopAtEnd(t, () => watchFlush());
  await putFile(dir, fixture('picture-1.jpg'), 'files/1.jpg');
  assert.ok(flushed.includes(dir), 'the store folder, which now names files/ and .incoming/');
  assert.ok(flushed.includes(path.join(dir, 'files')), 'files/, which now names 1.jpg');
  assert.ok(
    flushed.indexOf(dir) < flushed.indexOf(path.join(dir, 'files')),
    'the new folder is in place before its file',
  );
  flushed.length = 0;
  await putFile(dir, fixture('picture-2.jpg'), 'files/2.jpg');
  assert.deepEqual(
    flushed.filter((f) => f === dir),
    [],
    'nothing new to name in the store folder',
  );
  assert.ok(flushed.includes(path.join(dir, 'files')));
});
