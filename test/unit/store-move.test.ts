// The move: her light folder into the app's store, built beside it, checked against what the folder should give and
// against the folder as it was, and only then renamed into place. Her folder is only ever read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as D from '../../src/main/details.ts';
import * as L from '../../src/main/library.ts';
import { LINKS } from '../../src/main/links.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { type Db, openDb, openReadOnly } from '../../src/main/store/db.ts';
import { failPut, watchFlush } from '../../src/main/store/files.ts';
import { importFolder, inventory, readFolder } from '../../src/main/store/import.ts';
import { LATEST } from '../../src/main/store/migrations/index.ts';
import {
  type Barrier,
  checkMove,
  MOVING,
  type MoveOptions,
  minutesFor,
  moveFolder,
  plainly,
  planMove,
  spaceNeeded,
  watchRemoval,
} from '../../src/main/store/move.ts';
import { storeState } from '../../src/main/store/paths.ts';
import { readStore } from '../../src/main/store/read.ts';
import type { MoveProgress } from '../../src/shared/types.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { type Family, light, marksOf, R, rich, unmarked } from './backends.ts';
import { F1, F2, makeFamily } from './family.ts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures');
const PLENTY = 1e15;
/** A home that holds none of the test's folders, so nothing looks as if it is in iCloud Drive. */
const NO_HOME = path.join(os.tmpdir(), 'pets-no-home');
const CHANGED_SINCE = 'The PetSits folder changed since this page opened. Press Try again.';
const CHANGED = 'The PetSits folder changed during the move, so the app didn’t switch. Please try again.';
const NO_ROOM = 'The Mac ran out of room during the move. Nothing has changed.';
const STOPPED = 'The move was stopped. Nothing has changed.';
const ASK = 'Something is already where the app keeps its data. Please ask for help before moving.';
const OWN = 'The new copy didn’t pass its own check.';
const FAILED = 'The app couldn’t finish the move. Nothing has changed.';
const NO_SPACE = /^There isn’t enough room on this Mac\./;
/** A photo she added after the light folder was made: an original nobody linked, and an edited shared copy. */
const ADDED = '2030-02-06 08.00.00 ADDED.jpg';

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const write = (file: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const json = (file: string, data: unknown) => write(file, JSON.stringify(data, null, 2));
const sitDir = (f: Family, folder: string) => path.join(f.timeline, folder);

/** The rich family as a light folder, with a photo added since. `shape` changes it further. */
async function family(t: test.TestContext, shape?: (f: Family) => void) {
  const f = makeFamily(t);
  await rich(f);
  await light(f);
  write(path.join(f.dir, 'All images', ADDED), fs.readFileSync(path.join(FIXTURES, 'picture-5.jpg')));
  write(path.join(f.dir, 'Selected images', ADDED), fs.readFileSync(path.join(FIXTURES, 'picture-2.jpg')));
  shape?.(f);
  return f;
}

/** An empty folder for the store to go in, and where the store goes. */
function place(t: test.TestContext) {
  const parent = tempDir(t, 'pets-move-');
  return { parent, store: path.join(parent, 'store') };
}

type Options = MoveOptions & {
  heard?: (p: MoveProgress) => void;
  signal?: AbortSignal;
  trash?: (file: string) => Promise<void>;
};
/** Room to spare, no iCloud, and a Trash of the test's own. */
function opts(t: test.TestContext, more: Options = {}): Options {
  const bin = tempDir(t, 'pets-trash-');
  let n = 0;
  return {
    free: async () => PLENTY,
    home: NO_HOME,
    wait: async () => {},
    trash: async (file) => fs.renameSync(file, path.join(bin, `${path.basename(file)} ${++n}`)),
    ...more,
  };
}

/** Every name under the folder, with each file's bytes, each link's target, and every folder. */
function snapshot(root: string) {
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => {
      const file = path.join(root, rel);
      const st = fs.lstatSync(file);
      return [rel, st.isSymbolicLink() ? `-> ${fs.readlinkSync(file)}` : st.isDirectory() ? 'dir' : sha(file)];
    });
}
const stagings = (parent: string) => fs.readdirSync(parent).filter((n) => n.startsWith('store.moving-'));
/** A process number that was used and has ended. */
const dead = () => spawnSync(process.execPath, ['-e', '']).pid!;
const real = (p: string) => fs.realpathSync(p);
/** A staging folder as a move that died left it. */
function abandoned(
  parent: string,
  root: string,
  {
    name,
    pid = dead(),
    time = Date.now(),
    marker,
  }: { name?: string; pid?: number; time?: number; marker?: object } = {},
) {
  const dir = path.join(parent, name ?? `store.moving-${pid}-${time}`);
  fs.mkdirSync(dir);
  // A marker names its own folder, unless the test's says otherwise.
  json(path.join(dir, MOVING), {
    dir: real(dir),
    ...(marker ?? { root: real(root), store: path.join(real(parent), 'store'), pid, time }),
  });
  return dir;
}
const reading = (t: test.TestContext, dir: string) => {
  const db = openReadOnly(path.join(dir, 'pets.db'));
  stopAtEnd(t, () => db.close());
  return db;
};
const meta = (db: Db, key: string) => db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key])?.value;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const isProgress = (p: MoveProgress | Barrier): p is MoveProgress => typeof p === 'object';

/** Nothing was made: no store, and no staging folder beside where it goes. */
function nothingMade(parent: string, store: string) {
  assert.equal(fs.existsSync(store), false, 'no store');
  assert.deepEqual(stagings(parent), [], 'no staging folder');
}

test('a light folder moves, checks out, and the folder is untouched', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const before = snapshot(f.root);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, []);
  const steps: string[] = [];
  const barriers: Barrier[] = [];
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    heard: (p) => {
      if (steps.at(-1) !== p.step) steps.push(p.step);
    },
    hold: async (p) => {
      if (!isProgress(p)) barriers.push(p);
    },
  });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(steps, ['looking', 'copying', 'checking']);
  assert.deepEqual(barriers, ['before-rename', 'after-rename']);
  assert.equal(storeState(store), 'ready');
  const db = reading(t, store);
  assert.equal(meta(db, 'moved_from'), real(f.root));
  assert.equal(meta(db, 'moved_on'), today());
  assert.equal(fs.existsSync(path.join(store, MOVING)), false, 'the marker went after the rename');
  assert.deepEqual(stagings(parent), []);
  // What the folder should give is what the store gives, and the app opens it.
  const { rows: _, ...loaded } = (await readFolder(f.root)).expected;
  const b = new StoreBackend(store);
  stopAtEnd(t, () => b.close());
  const got = (await b.load())!;
  assert.deepEqual(unmarked(got), loaded);
  assert.deepEqual(readStore(db), loaded);
  // A light folder's links that were never found in Photos are marked when the app opens it.
  assert.deepEqual(
    marksOf(got),
    [R.one, R.live, R.heic, R.none, R.mp4].map((name) => [F1, name, 'never']),
  );
  assert.deepEqual(snapshot(f.root), before);
});

test('the plan counts what will move, what it needs, and estimates time', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const heard: MoveProgress[] = [];
  const plan = await planMove(f.root, store, { ...opts(t), heard: (p) => heard.push(p) });
  const folder = await readFolder(f.root);
  const { sits, stories, photos, shared, onlyHere, kept } = plan;
  assert.deepEqual(
    { sits, stories, photos, shared, onlyHere, kept },
    {
      sits: 4,
      stories: 1,
      photos: 13,
      shared: 4,
      onlyHere: 1,
      kept: 7,
    },
  );
  // The files, a 64 MB allowance for the rows of a family this small, and the 1 GB margin.
  assert.equal(plan.need, folder.bytes + 64e6 + 1e9);
  assert.equal(plan.free, PLENTY);
  assert.equal(plan.minutes, 1);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.noticed, folder.noticed);
  const looked = await inventory(f.root);
  assert.deepEqual(plan.manifest, [...looked.files, ...looked.dirs]);
  assert.ok(looked.dirs.some((d) => d.path === `Timeline/${F1}/All images/`));
  assert.ok(heard.length > 0 && heard.every((p) => p.step === 'looking'));
  assert.deepEqual(heard.at(-1), { step: 'looking', done: looked.files.length, of: looked.files.length });
  assert.deepEqual(fs.readdirSync(parent), [], 'planning writes nothing');

  // The formulas, on a family her size.
  assert.equal(spaceNeeded(20e9, 50e6), Math.ceil(20e9 + 100e6 + 0.1 * (20e9 + 100e6)));
  assert.equal(spaceNeeded(1e9, 1e3), 1e9 + 64e6 + 1e9);
  assert.equal(minutesFor(30_000, 9e9), 11);
  assert.equal(minutesFor(1, 1), 1);
});

test('each check catches its own problem', async (t) => {
  const smalls = (db: Db) =>
    db.all<{ id: number; small: string }>('SELECT id, small FROM photos WHERE small IS NOT NULL ORDER BY id');
  const cases: [string, (db: Db, dir: string) => void][] = [
    [
      'two photos’ cloud ids swapped',
      (db) => {
        const [a, b] = db.all<{ id: number; cloud: string }>(
          'SELECT id, cloud FROM photos WHERE cloud IS NOT NULL ORDER BY id LIMIT 2',
        );
        db.run('UPDATE photos SET cloud = ? WHERE id = ?', [b.cloud, a.id]);
        db.run('UPDATE photos SET cloud = ? WHERE id = ?', [a.cloud, b.id]);
      },
    ],
    [
      'two photos’ small pointers swapped, both files whole',
      (db) => {
        const [a, b] = smalls(db);
        db.run('UPDATE photos SET small = ? WHERE id = ?', [b.small, a.id]);
        db.run('UPDATE photos SET small = ? WHERE id = ?', [a.small, b.id]);
      },
    ],
    ['a sit’s extra changed', (db) => void db.run(`UPDATE sits SET extra = '{"Changed":"yes"}' WHERE id = 1`)],
    ['a photo row deleted', (db) => void db.run('DELETE FROM photos WHERE id = (SELECT max(id) FROM photos)')],
    ['a small picture truncated', (db, dir) => fs.truncateSync(path.join(dir, smalls(db)[0].small), 100)],
    [
      'a kept file deleted',
      (db, dir) => fs.rmSync(path.join(dir, db.get<{ file: string }>('SELECT file FROM kept ORDER BY id')!.file)),
    ],
    [
      'a story changed by one character',
      (db) => {
        const { sit_id, body } = db.get<{ sit_id: number; body: string }>('SELECT sit_id, body FROM stories')!;
        db.run('UPDATE stories SET body = ? WHERE sit_id = ?', [
          `${body.slice(0, -1)}${body.endsWith('!') ? '?' : '!'}`,
          sit_id,
        ]);
      },
    ],
  ];
  const f = await family(t);
  const before = snapshot(f.root);
  for (const [name, spoil] of cases) {
    const { parent, store } = place(t);
    const plan = await planMove(f.root, store, opts(t));
    let spoiled = false;
    const r = await moveFolder(f.root, store, plan, {
      ...opts(t),
      hold: async (p) => {
        if (!isProgress(p) || p.step !== 'checking' || p.done !== 0) return;
        const dir = path.join(parent, stagings(parent)[0]);
        const db = openDb(path.join(dir, 'pets.db'));
        try {
          spoil(db, dir);
        } finally {
          db.close();
        }
        spoiled = true;
      },
    });
    assert.ok(spoiled, name);
    assert.equal(r.ok, false, name);
    if (r.ok) continue;
    assert.equal(r.handedOff, false, name);
    assert.ok(![CHANGED, CHANGED_SINCE, NO_ROOM, STOPPED].includes(r.why), `${name}: ${r.why}`);
    nothingMade(parent, store);
  }
  assert.deepEqual(snapshot(f.root), before);
});

test('a folder with oddities moves', async (t) => {
  const nfc = 'café.jpg';
  const same = 'naïve.jpg';
  const seen = 'bébé.jpg';
  const f = await family(t, (f) => {
    json(path.join(f.root, D.PETS), {
      format: 1,
      pets: [
        { id: 'pet-a', type: 'Dog', name: 'Pip', breed: 'dachshund', sameAs: 'pet-b' },
        { id: 'pet-b', type: 'Dog', name: 'Pip', notSameAs: ['pet-c'] },
        { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-zz' },
        { id: 'pet-a', type: 'Dog', name: 'Pip again', sameAs: 'pet-c' },
        { id: 'pet-d', type: 'Cat' },
        { id: 'pet-e', name: 'Moss', breed: 3, notSameAs: ['pet-a', 4] },
      ],
    });
    json(path.join(f.root, 'places.json'), { 'Little Marrow': [52.31, -0.62], Millbrook: ['north', 1] });
    json(path.join(sitDir(f, F2), LINKS), {
      format: 1,
      photos: {
        [nfc]: { cloud: 'cloud-nfc' },
        [nfc.normalize('NFD')]: { cloud: 'cloud-nfd' },
        'notes.txt': { cloud: 'cloud-notes' },
        [same]: { cloud: 'cloud-same', size: [10, 20] },
        [same.normalize('NFD')]: { size: [10, 20], cloud: 'cloud-same' },
        [seen]: { cloud: 'cloud-seen' },
        [seen.normalize('NFD')]: { out: true, none: true },
      },
    });
    write(path.join(sitDir(f, F2), D.DETAILS), '{"photos": {"caf');
    // Things that aren't files, outside All images and Selected images: noticed, and left where they are.
    fs.symlinkSync(path.join(f.dir, 'nowhere.txt'), path.join(f.dir, 'old link.txt'));
    const csv = f.csv();
    write(
      path.join(f.root, 'timeline.csv'),
      `${csv}6,Sit,2030-02-01,2030-02-06,Little Marrow,England,Dog (Rex),,,No,second,${F1},,\r\n`,
    );
  });
  const { store } = place(t);
  const before = snapshot(f.root);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, []);
  assert.ok(plan.noticed.length > 10, 'what was noticed is listed');
  assert.ok(plan.noticed.some((n) => n.file === `Timeline/${F1}/old link.txt`));
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
  assert.equal(storeState(store), 'ready');
  assert.deepEqual(snapshot(f.root), before);
});

test('there isn’t room at the start: blocked, nothing made', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const { need } = await planMove(f.root, store, opts(t));
  const asked: string[] = [];
  const o = opts(t, {
    free: async (dir) => {
      asked.push(dir);
      return need - 1;
    },
  });
  const plan = await planMove(f.root, store, o);
  // About 1.06 GB: what is needed is rounded up, and what is free down.
  assert.deepEqual(plan.blocked, ['There isn’t enough room on this Mac. The move needs 1.1 GB, and 1.0 GB is free.']);
  assert.equal(plan.free, need - 1);
  const r = await moveFolder(f.root, store, plan, o);
  assert.deepEqual(r, { ok: false, why: plan.blocked[0], handedOff: false });
  nothingMade(parent, store);
  assert.ok(asked.length > 0);
  assert.ok(
    asked.every((dir) => dir === parent),
    'measured where the store goes',
  );
});

test('room at the plan but not at the start', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const { need } = await planMove(f.root, store, opts(t));
  let calls = 0;
  const steps = new Set<string>();
  const o = opts(t, {
    free: async () => (++calls === 1 ? PLENTY : need - 1),
    heard: (p) => void steps.add(p.step),
  });
  const plan = await planMove(f.root, store, o);
  assert.deepEqual(plan.blocked, []);
  const r = await moveFolder(f.root, store, plan, o);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.why, /^There isn’t enough room on this Mac\./);
  assert.equal(steps.has('copying'), false, 'stopped before copying');
  nothingMade(parent, store);
});

test('the disk fills during the copy', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  failPut(3, 'ENOSPC');
  stopAtEnd(t, () => failPut());
  const r = await moveFolder(f.root, store, plan, opts(t));
  assert.deepEqual(r, { ok: false, why: NO_ROOM, handedOff: false });
  nothingMade(parent, store);
});

test('a stopped move leaves nothing', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  const stop = new AbortController();
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    signal: stop.signal,
    heard: (p) => {
      if (p.step === 'copying' && p.done === 2) stop.abort();
    },
  });
  assert.deepEqual(r, { ok: false, why: STOPPED, handedOff: false });
  nothingMade(parent, store);

  // And while checking.
  const checking = new AbortController();
  const again = await moveFolder(f.root, store, await planMove(f.root, store, opts(t)), {
    ...opts(t),
    signal: checking.signal,
    heard: (p) => {
      if (p.step === 'checking' && p.done === 1) checking.abort();
    },
  });
  assert.deepEqual(again, { ok: false, why: STOPPED, handedOff: false });
  nothingMade(parent, store);
});

test('a crashed move’s copy is reclaimed for the retry', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const { need } = await planMove(f.root, store, opts(t));
  const left = abandoned(parent, f.root);
  write(path.join(left, 'files', '1.jpg'), crypto.randomBytes(5_000_000));
  // Too little while it is there, and enough once it has gone: the page counts it, and the move measures again.
  const o = opts(t, { free: async () => (fs.existsSync(left) ? need - 1 : need - 1 + 5_000_000) });
  const plan = await planMove(f.root, store, o);
  assert.deepEqual(plan.blocked, []);
  assert.ok(plan.free >= need - 1 + 5_000_000);
  assert.ok(fs.existsSync(left), 'planning removes nothing');
  assert.deepEqual(await moveFolder(f.root, store, plan, o), { ok: true });
  assert.equal(fs.existsSync(left), false);
  assert.equal(storeState(store), 'ready');
});

test('room the disk is slow to give back is waited for, and room that never comes blocks', async (t) => {
  const f = await family(t);
  const { need } = await planMove(f.root, place(t).store, opts(t));
  // The disk shows the room two measurements after the copy has gone.
  {
    const { parent, store } = place(t);
    const left = abandoned(parent, f.root);
    write(path.join(left, 'files', '1.jpg'), crypto.randomBytes(5_000_000));
    let after = 0;
    const waits: number[] = [];
    const o = opts(t, {
      free: async () => (fs.existsSync(left) || ++after <= 2 ? need - 1 : need),
      wait: async (ms) => void waits.push(ms),
    });
    const plan = await planMove(f.root, store, o);
    assert.deepEqual(await moveFolder(f.root, store, plan, o), { ok: true });
    assert.deepEqual(waits, [1000, 1000]);
  }
  // The room never shows: the copy's size is never taken on trust, and nothing is copied.
  {
    const { parent, store } = place(t);
    const left = abandoned(parent, f.root);
    write(path.join(left, 'files', '1.jpg'), crypto.randomBytes(5_000_000));
    const waits: number[] = [];
    const steps = new Set<string>();
    const o = opts(t, {
      free: async () => need - 1,
      wait: async (ms) => void waits.push(ms),
      heard: (p) => void steps.add(p.step),
    });
    const plan = await planMove(f.root, store, o);
    assert.deepEqual(plan.blocked, [], 'the page counts the copy that will go');
    const r = await moveFolder(f.root, store, plan, o);
    assert.equal(r.ok, false);
    assert.match(r.ok ? '' : r.why, NO_SPACE);
    assert.equal(steps.has('copying'), false);
    assert.equal(fs.existsSync(left), false, 'the abandoned copy went');
    assert.deepEqual(waits, [1000, 1000, 1000, 1000, 1000]);
    nothingMade(parent, store);
  }
});

test('a handoff whose parent flush fails is still a handoff', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  let failed = 0;
  watchFlush((file) => {
    if (path.resolve(file) !== path.resolve(parent)) return;
    failed++;
    throw new Error('the disk stopped answering');
  });
  stopAtEnd(t, () => watchFlush());
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
  assert.equal(failed, 1);
  assert.equal(storeState(store), 'ready');
  assert.equal(fs.existsSync(path.join(store, MOVING)), false);
});

test('a kill leaves states the next move recovers from', async (t) => {
  const f = await family(t);
  const states: [string, (parent: string, store: string) => Promise<string | null>][] = [
    [
      'a part-filled staging folder',
      async (parent) => {
        const dir = abandoned(parent, f.root);
        write(path.join(dir, 'files', '1.jpg'), 'half');
        write(path.join(dir, '.incoming', '9.jpg'), 'ha');
        return dir;
      },
    ],
    [
      'a staging folder marked ready but not renamed',
      async (parent) => {
        const dir = abandoned(parent, f.root);
        await importFolder(f.root, dir, { ready: true });
        assert.equal(storeState(dir), 'ready');
        return dir;
      },
    ],
    [
      'a store that isn’t ready',
      async (_, store) => {
        await importFolder(f.root, store);
        assert.equal(storeState(store), 'not-ready');
        return null;
      },
    ],
  ];
  for (const [name, make] of states) {
    const { parent, store } = place(t);
    const left = await make(parent, store);
    const plan = await planMove(f.root, store, opts(t));
    assert.deepEqual(plan.blocked, [], name);
    assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true }, name);
    assert.equal(storeState(store), 'ready', name);
    assert.deepEqual(stagings(parent), [], name);
    if (left) assert.equal(fs.existsSync(left), false, name);
  }

  // Renamed and ready, but the app was killed before it was marked active: the store is opened, never moved again.
  const { store } = place(t);
  await importFolder(f.root, store, { ready: true });
  const db = path.join(store, 'pets.db');
  const was = sha(db);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, ['Your sits are already in the app.']);
  const r = await moveFolder(f.root, store, plan, opts(t));
  assert.equal(r.ok, false);
  assert.equal(storeState(store), 'ready');
  assert.equal(sha(db), was);
});

test('the folder changing during the move stops the switch', async (t) => {
  type Change = (f: Family) => void;
  const changes: [string, Change | null, ((f: Family, p: MoveProgress | Barrier) => boolean) | null, string][] = [
    [
      'a file removed before the move',
      (f) => fs.rmSync(path.join(f.dir, 'Selected images', ADDED)),
      null,
      CHANGED_SINCE,
    ],
    [
      'a file added while copying',
      null,
      (f, p) => {
        if (!isProgress(p) || p.step !== 'copying' || p.done !== 1) return false;
        write(path.join(f.dir, 'new.txt'), 'new');
        return true;
      },
      CHANGED,
    ],
    [
      'a story rewritten after it was compared',
      null,
      (f, p) => {
        if (!isProgress(p) || p.step !== 'checking' || p.done !== p.of) return false;
        write(path.join(f.dir, L.STORY), 'Rewritten while the move was checking.');
        return true;
      },
      CHANGED,
    ],
    [
      'an empty sit folder added just before the rename',
      null,
      (f, p) => {
        if (p !== 'before-rename') return false;
        fs.mkdirSync(path.join(f.timeline, '2030-03-01 to 2030-03-02 - England - Newby'));
        return true;
      },
      CHANGED,
    ],
    [
      'a file changed just before the rename',
      null,
      (f, p) => {
        if (p !== 'before-rename') return false;
        fs.appendFileSync(path.join(f.root, 'timeline.csv'), '\r\n');
        return true;
      },
      CHANGED,
    ],
  ];
  for (const [name, before, during, why] of changes) {
    const f = await family(t);
    const { parent, store } = place(t);
    const plan = await planMove(f.root, store, opts(t));
    before?.(f);
    let changed = !during;
    const r = await moveFolder(f.root, store, plan, {
      ...opts(t),
      hold: async (p) => {
        if (during?.(f, p)) changed = true;
      },
    });
    assert.ok(changed, name);
    assert.deepEqual(r, { ok: false, why, handedOff: false }, name);
    nothingMade(parent, store);
  }
});

test('store and folder can’t overlap', async (t) => {
  const OVERLAP =
    'The app can’t keep its data inside the PetSits folder, or the folder inside its data. Please ask for help before moving.';
  const f = await family(t);
  const before = snapshot(f.root);
  const link = path.join(tempDir(t, 'pets-link-'), 'PetSits');
  fs.symlinkSync(f.root, link);
  // Inside the folder, there or through a link to it.
  for (const store of [path.join(f.root, 'App data', 'store'), path.join(link, 'store')]) {
    const plan = await planMove(f.root, store, opts(t));
    assert.ok(plan.blocked.includes(OVERLAP), store);
    const r = await moveFolder(f.root, store, plan, opts(t));
    assert.equal(r.ok, false);
    assert.deepEqual(snapshot(f.root), before);
  }
  // The folder inside the store's place.
  const { store } = place(t);
  const inside = path.join(store, 'PetSits');
  fs.cpSync(f.root, inside, { recursive: true });
  const was = snapshot(store);
  const plan = await planMove(inside, store, opts(t));
  assert.ok(plan.blocked.includes(OVERLAP));
  assert.equal((await moveFolder(inside, store, plan, opts(t))).ok, false);
  assert.deepEqual(snapshot(store), was);
});

test('a folder in an iCloud-looking place is told how to move it', async (t) => {
  const f = await family(t);
  const home = tempDir(t, 'pets-home-');
  for (const [where, said] of [
    ['Documents', 'Documents'],
    ['Desktop', 'Desktop'],
    [path.join('Library', 'Mobile Documents', 'com~apple~CloudDocs'), 'iCloud Drive'],
  ]) {
    const root = path.join(home, where, 'PetSits');
    fs.cpSync(f.root, root, { recursive: true });
    const { parent, store } = place(t);
    const o = opts(t, { home });
    const plan = await planMove(root, store, o);
    assert.deepEqual(plan.blocked, [
      `The PetSits folder is in ${said}. Drag it into your home folder first, then open the app again.`,
    ]);
    assert.equal((await moveFolder(root, store, plan, o)).ok, false);
    nothingMade(parent, store);
  }
});

test('only the move’s own abandoned staging is removed', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const elsewhere = { root: tempDir(t, 'pets-other-'), store: path.join(real(parent), 'store') };
  const mine = (pid: number, time: number) => ({
    root: real(f.root),
    store: path.join(real(parent), 'store'),
    pid,
    time,
  });
  const gone = dead();
  const kept = [
    abandoned(parent, f.root, { name: 'store.moving-backup', marker: mine(gone, 1) }),
    abandoned(parent, f.root, { name: 'store.moving-1-2', marker: { ...elsewhere, pid: 1, time: 2 } }),
    abandoned(parent, f.root, { pid: gone, time: 3, marker: { ...elsewhere, pid: gone, time: 3 } }),
    abandoned(parent, f.root, {
      pid: gone,
      time: 4,
      marker: { ...mine(gone, 4), store: path.join(real(parent), 'another store') },
    }),
    abandoned(parent, f.root, { pid: process.pid, time: 1 }),
    abandoned(parent, f.root, { pid: gone, time: 5, marker: { ...mine(gone, 5), pid: process.pid } }),
  ];
  const unmarked = path.join(parent, `store.moving-${gone}-6`);
  fs.mkdirSync(unmarked);
  const target = abandoned(tempDir(t, 'pets-target-'), f.root, { pid: gone, time: 7, marker: mine(gone, 7) });
  const linked = path.join(parent, `store.moving-${gone}-7`);
  fs.symlinkSync(target, linked);
  for (const dir of kept) write(path.join(dir, 'files', '1.jpg'), 'keep me');
  const removed = abandoned(parent, f.root, { pid: gone, time: 8 });

  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
  assert.equal(fs.existsSync(removed), false, 'its own abandoned staging went');
  for (const dir of kept) assert.equal(fs.readFileSync(path.join(dir, 'files', '1.jpg'), 'utf8'), 'keep me', dir);
  assert.ok(fs.existsSync(unmarked));
  assert.ok(fs.lstatSync(linked).isSymbolicLink() && fs.existsSync(path.join(target, MOVING)));

  // A store holding someone else's SQLite file, at version 0: left as it is, and the move doesn't start.
  const other = place(t);
  fs.mkdirSync(other.store);
  const db = openDb(path.join(other.store, 'pets.db'));
  db.exec('CREATE TABLE theirs(x); INSERT INTO theirs VALUES (1);');
  db.close();
  const was = snapshot(other.store);
  const blocked = await planMove(f.root, other.store, opts(t));
  assert.deepEqual(blocked.blocked, [ASK]);
  assert.deepEqual(await moveFolder(f.root, other.store, blocked, opts(t)), { ok: false, why: ASK, handedOff: false });
  assert.deepEqual(snapshot(other.store), was);
  assert.deepEqual(stagings(other.parent), []);

  // A folder of someone else's things where the store goes: left as it is, and the move doesn't start.
  const theirs = place(t);
  write(path.join(theirs.store, 'notes.txt'), 'mine');
  const notes = await planMove(f.root, theirs.store, opts(t));
  assert.deepEqual(notes.blocked, [ASK]);
  assert.equal((await moveFolder(f.root, theirs.store, notes, opts(t))).ok, false);
  assert.deepEqual(fs.readdirSync(theirs.store), ['notes.txt']);
  assert.deepEqual(stagings(theirs.parent), []);
});

test('a staging folder whose marker doesn’t name it is left as it is', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const gone = dead();
  const mine = (time: number) => ({ root: real(f.root), store: path.join(real(parent), 'store'), pid: gone, time });
  const kept = [
    // No folder named at all.
    abandoned(parent, f.root, { pid: gone, time: 1, marker: { ...mine(1), dir: undefined } }),
    // Another folder named.
    abandoned(parent, f.root, {
      pid: gone,
      time: 2,
      marker: { ...mine(2), dir: path.join(real(parent), `store.moving-${gone}-3`) },
    }),
  ];
  for (const dir of kept) write(path.join(dir, 'files', '1.jpg'), 'keep me');
  const was = kept.map((dir) => snapshot(dir));
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
  assert.deepEqual(
    kept.map((dir) => snapshot(dir)),
    was,
    'every file is left',
  );
  assert.ok(kept.every((dir) => fs.existsSync(path.join(dir, MOVING))));
});

test('the cheap reasons not to move are found without reading the folder', async (t) => {
  const f = await family(t);
  const read: string[] = [];
  // Any read of a file's bytes is heard of, and fails.
  const failRead = (file: string) => {
    read.push(file);
    return new Error('the folder was read');
  };
  const home = tempDir(t, 'pets-home-');
  const cloudy = path.join(home, 'Documents', 'PetSits');
  fs.cpSync(f.root, cloudy, { recursive: true });
  const full = tempDir(t, 'pets-full-');
  fs.cpSync(f.root, full, { recursive: true });
  fs.rmSync(path.join(full, 'Light folder.json'));
  const ready = place(t);
  await importFolder(f.root, ready.store, { ready: true });
  const cases: [string, string, string, string][] = [
    [
      'in Documents',
      cloudy,
      place(t).store,
      'The PetSits folder is in Documents. Drag it into your home folder first, then open the app again.',
    ],
    [
      'not a light folder',
      full,
      place(t).store,
      'This PetSits folder isn’t a light folder, so it can’t be moved. The app carries on using it.',
    ],
    ['a store already there', f.root, ready.store, 'Your sits are already in the app.'],
  ];
  for (const [name, root, store, why] of cases) {
    const o = opts(t, { home, failRead });
    const plan = await planMove(root, store, o);
    assert.deepEqual(plan.blocked, [why], name);
    assert.deepEqual(read, [], `${name}: nothing was read`);
    assert.deepEqual(await moveFolder(root, store, plan, o), { ok: false, why, handedOff: false }, name);
    assert.deepEqual(read, [], `${name}: nor by the move`);
  }
});

test('a photo and a paper only she may change still move, and stay as they were', async (t) => {
  const paper = path.join('Timeline', 'Introduction', 'Our first year.txt');
  const f = await family(t, (f) => write(path.join(f.root, paper), 'We began in Little Marrow.'));
  const locked = [
    path.join(f.dir, 'All images', ADDED),
    path.join(f.dir, 'Selected images', ADDED),
    path.join(f.root, paper),
  ];
  for (const file of locked) fs.chmodSync(file, 0o444);
  const before = snapshot(f.root);
  const { store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
  assert.equal(storeState(store), 'ready');
  for (const file of locked) assert.equal(fs.statSync(file).mode & 0o777, 0o444, file);
  assert.deepEqual(snapshot(f.root), before);
  const kept = reading(t, store).get<{ file: string }>('SELECT file FROM kept WHERE path = ?', [
    paper.split(path.sep).join('/'),
  ])!;
  assert.equal(sha(path.join(store, kept.file)), sha(path.join(f.root, paper)));
});

test('what stops the plan part way is said plainly, and what went wrong is logged', async (t) => {
  if (process.getuid?.() === 0) return t.skip('nothing is unreadable to root');
  const logged: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => void logged.push(args));
  // A file that could be read when it was looked at, and can't by the time it is read for the plan.
  const f = await family(t);
  const pets = path.join(f.root, D.PETS);
  stopAtEnd(t, () => fs.chmodSync(pets, 0o644));
  const plan = await planMove(f.root, place(t).store, {
    ...opts(t),
    hold: async (p) => {
      if (isProgress(p) && p.step === 'looking' && p.done === p.of) fs.chmodSync(pets, 0o000);
    },
  });
  assert.deepEqual(plan.blocked, [`The app couldn’t read the PetSits folder: ${D.PETS}.`]);
  assert.ok(logged.some((args) => args.some((a) => a instanceof Error && /EACCES/.test(a.message))));

  // Without a file to name, the plain line.
  logged.length = 0;
  const bare = await family(t);
  fs.renameSync(bare.timeline, `${bare.timeline} gone`);
  const none = await planMove(bare.root, place(t).store, opts(t));
  assert.deepEqual(none.blocked, ['The app couldn’t read the PetSits folder.']);
  assert.ok(logged.some((args) => args.some((a) => a instanceof Error && /Timeline/.test(a.message))));
  assert.equal(
    plainly(Object.assign(new Error('EIO: i/o error, read'), { path: path.join(f.root, D.PETS) }), f.root, 'Plain.'),
    `The app couldn’t read the PetSits folder: ${D.PETS}.`,
  );
  assert.equal(plainly(new Error('SQLITE_IOERR: a technical message'), f.root, 'Plain.'), 'Plain.');
});

test('each part of the check stands on its own', async (t) => {
  const f = await family(t);
  const looked = await inventory(f.root);
  const manifest = [...looked.files, ...looked.dirs];
  const folder = await readFolder(f.root);
  const { store: dir } = place(t);
  await importFolder(f.root, dir, { plan: folder });
  const of = (change?: (p: typeof folder) => void) => {
    const p = structuredClone(folder);
    change?.(p);
    return { ...p, manifest };
  };
  assert.deepEqual(await checkMove(f.root, dir, of()), []);
  const differs = (what: string) => `The app’s new copy of ${what} doesn’t match the PetSits folder.`;
  const first = folder.sits.find((s) => s.key === F1)!;
  const cases: [(p: typeof folder) => void, string][] = [
    [(p) => p.expected.pets.push({ id: 'pet-z', type: 'Cat', name: 'Zed' }), differs('the sits')],
    [
      (p) => {
        const photo = p.sits.find((s) => s.key === F1)!.photos.find((x) => x.link?.cloud)!;
        photo.link = { ...photo.link, cloud: 'cloud-elsewhere' };
      },
      differs(`the Photos links of “${F1}”`),
    ],
    [
      (p) => {
        p.sits.find((s) => s.key === F1)!.story += '!';
      },
      differs(`the story of “${F1}”`),
    ],
    [(p) => void p.oddRows.push([99, 'a line']), differs('the lines of the list that aren’t sits')],
    [
      (p) => {
        p.places[0][1] = [0, 0];
      },
      differs('the places'),
    ],
    [
      (p) => {
        p.kept[0].size += 1;
      },
      differs('the list of files kept as they are'),
    ],
    [
      (p) => {
        p.expected.rows[F1].row.extra = '{}';
      },
      differs(`“${F1}”`),
    ],
  ];
  assert.ok(first.story);
  for (const [change, said] of cases) assert.deepEqual(await checkMove(f.root, dir, of(change)), [said]);

  // A row that names a sit that isn't there.
  const db = openDb(path.join(dir, 'pets.db'));
  db.exec('PRAGMA foreign_keys = OFF');
  db.run("INSERT INTO photos(id, sit_id, name, kind) VALUES(999, 999, 'x.jpg', 'photo')");
  db.close();
  assert.deepEqual(await checkMove(f.root, dir, of()), [OWN]);

  // A folder changed since its manifest is said first.
  write(path.join(f.dir, 'new.txt'), 'new');
  const problems = await checkMove(f.root, dir, of());
  assert.equal(problems[0], CHANGED);
});

test('a media name in All or Selected images that isn’t a file blocks the move', async (t) => {
  const f = await family(t, (f) => {
    fs.symlinkSync(path.join(f.dir, 'nowhere.jpg'), path.join(f.dir, 'All images', '2030-02-02 11.00.00 BROKEN.jpg'));
    write(path.join(f.dir, 'Selected images', '2030-02-02 12.00.00 FOLDER.jpg', 'inside.txt'), 'a folder');
  });
  const got = await inventory(f.root);
  const sit = `Timeline/${F1}`;
  const odd = [
    `${sit}/All images/2030-02-02 11.00.00 BROKEN.jpg`,
    `${sit}/Selected images/2030-02-02 12.00.00 FOLDER.jpg`,
  ];
  assert.deepEqual(
    got.unreadable.map((u) => u.file),
    odd,
  );
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(
    plan.blocked,
    odd.map((file) => `${file} can’t be read.`),
  );
  assert.equal((await moveFolder(f.root, store, plan, opts(t))).ok, false);
  nothingMade(parent, store);
});

test('a file whose bytes can’t be read blocks the move', async (t) => {
  if (process.getuid?.() === 0) return t.skip('nothing is unreadable to root');
  const f = await family(t);
  const pets = path.join(f.root, D.PETS);
  fs.chmodSync(pets, 0o000);
  stopAtEnd(t, () => fs.chmodSync(pets, 0o644));
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, [`${D.PETS} can’t be read.`]);
  const r = await moveFolder(f.root, store, plan, opts(t));
  assert.deepEqual(r, { ok: false, why: `${D.PETS} can’t be read.`, handedOff: false });
  nothingMade(parent, store);
});

test('opening the store removes a marker left by a handoff', async (t) => {
  const f = await family(t);
  const { store } = place(t);
  await importFolder(f.root, store, { ready: true });
  json(path.join(store, MOVING), { root: real(f.root) });
  const b = new StoreBackend(store);
  stopAtEnd(t, () => b.close());
  assert.equal(fs.existsSync(path.join(store, MOVING)), false);
  assert.ok((await b.load())!.entries.length);
});

/** Spoils the new copy at the start of the check. */
async function spoiled(t: test.TestContext, f: Family, spoil: (db: Db, dir: string) => void) {
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    hold: async (p) => {
      if (!isProgress(p) || p.step !== 'checking' || p.done !== 0) return;
      const dir = path.join(parent, stagings(parent)[0]);
      const db = openDb(path.join(dir, 'pets.db'));
      try {
        spoil(db, dir);
      } finally {
        db.close();
      }
    },
  });
  return { r, parent, store };
}

test('a new copy the app would refuse to open fails the check', async (t) => {
  const f = await family(t);
  const spoils: [string, (db: Db, dir: string) => void][] = [
    ['newer than the app', (db) => db.exec(`PRAGMA user_version = ${LATEST + 1}`)],
    ['a migration changed', (db) => void db.run("UPDATE _migrations SET sha256 = 'changed' WHERE version = 1")],
    [
      'not a database at all',
      (_, dir) => {
        const h = fs.openSync(path.join(dir, 'pets.db'), 'r+');
        fs.writeSync(h, Buffer.alloc(100));
        fs.closeSync(h);
      },
    ],
  ];
  for (const [name, spoil] of spoils) {
    const { r, parent, store } = await spoiled(t, f, spoil);
    assert.deepEqual(r, { ok: false, why: OWN, handedOff: false }, name);
    nothingMade(parent, store);
  }
});

test('what went wrong is said plainly', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    hold: async (p) => {
      if (p === 'before-rename') throw new Error('EIO: i/o error, a technical message');
    },
  });
  assert.deepEqual(r, { ok: false, why: FAILED, handedOff: false });
  nothingMade(parent, store);
});

test('a cleanup cut short is finished by the next move', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const left = abandoned(parent, f.root);
  for (const n of ['files/1.jpg', 'files/2.jpg', 'small/1.jpg', 'pets.db', 'kept/1.json'])
    write(path.join(left, n), crypto.randomBytes(10_000));
  let removed = 0;
  let markerGoneEarly = false;
  watchRemoval((event, file) => {
    if (event !== 'removed') return;
    if (file !== path.join(left, MOVING) && !fs.existsSync(path.join(left, MOVING))) markerGoneEarly = true;
    if (++removed === 2) throw new Error('the app was killed');
  });
  stopAtEnd(t, () => watchRemoval());
  const plan = await planMove(f.root, store, opts(t));
  assert.equal((await moveFolder(f.root, store, plan, opts(t))).ok, false);
  assert.equal(markerGoneEarly, false, 'the marker goes last');
  assert.ok(fs.existsSync(path.join(left, MOVING)), 'what is left is still the move’s own');
  watchRemoval();
  assert.deepEqual(await moveFolder(f.root, store, await planMove(f.root, store, opts(t)), opts(t)), { ok: true });
  assert.equal(fs.existsSync(left), false);
});

test('a staging folder swapped for a link is never followed', async (t) => {
  const f = await family(t);
  // A candidate swapped between its check and its removal is left alone, and so is what it points to.
  {
    const { parent, store } = place(t);
    const left = abandoned(parent, f.root);
    write(path.join(left, 'files', '1.jpg'), 'keep me');
    const moved = path.join(tempDir(t, 'pets-moved-'), 'moved');
    watchRemoval((event, dir) => {
      if (event !== 'before' || dir !== left) return;
      fs.renameSync(left, moved);
      fs.symlinkSync(moved, left);
    });
    stopAtEnd(t, () => watchRemoval());
    const plan = await planMove(f.root, store, opts(t));
    assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: true });
    watchRemoval();
    assert.ok(fs.lstatSync(left).isSymbolicLink(), 'the link is left');
    assert.equal(fs.readFileSync(path.join(moved, 'files', '1.jpg'), 'utf8'), 'keep me');
    assert.ok(fs.existsSync(path.join(moved, MOVING)));
  }
  // The move's own staging folder swapped for a link before the rename: nothing is put in place.
  {
    const { parent, store } = place(t);
    const moved = path.join(tempDir(t, 'pets-moved-'), 'moved');
    const plan = await planMove(f.root, store, opts(t));
    const r = await moveFolder(f.root, store, plan, {
      ...opts(t),
      hold: async (p) => {
        if (p !== 'before-rename') return;
        const dir = path.join(parent, stagings(parent)[0]);
        fs.renameSync(dir, moved);
        fs.symlinkSync(moved, dir);
      },
    });
    assert.equal(r.ok, false);
    assert.throws(() => fs.lstatSync(store), { code: 'ENOENT' });
    assert.ok(fs.existsSync(path.join(moved, 'pets.db')), 'what the link points to is left alone');
  }
});

test('a link to another folder blocks the plan', async (t) => {
  const f = await family(t);
  const elsewhere = path.join(tempDir(t, 'pets-elsewhere-'), 'All images');
  fs.renameSync(path.join(f.dir, 'All images'), elsewhere);
  fs.symlinkSync(elsewhere, path.join(f.dir, 'All images'));
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, [
    `The PetSits folder contains a link to another folder (Timeline/${F1}/All images), so it can’t be moved as it is.`,
  ]);
  assert.equal((await moveFolder(f.root, store, plan, opts(t))).ok, false);
  nothingMade(parent, store);
});

test('a store inside the folder is never opened', async (t) => {
  const f = await family(t);
  // A store with its -wal beside it, as a store in use has, inside the folder.
  const made = place(t);
  await importFolder(f.root, made.store, { ready: true });
  const open = openDb(path.join(made.store, 'pets.db'));
  open.run("INSERT INTO meta(key, value) VALUES('note', 'in the wal')");
  const store = path.join(f.root, 'App data', 'store');
  fs.mkdirSync(store, { recursive: true });
  for (const n of ['pets.db', 'pets.db-wal']) fs.copyFileSync(path.join(made.store, n), path.join(store, n));
  open.close();
  const before = snapshot(f.root);
  const plan = await planMove(f.root, store, opts(t));
  assert.ok(plan.blocked.length && plan.blocked[0].startsWith('The app can’t keep its data inside the PetSits folder'));
  assert.equal((await moveFolder(f.root, store, plan, opts(t))).ok, false);
  assert.deepEqual(snapshot(f.root), before);
});

test('a store whose history is missing is never taken for one the app began', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  await importFolder(f.root, store);
  const db = openDb(path.join(store, 'pets.db'));
  db.run('DELETE FROM _migrations');
  db.close();
  const was = snapshot(store);
  const plan = await planMove(f.root, store, opts(t));
  assert.deepEqual(plan.blocked, [ASK]);
  assert.deepEqual(await moveFolder(f.root, store, plan, opts(t)), { ok: false, why: ASK, handedOff: false });
  assert.deepEqual(snapshot(store), was);
  assert.deepEqual(stagings(parent), []);
});

test('a stop during the last look at the folder is honoured', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const plan = await planMove(f.root, store, opts(t));
  // Asked once just after the barrier, then once for each file of the last look: it says stop part way through it.
  let armed = false;
  let asked = 0;
  const signal = {
    get aborted() {
      return armed && ++asked > 3;
    },
  } as AbortSignal;
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    signal,
    hold: async (p) => {
      if (p === 'before-rename') armed = true;
    },
  });
  assert.deepEqual(r, { ok: false, why: STOPPED, handedOff: false });
  assert.ok(asked > 3 && asked < plan.manifest.length, `asked ${asked} times`);
  nothingMade(parent, store);
});

test('the marker is flushed before anything is copied', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const flushed: string[] = [];
  watchFlush((file) => void flushed.push(path.resolve(file)));
  stopAtEnd(t, () => watchFlush());
  let before: string[] = [];
  const plan = await planMove(f.root, store, opts(t));
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    hold: async (p) => {
      if (isProgress(p) && p.step === 'copying' && p.done === 1) before = [...flushed];
    },
  });
  watchFlush();
  assert.deepEqual(r, { ok: true });
  const dir = before.find((file) => path.basename(file) === MOVING);
  assert.ok(dir, 'the marker was flushed');
  assert.ok(before.indexOf(path.dirname(dir)) > before.indexOf(dir), 'and then its folder');
  assert.ok(path.basename(path.dirname(dir)).startsWith('store.moving-'));
  assert.ok(
    path.dirname(path.dirname(dir)) === path.resolve(parent) || real(path.dirname(path.dirname(dir))) === real(parent),
  );
});

test('the handoff is written down just before the rename, and a failure to write it stops the move', async (t) => {
  const f = await family(t);
  const { parent, store } = place(t);
  const before = snapshot(f.root);
  const plan = await planMove(f.root, store, opts(t));
  const order: string[] = [];
  const r = await moveFolder(f.root, store, plan, {
    ...opts(t),
    hold: async (p) => {
      if (!isProgress(p)) order.push(p);
    },
    beforeRename: async (staging) => {
      order.push('beforeRename');
      assert.equal(staging, real(path.join(parent, stagings(parent)[0])), 'it is told the staging folder');
      assert.equal(storeState(staging), 'ready', 'which is finished');
      assert.equal(fs.existsSync(store), false, 'and not yet in place');
    },
  });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(order, ['before-rename', 'beforeRename', 'after-rename']);

  const { store: other } = place(t);
  const failed = await moveFolder(f.root, other, await planMove(f.root, other, opts(t)), {
    ...opts(t),
    beforeRename: async () => {
      throw new Error('the settings couldn’t be saved');
    },
  });
  assert.equal(failed.ok, false);
  assert.equal((failed as { handedOff: boolean }).handedOff, false);
  nothingMade(path.dirname(other), other);
  assert.deepEqual(snapshot(f.root), before);
});

test('a handoff that didn’t happen is unwritten before its staging folder goes, or the folder stays', async (t) => {
  const f = await family(t);
  const before = snapshot(f.root);
  const order: string[] = [];
  const { parent, store } = place(t);
  let staging = '';
  const r = await moveFolder(f.root, store, await planMove(f.root, store, opts(t)), {
    ...opts(t),
    beforeRename: async (dir) => {
      staging = dir;
      order.push('written');
      // Something arrives where the store goes, so the rename fails.
      write(path.join(store, 'theirs.txt'), 'someone’s');
    },
    handoffFailed: async () => {
      order.push(fs.existsSync(staging) ? 'unwritten, staging there' : 'unwritten, staging gone');
    },
  });
  assert.equal(r.ok, false);
  assert.deepEqual(order, ['written', 'unwritten, staging there']);
  assert.deepEqual(stagings(parent), [], 'then the staging folder goes');
  assert.deepEqual(fs.readdirSync(store), ['theirs.txt'], 'what arrived is left alone');

  // If the record can't be unwritten, the staging folder stays, so the record still names something that is there.
  const { parent: other, store: second } = place(t);
  const failed = await moveFolder(f.root, second, await planMove(f.root, second, opts(t)), {
    ...opts(t),
    beforeRename: async () => {
      throw new Error('the settings couldn’t be saved');
    },
    handoffFailed: async () => {
      throw new Error('nor now');
    },
  });
  assert.equal(failed.ok, false);
  assert.equal(stagings(other).length, 1, 'the staging folder is left');
  assert.equal(fs.existsSync(second), false, 'and nothing is in place');
  assert.deepEqual(snapshot(f.root), before);
});
