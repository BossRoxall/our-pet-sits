// Photos added from outside, as the store keeps them for a lookup in Photos: each file's sum and token, the photos
// still waiting to be looked for, the ones she keeps in this app only, and the record of each add to Photos. On
// rich(f) imported into a store, with a photo only in Selected images that nobody linked.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Settle, Trash, UploadBook, Waiting } from '../../src/main/data/backend.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { type Db, openDb, openReadOnly } from '../../src/main/store/db.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import type { Ref, Spot } from '../../src/shared/types.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { type Family, R, rich } from './backends.ts';
import { F1, F2, makeFamily } from './family.ts';
import { upgradeCheck } from './upgrade.ts';

const T = Date.parse('2031-01-01T09:00:00Z');
const SELECTED = 'Selected images';
const fixture = (name: string) => path.join(import.meta.dirname, '..', 'fixtures', name);
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const byId = <T extends { ref: Ref }>(a: T, b: T) => a.ref.id - b.ref.id;
const bySpot = (a: Spot, b: Spot) => `${a.folder}\n${a.name}`.localeCompare(`${b.folder}\n${b.name}`);

/** Only in Selected images, with no link: someone shared a file she had nowhere else. */
const ONLY_SHARED = '2030-02-06 09.00.00 ONLY SHARED.jpg';
async function family(f: Family) {
  await rich(f);
  fs.copyFileSync(fixture('picture-5.jpg'), path.join(f.dir, SELECTED, ONLY_SHARED));
}

interface Row {
  id: number;
  name: string;
  linked: number;
  cloud: string | null;
  local: string | null;
  local_for: string | null;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
  own: string | null;
  copy: string | null;
  small: string | null;
  small_for: string | null;
  shared: number;
  is_out: number;
  caption: string | null;
  sum: string | null;
  token: string | null;
  app_only: number;
}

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

async function storeOf(t: TestContext) {
  const f = makeFamily(t);
  await family(f);
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  await importFolder(f.root, dir, { ready: true });
  const from = tempDir(t, 'pets-from-');
  const small = path.join(from, 'small.jpg');
  fs.copyFileSync(fixture('picture-3.jpg'), small);
  let made = 0;
  const s = {
    f,
    dir,
    b: new StoreBackend(dir, { thumb: async () => null }),
    /** A small picture, as a lookup would bring one. */
    small,
    get book(): UploadBook {
      assert.ok(s.b.uploads, 'the store has an UploadBook');
      return s.b.uploads;
    },
    reopen() {
      s.b.close();
      s.b = new StoreBackend(dir, { thumb: async () => null });
    },
    read<T>(fn: (db: Db) => T): T {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        return fn(db);
      } finally {
        db.close();
      }
    },
    row(name: string, folder = F1): Row {
      const r = s.read((db) =>
        db.get<Row>('SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?', [
          folder,
          name,
        ]),
      );
      assert.ok(r, `no row for ${name}`);
      return { ...r };
    },
    /** Changes the store as something else would have, meanwhile. */
    write(sql: string, p: (string | number | null)[] = []) {
      const db = openDb(path.join(dir, 'pets.db'));
      try {
        db.run(sql, p);
      } finally {
        db.close();
      }
    },
    /** A file of its own bytes, to add. */
    file(name: string) {
      const file = path.join(tempDir(t, 'pets-new-'), name);
      fs.writeFileSync(file, Buffer.concat([fs.readFileSync(fixture('picture-1.jpg')), Buffer.from(`made ${++made}`)]));
      return file;
    },
    async add(folder: string, ...files: string[]) {
      const r = await s.b.addPhotos(folder, files);
      assert.deepEqual(r.failed, []);
      return r.added;
    },
    async waiting(folder: string, name: string): Promise<Waiting> {
      const [w] = await s.book.uploads([{ folder, name }]);
      assert.ok(w, `${name} is waiting`);
      return w;
    },
  };
  stopAtEnd(t, () => s.b.close());
  return s;
}

/** A link that a lookup would make, with a small picture unless it says otherwise. */
const linkOf = (w: Waiting, cloud: string, more: Partial<Settle['links'][number]> = {}): Settle['links'][number] => ({
  ref: w.ref,
  cloud,
  why: 'chosen',
  ...more,
});

test('an added file’s sum is that of the store’s copy', async (t) => {
  const s = await storeOf(t);
  const file = s.file('IMG_0300.JPG');
  const [a, b] = await s.add(F2, file, file);
  const ra = s.row(a, F2);
  const rb = s.row(b, F2);
  assert.match(ra.own!, new RegExp(`^files/${ra.id}\\.jpg$`));
  assert.equal(ra.sum, sha(path.join(s.dir, ra.own!)));
  assert.equal(ra.sum, sha(file));
  assert.match(ra.token!, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(ra.app_only, 0);
  // The same file can still be added twice: two photos, one sum, two tokens.
  assert.notEqual(a, b);
  assert.equal(rb.sum, ra.sum);
  assert.notEqual(rb.token, ra.token);
});

test('waiting is files that aren’t linked, kept or out', async (t) => {
  const s = await storeOf(t);
  const fresh = [R.one, R.again, R.two, R.heic, R.mp4, R.live, R.liveClip, ONLY_SHARED].map((name) => ({
    folder: F1,
    name,
    fresh: true,
  }));
  assert.deepEqual((await s.book.waiting()).sort(bySpot), [...fresh].sort(bySpot));
  // One kept in this app only, one out, and one linked since; an added one has a sum already.
  const kept = await s.waiting(F1, R.mp4);
  assert.deepEqual(await s.book.settle({ links: [], keep: [kept.ref] }, trashIn(t).trash), [kept.ref]);
  s.write('UPDATE photos SET is_out = 1 WHERE name = ?', [R.heic]);
  await s.b.links.put(new Map([[F1, new Map([[R.live, { cloud: 'cloud-live' }]])]]));
  const [added] = await s.add(F2, s.file('IMG_0301.JPG'));
  const left = fresh
    .filter((w) => ![R.mp4, R.heic, R.live].includes(w.name))
    .concat({ folder: F2, name: added, fresh: false });
  assert.deepEqual((await s.book.waiting()).sort(bySpot), left.sort(bySpot));
});

test('uploads makes a missing sum and token, and keeps them', async (t) => {
  const s = await storeOf(t);
  const before = s.row(R.one);
  assert.deepEqual([before.sum, before.token], [null, null]);
  const got = await s.book.uploads([
    { folder: F1, name: R.cafe },
    { folder: F1, name: R.one },
    { folder: F1, name: ONLY_SHARED },
    { folder: F1, name: R.cloud },
    { folder: F2, name: 'no such photo.jpg' },
  ]);
  const one = s.row(R.one);
  const only = s.row(ONLY_SHARED);
  assert.deepEqual(got, [
    {
      folder: F1,
      name: R.one,
      ref: { id: one.id, token: one.token },
      sum: sha(path.join(s.dir, one.own!)),
      kind: 'photo',
      file: path.join(s.dir, one.own!),
      shared: false,
      hasSmall: false,
      fresh: true,
    },
    {
      folder: F1,
      name: ONLY_SHARED,
      ref: { id: only.id, token: only.token },
      sum: sha(fixture('picture-5.jpg')),
      kind: 'photo',
      file: path.join(s.dir, only.copy!),
      shared: true,
      hasSmall: false,
      fresh: true,
    },
  ]);
  assert.equal(one.sum, sha(fixture('picture-1.jpg')));
  assert.ok(one.token);
  // Asked again, nothing is made anew.
  const again = await s.book.uploads([{ folder: F1, name: R.one }]);
  assert.deepEqual(again, [{ ...got[0], fresh: false }]);
  // All the waiting ones, each with its sum and token kept.
  const all = await s.book.uploads('waiting');
  assert.deepEqual(
    all.map((w) => w.name).sort(),
    [R.one, R.again, R.two, R.heic, R.mp4, R.live, R.liveClip, ONLY_SHARED].sort(),
  );
  for (const w of all) {
    const r = s.row(w.name);
    assert.deepEqual([r.sum, r.token], [w.sum, w.ref.token]);
    assert.equal(w.sum, sha(w.file));
  }
  assert.ok((await s.book.waiting()).every((w) => !w.fresh));
});

test('uploads makes and writes nothing once stopped', async (t) => {
  const s = await storeOf(t);
  await assert.rejects(s.book.uploads('waiting', AbortSignal.abort()), { name: 'AbortError' });
  assert.ok(
    (await s.book.waiting()).every((w) => w.fresh),
    'no sum was written',
  );
});

test('a sum written while uploads reads the files is kept, and that photo is left for the next look', async (t) => {
  const s = await storeOf(t);
  const asked = s.book.uploads([
    { folder: F1, name: R.one },
    { folder: F1, name: R.two },
  ]);
  // The files are read outside the queue, so a change can come first.
  const db = openDb(path.join(s.dir, 'pets.db'));
  try {
    db.run("UPDATE photos SET sum = 'theirs', token = 'their token' WHERE id = ?", [s.row(R.one).id]);
  } finally {
    db.close();
  }
  const got = await asked;
  assert.deepEqual(
    got.map((w) => w.name),
    [R.two],
  );
  assert.deepEqual([s.row(R.one).sum, s.row(R.one).token], ['theirs', 'their token']);
  assert.equal(s.row(R.two).sum, sha(path.join(s.dir, s.row(R.two).own!)));
});

test('a ref names one row only', async (t) => {
  const s = await storeOf(t);
  const { trash } = trashIn(t);
  const file = s.file('IMG_0302.JPG');
  const [name] = await s.add(F2, file);
  const old = await s.waiting(F2, name);
  const own = s.row(name, F2).own!;
  assert.deepEqual((await s.b.trashPhotos(F2, [name], trash)).failed, []);
  assert.ok(!fs.existsSync(path.join(s.dir, own)));
  const [again] = await s.add(F2, file);
  const now = s.row(again, F2);
  // The new photo has the old one's id, so only the token tells them apart.
  assert.equal(now.id, old.ref.id);
  assert.notEqual(now.token, old.ref.token);
  const settled = await s.book.settle(
    { links: [linkOf(old, 'cloud-old', { small: s.small })], keep: [old.ref] },
    trash,
  );
  assert.deepEqual(settled, []);
  assert.deepEqual(s.row(again, F2), now);
});

test('twins finds every photo with the sum, out ones aside', async (t) => {
  const s = await storeOf(t);
  const two = await s.waiting(F1, R.two);
  const [a, b] = await s.add(F2, fixture('picture-2.jpg'), fixture('picture-2.jpg'));
  const wa = await s.waiting(F2, a);
  assert.equal(wa.sum, two.sum);
  await s.book.settle(
    { links: [linkOf(wa, 'cloud-a', { size: [4, 3], at: [1.5, -2.5], small: s.small })], keep: [] },
    trashIn(t).trash,
  );
  const [c] = await s.add(F2, fixture('picture-2.jpg'));
  s.write('UPDATE photos SET is_out = 1 WHERE name = ?', [b]);
  const twins = await s.book.twins([two.sum, 'no-such-sum']);
  assert.deepEqual([...twins.keys()], [two.sum]);
  const rc = s.row(c, F2);
  assert.deepEqual(twins.get(two.sum)!.sort(byId), [
    { folder: F1, name: R.two, ref: two.ref, cloud: null, appOnly: false, waiting: true },
    {
      folder: F2,
      name: a,
      ref: wa.ref,
      cloud: 'cloud-a',
      appOnly: false,
      waiting: false,
      size: [4, 3],
      at: [1.5, -2.5],
    },
    { folder: F2, name: c, ref: { id: rc.id, token: rc.token }, cloud: null, appOnly: false, waiting: true },
  ]);
});

test('settle links a waiting photo and lets its file go', async (t) => {
  const s = await storeOf(t);
  await s.b.changePhotos(F1, [R.one], { caption: 'On the beach', addTags: ['sand', 'sea'] });
  const shown = async () =>
    (await s.b.load())!.entries.find((e) => e.folder === F1)!.media.find((m) => m.name === R.one)!;
  const said = await shown();
  const w = await s.waiting(F1, R.one);
  const before = s.row(R.one);
  const bin = trashIn(t);
  const owned: (string | null)[] = [];
  const trash: Trash = async (file) => {
    owned.push(s.row(R.one).own);
    await bin.trash(file);
  };
  const settled = await s.book.settle(
    {
      links: [linkOf(w, 'cloud-9', { local: 'local-9', size: [4032, 3024], at: [52.31, -0.62], small: s.small })],
      keep: [],
    },
    trash,
  );
  assert.deepEqual(settled, [w.ref]);
  const r = s.row(R.one);
  assert.deepEqual(
    [r.cloud, r.linked, r.own, r.copy, r.sum, r.token, r.app_only],
    ['cloud-9', 1, null, null, w.sum, w.ref.token, 0],
  );
  assert.deepEqual([r.width, r.height, r.lat, r.lng], [4032, 3024, 52.31, -0.62]);
  assert.deepEqual([r.local, r.local_for], ['local-9', 'cloud-9']);
  assert.match(r.small!, new RegExp(`^small/${r.id}-[0-9a-f]{8}\\.jpg$`));
  assert.equal(r.small_for, null);
  assert.equal(sha(path.join(s.dir, r.small!)), sha(s.small));
  // The Trash got a copy under the photo's name while the store still named the file, and then the file went.
  assert.deepEqual(bin.sent, [R.one]);
  assert.deepEqual(owned, [before.own]);
  assert.equal(sha(bin.file(0)), w.sum);
  assert.ok(!fs.existsSync(path.join(s.dir, before.own!)));
  const now = await shown();
  assert.equal(now.from, 'Photos');
  assert.deepEqual([now.caption, now.tags], [said.caption, said.tags]);
  assert.deepEqual([now.caption, now.tags], ['On the beach', ['sand', 'sea']]);
});

test('settle keeps a shared photo’s file', async (t) => {
  const s = await storeOf(t);
  const two = s.row(R.two);
  const again = s.row(R.again);
  const only = s.row(ONLY_SHARED);
  // Shared with only its own file; shared with an edited copy too; and only a shared copy.
  assert.deepEqual([two.shared, !!two.own, two.copy], [1, true, null]);
  assert.deepEqual([again.shared, !!again.own, !!again.copy], [1, true, true]);
  assert.deepEqual([only.shared, only.own, !!only.copy], [1, null, true]);
  const bin = trashIn(t);
  const ws = [await s.waiting(F1, R.two), await s.waiting(F1, R.again), await s.waiting(F1, ONLY_SHARED)];
  const settled = await s.book.settle(
    { links: ws.map((w, i) => linkOf(w, `cloud-s${i}`, { small: s.small })), keep: [] },
    bin.trash,
  );
  assert.deepEqual(
    settled,
    ws.map((w) => w.ref),
  );
  assert.deepEqual([s.row(R.two).own, s.row(R.two).copy], [null, two.own]);
  assert.deepEqual([s.row(R.again).own, s.row(R.again).copy], [null, again.copy]);
  assert.deepEqual([s.row(ONLY_SHARED).own, s.row(ONLY_SHARED).copy], [null, only.copy]);
  // Only the edited one's own file went, and to the Trash first.
  assert.deepEqual(bin.sent, [R.again]);
  assert.ok(!fs.existsSync(path.join(s.dir, again.own!)));
  const media = (await s.b.load())!.entries.find((e) => e.folder === F1)!.media;
  for (const [name, bytes] of [
    [R.two, 'picture-2.jpg'],
    [R.again, 'picture-1.jpg'],
    [ONLY_SHARED, 'picture-5.jpg'],
  ]) {
    assert.equal(media.find((m) => m.name === name)?.from, SELECTED, name);
    assert.equal(sha((await s.b.mediaFile(F1, SELECTED, name))!), sha(fixture(bytes)), name);
  }
});

test('settle refuses what changed', async (t) => {
  const s = await storeOf(t);
  // A link of the entry's with no file here, made before the photos so the last of them has the highest id.
  await s.b.links.put(new Map([[F2, new Map([['2030-03-02 10.00.00 THERE.jpg', { cloud: 'cloud-there' }]])]]));
  const names = await s.add(
    F2,
    ...[
      'out',
      'kept',
      'linked',
      'bare',
      'twin',
      'sure',
      'sending',
      'trash',
      'good',
      'added',
      'twinned',
      'keep',
      'gone',
    ].map((n) => s.file(`IMG_${n}.JPG`)),
  );
  const [out, kept, linked, bare, twin, sure, sending, trashed, good, added, twinned, keep, gone] = names;
  const w = new Map<string, Waiting>();
  for (const n of names) w.set(n, await s.waiting(F2, n));
  const cafe = s.row(R.cafe);
  const bin = trashIn(t);
  const trash: Trash = async (file) => {
    if (path.basename(file) === trashed) throw new Error('the Trash is full');
    await bin.trash(file);
  };
  // What changed meanwhile.
  s.write('UPDATE photos SET is_out = 1 WHERE name = ?', [out]);
  assert.deepEqual(await s.book.settle({ links: [], keep: [w.get(kept)!.ref] }, trash), [w.get(kept)!.ref]);
  await s.b.links.put(new Map([[F2, new Map([[linked, { cloud: 'cloud-meanwhile' }]])]]));
  await s.b.links.put(new Map([[F1, new Map([[R.cafe, { cloud: 'cloud-4b' }]])]]));
  assert.ok(await s.book.claim(w.get(sending)!.sum, T));
  assert.ok(await s.book.claim(w.get(added)!.sum, T));
  assert.ok(await s.book.claim(w.get(keep)!.sum, T));
  // The last added, so a new photo after it is given its id again.
  const goneFile = s.row(gone, F2).own!;
  const goneBytes = fs.readFileSync(path.join(s.dir, goneFile));
  await s.b.trashPhotos(F2, [gone], bin.trash);
  const from = path.join(tempDir(t, 'pets-again-'), 'IMG_gone.JPG');
  fs.writeFileSync(from, goneBytes);
  await s.add(F2, from);
  assert.equal(s.row(gone, F2).id, w.get(gone)!.ref.id);
  const sent = bin.sent.length;

  const rows = new Map(names.map((n) => [n, s.row(n, F2)]));
  const settled = await s.book.settle(
    {
      links: [
        linkOf(w.get(out)!, 'cloud-out', { small: s.small }),
        linkOf(w.get(gone)!, 'cloud-gone', { small: s.small }),
        linkOf(w.get(kept)!, 'cloud-kept', { small: s.small }),
        linkOf(w.get(linked)!, 'cloud-linked', { small: s.small }),
        linkOf(w.get(bare)!, 'cloud-bare'),
        linkOf(w.get(twin)!, 'cloud-4', { why: 'twin', twin: { id: cafe.id, cloud: 'cloud-4' }, small: s.small }),
        linkOf(w.get(sure)!, 'cloud-there', { why: 'sure', small: s.small }),
        linkOf(w.get(sending)!, 'cloud-sending', { small: s.small }),
        linkOf(w.get(trashed)!, 'cloud-trash', { small: s.small }),
        linkOf(w.get(good)!, 'cloud-good', { small: s.small }),
        linkOf(w.get(added)!, 'cloud-added', { why: 'added', small: s.small }),
        linkOf(w.get(twinned)!, 'cloud-4b', { why: 'twin', twin: { id: cafe.id, cloud: 'cloud-4b' }, small: s.small }),
      ],
      keep: [w.get(keep)!.ref, w.get(out)!.ref],
    },
    trash,
  );
  assert.deepEqual(settled, [w.get(good)!.ref, w.get(added)!.ref, w.get(twinned)!.ref]);
  for (const n of [out, gone, kept, linked, bare, twin, sure, sending, trashed, keep])
    assert.deepEqual(s.row(n, F2), rows.get(n), `${n} is as it was`);
  for (const n of [out, kept, bare, twin, sure, sending, trashed, keep])
    assert.ok(fs.existsSync(path.join(s.dir, rows.get(n)!.own!)), `${n} keeps its file`);
  for (const [n, cloud] of [
    [good, 'cloud-good'],
    [added, 'cloud-added'],
    [twinned, 'cloud-4b'],
  ]) {
    const r = s.row(n, F2);
    assert.deepEqual([r.cloud, r.linked, r.own], [cloud, 1, null], n);
    assert.ok(!fs.existsSync(path.join(s.dir, rows.get(n)!.own!)), `${n} let its file go`);
  }
  // A twin gives its size and place when the link has none.
  const tw = s.row(twinned, F2);
  assert.deepEqual([tw.width, tw.height, tw.lat, tw.lng], [cafe.width, cafe.height, cafe.lat, cafe.lng]);
  assert.deepEqual([tw.width, tw.height], [640, 480]);
  // Each link let go was sent to the Trash; the refused one's copy there is the photo's own file still.
  assert.deepEqual(bin.sent.slice(sent).sort(), [good, added, twinned].sort());
});

test('settle writes nothing once stopped', async (t) => {
  const s = await storeOf(t);
  const bin = trashIn(t);
  const first = await s.waiting(F1, R.one);
  const second = await s.waiting(F1, R.heic);
  let release!: () => void;
  const held = new Promise<void>((ok) => {
    release = ok;
  });
  let asked!: () => void;
  const asking = new Promise<void>((ok) => {
    asked = ok;
  });
  const slow: Trash = async (file) => {
    asked();
    await held;
    await bin.trash(file);
  };
  const busy = s.book.settle({ links: [linkOf(first, 'cloud-1st', { small: s.small })], keep: [] }, slow);
  await asking;
  const stop = new AbortController();
  const stopped = s.book.settle(
    { links: [linkOf(second, 'cloud-2nd', { small: s.small })], keep: [second.ref] },
    bin.trash,
    stop.signal,
  );
  stop.abort();
  release();
  assert.deepEqual(await busy, [first.ref]);
  await assert.rejects(stopped);
  const r = s.row(R.heic);
  assert.deepEqual([r.linked, r.cloud, r.app_only, !!r.own], [0, null, 0, true]);
  assert.deepEqual(bin.sent, [R.one]);
  // One stopped before it is even asked writes nothing either.
  const before = new AbortController();
  before.abort();
  await assert.rejects(s.book.settle({ links: [], keep: [second.ref] }, bin.trash, before.signal));
  assert.equal(s.row(R.heic).app_only, 0);
});

test('claim takes each sum once', async (t) => {
  const s = await storeOf(t);
  const bin = trashIn(t);
  const file = s.file('IMG_0400.JPG');
  const [a, b] = await s.add(F2, file, file);
  const [wa, wb] = [await s.waiting(F2, a), await s.waiting(F2, b)];
  const adds = () => s.read((db) => db.all('SELECT * FROM photo_adds ORDER BY sum').map((r) => ({ ...(r as object) })));
  const claimed = await s.book.claim(wa.sum, T);
  assert.deepEqual(
    claimed?.sort(byId),
    [wa, wb].map((w) => ({ ...w, fresh: false })),
  );
  assert.deepEqual(adds(), [{ sum: wa.sum, started: T, outcome: null, local: null, cloud: null }]);
  assert.equal(await s.book.claim(wb.sum, T + 1), null);
  assert.deepEqual(
    await s.book.adds([wa.sum, 'no-such-sum']),
    new Map([[wa.sum, { sum: wa.sum, outcome: null, local: null, cloud: null }]]),
  );
  // A failed add lets it be claimed again; a made one is written down.
  await s.book.added(wa.sum, { failed: true });
  assert.deepEqual(adds(), []);
  assert.ok(await s.book.claim(wa.sum, T + 2));
  await s.book.added(wa.sum, { local: 'local-a', cloud: 'cloud-a' });
  assert.deepEqual(adds(), [{ sum: wa.sum, started: T + 2, outcome: 'made', local: 'local-a', cloud: 'cloud-a' }]);
  // A sum with a linked photo, or one kept in this app only, isn't claimed.
  const [linked, kept] = await s.add(F2, s.file('IMG_0401.JPG'), s.file('IMG_0402.JPG'));
  const [wl, wk] = [await s.waiting(F2, linked), await s.waiting(F2, kept)];
  await s.book.settle({ links: [linkOf(wl, 'cloud-l', { small: s.small })], keep: [wk.ref] }, bin.trash);
  assert.equal(await s.book.claim(wl.sum, T), null);
  assert.equal(await s.book.claim(wk.sum, T), null);
  assert.equal(adds().length, 1);
  // An add Photos never answered is unknown.
  const [other] = await s.add(F2, s.file('IMG_0403.JPG'));
  const wo = await s.waiting(F2, other);
  assert.deepEqual(await s.book.claim(wo.sum, T), [{ ...wo, fresh: false }]);
  await s.book.added(wo.sum, { unknown: true });
  assert.deepEqual((await s.book.adds([wo.sum])).get(wo.sum), {
    sum: wo.sum,
    outcome: 'unknown',
    local: null,
    cloud: null,
  });
});

test('a link keeps the small picture a photo has', async (t) => {
  const s = await storeOf(t);
  const before = s.row(R.one);
  // A small picture made from her own file: the photo itself.
  const kept = `small/${before.id}-made.jpg`;
  fs.copyFileSync(fixture('picture-4.jpg'), path.join(s.dir, kept));
  s.write('UPDATE photos SET small = ? WHERE id = ?', [kept, before.id]);
  const w = await s.waiting(F1, R.one);
  assert.equal(w.hasSmall, true);
  const smalls = () => fs.readdirSync(path.join(s.dir, 'small')).filter((n) => n.startsWith(`${before.id}-`));
  assert.deepEqual(
    await s.book.settle({ links: [linkOf(w, 'cloud-k', { small: s.small })], keep: [] }, trashIn(t).trash),
    [w.ref],
  );
  const r = s.row(R.one);
  assert.deepEqual([r.linked, r.cloud, r.small, r.small_for], [1, 'cloud-k', kept, null]);
  assert.equal(sha(path.join(s.dir, kept)), sha(fixture('picture-4.jpg')));
  assert.deepEqual(smalls(), [`${before.id}-made.jpg`]);
  // The one it was given is the caller's, and stays where it was.
  assert.ok(fs.existsSync(s.small));
});

test('claim answers null for a sum with no photo waiting, and writes nothing', async (t) => {
  const s = await storeOf(t);
  const adds = () => s.read((db) => db.all('SELECT * FROM photo_adds'));
  const [out, gone] = await s.add(F2, s.file('IMG_0600.JPG'), s.file('IMG_0601.JPG'));
  const [wo, wg] = [await s.waiting(F2, out), await s.waiting(F2, gone)];
  // Taken out, and deleted, between the read and the claim.
  s.write('UPDATE photos SET is_out = 1 WHERE id = ?', [wo.ref.id]);
  assert.deepEqual((await s.b.trashPhotos(F2, [gone], trashIn(t).trash)).failed, []);
  assert.equal(await s.book.claim(wo.sum, T), null);
  assert.equal(await s.book.claim(wg.sum, T), null);
  assert.deepEqual(adds(), []);
});

test('an add left unfinished is unknown when the store opens again', async (t) => {
  const s = await storeOf(t);
  const [a, b] = await s.add(F2, s.file('IMG_0500.JPG'), s.file('IMG_0501.JPG'));
  const [wa, wb] = [await s.waiting(F2, a), await s.waiting(F2, b)];
  await s.book.claim(wa.sum, T);
  await s.book.claim(wb.sum, T);
  await s.book.added(wb.sum, { local: 'local-b' });
  s.reopen();
  const adds = await s.book.adds([wa.sum, wb.sum]);
  assert.deepEqual(adds.get(wa.sum), { sum: wa.sum, outcome: 'unknown', local: null, cloud: null });
  assert.deepEqual(adds.get(wb.sum), { sum: wb.sum, outcome: 'made', local: 'local-b', cloud: null });
});

test('0004 keeps every row', () => {
  const dump = (db: Db) => db.all<Record<string, unknown>>('SELECT * FROM photos ORDER BY id').map((r) => ({ ...r }));
  let before: ReturnType<typeof dump>;
  let misses: unknown[];
  upgradeCheck(
    MIGRATIONS.slice(0, 3),
    MIGRATIONS,
    (db) => {
      db.run(
        "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
      );
      db.run(
        `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, local, local_for, width, height, lat, lng, own, copy,
           small, small_for, shared, caption, print)
         VALUES(1, 1, 'p.jpg', 'photo', 1, 'c', 'l', 'c', 4, 3, 1.5, -2.5, 'files/1.jpg', 'files/1-shared.jpg',
           'small/1.jpg', 'c', 1, 'Hello', 'p.jpg')`,
      );
      db.run(
        "INSERT INTO photos(id, sit_id, name, kind, linked, is_out, is_none) VALUES(2, 1, 'q.mov', 'video', 1, 1, 1)",
      );
      db.run("INSERT INTO photos(id, sit_id, name, kind, own) VALUES(3, 1, 'r.jpg', 'photo', 'files/3.jpg')");
      db.run("INSERT INTO link_misses VALUES(1, 'c', 1, 'a', 2, 'b')");
      before = dump(db);
      misses = db.all('SELECT * FROM link_misses').map((r) => ({ ...(r as object) }));
    },
    (db) => {
      const after = dump(db);
      assert.equal(before.length, 3);
      assert.deepEqual(
        after.map(({ sum, token, app_only, ...rest }) => {
          assert.deepEqual([sum, token, app_only], [null, null, 0]);
          return rest;
        }),
        before,
      );
      assert.deepEqual(
        db.all('SELECT * FROM link_misses').map((r) => ({ ...(r as object) })),
        misses,
      );
      assert.deepEqual(db.all('SELECT * FROM photo_adds'), []);
    },
  );
});
