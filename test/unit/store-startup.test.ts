// Which backend the app opens with: a ready store over the folder, and never the folder once a store has been active.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { Backend } from '../../src/main/data/backend.ts';
import {
  type Choosing,
  chooseBackend,
  chooseFirst,
  chooseFolder,
  endHandoff,
  makeEmptyStore,
  recordFirst,
  type StoreProblem,
  startStore,
} from '../../src/main/data/choose.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import * as L from '../../src/main/library.ts';
import { oneAtATime } from '../../src/main/safely.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { LATEST, MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { openStore, realOf, storeState } from '../../src/main/store/paths.ts';
import type { Migration } from '../../src/main/store/runner.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { F1, makeFamily } from './family.ts';

/** A family's folder, always there to fall back to, and a place for a store that isn't made yet. */
function setUp(t: TestContext) {
  const f = makeFamily(t);
  const store = path.join(tempDir(t, 'pets-store-'), 'store');
  let asked = 0;
  const folder = (root: string): Backend | null => {
    asked++;
    const timeline = L.findTimeline(root);
    return timeline ? new FolderBackend({ root, timeline }) : null;
  };
  const open = (dir: string) => {
    const b = new StoreBackend(dir, { thumb: async () => null });
    stopAtEnd(t, () => b.close());
    return b;
  };
  const choose = (active: boolean, o: Partial<Omit<Choosing, 'store' | 'active'>> = {}) =>
    chooseBackend({
      store,
      active,
      root: () => f.root,
      open,
      folder,
      light: (root) => fs.existsSync(path.join(root, 'Light folder.json')),
      first: false,
      found: (root) => fs.existsSync(root),
      ...o,
    });
  /** Makes the family's folder a light one, as far as choosing goes. */
  const makeLight = () => fs.writeFileSync(path.join(f.root, 'Light folder.json'), '{}');
  return { f, store, choose, folder, makeLight, asked: () => asked };
}
const kind = (c: ReturnType<typeof chooseBackend>) =>
  c && 'kind' in c ? c.kind : c && 'move' in c ? 'move' : c && 'fresh' in c ? 'fresh' : c;
const never = (what: string) => () => {
  throw new Error(`${what} was looked at`);
};
const problem = (c: ReturnType<typeof chooseBackend>) => (c && 'problem' in c ? c.problem : null);

test('a ready store is chosen over a folder', async (t) => {
  const s = setUp(t);
  await importFolder(s.f.root, s.store, { ready: true });
  for (const active of [false, true]) assert.equal(kind(s.choose(active)), 'store');
  assert.equal(s.asked(), 0, 'the folder is never looked at');
});

test('a store that isn’t ready is ignored, unless one has been active', async (t) => {
  const s = setUp(t);
  await importFolder(s.f.root, s.store);
  assert.equal(kind(s.choose(false)), 'folder');
  const c = s.choose(true);
  assert.equal(problem(c), 'missing');
  assert.ok(c && 'message' in c && c.message);
});

test('an active store that has gone missing is a problem, never the folder', (t) => {
  const s = setUp(t);
  assert.equal(kind(s.choose(false)), 'folder', 'with no store and none active, the folder');
  assert.equal(problem(s.choose(true)), 'missing');
  assert.equal(s.asked(), 1, 'only the first looked at the folder');
});

test('a newer store is a problem, never the folder', async (t) => {
  const s = setUp(t);
  await importFolder(s.f.root, s.store, { ready: true });
  const raw = new DatabaseSync(path.join(s.store, 'pets.db'));
  raw.exec(`PRAGMA user_version = ${LATEST + 1}`);
  raw.close();
  for (const active of [false, true]) assert.equal(problem(s.choose(active)), 'newer');
  assert.equal(s.asked(), 0);
});

test('a damaged store file is a problem, never the folder', (t) => {
  const s = setUp(t);
  fs.mkdirSync(s.store, { recursive: true });
  fs.writeFileSync(path.join(s.store, 'pets.db'), 'these are not the bytes of a database at all, only junk');
  for (const active of [false, true]) assert.equal(problem(s.choose(active)), 'damaged');
  assert.equal(s.asked(), 0);
});

test('a store that is busy when it needs upgrading is a problem, never the folder', async (t) => {
  const s = setUp(t);
  await importFolder(s.f.root, s.store, { ready: true });
  const next: Migration = {
    version: LATEST + 1,
    name: '9999-next',
    sql: 'CREATE TABLE later(id INTEGER PRIMARY KEY);',
  };
  const longer = [...MIGRATIONS, next];
  // Another connection holds the write lock for longer than busy_timeout.
  const holder = new DatabaseSync(path.join(s.store, 'pets.db'));
  holder.exec('BEGIN IMMEDIATE');
  try {
    const c = s.choose(false, {
      open: (dir) => {
        openStore(dir, longer).close();
        throw new Error('the upgrade should have waited for the lock and failed');
      },
    });
    assert.equal(problem(c), 'busy');
  } finally {
    holder.exec('ROLLBACK');
    holder.close();
  }
  assert.equal(s.asked(), 0);
});

test('choosing another folder in folder mode reads and writes the new one', async (t) => {
  const s = setUp(t);
  const other = makeFamily(t);
  const first = s.choose(false) as Backend;
  assert.equal(first.kind, 'folder');
  const now = chooseFolder(first, other.root, s.folder)!;
  const [e] = (await now.load())!.entries.filter((x) => x.folder === F1);
  assert.ok(e);
  await now.saveEntry({
    was: { folder: e.folder, row: e.row, storyHash: e.storyHash },
    fields: {},
    story: 'Moss too.',
  });
  assert.equal(other.story(), '﻿Moss too.\r\n');
  assert.equal(s.f.story(), '﻿Hello\r\n\r\nPip dug a hole.\r\n', 'the first folder is left as it was');

  // A store, once chosen, is never swapped for a folder.
  await importFolder(s.f.root, s.store, { ready: true });
  const store = s.choose(false) as Backend;
  assert.throws(() => chooseFolder(store, other.root, s.folder));
});

test('a store is used only once the app’s settings say it is the one in use', async (t) => {
  const s = setUp(t);
  await importFolder(s.f.root, s.store, { ready: true });
  let marks = 0;
  const mark = async () => {
    marks++;
  };
  const refused = await startStore(s.choose(false) as Backend, false, async () => {
    throw new Error('The disk is full');
  });
  assert.equal(problem(refused), 'damaged');
  assert.match((refused as StoreProblem).message, /settings couldn’t be saved.*The disk is full/);

  assert.equal(kind(await startStore(s.choose(false) as Backend, false, mark)), 'store');
  assert.equal(marks, 1);
  assert.equal(kind(await startStore(s.choose(true) as Backend, true, mark)), 'store');
  assert.equal(marks, 1, 'once it is marked, it isn’t marked again');
});

test('a light folder with no store is offered the move', async (t) => {
  const s = setUp(t);
  s.makeLight();
  assert.deepEqual(s.choose(false), { move: s.f.root });
  assert.equal(s.asked(), 0, 'it isn’t opened as a folder');
  // A store the app began and didn't finish, never active, is no reason not to: the move puts it in the Trash.
  await importFolder(s.f.root, s.store);
  assert.deepEqual(s.choose(false), { move: s.f.root });
  // Once a store has been active, a missing one is a problem, never the move.
  assert.equal(problem(s.choose(true)), 'missing');
});

test('a full folder with no store carries on as a folder', (t) => {
  const s = setUp(t);
  assert.equal(kind(s.choose(false)), 'folder');
  assert.equal(kind(s.choose(false, { first: true })), 'folder', 'nor on a first launch');
});

test('a ready store never looks at the folder', async (t) => {
  const s = setUp(t);
  s.makeLight();
  await importFolder(s.f.root, s.store, { ready: true });
  for (const active of [false, true])
    for (const first of [false, true])
      assert.equal(
        kind(
          s.choose(active, {
            first,
            root: never('the folder’s place'),
            light: never('whether it is light'),
            found: never('whether a folder is there'),
          }),
        ),
        'store',
      );
  assert.equal(s.asked(), 0);
});

test('a store renamed but not marked active is opened', async (t) => {
  // The move renamed its staging folder into place and the app stopped before settings said so.
  const s = setUp(t);
  s.makeLight();
  await importFolder(s.f.root, s.store, { ready: true });
  assert.equal(kind(s.choose(false)), 'store');
  assert.equal(kind(s.choose(false, { first: true, found: () => false })), 'store');
  assert.equal(s.asked(), 0);
});

test('a fresh store only on a first launch with nothing found', async (t) => {
  const s = setUp(t);
  const nowhere = path.join(tempDir(t, 'pets-none-'), 'PetSits');
  const none = { root: () => nowhere, found: () => false };
  assert.deepEqual(s.choose(false, { ...none, first: true }), { fresh: true });
  assert.equal(s.choose(false, { ...none, first: false }), null, 'not after an earlier launch');
  assert.equal(s.choose(false, { ...none, first: true, found: () => true }), null, 'not with something there');
  assert.equal(problem(s.choose(true, { ...none, first: true })), 'missing', 'not once a store has been active');
  // Nor with a store the app began: that one isn't absent.
  await importFolder(s.f.root, s.store);
  assert.equal(s.choose(false, { ...none, first: true }), null);
});

test('a folder found before, now gone, gives today’s page, never a fresh store', (t) => {
  const s = setUp(t);
  const gone = path.join(tempDir(t, 'pets-gone-'), 'PetSits');
  // A folder found where the app looks (a likely() one), since renamed: settings.json was written before.
  assert.equal(s.choose(false, { first: false, root: () => gone }), null);
  // The same for a folder that was chosen, which now isn't there, perhaps on a drive that isn't plugged in.
  assert.equal(s.choose(false, { first: false, root: () => '/Volumes/Not plugged in/PetSits' }), null);
  // A first launch of this version, with something at the root that isn't a PetSits folder.
  const odd = tempDir(t, 'pets-odd-');
  fs.writeFileSync(path.join(odd, 'notes.txt'), 'not a timeline');
  assert.equal(s.choose(false, { first: true, root: () => odd }), null);
  assert.equal(s.choose(false, { first: true, root: () => gone, found: () => true }), null);
});

test('an empty store is made beside the store and renamed into place', async (t) => {
  const s = setUp(t);
  const seen: string[] = [];
  await makeEmptyStore(s.store, {
    hold: async (at) => {
      seen.push(at);
      assert.equal(storeState(s.store), 'absent', 'nothing is in place until the rename');
      const beside = fs.readdirSync(path.dirname(s.store));
      assert.equal(beside.length, 1);
      assert.equal(storeState(path.join(path.dirname(s.store), beside[0])), 'ready');
    },
  });
  assert.deepEqual(seen, ['before-rename']);
  assert.equal(storeState(s.store), 'ready');
  assert.deepEqual(fs.readdirSync(path.dirname(s.store)), ['store'], 'nothing is left beside it');
  const b = s.choose(false) as Backend;
  assert.equal(b.kind, 'store');
  assert.deepEqual((await b.load())!.entries, []);
  // One is never made over another.
  await assert.rejects(makeEmptyStore(s.store), /already/);
  assert.equal(storeState(s.store), 'ready');
});

test('an abandoned empty store’s staging folder is removed, and the empty store is made', async (t) => {
  const s = setUp(t);
  const parent = path.dirname(s.store);
  const ended = spawnSync(process.execPath, ['-e', '']).pid!;
  /** A staging folder as makeEmptyStore leaves it when it is stopped, with `marker` changed as given. */
  const staging = (pid: number, time: number, marker: Record<string, unknown> | null = {}) => {
    const dir = path.join(parent, `store.fresh-${pid}-${time}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'pets.db'), 'an empty store, part made');
    if (marker)
      fs.writeFileSync(
        path.join(dir, '.moving'),
        JSON.stringify({ store: realOf(s.store), dir: realOf(dir), pid, time, ...marker }),
      );
    return path.basename(dir);
  };
  const gone = staging(ended, 1);
  const running = staging(process.pid, 2);
  const unmarked = staging(ended, 3, null);
  const another = staging(ended, 4, { store: path.join(parent, 'elsewhere') });
  const misnamed = staging(ended, 5, { time: 6 });
  fs.mkdirSync(path.join(parent, `store.moving-${ended}-7`)); // the move's, never this cleanup's
  await makeEmptyStore(s.store);
  assert.equal(storeState(s.store), 'ready');
  assert.ok(!fs.existsSync(path.join(s.store, '.moving')), 'the marker goes once the store is in place');
  const left = fs.readdirSync(parent).sort();
  assert.ok(!left.includes(gone), 'the one whose app has ended goes');
  for (const kept of [running, unmarked, another, misnamed, `store.moving-${ended}-7`])
    assert.ok(left.includes(kept), `${kept} is left`);
  assert.deepEqual(
    left.filter((n) => n.startsWith('store.fresh-') && ![running, unmarked, another, misnamed].includes(n)),
    [],
    'and nothing of this one is left beside it',
  );
});

test('a settings write asked for first is written first, however long it takes', async () => {
  // Main asks for `fresh: true` before anything else at startup, so settings.json never exists without it.
  const written: string[] = [];
  const change = oneAtATime(async (what: string, ms: number) => {
    await new Promise((ok) => setTimeout(ok, ms));
    written.push(what);
  });
  await Promise.all([change('fresh', 30), change('stay', 0), change('opened', 0)]);
  assert.deepEqual(written, ['fresh', 'stay', 'opened']);
});

test('a handoff that was written down is honoured, whatever else is there', async (t) => {
  const s = setUp(t);
  s.makeLight();
  const staging = path.join(path.dirname(s.store), 'store.moving-1-2');
  // The rename happened, and the app stopped before settings said the store is in use: the store opens.
  await importFolder(s.f.root, s.store, { ready: true });
  assert.equal(kind(s.choose(false, { handoff: staging, root: never('the folder’s place') })), 'store');
  fs.rmSync(s.store, { recursive: true });
  // The rename didn't happen: the staging folder is still there, so the folder is still in charge.
  fs.mkdirSync(staging);
  assert.deepEqual(s.choose(false, { handoff: staging }), { move: s.f.root });
  fs.rmSync(staging, { recursive: true });
  // Neither is there: the store went after the handoff, which is a problem, never the folder.
  const c = s.choose(false, {
    handoff: staging,
    root: never('the folder’s place'),
    light: never('whether it is light'),
    found: never('whether a folder is there'),
  });
  assert.equal(problem(c), 'missing');
  assert.equal(s.asked(), 0);
});

test('a handoff that didn’t happen is cleared before the move page, and one that can’t be is a problem', async (t) => {
  const s = setUp(t);
  s.makeLight();
  const staging = path.join(path.dirname(s.store), 'store.moving-1-2');
  fs.mkdirSync(staging);
  const chosen = s.choose(false, { handoff: staging });
  assert.deepEqual(chosen, { move: s.f.root });
  // The rename failed and the record can't be cleared: the settings page's wording, with Try again, never the folder's.
  let tries = 0;
  const failing = async () => {
    tries++;
    throw new Error('The disk is full');
  };
  const p = await endHandoff(chosen, staging, failing);
  assert.equal(problem(p), 'damaged');
  assert.equal(
    (p as StoreProblem).message,
    'The app’s settings couldn’t be saved, so its data wasn’t opened: The disk is full',
  );
  // Try again asks again, and once it is cleared the move page is next.
  const again = s.choose(false, { handoff: staging });
  assert.equal(await endHandoff(again, staging, async () => void tries++), null);
  assert.deepEqual(again, { move: s.f.root });
  assert.equal(tries, 2);
  // A folder that was opened is closed when the record can't be cleared.
  fs.rmSync(path.join(s.f.root, 'Light folder.json'));
  const b = s.choose(false, { handoff: staging }) as Backend;
  let closed = 0;
  b.close = () => void closed++;
  assert.equal(problem(await endHandoff(b, staging, failing)), 'damaged');
  assert.equal(closed, 1);
  // Nothing to clear with no handoff, or a store that is in charge.
  const never = async () => assert.fail('cleared');
  assert.equal(await endHandoff({ move: s.f.root }, undefined, never), null);
  assert.equal(await endHandoff({ problem: 'missing', message: 'gone' }, staging, never), null);
  await importFolder(s.f.root, s.store, { ready: true });
  assert.equal(await endHandoff(s.choose(false, { handoff: staging }), staging, never), null);
});

test('a first launch with something odd where the store goes asks for help, and makes nothing', (t) => {
  const s = setUp(t);
  fs.mkdirSync(s.store, { recursive: true });
  fs.writeFileSync(path.join(s.store, 'notes.txt'), 'someone’s');
  const none = { root: () => path.join(s.store, '..', 'nowhere'), found: () => false, first: true };
  const c = s.choose(false, none);
  assert.equal(problem(c), 'damaged');
  assert.match((c as StoreProblem).message, /ask for help/);
  // An empty folder there is taken over by the rename.
  fs.rmSync(path.join(s.store, 'notes.txt'));
  assert.deepEqual(s.choose(false, none), { fresh: true });
});

test('a first launch writes down what it found before anything else, or stops', async (t) => {
  const s = setUp(t);
  const saved: object[] = [];
  const save = async (part: object) => {
    saved.push(part);
  };
  assert.equal(await recordFirst({ fresh: true }, save), null);
  assert.equal(await recordFirst({ move: s.f.root }, save), null);
  assert.equal(await recordFirst(null, save), null);
  assert.equal(await recordFirst(s.choose(false), save), null);
  assert.deepEqual(saved, [{ fresh: true }, { seen: true }, { seen: true }, { seen: true }]);

  // If it can't be written, nothing is opened or made, and the store's problem page says why.
  await importFolder(s.f.root, s.store, { ready: true });
  const b = s.choose(false) as Backend;
  let closed = 0;
  const close = b.close!.bind(b);
  b.close = () => {
    closed++;
    close();
  };
  const p = await recordFirst(b, async () => {
    throw new Error('The disk is full');
  });
  assert.equal(problem(p), 'damaged');
  assert.equal(
    (p as StoreProblem).message,
    'The app’s settings couldn’t be saved, so its data wasn’t opened: The disk is full',
  );
  assert.equal(closed, 1, 'the store that was opened is closed');
});

test('a first launch that can’t look for the folder still writes down that it looked', async () => {
  const saved: object[] = [];
  const denied = () => {
    throw Object.assign(new Error('Operation not permitted'), { code: 'EPERM' });
  };
  // Something that can't be looked at may be a folder, so it is never taken for nothing at all.
  const r = await chooseFirst(denied, async (part) => {
    saved.push(part);
  });
  assert.deepEqual([...saved], [{ seen: true }]);
  assert.deepEqual(r, { chosen: undefined, failed: null });
  // And if that can't be written either, nothing is used.
  const stuck = await chooseFirst(denied, async () => {
    throw new Error('The disk is full');
  });
  assert.equal(problem(stuck.failed), 'damaged');
  assert.match(stuck.failed!.message, /The disk is full/);
  // A choice that works is written down as recordFirst does.
  const fresh = await chooseFirst(
    () => ({ fresh: true }),
    async (part) => {
      saved.push(part);
    },
  );
  assert.deepEqual(fresh, { chosen: { fresh: true }, failed: null });
  assert.deepEqual(saved.at(-1), { fresh: true });
});
