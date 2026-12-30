// Looking for photos added from outside in Photos, adding them to it, and keeping them in this app only, against a
// store made from an invented folder and the fake helper. Nothing here touches a real Photos library.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Trash, UploadBook } from '../../src/main/data/backend.ts';
import { type Item, Photos, PhotosError } from '../../src/main/photos.ts';
import { oneAtATime } from '../../src/main/safely.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { openReadOnly } from '../../src/main/store/db.ts';
import { importFolder } from '../../src/main/store/import.ts';
import {
  addToPhotos,
  keepInApp,
  linkChosen,
  lookUp,
  MAX_SAME_SIZE,
  type Thumb,
  type Which,
} from '../../src/main/uploads.ts';
import { clock } from '../../src/shared/photo-match.ts';
import { NEAR, SURE } from '../../src/shared/similar.ts';
import type { Group, Ref, UploadsFound, UploadsLook } from '../../src/shared/types.ts';
import { stampExif } from '../exif.ts';
import { flip, rgbaFor } from '../prints.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { F1, F2, makeFamily } from './family.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const fixture = (name: string) => path.join(import.meta.dirname, '..', 'fixtures', name);
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const b64 = (rgba: Uint8ClampedArray) => Buffer.from(rgba).toString('base64');
const W = '2030-02-02 11.00.00';
const AT = clock(`${W} x.jpg`)!;
/** A print, and one that is between SURE and NEAR from it, whatever those are set to. */
const BITS = Uint8Array.from({ length: 256 }, (_, i) => ((i * 7) % 3 === 0 ? 1 : 0));
const PRINT = b64(rgbaFor(BITS));
const NEARBY = b64(rgbaFor(flip(BITS, Math.round((SURE.bits + NEAR.bits) / 2))));

type Ph = Parameters<typeof lookUp>[2];
interface Row {
  id: number;
  name: string;
  linked: number;
  cloud: string | null;
  local: string | null;
  own: string | null;
  small: string | null;
  sum: string | null;
  token: string | null;
  app_only: number;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
}
interface Lib {
  may?: string;
  items: (Partial<Item> & { id: string; file?: string; [more: string]: unknown })[];
  [more: string]: unknown;
}

async function world(t: TestContext, more: Partial<Lib> = {}) {
  const f = makeFamily(t);
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  await importFolder(f.root, dir, { ready: true });
  const lib = tempDir(t, 'pets-photos-');
  const libFile = path.join(lib, 'library.json');
  fs.writeFileSync(libFile, JSON.stringify({ may: 'yes', items: [], ...more }));
  const photos = new Photos([process.execPath, FAKE, lib]);
  stopAtEnd(t, () => photos.stop());
  const bin = tempDir(t, 'pets-trash-');
  const sent: string[] = [];
  const trash: Trash = async (file) => {
    const to = path.join(bin, String(sent.length));
    fs.mkdirSync(to);
    await fsp.rename(file, path.join(to, path.basename(file)));
    sent.push(path.basename(file));
  };
  const smalls = tempDir(t, 'pets-smalls-');
  let thumbs = 0;
  let breakThumbs = 0;
  const thumb: Thumb = async (file) => {
    if (breakThumbs > 0) {
      breakThumbs--;
      throw new Error('no small picture');
    }
    const out = path.join(smalls, `${++thumbs}.jpg`);
    fs.copyFileSync(file, out);
    return out;
  };
  const files = tempDir(t, 'pets-new-');
  let made = 0;
  let b = new StoreBackend(dir);
  stopAtEnd(t, () => b.close());
  const w = {
    dir,
    lib,
    photos: photos as Ph & Photos,
    trash,
    sent,
    thumb,
    get b() {
      return b;
    },
    get book(): UploadBook {
      return b.uploads;
    },
    breakThumbs(n: number) {
      breakThumbs = n;
    },
    reopen() {
      b.close();
      b = new StoreBackend(dir);
    },
    library(): Lib {
      return JSON.parse(fs.readFileSync(libFile, 'utf8'));
    },
    set(change: Partial<Lib>) {
      fs.writeFileSync(libFile, JSON.stringify({ ...w.library(), ...change }));
    },
    /** What the helper was asked, request by request. */
    asked(): Record<string, unknown>[] {
      const file = path.join(lib, 'asked.txt');
      return fs.existsSync(file)
        ? fs
            .readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l))
        : [];
    },
    forget() {
      fs.rmSync(path.join(lib, 'asked.txt'), { force: true });
    },
    /** A file of its own bytes, named `name`, from a fixture. */
    file(name: string, from = 'picture-1.jpg') {
      const file = path.join(files, String(++made), name);
      fs.mkdirSync(path.dirname(file));
      fs.writeFileSync(file, Buffer.concat([fs.readFileSync(fixture(from)), Buffer.from(`made ${made}`)]));
      return file;
    },
    /** An item in Photos made from the same bytes as `file`. */
    inPhotos(file: string | null, item: Lib['items'][number]) {
      let copy: string | undefined;
      if (file) {
        copy = `${item.id}${path.extname(file)}`;
        fs.copyFileSync(file, path.join(lib, copy));
      }
      const { items } = w.library();
      w.set({ items: [...items, { kind: 'photo', size: [40, 30], name: 'IMG_0100.JPG', ...item, file: copy }] });
    },
    async add(folder: string, ...some: string[]) {
      const r = await b.addPhotos(folder, some);
      assert.deepEqual(r.failed, []);
      return r.added;
    },
    rows(): Row[] {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        return db.all<Row>('SELECT * FROM photos ORDER BY id').map((r) => ({ ...r }));
      } finally {
        db.close();
      }
    },
    row(name: string, folder = F1): Row | undefined {
      const db = openReadOnly(path.join(dir, 'pets.db'));
      try {
        const r = db.get<Row>(
          'SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?',
          [folder, name],
        );
        return r && { ...r };
      } finally {
        db.close();
      }
    },
    ref(name: string, folder = F1): Ref {
      const r = w.row(name, folder);
      assert.ok(r, `no row for ${name}`);
      return { id: r.id, token: r.token! };
    },
    look(which: Which, o: { photos?: Ph; signal?: AbortSignal; book?: UploadBook } = {}) {
      return lookUp(o.book ?? b.uploads, b.links, o.photos ?? photos, which, { trash, thumb, signal: o.signal });
    },
    addAll(groups: Group[], o: { photos?: Pick<Photos, 'may' | 'add'>; within?: number } = {}) {
      return addToPhotos(b.uploads, o.photos ?? photos, groups, { trash, thumb, within: o.within });
    },
    /** Links a photo as she would have chosen it. */
    async linkAs(name: string, folder: string, cloud: string) {
      const small = path.join(smalls, `linked-${++thumbs}.jpg`);
      fs.copyFileSync(fixture('picture-3.jpg'), small);
      const written = await b.uploads.settle(
        { links: [{ ref: w.ref(name, folder), cloud, why: 'chosen', small }], keep: [] },
        trash,
      );
      assert.equal(written.length, 1);
    },
  };
  return w;
}

/** The helper, with some of its answers changed. */
function wrap(photos: Photos, over: Partial<Photos>): Photos {
  return new Proxy(photos, {
    get(target, key) {
      if (key in over) return over[key as keyof Photos];
      const v = Reflect.get(target, key);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

const found = (r: UploadsLook): UploadsFound => {
  assert.ok(!('skipped' in r), `skipped: ${JSON.stringify(r)}`);
  return r;
};
const prints = (w: { asked(): Record<string, unknown>[] }) => w.asked().filter((q) => q.do === 'print');
const linkedTo = (r: Row | undefined) => (r?.linked ? r.cloud : null);
const waiting = (r: Row | undefined) => !!r && !r.linked && r.cloud === null && r.own !== null && !r.app_only;

// ---------- finding ----------

test('an upload that is in Photos is linked', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r, { looked: 1, found: 1, near: [], left: [], unsure: [] });
  const row = w.row(name)!;
  assert.equal(linkedTo(row), 'c1');
  assert.equal(row.own, null);
  assert.ok(row.small && fs.existsSync(path.join(w.dir, row.small)), 'it has a small picture');
  assert.deepEqual(w.sent, [name], 'a copy of her file went to the Trash');
});

test('a near one is offered and nothing is linked', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.set({ prints: { [sha(file)]: PRINT } });
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: NEARBY });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 0);
  assert.equal(r.near.length, 1);
  assert.deepEqual(r.near[0], {
    folder: F1,
    name,
    refs: [w.ref(name)],
    like: [{ id: 'p1', cloud: 'c1', name: 'IMG_0100.JPG', taken: AT, size: [40, 30], why: 'name' }],
  });
  assert.ok(waiting(w.row(name)));
});

test('one not in Photos is left', async (t) => {
  const w = await world(t);
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r, { looked: 1, found: 0, near: [], left: [{ folder: F1, name, refs: [w.ref(name)] }], unsure: [] });
  assert.ok(waiting(w.row(name)));
});

test('an undated photo is found by its size', async (t) => {
  const w = await world(t);
  const file = w.file('IMG_0101.JPG');
  w.set({ sizes: { [sha(file)]: [80, 60] } });
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: 12345, size: [60, 80], name: 'IMG_0101.JPG' });
  const [name] = await w.add(F1, file);
  assert.equal(name, 'IMG_0101.JPG');
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 1);
  assert.equal(linkedTo(w.row(name)), 'c1');
  const finds = w.asked().filter((q) => q.do === 'list');
  assert.equal(finds.length, 1);
  assert.equal(finds[0].w, 80);
  assert.equal(finds[0].h, 60);
  assert.equal(finds[0].limit, MAX_SAME_SIZE + 1);
  assert.equal(finds[0].from, undefined);
});

test('too many of one size is unsure', async (t) => {
  const w = await world(t);
  const file = w.file('IMG_0101.JPG');
  const items = Array.from({ length: MAX_SAME_SIZE + 1 }, (_, i) => ({
    id: `p${i}`,
    cloud: `c${i}`,
    kind: 'photo' as const,
    taken: 1000 + i,
    size: [40, 30] as [number, number],
    print: PRINT,
  }));
  w.set({ items });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r.unsure, [{ folder: F1, name, refs: [w.ref(name)] }]);
  assert.deepEqual(
    prints(w).filter((q) => q.id !== undefined),
    [],
  );
  assert.ok(waiting(w.row(name)));
});

test('a video is never linked by itself', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0102.MOV`, 'clip.mp4');
  w.inPhotos(file, { id: 'v1', cloud: 'cv', kind: 'video', taken: AT, duration: 3, name: 'IMG_0102.MOV' });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 0);
  assert.equal(r.near.length, 1);
  assert.equal(r.near[0].like[0].cloud, 'cv');
  assert.ok(waiting(w.row(name)));
});

test('places that disagree keep it from being sure', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0103.HEIC`, 'phone-on-its-side.heic');
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT, at: [10, 10], name: 'IMG_0103.HEIC' });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 0);
  assert.ok(waiting(w.row(name)));
});

// ---------- the same picture twice ----------

test('files with the same sum go together', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [a, b] = await w.add(F1, file, file);
  const [c] = await w.add(F2, file);
  const r = found(
    await w.look([
      { folder: F1, name: a },
      { folder: F1, name: b },
      { folder: F2, name: c },
    ]),
  );
  assert.equal(r.looked, 1);
  assert.equal(r.found, 1);
  assert.equal(prints(w).filter((q) => q.path !== undefined).length, 1);
  assert.deepEqual([linkedTo(w.row(a)), linkedTo(w.row(b)), linkedTo(w.row(c, F2))], ['c1', 'c1', 'c1']);
});

test('one already linked elsewhere follows its link', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  const [earlier] = await w.add(F2, file);
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: 5 });
  await w.linkAs(earlier, F2, 'c1');
  const [name] = await w.add(F1, file);
  w.forget();
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 1);
  assert.equal(linkedTo(w.row(name)), 'c1');
  assert.deepEqual(
    w.asked().filter((q) => q.do === 'list' || q.do === 'print'),
    [],
  );
});

test('an item another upload is linked to is near, not sure', async (t) => {
  const w = await world(t);
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: PRINT });
  const first = w.file(`${W} IMG_0100.JPG`);
  const other = w.file(`${W} IMG_0100.JPG`);
  w.set({ prints: { [sha(first)]: PRINT, [sha(other)]: PRINT } });
  const [a] = await w.add(F1, first);
  assert.equal(found(await w.look([{ folder: F1, name: a }])).found, 1);
  assert.equal(linkedTo(w.row(a)), 'c1');
  // Other bytes, in another entry, in a later lookup: c1 is another photo's already.
  const [b] = await w.add(F2, other);
  const r = found(await w.look([{ folder: F2, name: b }]));
  assert.equal(r.found, 0);
  assert.deepEqual(
    r.near.map((n) => n.like.map((l) => [l.cloud, l.why])),
    [[['c1', 'two']]],
  );
  assert.ok(waiting(w.row(b, F2)));
  assert.deepEqual(w.sent, [a], 'only the first file went to the Trash');
});

test('an item linked only straight from Photos can still be sure', async (t) => {
  const w = await world(t);
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: PRINT });
  await w.b.links.add(F1, [[`${W} IMG_0100.JPG`, { cloud: 'c1' }]]);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.set({ prints: { [sha(file)]: PRINT } });
  const [name] = await w.add(F2, file);
  const r = found(await w.look([{ folder: F2, name }]));
  assert.equal(r.found, 1);
  assert.equal(linkedTo(w.row(name, F2)), 'c1');
});

test('an add whose item is gone from Photos is unsure', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  const [a] = await w.add(F1, file);
  assert.equal((await w.addAll([{ folder: F1, name: a, refs: [w.ref(a)] }])).added, 1);
  assert.equal(linkedTo(w.row(a)), 'added-cloud-1');
  // She deleted it in Photos, then added the same file to another entry.
  w.set({ items: [] });
  const [b] = await w.add(F2, file);
  const r = found(await w.look([{ folder: F2, name: b }]));
  assert.deepEqual(r, {
    looked: 1,
    found: 0,
    near: [],
    left: [],
    unsure: [{ folder: F2, name: b, refs: [w.ref(b, F2)] }],
  });
  assert.ok(waiting(w.row(b, F2)));
  assert.equal(w.sent.length, 1, 'her second file stays');
  // With no clear answer from Photos, it is unsure too.
  w.set({ unsure: ['added-cloud-1'] });
  assert.equal(found(await w.look([{ folder: F2, name: b }])).unsure.length, 1);
  assert.ok(waiting(w.row(b, F2)));
});

test('a twin whose link is gone is looked for', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  const [earlier] = await w.add(F2, file);
  await w.linkAs(earlier, F2, 'c1');
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r.left, [{ folder: F1, name, refs: [w.ref(name)] }]);
  w.set({ unsure: ['c1'] });
  const again = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(again.unsure, [{ folder: F1, name, refs: [w.ref(name)] }]);
  assert.deepEqual(again.left, []);
  assert.ok(waiting(w.row(name)));
});

test('one whose twin was kept is kept', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  const [earlier] = await w.add(F2, file);
  assert.equal(await keepInApp(w.book, [w.ref(earlier, F2)]), 1);
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r, { looked: 1, found: 0, near: [], left: [], unsure: [] });
  assert.equal(w.row(name)!.app_only, 1);
});

test('a resized copy of a photo the entry already has is near, not left', async (t) => {
  const w = await world(t);
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, size: [80, 60], print: PRINT });
  await w.b.links.add(F1, [[`${W} IMG_0104.JPG`, { cloud: 'c1' }]]);
  const file = w.file(`${W} IMG_0104 small.JPG`);
  w.set({ prints: { [sha(file)]: PRINT } });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r.left, []);
  assert.equal(r.near.length, 1);
  assert.equal(r.near[0].like[0].why, 'here');
  assert.ok(waiting(w.row(name)));
});

test('two dialogs, one file, one add', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  const [a] = await w.add(F1, file);
  const one = found(await w.look([{ folder: F1, name: a }]));
  const [b] = await w.add(F2, file);
  const two = found(await w.look([{ folder: F2, name: b }]));
  assert.equal(one.left.length, 1);
  assert.equal(two.left.length, 1);
  assert.deepEqual(await w.addAll(one.left), { added: 1, failed: 0, unknown: 0, noCloud: 0 });
  assert.deepEqual(await w.addAll(two.left), { added: 0, failed: 0, unknown: 0, noCloud: 0 });
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
  assert.deepEqual([linkedTo(w.row(a)), linkedTo(w.row(b, F2))], ['added-cloud-1', 'added-cloud-1']);
});

// ---------- what can't be seen ----------

test('a failure names no photo or place', async (t) => {
  const w = await world(t);
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const secret = '/Users/someone/Pictures/2030-02-02 11.00.00 IMG_0100.JPG';
  for (const [error, why] of [
    [new Error(`ENOENT: no such file, open '${secret}'`), 'failed'],
    [new PhotosError('offline'), 'offline'],
  ] as const) {
    const photos = wrap(w.photos, {
      list: async () => {
        throw error;
      },
    });
    const r = await w.look([{ folder: F1, name }], { photos });
    assert.deepEqual(r, { skipped: 'failed', why });
    assert.ok(!JSON.stringify(r).includes('Pictures'));
  }
});

test('an unreadable candidate makes it unsure', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT, unreadable: true });
  w.inPhotos(null, { id: 'p2', cloud: 'c2', taken: AT, print: NEARBY });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r, { looked: 1, found: 0, near: [], left: [], unsure: [{ folder: F1, name, refs: [w.ref(name)] }] });
  assert.ok(waiting(w.row(name)));
});

test('an item with no cloud id makes it unsure', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', taken: AT });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.unsure.length, 1);
  assert.equal(r.found, 0);
  assert.ok(waiting(w.row(name)));
});

test('without full access nothing happens', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const before = w.rows();
  for (const may of ['some', 'no', 'ask']) {
    w.set({ may });
    assert.deepEqual(await w.look('waiting'), { skipped: 'not allowed' });
    assert.deepEqual(await w.addAll([{ folder: F1, name, refs: [w.ref(name)] }]), {
      added: 0,
      failed: 1,
      unknown: 0,
      noCloud: 0,
    });
    assert.equal(await linkChosen(w.book, w.photos, [{ refs: [w.ref(name)], cloud: 'c1' }], w), 0);
  }
  assert.deepEqual(w.rows(), before);
  assert.deepEqual(await lookUp(undefined, w.b.links, w.photos, 'waiting', w), { skipped: 'not a store' });
});

test('access taken away before the settle writes nothing', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const photos = wrap(w.photos, {
    print: (of, signal) => {
      if ('id' in of) w.set({ may: 'some' });
      return w.photos.print(of, signal);
    },
  });
  assert.deepEqual(await w.look([{ folder: F1, name }], { photos }), { skipped: 'not allowed' });
  assert.ok(waiting(w.row(name)));
  assert.deepEqual(w.sent, []);
});

test('a stopped lookup writes nothing', async (t) => {
  const w = await world(t, { slow: 300 });
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  // One whose twin is linked, and one whose twin is kept.
  const followed = w.file(`${W} IMG_0105.JPG`);
  const [linked] = await w.add(F2, followed);
  await w.linkAs(linked, F2, 'c1');
  const [follower] = await w.add(F1, followed);
  const kept = w.file(`${W} IMG_0106.JPG`);
  const [keeper] = await w.add(F2, kept);
  await keepInApp(w.book, [w.ref(keeper, F2)]);
  const [keptToo] = await w.add(F1, kept);
  const stop = new AbortController();
  const photos = wrap(w.photos, {
    list: (...a) => {
      setTimeout(() => stop.abort(), 30);
      return w.photos.list(...a);
    },
  });
  const r = await w.look(
    [
      { folder: F1, name },
      { folder: F1, name: follower },
      { folder: F1, name: keptToo },
    ],
    { photos, signal: stop.signal },
  );
  assert.deepEqual(r, { skipped: 'stopped' });
  for (const n of [name, follower, keptToo]) assert.ok(waiting(w.row(n)), `${n} is still waiting`);
});

test('a stop while the settle waits for the queue writes nothing', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const stop = new AbortController();
  const gate = Promise.withResolvers<void>();
  const hold = oneAtATime(() => gate.promise);
  const book = new Proxy(w.book, {
    get(target, key) {
      const v = Reflect.get(target, key);
      if (key !== 'settle') return typeof v === 'function' ? v.bind(target) : v;
      return (...a: Parameters<UploadBook['settle']>) => {
        const held = hold();
        const p = target.settle(...a);
        stop.abort();
        gate.resolve();
        return held.then(() => p);
      };
    },
  });
  assert.deepEqual(await w.look([{ folder: F1, name }], { book, signal: stop.signal }), { skipped: 'stopped' });
  assert.ok(waiting(w.row(name)));
  assert.deepEqual(w.sent, []);
});

// ---------- changes during a lookup ----------

test('a photo taken out while it is looked for isn’t linked', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const photos = wrap(w.photos, {
    list: async (...a) => {
      const r = await w.b.trashPhotos(F1, [name], w.trash);
      assert.deepEqual(r.done, [name]);
      return w.photos.list(...a);
    },
  });
  const r = found(await w.look([{ folder: F1, name }], { photos }));
  assert.equal(r.found, 0);
  assert.equal(linkedTo(w.row(name)), null);
  assert.ok(!w.rows().some((x) => x.cloud === 'c1'));
});

test('a replacement of the same bytes is untouched', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.inPhotos(file, { id: 'p1', cloud: 'c1', taken: AT });
  const [name] = await w.add(F1, file);
  const old = w.ref(name);
  const photos = wrap(w.photos, {
    list: async (...a) => {
      await w.b.trashPhotos(F1, [name], w.trash);
      await w.add(F1, file);
      return w.photos.list(...a);
    },
  });
  const r = found(await w.look([{ folder: F1, name }], { photos }));
  assert.equal(r.found, 0);
  const now = w.row(name)!;
  assert.notDeepEqual({ id: now.id, token: now.token }, old);
  assert.ok(waiting(now));
  assert.ok(fs.existsSync(path.join(w.dir, now.own!)));
});

test('a chosen item deleted from Photos isn’t linked', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.set({ prints: { [sha(file)]: PRINT } });
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: NEARBY });
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  const [near] = r.near;
  w.set({ items: [] });
  assert.equal(await linkChosen(w.book, w.photos, [{ refs: near.refs, cloud: near.like[0].cloud }], w), 0);
  const row = w.row(name)!;
  assert.ok(waiting(row));
  assert.ok(fs.existsSync(path.join(w.dir, row.own!)));
});

// ---------- adding ----------

test('adding puts it in Photos once and links it', async (t) => {
  const w = await world(t);
  const one = w.file(`${W} IMG_0100.JPG`);
  const two = w.file(`${W} IMG_0101.JPG`);
  const [a, b] = await w.add(F1, one, one);
  const [c] = await w.add(F2, two);
  const r = found(
    await w.look([
      { folder: F1, name: a },
      { folder: F2, name: c },
    ]),
  );
  assert.equal(r.left.length, 2);
  assert.deepEqual(await w.addAll(r.left), { added: 2, failed: 0, unknown: 0, noCloud: 0 });
  const added = w.library().items.filter((i) => i.id.startsWith('added-'));
  // Each is named as its group's first photo, without the stamp in front.
  assert.deepEqual(added.map((i) => i.name).sort(), r.left.map((g) => g.name.slice(W.length + 1)).sort());
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 2);
  const clouds = [linkedTo(w.row(a)), linkedTo(w.row(b)), linkedTo(w.row(c, F2))];
  assert.equal(clouds[0], clouds[1]);
  assert.deepEqual(new Set(clouds), new Set(added.map((i) => i.cloud)));
  assert.equal(w.row(a)!.local, w.library().items.find((i) => i.cloud === clouds[0])!.id);
});

test('two adds at once send one', async (t) => {
  const w = await world(t);
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const group = { folder: F1, name, refs: [w.ref(name)] };
  const [x, y] = await Promise.all([w.addAll([group]), w.addAll([group])]);
  assert.equal(x.added + y.added, 1);
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
  assert.equal(linkedTo(w.row(name)), 'added-cloud-1');
});

test('an add whose answer was lost is never sent again', async (t) => {
  // Photos made it, at the time in its name, so a lookup finds it.
  {
    const w = await world(t, { addLost: true, addTaken: AT });
    const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
    const group = { folder: F1, name, refs: [w.ref(name)] };
    assert.deepEqual(await w.addAll([group], { within: 300 }), { added: 0, failed: 0, unknown: 1, noCloud: 0 });
    const sum = w.row(name)!.sum!;
    assert.equal((await w.book.adds([sum])).get(sum)?.outcome, 'unknown');
    assert.deepEqual(await w.addAll([group], { within: 300 }), { added: 0, failed: 0, unknown: 0, noCloud: 0 });
    const r = found(await w.look([{ folder: F1, name }]));
    assert.equal(r.found, 1);
    assert.equal(linkedTo(w.row(name)), 'added-cloud-1');
    assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
  }
  // Photos made it at another time, so nothing fits: it isn't offered for adding again.
  {
    const w = await world(t, { addLost: true });
    const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
    const group = { folder: F1, name, refs: [w.ref(name)] };
    assert.equal((await w.addAll([group], { within: 300 })).unknown, 1);
    const r = found(await w.look([{ folder: F1, name }]));
    assert.deepEqual(r.left, []);
    assert.deepEqual(r.unsure, [group]);
    assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
  }
});

test('an add whose answer was lost offers the near ones, and never adding', async (t) => {
  const w = await world(t, { addLost: true });
  const file = w.file(`${W} IMG_0100.JPG`);
  const [name] = await w.add(F1, file);
  const group = { folder: F1, name, refs: [w.ref(name)] };
  assert.equal((await w.addAll([group], { within: 300 })).unknown, 1);
  w.set({ prints: { [sha(file)]: PRINT } });
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: NEARBY });
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r.near, [
    {
      ...group,
      like: [{ id: 'p1', cloud: 'c1', name: 'IMG_0100.JPG', taken: AT, size: [40, 30], why: 'name' }],
      noAdd: true,
    },
  ]);
  assert.deepEqual([r.left, r.unsure], [[], []]);
  assert.ok(waiting(w.row(name)));
});

test('another copy of a picture dated only by the plain date tag is found after it was added', async (t) => {
  // Photos dates the item it makes by the file, not by that tag, so the time in the name finds nothing.
  const w = await world(t);
  const [a, b] = [w.file('web-a.jpg'), w.file('web-b.jpg')];
  for (const f of [a, b]) stampExif(f, { plain: '2030:02:02 11:00:00' });
  w.set({ prints: { [sha(a)]: PRINT, [sha(b)]: PRINT } });
  const [na] = await w.add(F1, a);
  assert.equal(na, `${W} web-a.jpg`);
  const ga = { folder: F1, name: na, refs: [w.ref(na)] };
  assert.deepEqual(found(await w.look([{ folder: F1, name: na }])).left, [ga]);
  assert.equal((await w.addAll([ga])).added, 1);
  const [nb] = await w.add(F2, b);
  const r = found(await w.look([{ folder: F2, name: nb }]));
  assert.deepEqual(r.left, []);
  assert.deepEqual(r.unsure, []);
  assert.deepEqual(
    r.near.map((n) => n.like.map((l) => l.id)),
    [['added-1']],
  );
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
});

test('an add with only a local id is linked by the next lookup', async (t) => {
  const w = await world(t, { addNoCloud: true });
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const group = { folder: F1, name, refs: [w.ref(name)] };
  assert.deepEqual(await w.addAll([group]), { added: 1, failed: 0, unknown: 0, noCloud: 1 });
  assert.ok(waiting(w.row(name)));
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 1);
  assert.equal(linkedTo(w.row(name)), 'added-cloud-1');
  assert.equal(w.row(name)!.local, 'added-1');
  assert.equal(w.asked().filter((q) => q.do === 'clouds').length, 1);
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
});

test('a link that failed after a successful add is made by the next lookup', async (t) => {
  const w = await world(t);
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const group = { folder: F1, name, refs: [w.ref(name)] };
  w.breakThumbs(1);
  assert.deepEqual(await w.addAll([group]), { added: 1, failed: 0, unknown: 0, noCloud: 0 });
  const sum = w.row(name)!.sum!;
  assert.deepEqual((await w.book.adds([sum])).get(sum), {
    sum,
    outcome: 'made',
    local: 'added-1',
    cloud: 'added-cloud-1',
  });
  assert.ok(waiting(w.row(name)));
  const r = found(await w.look([{ folder: F1, name }]));
  assert.equal(r.found, 1);
  assert.equal(linkedTo(w.row(name)), 'added-cloud-1');
  assert.equal(w.asked().filter((q) => q.do === 'add').length, 1);
});

test('a sure failure lets it be added later', async (t) => {
  const w = await world(t, { addFails: true });
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const group = { folder: F1, name, refs: [w.ref(name)] };
  assert.deepEqual(await w.addAll([group]), { added: 0, failed: 1, unknown: 0, noCloud: 0 });
  const sum = w.row(name)!.sum!;
  assert.equal((await w.book.adds([sum])).size, 0);
  assert.ok(waiting(w.row(name)));
});

test('losing access half way stops adding', async (t) => {
  const w = await world(t);
  const names = await w.add(F1, w.file(`${W} IMG_0100.JPG`), w.file(`${W} IMG_0101.JPG`), w.file(`${W} IMG_0102.JPG`));
  const groups = names.map((name) => ({ folder: F1, name, refs: [w.ref(name)] }));
  const photos = wrap(w.photos, {
    add: async (...a) => {
      const r = await w.photos.add(...a);
      w.set({ may: 'some' });
      return r;
    },
  });
  const r = await w.addAll(groups, { photos });
  assert.equal(r.added, 1);
  assert.equal(r.unknown, 0);
  assert.equal(linkedTo(w.row(names[0])), 'added-cloud-1');
  for (const n of names.slice(1)) {
    assert.ok(waiting(w.row(n)));
    const sum = w.row(n)!.sum!;
    assert.equal((await w.book.adds([sum])).size, 0);
  }
});

test('an add left unfinished by a quit is unknown', async (t) => {
  const w = await world(t);
  const [name] = await w.add(F1, w.file(`${W} IMG_0100.JPG`));
  const sum = w.row(name)!.sum!;
  assert.ok(await w.book.claim(sum, Date.now()));
  w.reopen();
  assert.equal((await w.book.adds([sum])).get(sum)?.outcome, 'unknown');
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(r.left, []);
  assert.deepEqual(r.unsure, [{ folder: F1, name, refs: [w.ref(name)] }]);
});

// ---------- keeping and Live Photos ----------

test('keepInApp keeps them, and they aren’t waiting any more', async (t) => {
  const w = await world(t);
  const [a, b] = await w.add(F1, w.file(`${W} IMG_0100.JPG`), w.file(`${W} IMG_0101.JPG`));
  assert.equal(await keepInApp(w.book, [w.ref(a), w.ref(b)]), 2);
  const still = (await w.book.waiting()).map((x) => x.name);
  assert.ok(!still.includes(a) && !still.includes(b));
  assert.deepEqual([w.row(a)!.app_only, w.row(b)!.app_only], [1, 1]);
});

test('a Live Photo’s clip goes with its still', async (t) => {
  const w = await world(t);
  const still = w.file(`${W} IMG_0200.HEIC`, 'phone-on-its-side.heic');
  const clip = w.file(`${W} IMG_0200.MOV`, 'phone-live.mov');
  w.inPhotos(still, { id: 'p1', cloud: 'c1', taken: AT, live: true, name: 'IMG_0200.HEIC' });
  const [s, c] = await w.add(F1, still, clip);
  const r = found(
    await w.look([
      { folder: F1, name: s },
      { folder: F1, name: c },
    ]),
  );
  assert.deepEqual(r, { looked: 2, found: 1, near: [], left: [], unsure: [] });
  assert.equal(linkedTo(w.row(s)), 'c1');
  assert.equal(w.row(c)!.app_only, 1);
});

// ---------- choosing ----------

test('linkChosen links a whole group', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0100.JPG`);
  w.set({ prints: { [sha(file)]: PRINT } });
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: NEARBY });
  const [a, b] = await w.add(F1, file, file);
  const r = found(await w.look([{ folder: F1, name: a }]));
  const [near] = r.near;
  assert.equal(near.refs.length, 2);
  const like = near.like[0];
  assert.equal(await linkChosen(w.book, w.photos, [{ refs: near.refs, cloud: like.cloud, size: like.size }], w), 2);
  assert.deepEqual([linkedTo(w.row(a)), linkedTo(w.row(b))], ['c1', 'c1']);
});

// ---------- what a link remembers ----------

test('an added link carries the size and place of its file', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0104.HEIC`, 'phone-on-its-side.heic');
  const [name] = await w.add(F1, file);
  const r = found(await w.look([{ folder: F1, name }]));
  assert.deepEqual(await w.addAll(r.left), { added: 1, failed: 0, unknown: 0, noCloud: 0 });
  const row = w.row(name)!;
  assert.deepEqual([row.width, row.height, row.lat, row.lng], [480, 640, 51.57, -0.78]);
});

test('a chosen link carries the size and place of its file', async (t) => {
  const w = await world(t);
  const file = w.file(`${W} IMG_0105.HEIC`, 'phone-on-its-side.heic');
  w.set({ prints: { [sha(file)]: PRINT } });
  w.inPhotos(null, { id: 'p1', cloud: 'c1', taken: AT, print: NEARBY });
  const [name] = await w.add(F1, file);
  const [near] = found(await w.look([{ folder: F1, name }])).near;
  assert.equal(await linkChosen(w.book, w.photos, [{ refs: near.refs, cloud: near.like[0].cloud }], w), 1);
  const row = w.row(name)!;
  assert.deepEqual([row.width, row.height, row.lat, row.lng], [480, 640, 51.57, -0.78]);
});
