// Runs one test against each way the data can be kept: the folder, and a store filled from that folder.
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Backend, Loaded } from '../../src/main/data/backend.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import * as D from '../../src/main/details.ts';
import { makeLight } from '../../src/main/light.ts';
import { LINKS, SMALL } from '../../src/main/links.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { makeTemp, removeTemp, stopAtEnd, tempDir } from '../tmp.ts';
import { F1, makeFamily } from './family.ts';

export type Family = ReturnType<typeof makeFamily>;

/** `opts.family` shapes the folder before the test (and, for the store, before it is imported). */
export function both(
  name: string,
  fn: (t: TestContext, b: Backend, f: Family) => Promise<void>,
  opts: { family?: (f: Family) => void | Promise<void> } = {},
): void {
  test(`${name} (folder)`, async (t) => {
    const f = makeFamily(t);
    await opts.family?.(f);
    await fn(t, new FolderBackend(f.library), f);
  });
  test(`${name} (store)`, async (t) => {
    const { b, f } = await inStore(t, opts.family);
    await fn(t, b, f);
  });
}

/** A store filled from a new family's folder, shaped first by `family`. For tests of the store alone. */
export async function inStore(t: TestContext, family?: (f: Family) => void | Promise<void>) {
  const f = makeFamily(t);
  await family?.(f);
  const dir = path.join(tempDir(t, 'pets-store-'), 'store');
  await importFolder(f.root, dir, { ready: true });
  const b = new StoreBackend(dir, { thumb: async () => null });
  stopAtEnd(t, () => b.close());
  return { b, f };
}

/** The photos a store's load() marks as not found in Photos, as [folder, name, mark]. The folder marks none. */
export const marksOf = (loaded: Loaded) =>
  loaded.entries.flatMap((e) => e.media.flatMap((m) => (m.notFound ? [[e.folder, m.name, m.notFound]] : [])));
/** What load() gives without its marks, which is what the folder gives and what the move compares (read.ts). */
export const unmarked = (loaded: Loaded): Loaded => ({
  ...loaded,
  entries: loaded.entries.map((e) => ({ ...e, media: e.media.map(({ notFound: _, ...m }) => m) })),
});

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
/** The photos rich(f) puts in F1, by what each one is for. */
export const R = {
  // The e2e pictures (test/e2e/app.ts): a HEIC, an mp4, and an exact copy.
  one: '2030-02-02 10.00.00 ONE.jpg',
  /** An exact copy of `one`, whose link is marked out. */
  copy: '2030-02-02 10.00.00 ONE copy.jpg',
  /** Shared, and the shared copy was edited, so All and Selected images differ. */
  again: '2030-02-02 10.00.05 ONE again.jpg',
  /** Added and shared: the same file in All and Selected images. */
  two: '2030-02-03 09.15.00 TWO.jpg',
  heic: '2030-02-04 17.30.00 PHONE.heic',
  mp4: '2030-02-05 12.00.00 CLIP.mp4',
  /** A Live Photo: a still and the clip that goes with it. */
  live: '2030-02-03 09.00.00 IMG_0001.HEIC',
  liveClip: '2030-02-03 09.00.02 IMG_0001.MOV',
  /** As in a light folder: shared, a link with no cloud id, and no file in All images. */
  light: '2030-02-04 08.00.00 LIGHT.jpg',
  /** In Photos only, with a cloud id and a small picture. */
  cloud: '2030-02-05 09.00.00 CLOUD.jpg',
  /** A link marked out, with no file: hidden. */
  gone: '2030-02-05 10.00.00 GONE.jpg',
  /** A link someone said was none of the likely ones. */
  none: '2030-02-05 11.00.00 NONE.jpg',
  /** A file whose link has the NFD form of its NFC name. */
  cafe: `2030-02-04 12.00.00 Caf${String.fromCodePoint(0xe9)}.jpg`,
  /** A Photo details.json record whose file was renamed outside the app, found by its print. */
  renamed: '2030-02-04 17.30.00 OLD PHONE.heic',
  /** A list row with pets and no folder. */
  folderless: '2030-07-01 to 2030-07-05 - England - Upper Wick',
};

/**
 * Makes the family's first sit hold everything a store must carry over: the kinds of photo above, captions and
 * tags, two pets joined with a forward sameAs and a card, a status, a row just for us and one with no folder.
 */
export async function rich(f: Family) {
  const all = path.join(f.dir, 'All images');
  const selected = path.join(f.dir, 'Selected images');
  const put = (to: string, from: string) => fs.copyFileSync(path.join(FIXTURES, from), to);
  fs.rmSync(path.join(all, '2030-02-02 10.58.21 A.JPG'));
  put(path.join(all, R.one), 'picture-1.jpg');
  put(path.join(all, R.copy), 'picture-1.jpg');
  put(path.join(all, R.again), 'picture-1-smaller.jpg');
  put(path.join(selected, R.again), 'picture-1.jpg');
  put(path.join(all, R.two), 'picture-2.jpg');
  put(path.join(selected, R.two), 'picture-2.jpg');
  put(path.join(all, R.heic), 'picture-5.heic');
  put(path.join(all, R.mp4), 'clip.mp4');
  put(path.join(all, R.live), 'phone-on-its-side.heic');
  put(path.join(all, R.liveClip), 'phone-live.mov');
  put(path.join(selected, R.light), 'picture-4.jpg');
  put(path.join(all, R.cafe), 'picture-3.jpg');
  fs.mkdirSync(path.join(f.dir, SMALL));
  put(path.join(f.dir, SMALL, `${R.cloud}.jpg`), 'picture-3.jpg');
  const json = (file: string, data: unknown) => fs.writeFileSync(file, JSON.stringify(data, null, 2));
  json(path.join(f.dir, LINKS), {
    format: 1,
    photos: {
      [R.light]: { size: [800, 600] },
      [R.cloud]: { cloud: 'cloud-1', size: [4032, 3024], at: [52.31, -0.62] },
      [R.copy]: { cloud: 'cloud-2', out: true },
      [R.gone]: { cloud: 'cloud-3', out: true },
      [R.none]: { none: true },
      [R.cafe.normalize('NFD')]: { cloud: 'cloud-4', size: [640, 480] },
    },
  });
  json(path.join(f.dir, D.DETAILS), {
    format: 1,
    pets: [{ id: 'pet-a', type: 'Dog', name: 'Pip' }],
    photos: {
      [R.two]: { caption: ' Pip in the garden ', tags: ['garden', '#Mud', 'mud'], pets: ['pet-a'], cardFor: ['pet-a'] },
      [R.cloud]: { caption: 'From Photos', tags: ['beach'] },
      [R.live]: { pets: ['pet-a', 'pet-b'] },
      [R.renamed]: { caption: 'Renamed outside', file: await D.print(path.join(all, R.heic)) },
    },
  });
  json(path.join(f.root, D.PETS), {
    format: 1,
    pets: [
      { id: 'pet-a', type: 'Dog', name: 'Pip', breed: 'dachshund', sameAs: 'pet-b' },
      { id: 'pet-b', type: 'Dog', name: 'Pip', notSameAs: ['pet-c'] },
    ],
  });
  const csv = f
    .csv()
    .replace(',Folder\r\n', ',Folder,Status,Just for us\r\n')
    .replace(`${F1}\r\n`, `${F1},Done 2030-02-07,\r\n`);
  fs.writeFileSync(
    path.join(f.root, 'timeline.csv'),
    `${csv}5,Sit,2030-07-01,2030-07-05,Upper Wick,England,Cat (Tom),,,No,,,,Yes\r\n`,
  );
}

/**
 * Turns the family's folder into a light folder, as "Make a light folder" would, and puts it where the full one was.
 * The small pictures are stubs, as in light.test.ts, each told apart by the file it was made of. An .mp4 gets none.
 */
export async function light(f: Family) {
  const work = makeTemp('pets-light-');
  try {
    const picture = fs.readFileSync(path.join(FIXTURES, 'picture-3.jpg'));
    let n = 0;
    const small = async (file: string) => {
      if (file.endsWith('.mp4')) return null;
      const out = path.join(work, `${++n}.jpg`);
      fs.writeFileSync(out, Buffer.concat([picture, Buffer.from(path.basename(file))]));
      return out;
    };
    const to = path.join(work, 'PetSits');
    await makeLight(f.library, to, { small });
    for (const name of fs.readdirSync(f.root)) fs.rmSync(path.join(f.root, name), { recursive: true });
    for (const name of fs.readdirSync(to)) fs.renameSync(path.join(to, name), path.join(f.root, name));
  } finally {
    removeTemp(work);
  }
}
