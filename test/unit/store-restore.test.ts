// Restoring a safety copy: what is checked before anything changes, the swap and how a stop part way is carried on
// from, and what is kept from now. The copies, the drive and the Trash are temporary folders.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { Trash } from '../../src/main/data/backend.ts';
import { oneAtATime } from '../../src/main/safely.ts';
import { StoreBackend } from '../../src/main/store/backend.ts';
import { type Fetch, leftOut, poolFile, putInCloud } from '../../src/main/store/cloud-copies.ts';
import { type Copy, listCopies, makeCopy, type Pin, storeFiles } from '../../src/main/store/copies.ts';
import { type Db, openDb, openReadOnly } from '../../src/main/store/db.ts';
import { watchFlush } from '../../src/main/store/files.ts';
import { LATEST, MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { DB, realOf } from '../../src/main/store/paths.ts';
import { readStore } from '../../src/main/store/read.ts';
import {
  ADDS,
  type AddRow,
  applyRestore,
  clearStaging,
  endRestore,
  mergeAdds,
  NEWER,
  NO_ROOM,
  NOT_FETCHED,
  NOT_NOW,
  NOT_OPENED,
  NOT_WHOLE,
  type Outcome,
  type Pending,
  prepareRestore,
  RESTORING,
  type RestoreStep,
  type Source,
  undoRestore,
} from '../../src/main/store/restore.ts';
import { migrate } from '../../src/main/store/runner.ts';
import type { OwnedEntry } from '../../src/shared/types.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
import { inStore, rich } from './backends.ts';
import { editCopy } from './copy-fixture.ts';
import { F1 } from './family.ts';

const pin: Pin = (fn) => oneAtATime(fn)();
const APP = '0.10.0';
const CHANGED = 'Written after the copy.';
const fetched: Fetch = async () => {};

/** Runs `fn` on a store's database over a read-only connection. */
function live<T>(store: string, fn: (db: Db) => T): T {
  const db = openReadOnly(path.join(store, DB));
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
/** Rows as plain objects: node:sqlite gives them no prototype. */
const plain = (rows: unknown[]) => rows.map((r) => ({ ...(r as object) }));
const storyOf = (store: string) => live(store, readStore).entries.find((e) => e.folder === F1)!.story;
/** The staging folders beside the store. */
const staging = (store: string) => fs.readdirSync(path.dirname(store)).filter((n) => n.includes('.restoring-'));

/** What a store holds: what readStore gives, and each file by its path, size and inode. */
function stateOf(store: string) {
  const files: Record<string, [number, number]> = {};
  for (const e of fs.readdirSync(store, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const at = path.join(e.parentPath, e.name);
    const rel = path.relative(store, at);
    if (rel.startsWith(DB)) continue;
    const st = fs.statSync(at);
    files[rel] = [st.size, st.ino];
  }
  return { data: live(store, readStore), files };
}

/** A Trash that keeps what it is sent in a folder of its own. */
function trashIn(t: TestContext) {
  const bin = tempDir(t, 'pets-trash-');
  const trash: Trash = async (file) => {
    fs.renameSync(file, path.join(bin, path.basename(file)));
  };
  return { bin, trash };
}

/** Every record saved, in order. */
function saves() {
  const all: (Pending | undefined)[] = [];
  return { all, save: async (p: Pending | undefined) => void all.push(p) };
}

/**
 * A store with a copy of it, and the story changed since. `shape` changes the store before the copy is made. The
 * store's backend is still open.
 */
async function setup(t: TestContext, shape?: (store: string) => void) {
  // What the app logs, each line as one string.
  const said: string[] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => void said.push(args.join(' ')));
  const { b } = await inStore(t, rich);
  const store = b.dir;
  shape?.(store);
  const copies = tempDir(t, 'pets-copies-');
  const c = await makeCopy(store, copies, { app: APP, why: 'daily', pin });
  const old = live(store, readStore);
  const e = old.entries.find((x) => x.folder === F1) as OwnedEntry;
  const r = await b.saveEntry({
    was: { folder: e.folder, row: e.row, storyHash: e.storyHash },
    fields: {},
    story: CHANGED,
  });
  assert.ok(!r.conflict);
  assert.equal(storyOf(store), CHANGED);
  return { b, store, copies, c, old, changed: live(store, readStore), said, ...trashIn(t) };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function prepared(store: string, from: Source, o?: Parameters<typeof prepareRestore>[2]): Promise<Pending> {
  const r = await prepareRestore(store, from, o);
  assert.ok('pending' in r, `refused: ${'refused' in r ? r.refused : ''}`);
  return r.pending;
}
const here = (copy: Copy): Source => ({ where: 'here', copy });

/** Opens the store as the app does, closed when the test ends. */
function open(t: TestContext, store: string) {
  const b = new StoreBackend(store);
  stopAtEnd(t, () => b.close());
  return b;
}

/** Restores `from` over the store from start to finish, as two launches would, and opens it. */
async function restore(t: TestContext, s: Setup, from: Source) {
  const p = await prepared(s.store, from);
  s.b.close();
  const rec = saves();
  assert.deepEqual(await applyRestore(s.store, p, { copies: s.copies, app: APP, save: rec.save, trash: s.trash }), {
    did: 'swapped',
  });
  return { p, rec, b: open(t, s.store) };
}

test('a restored store is the copy, and the old one is kept until it opens', async (t) => {
  const s = await setup(t);
  const heard: RestoreStep[] = [];
  const p = await prepared(s.store, here(s.c), { heard: (h) => void heard.push(h) });
  const real = realOf(s.store);
  assert.equal(p.store, real);
  assert.equal(p.phase, 'prepared');
  assert.match(p.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(
    [p.staging, p.aside, p.failed],
    [`${real}.restoring-${p.id}`, `${real}.aside-${p.id}`, `${real}.failed-${p.id}`],
  );
  assert.deepEqual([p.from, p.made], [s.c.name, s.c.note.made]);
  const marker = JSON.parse(fs.readFileSync(path.join(p.staging, RESTORING), 'utf8'));
  assert.equal(typeof marker.time, 'number');
  assert.deepEqual(marker, { id: p.id, pid: process.pid, time: marker.time, from: s.c.name, checked: true });
  assert.deepEqual([...new Set(heard.map((h) => h.step))], ['copying', 'checking']);
  assert.deepEqual(
    heard.findLast((h) => h.step === 'copying'),
    {
      step: 'copying',
      done: s.c.note.files.length,
      of: s.c.note.files.length,
    },
  );
  // A sum for each file, and pets.db's.
  const of = s.c.note.files.length + 1;
  assert.deepEqual(
    heard.filter((h) => h.step === 'checking'),
    Array.from({ length: of + 1 }, (_, done) => ({ step: 'checking', done, of })),
  );
  assert.deepEqual(stateOf(s.store).data, s.changed, 'nothing changes before the swap');

  s.b.close();
  const rec = saves();
  const o = { copies: s.copies, app: APP, save: rec.save, trash: s.trash };
  assert.deepEqual(await applyRestore(s.store, p, o), { did: 'swapped' });
  assert.deepEqual(
    rec.all.map((x) => x?.phase),
    ['copied', 'swapping', 'swapped'],
  );
  assert.ok(rec.all.every((x) => x?.id === p.id));
  assert.deepEqual(staging(s.store), []);

  open(t, s.store);
  assert.deepEqual(live(s.store, readStore), s.old);
  assert.notEqual(storyOf(s.store), CHANGED);
  assert.ok(!fs.existsSync(path.join(s.store, RESTORING)));
  assert.ok(!fs.existsSync(path.join(s.store, ADDS)));

  const before = (await listCopies(s.copies)).filter((c) => c.note.why === 'before restore');
  assert.equal(before.length, 1);
  assert.deepEqual(live(before[0].dir, readStore), s.changed);
  assert.deepEqual(live(p.aside, readStore), s.changed);

  await endRestore(rec.all.at(-1)!, { copies: s.copies, save: rec.save, trash: s.trash });
  assert.ok(!fs.existsSync(p.aside));
  assert.deepEqual(fs.readdirSync(s.bin), [path.basename(p.aside)]);
  assert.equal(rec.all.at(-1), undefined);
  assert.equal(rec.all.length, 4);
});

test('nothing changes until the check passes', async (t) => {
  const s = await setup(t);
  const fresh = () => makeCopy(s.store, s.copies, { app: APP, why: 'daily', pin });
  const sentinel = path.join(path.dirname(s.store), 'sentinel.jpg');
  fs.writeFileSync(sentinel, 'mine');
  const away = 'files/../../sentinel.jpg';
  // What is changed, how, and what the log says is wrong.
  const cases: [string, (c: Copy) => Promise<void>, RegExp][] = [
    [
      'one byte changed at the same size, made as a new file',
      async (c) => {
        const f = c.note.files.find((x) => x.path.startsWith('files/'))!;
        const at = path.join(c.dir, f.path);
        const bytes = fs.readFileSync(at);
        bytes[bytes.length >> 1] ^= 1;
        fs.writeFileSync(`${at}.new`, bytes);
        fs.renameSync(`${at}.new`, at);
      },
      /files\/\S+ isn’t what the note says/,
    ],
    [
      'pets.db cut short',
      async (c) => fs.truncateSync(path.join(c.dir, DB), fs.statSync(path.join(c.dir, DB)).size >> 1),
      /pets\.db isn’t what the note says/,
    ],
    ['a file missing', async (c) => fs.rmSync(path.join(c.dir, c.note.files.at(-1)!.path)), /ENOENT/],
    [
      'changed counts',
      (c) =>
        editCopy(
          c,
          () => {},
          (n) => ({ ...n, sits: n.sits + 1 }),
        ),
      /the counts differ/,
    ],
    [
      'a database path missing from the note',
      (c) =>
        editCopy(
          c,
          () => {},
          (n) => ({ ...n, files: n.files.slice(1) }),
        ),
      /named by the database but not in the note/,
    ],
    [
      'a note path that leaves the folder',
      async (c) => {
        fs.writeFileSync(path.join(s.copies, 'sentinel.jpg'), 'from the copy');
        let was = '';
        await editCopy(
          c,
          (db) => {
            const row = db.get<{ id: number; own: string }>(
              'SELECT id, own FROM photos WHERE own IS NOT NULL LIMIT 1',
            )!;
            was = row.own;
            db.run('UPDATE photos SET own = ? WHERE id = ?', [away, row.id]);
          },
          (n) => ({
            ...n,
            files: [
              ...n.files.filter((f) => f.path !== was),
              {
                path: away,
                size: 13,
                sum: crypto.createHash('sha256').update('from the copy').digest('hex'),
              },
            ],
          }),
        );
      },
      /not a file a copy can hold: files\/\.\.\/\.\.\/sentinel\.jpg/,
    ],
  ];
  for (const [what, spoil, why] of cases) {
    const c = await fresh();
    await spoil(c);
    const before = stateOf(s.store);
    assert.deepEqual(await prepareRestore(s.store, here(c)), { refused: NOT_WHOLE }, what);
    const line = s.said.at(-1) ?? '';
    assert.ok(line.startsWith(`restore: ${c.name} refused: `), what);
    assert.match(line, why, what);
    assert.deepEqual(stateOf(s.store), before, what);
    assert.deepEqual(staging(s.store), [], what);
  }
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'mine');
});

test('a newer copy is refused before anything is made', async (t) => {
  const s = await setup(t);
  await editCopy(s.c, (db) => db.exec(`PRAGMA user_version = ${LATEST + 1}`));
  const made: string[] = [];
  const real = fsp.mkdir;
  t.mock.method(fsp, 'mkdir', (async (dir: fs.PathLike, opts?: fs.MakeDirectoryOptions) => {
    made.push(String(dir));
    return real(dir, opts);
  }) as typeof fsp.mkdir);
  const before = stateOf(s.store);
  assert.deepEqual(await prepareRestore(s.store, here(s.c)), { refused: NEWER });
  assert.deepEqual(made, []);
  assert.deepEqual(staging(s.store), []);
  assert.deepEqual(stateOf(s.store), before);
});

/** Every value a version 3 store holds, by table, in the columns it had then. */
function rowsAt3(db: Db, cols: Map<string, string[]>) {
  const out: Record<string, unknown[]> = {};
  for (const [table, names] of cols) {
    const list = names.join(', ');
    const where = table === 'meta' ? " WHERE key <> 'store_id'" : '';
    out[table] = db.all(`SELECT ${list} FROM ${table}${where} ORDER BY ${list}`);
  }
  return out;
}

/** Puts a hand-built version 3 database in the copy, naming three of its files, and gives what it holds. */
async function makeV3(t: TestContext, c: Copy) {
  const own = c.note.files.find((f) => f.path.startsWith('files/'))!;
  const small = c.note.files.find((f) => f.path.startsWith('small/'))!;
  const kept = c.note.files.find((f) => f.path.startsWith('kept/'))!;
  const file = path.join(tempDir(t, 'pets-v3-'), DB);
  const db = openDb(file);
  let rows: Record<string, unknown[]>;
  let cols: Map<string, string[]>;
  try {
    migrate(db, MIGRATIONS.slice(0, 3));
    db.run("INSERT INTO meta(key, value) VALUES('ready', '1')");
    db.run(
      "INSERT INTO sits(id, key, type, start_day, end_day, place, country, pets_raw, status) VALUES(1, 'old', 'Sit', '2024-01-01', '2024-01-05', 'Paris', 'France', 'Dog (Rex)', 'done')",
    );
    db.run("INSERT INTO stories(sit_id, body) VALUES(1, 'A story from long ago')");
    db.run(
      'INSERT INTO photos(id, sit_id, name, kind, linked, cloud, own, small, small_for, caption) VALUES(1, 1, ?, ?, 1, ?, ?, ?, ?, ?)',
      ['a.jpg', 'photo', 'cloud-a', own.path, small.path, null, 'By the river'],
    );
    db.run("INSERT INTO photos(id, sit_id, name, kind) VALUES(2, 1, 'b.mp4', 'video')");
    db.run("INSERT INTO photo_tags(photo_id, pos, tag) VALUES(1, 0, 'river')");
    db.run("INSERT INTO pets(id, type, name) VALUES('rex', 'Dog', 'Rex')");
    db.run("INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(1, 0, 'rex', 'Dog', 'Rex')");
    db.run("INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(1, 0, 'rex', 1)");
    db.run("INSERT INTO places(name, lat, lng) VALUES('Paris', 48.85, 2.35)");
    db.run("INSERT INTO odd_rows(pos, raw) VALUES(3, 'a line')");
    db.run("INSERT INTO kept(id, path, file, size, kind) VALUES(1, 'list.csv', ?, ?, 'list')", [kept.path, kept.size]);
    db.run("INSERT INTO link_misses VALUES(2, 'cloud-b', 1, 'x', 2, 'y')");
    cols = new Map(
      db
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> '_migrations'")
        .map((r) => [r.name, db.all<{ name: string }>(`PRAGMA table_info(${r.name})`).map((x) => x.name)]),
    );
    rows = rowsAt3(db, cols);
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }
  fs.copyFileSync(file, path.join(c.dir, DB));
  await editCopy(
    c,
    () => {},
    (n) => ({ ...n, store: '', files: [own, small, kept] }),
  );
  assert.equal(c.note.db, 3);
  return { rows, cols };
}

test('an older copy is restored and migrated on open', async (t) => {
  const s = await setup(t);
  const { rows, cols } = await makeV3(t, s.c);
  await restore(t, s, here(s.c));
  live(s.store, (db) => {
    assert.equal(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version, LATEST);
    assert.deepEqual(rowsAt3(db, cols), rows);
  });
});

test('adds to Photos since the copy are kept, after migration', async (t) => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  for (const old of [false, true]) {
    const s = await setup(t);
    if (old) await makeV3(t, s.c);
    else await editCopy(s.c, (db) => void db.run('INSERT INTO photo_adds(sum, started) VALUES(?, 1)', [A]));
    const db = openDb(path.join(s.store, DB));
    try {
      db.run("INSERT INTO photo_adds VALUES(?, 2, 'made', 'local-a', 'cloud-a')", [A]);
      db.run("INSERT INTO photo_adds VALUES(?, 3, 'unknown', NULL, NULL)", [B]);
    } finally {
      db.close();
    }
    await restore(t, s, here(s.c));
    assert.deepEqual(
      live(s.store, (x) => plain(x.all('SELECT sum, started, outcome, local, cloud FROM photo_adds ORDER BY sum'))),
      [
        { sum: A, started: 2, outcome: 'made', local: 'local-a', cloud: 'cloud-a' },
        { sum: B, started: 3, outcome: 'unknown', local: null, cloud: null },
      ],
      old ? 'a version 3 copy' : 'a copy of now',
    );
    assert.ok(!fs.existsSync(path.join(s.store, ADDS)));
  }
});

test('mergeAdds keeps the surest outcome of each', (t) => {
  const db = openDb(path.join(tempDir(t, 'pets-adds-'), DB));
  try {
    migrate(db, MIGRATIONS);
    const row = (sum: string, outcome: AddRow['outcome'], started = 1): AddRow => ({
      sum,
      started,
      outcome,
      local: outcome === 'made' ? `l-${sum}` : null,
      cloud: outcome === 'made' ? `c-${sum}` : null,
    });
    mergeAdds(db, [row('a', null), row('b', 'unknown'), row('c', 'made'), row('d', 'made')]);
    mergeAdds(db, [
      row('a', 'unknown', 2),
      row('b', 'made', 2),
      row('c', 'unknown', 2),
      row('d', null, 2),
      row('e', null),
    ]);
    assert.deepEqual(plain(db.all('SELECT sum, started, outcome FROM photo_adds ORDER BY sum')), [
      { sum: 'a', started: 2, outcome: 'unknown' },
      { sum: 'b', started: 2, outcome: 'made' },
      { sum: 'c', started: 1, outcome: 'made' },
      { sum: 'd', started: 1, outcome: 'made' },
      { sum: 'e', started: 1, outcome: null },
    ]);
  } finally {
    db.close();
  }
});

/** Gives some photos small pictures Photos can give again, and some that must stay, as in the iCloud tests. */
function smalls(store: string) {
  const db = openDb(path.join(store, DB));
  try {
    const small = (id: number, cloud: string, small_for: string | null) => {
      fs.writeFileSync(path.join(store, 'small', `${id}.jpg`), `small ${id}`);
      db.run('UPDATE photos SET linked = 1, cloud = ?, is_out = 0, small = ?, small_for = ? WHERE id = ?', [
        cloud,
        `small/${id}.jpg`,
        small_for,
        id,
      ]);
    };
    small(11, 'cloud-3', 'cloud-3');
    db.run('UPDATE photos SET own = NULL WHERE id = 8');
    small(8, 'cloud-4', 'cloud-4');
    small(10, 'cloud-1', 'cloud-1');
    db.run("INSERT INTO link_misses VALUES (10, 'cloud-1', 1, 'a', 2, 'b')");
    small(12, 'cloud-12', null);
  } finally {
    db.close();
  }
}

test('an iCloud copy gets back what it left out', async (t) => {
  const s = await setup(t, smalls);
  const drive = tempDir(t, 'pets-drive-');
  const cloud = await putInCloud(s.c, drive);
  const [out, was] = live(s.c.dir, (db) => [
    leftOut(db),
    db.all<{ id: number; small: string | null; small_for: string | null }>(
      'SELECT id, small, small_for FROM photos ORDER BY id',
    ),
  ]);
  assert.deepEqual([...out].sort(), ['small/11.jpg', 'small/8.jpg']);
  const asked: string[] = [];
  const heard = new Set<string>();
  const p = await prepared(
    s.store,
    { where: 'icloud', copy: cloud, drive, fetch: async (f) => void asked.push(f) },
    { heard: (h) => void heard.add(h.step) },
  );
  assert.deepEqual([...heard], ['fetching', 'checking']);
  assert.deepEqual(
    asked.sort(),
    [
      path.join(cloud.dir, 'copy.json'),
      path.join(cloud.dir, DB),
      ...cloud.note.files.map((f) => poolFile(drive, f)),
    ].sort(),
  );
  s.b.close();
  assert.deepEqual(await applyRestore(s.store, p, { copies: s.copies, app: APP, save: saves().save, trash: s.trash }), {
    did: 'swapped',
  });
  open(t, s.store);
  assert.deepEqual(
    live(s.store, (db) => plain(db.all('SELECT id, small, small_for FROM photos ORDER BY id'))),
    was.map((r) => (r.small && out.has(r.small) ? { ...r, small: null, small_for: null } : { ...r })),
  );
});

test('a file iCloud can’t fetch refuses the restore and changes nothing', async (t) => {
  const s = await setup(t);
  const drive = tempDir(t, 'pets-drive-');
  const cloud = await putInCloud(s.c, drive);
  const pooled = poolFile(drive, cloud.note.files[0]);
  const failing =
    (file: string): Fetch =>
    async (f) => {
      if (f === file) throw new Error('not downloaded');
    };
  const cases: [string, Fetch, () => void][] = [
    ['a fetch that throws for one pool file', failing(pooled), () => {}],
    ['a fetch that throws for pets.db', failing(path.join(cloud.dir, DB)), () => {}],
    ['a pool ENOENT', fetched, () => fs.rmSync(pooled)],
  ];
  for (const [what, fetch, spoil] of cases) {
    spoil();
    const before = stateOf(s.store);
    assert.deepEqual(
      await prepareRestore(s.store, { where: 'icloud', copy: cloud, drive, fetch }),
      { refused: NOT_FETCHED },
      what,
    );
    assert.deepEqual(stateOf(s.store), before, what);
    assert.deepEqual(staging(s.store), [], what);
  }
});

test('a link that fails is copied', async (t) => {
  const s = await setup(t);
  let failed: string | undefined;
  const link = (async (from: fs.PathLike, to: fs.PathLike) => {
    if (failed) return fsp.link(from, to);
    failed = String(to);
    throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' });
  }) as typeof fsp.link;
  const flushed: string[] = [];
  watchFlush((f) => void flushed.push(f));
  t.after(() => watchFlush());
  const p = await prepared(s.store, here(s.c), { link });
  assert.ok(failed);
  assert.ok(flushed.includes(failed), 'the copied file is flushed');
  const rel = path.relative(p.staging, failed);
  assert.notEqual(fs.statSync(failed).ino, fs.statSync(path.join(s.c.dir, rel)).ino);
  const other = s.c.note.files.find((f) => f.path !== rel)!;
  assert.equal(fs.statSync(path.join(p.staging, other.path)).ino, fs.statSync(path.join(s.c.dir, other.path)).ino);
  s.b.close();
  assert.deepEqual(await applyRestore(s.store, p, { copies: s.copies, app: APP, save: saves().save, trash: s.trash }), {
    did: 'swapped',
  });
  open(t, s.store);
  assert.deepEqual(live(s.store, readStore), s.old);
});

/** What every run must end with: the restored store and the aside, swapped, or the store as it was, refused. */
function endsWell(s: Setup, out: Outcome | null, last: Pending | undefined) {
  assert.ok(fs.existsSync(s.store));
  if (out?.did === 'swapped') {
    assert.deepEqual(live(s.store, readStore), s.old);
    assert.equal(last?.phase, 'swapped');
    assert.ok(fs.existsSync(last.aside));
    assert.deepEqual(live(last.aside, readStore), s.changed);
  } else {
    assert.equal(out?.did ?? 'refused', 'refused');
    assert.deepEqual(live(s.store, readStore), s.changed);
    assert.deepEqual(staging(s.store), []);
  }
}

test('applyRestore carries on from every state', async (t) => {
  // A stop after each save, written or not.
  for (const written of [true, false])
    for (let n = 1; ; n++) {
      const s = await setup(t);
      const p = await prepared(s.store, here(s.c));
      s.b.close();
      let last: Pending | undefined = p;
      let calls = 0;
      const stopping = async (q: Pending | undefined) => {
        if (++calls === n) {
          if (written) last = q;
          throw new Error('stopped');
        }
        last = q;
      };
      const o = { copies: s.copies, app: APP, trash: s.trash };
      const first = await applyRestore(s.store, p, { ...o, save: stopping }).catch((e: Error) => e);
      assert.ok(fs.existsSync(s.store), 'the store is never missing between runs');
      if (!(first instanceof Error)) {
        assert.equal(n, 4, 'three saves');
        endsWell(s, first, last);
        break;
      }
      assert.equal(first.message, 'stopped');
      const again = last
        ? await applyRestore(s.store, last, {
            ...o,
            save: async (q) => {
              last = q;
            },
          })
        : null;
      endsWell(s, again, last);
    }

  // A stop between the two renames: the one time the store isn't there, which the next run puts right.
  const s = await setup(t);
  const p = await prepared(s.store, here(s.c));
  s.b.close();
  let last: Pending | undefined = p;
  const save = async (q: Pending | undefined) => {
    last = q;
  };
  const real = fsp.rename;
  const m = t.mock.method(fsp, 'rename', async (from: fs.PathLike, to: fs.PathLike) => {
    await real(from, to);
    if (to === p.aside) throw new Error('stopped');
  });
  await assert.rejects(applyRestore(s.store, p, { copies: s.copies, app: APP, save, trash: s.trash }), /stopped/);
  m.mock.restore();
  assert.ok(!fs.existsSync(s.store));
  assert.equal(last?.phase, 'swapping');
  endsWell(s, await applyRestore(s.store, last, { copies: s.copies, app: APP, save, trash: s.trash }), last);
});

test('a restore with no copy of now is refused', async (t) => {
  const s = await setup(t);
  const p = await prepared(s.store, here(s.c));
  s.b.close();
  const rec = saves();
  // Copies can't be kept inside the store.
  const copies = path.join(s.store, 'copies');
  assert.deepEqual(await applyRestore(s.store, p, { copies, app: APP, save: rec.save, trash: s.trash }), {
    did: 'refused',
    why: NOT_NOW,
    from: s.c.name,
  });
  assert.deepEqual(rec.all, [undefined]);
  assert.deepEqual(staging(s.store), []);
  assert.deepEqual(live(s.store, readStore), s.changed);
});

test('a record for another store is left alone', async (t) => {
  const s = await setup(t);
  const p = await prepared(s.store, here(s.c));
  s.b.close();
  const other = { ...p, store: realOf(tempDir(t, 'pets-other-')) };
  const before = stateOf(s.store);
  const rec = saves();
  for (const phase of ['prepared', 'copied', 'swapping', 'swapped', 'opened', 'undoing'] as const)
    assert.deepEqual(
      await applyRestore(s.store, { ...other, phase }, { copies: s.copies, app: APP, save: rec.save, trash: s.trash }),
      { did: 'none' },
    );
  assert.deepEqual(await undoRestore(s.store, other, { save: rec.save, trash: s.trash }), { did: 'none' });
  assert.deepEqual(rec.all, []);
  assert.deepEqual(stateOf(s.store), before);
  assert.deepEqual(staging(s.store), [path.basename(p.staging)]);
  assert.ok(!fs.existsSync(p.aside));
  assert.deepEqual(await listCopies(s.copies), [s.c]);
});

test('undoRestore puts the old store back from every state', async (t) => {
  for (let n = 1; ; n++) {
    const s = await setup(t);
    const { p, rec, b } = await restore(t, s, here(s.c));
    b.close();
    let last: Pending | undefined = rec.all.at(-1);
    let steps = 0;
    const step = () => {
      if (++steps === n) throw new Error('stopped');
    };
    const real = fsp.rename;
    const m = t.mock.method(fsp, 'rename', async (from: fs.PathLike, to: fs.PathLike) => {
      await real(from, to);
      if (to === p.failed || to === p.store) step();
    });
    const save = async (q: Pending | undefined) => {
      last = q;
      step();
    };
    const trash: Trash = async (f) => {
      await s.trash(f);
      step();
    };
    const first = await undoRestore(s.store, last!, { save, trash }).catch((e: Error) => e);
    m.mock.restore();
    if (first instanceof Error && last)
      assert.deepEqual(
        await undoRestore(s.store, last, {
          save: async (q) => {
            last = q;
          },
          trash: s.trash,
        }),
        {
          did: 'put back',
          why: NOT_OPENED,
          from: p.from,
        },
      );
    assert.equal(last, undefined);
    assert.deepEqual(live(s.store, readStore), s.changed);
    assert.ok(!fs.existsSync(p.aside) && !fs.existsSync(p.failed));
    assert.deepEqual(fs.readdirSync(s.bin), [path.basename(p.failed)]);
    if (!(first instanceof Error)) {
      assert.equal(n, 6, 'five steps');
      assert.deepEqual(first, { did: 'put back', why: NOT_OPENED, from: p.from });
      break;
    }
  }
});

test('a restored store that has opened is never undone', async (t) => {
  const s = await setup(t);
  const { p, rec, b } = await restore(t, s, here(s.c));
  b.close();
  const opened: Pending = { ...rec.all.at(-1)!, phase: 'opened' };
  let last: Pending | undefined = opened;
  const save = async (q: Pending | undefined) => {
    last = q;
  };
  const o = { copies: s.copies, app: APP, save };
  // Its Trash fails, so the record stays for the next launch, which then can't open the store either.
  const failing: Trash = async () => {
    throw new Error('no Trash');
  };
  assert.deepEqual(await applyRestore(s.store, opened, { ...o, trash: failing }), { did: 'none' });
  assert.equal(last, opened, 'kept, to end it later');
  assert.deepEqual(await undoRestore(s.store, opened, { save, trash: s.trash }), { did: 'none' });
  assert.equal(last, opened);
  assert.deepEqual(live(s.store, readStore), s.old, 'the restored store stays');
  assert.ok(fs.existsSync(p.aside) && !fs.existsSync(p.failed));

  // A later launch whose Trash works ends it.
  assert.deepEqual(await applyRestore(s.store, opened, { ...o, trash: s.trash }), { did: 'none' });
  assert.equal(last, undefined);
  assert.ok(!fs.existsSync(p.aside));
  assert.deepEqual(fs.readdirSync(s.bin), [path.basename(p.aside)]);
  assert.deepEqual(live(s.store, readStore), s.old);
});

test('clearStaging removes only ended runs of ours', async (t) => {
  const store = path.join(tempDir(t, 'pets-clear-'), 'store');
  fs.mkdirSync(store);
  const made = (pid: number | null) => {
    const id = crypto.randomUUID();
    const dir = `${realOf(store)}.restoring-${id}`;
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, DB), 'x');
    if (pid !== null)
      fs.writeFileSync(path.join(dir, RESTORING), JSON.stringify({ id, pid, time: 1, from: 'a', checked: true }));
    return dir;
  };
  const ended = made(999999);
  const mine = made(process.pid);
  const keep = made(999999);
  const unmarked = made(null);
  await clearStaging(store, keep);
  assert.ok(!fs.existsSync(ended));
  for (const dir of [mine, keep, unmarked]) assert.ok(fs.existsSync(dir), dir);
  assert.ok(fs.existsSync(store));
});

test('a restore that is stopped leaves nothing', async (t) => {
  const s = await setup(t);
  const stop = new AbortController();
  await assert.rejects(
    prepareRestore(s.store, here(s.c), {
      signal: stop.signal,
      heard: (h) => {
        if (h.step === 'copying' && h.done === 2) stop.abort();
      },
    }),
    { name: 'AbortError' },
  );
  assert.deepEqual(staging(s.store), []);
});

test('applyRestore refuses a staging folder that isn’t this restore’s, checked', async (t) => {
  const s = await setup(t);
  const p = await prepared(s.store, here(s.c));
  s.b.close();
  const marker = fs.readFileSync(path.join(p.staging, RESTORING), 'utf8');
  const before = stateOf(s.store);
  const cases: [string, () => void, RegExp][] = [
    [
      'another restore’s',
      () =>
        fs.writeFileSync(
          path.join(p.staging, RESTORING),
          JSON.stringify({ ...JSON.parse(marker), id: crypto.randomUUID() }),
        ),
      /another restore’s/,
    ],
    [
      'not checked',
      () =>
        fs.writeFileSync(path.join(p.staging, RESTORING), JSON.stringify({ ...JSON.parse(marker), checked: false })),
      /wasn’t checked/,
    ],
    ['missing', () => fs.rmSync(p.staging, { recursive: true, force: true }), /has no marker/],
  ];
  for (const [what, spoil, why] of cases)
    for (const phase of ['prepared', 'copied'] as const) {
      spoil();
      const rec = saves();
      assert.deepEqual(
        await applyRestore(s.store, { ...p, phase }, { copies: s.copies, app: APP, save: rec.save, trash: s.trash }),
        { did: 'refused', why: NOT_WHOLE, from: s.c.name },
        what,
      );
      assert.match(s.said.at(-1) ?? '', why, what);
      assert.deepEqual(rec.all, [undefined], what);
      assert.deepEqual(stateOf(s.store), before, what);
      assert.deepEqual(await listCopies(s.copies), [s.c], `${what}: no copy of now is made`);
      if (fs.existsSync(p.staging)) fs.writeFileSync(path.join(p.staging, RESTORING), marker);
    }
});

test('a full disk refuses the restore and changes nothing', async (t) => {
  const s = await setup(t);
  const link = (async () => {
    throw Object.assign(new Error('ENOSPC: no space left on device, link'), { code: 'ENOSPC' });
  }) as typeof fsp.link;
  const before = stateOf(s.store);
  assert.deepEqual(await prepareRestore(s.store, here(s.c), { link }), { refused: NO_ROOM });
  assert.match(s.said.at(-1) ?? '', /refused: ENOSPC/);
  assert.deepEqual(stateOf(s.store), before);
  assert.deepEqual(staging(s.store), []);
});

test('a copy with a file missing is restored, from here and from iCloud', async (t) => {
  for (const where of ['here', 'icloud'] as const) {
    let gone = '';
    const s = await setup(t, (store) => {
      gone = live(store, storeFiles).find((p) => p.startsWith('files/'))!;
      fs.rmSync(path.join(store, gone));
    });
    assert.deepEqual(s.c.note.missing, [gone]);
    const drive = tempDir(t, 'pets-drive-');
    const asked: string[] = [];
    const from: Source =
      where === 'here'
        ? here(s.c)
        : { where, copy: await putInCloud(s.c, drive), drive, fetch: async (f) => void asked.push(f) };
    const { b } = await restore(t, s, from);
    assert.deepEqual(live(s.store, readStore), s.old, where);
    assert.ok(!fs.existsSync(path.join(s.store, gone)), `${where}: still missing`);
    assert.ok(live(s.store, storeFiles).includes(gone), `${where}: and still named`);
    // From iCloud: its note, pets.db and each file it holds, and nothing for the one missing.
    assert.equal(asked.length, where === 'icloud' ? from.copy.note.files.length + 2 : 0, where);
    b.close();
  }
});

test('a swap whose store has opened, with the record still swapping, is ended and never refused', async (t) => {
  const s = await setup(t);
  const { p, rec, b } = await restore(t, s, here(s.c));
  // The restored store opened, which takes its marker, and the record was never moved on.
  b.close();
  assert.ok(!fs.existsSync(path.join(s.store, RESTORING)));
  const swapping: Pending = { ...rec.all.at(-1)!, phase: 'swapping' };
  const again = saves();
  assert.deepEqual(
    await applyRestore(s.store, swapping, { copies: s.copies, app: APP, save: again.save, trash: s.trash }),
    { did: 'none' },
  );
  assert.deepEqual(
    again.all.map((x) => x?.phase),
    ['opened', undefined],
  );
  assert.deepEqual(live(s.store, readStore), s.old, 'the restored store stays');
  assert.ok(!fs.existsSync(p.aside));
  assert.deepEqual(fs.readdirSync(s.bin), [path.basename(p.aside)]);
});

test('an undo carried on after the store went back flushes its folder', async (t) => {
  const s = await setup(t);
  const { p, rec, b } = await restore(t, s, here(s.c));
  b.close();
  // Stopped just after both renames, before the folder was flushed.
  fs.renameSync(s.store, p.failed);
  fs.renameSync(p.aside, s.store);
  const flushed: string[] = [];
  watchFlush((f) => void flushed.push(f));
  t.after(() => watchFlush());
  const undoing: Pending = { ...rec.all.at(-1)!, phase: 'undoing' };
  assert.deepEqual(await undoRestore(s.store, undoing, { save: saves().save, trash: s.trash }), {
    did: 'put back',
    why: NOT_OPENED,
    from: p.from,
  });
  assert.ok(flushed.includes(path.dirname(p.store)));
  assert.deepEqual(live(s.store, readStore), s.changed);
});
