// Which backend the app opens with: a ready store over the folder, and never the folder once a store has been active.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { Backend } from '../../src/main/data/backend.ts';
import { chooseBackend, chooseFolder, type StoreProblem, startStore } from '../../src/main/data/choose.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import * as L from '../../src/main/library.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { importFolder } from '../../src/main/store/import.ts';
import { LATEST, MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { openStore } from '../../src/main/store/paths.ts';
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
  const choose = (active: boolean, o: { open?: (dir: string) => Backend } = {}) =>
    chooseBackend({ store, active, root: () => f.root, open: o.open ?? open, folder });
  return { f, store, choose, folder, asked: () => asked };
}
const kind = (c: ReturnType<typeof chooseBackend>) => (c && 'kind' in c ? c.kind : c);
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
