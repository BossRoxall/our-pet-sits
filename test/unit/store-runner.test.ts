// The store's migration runner and its connection, on both drivers: node:sqlite (the app's) and better-sqlite3.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { type Db, openDb } from '../../src/main/store/db.ts';
import { MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import {
  ChangedMigrationError,
  checkCompatible,
  checkList,
  inTransaction,
  type Migration,
  migrate,
  NewerDatabaseError,
  sha256,
} from '../../src/main/store/runner.ts';
import { makeTemp, removeTemp, tempDir } from '../tmp.ts';

const DRIVERS = ['node', 'better'] as const;

const m1: Migration = { version: 1, name: '0001-a', sql: 'CREATE TABLE a(id INTEGER PRIMARY KEY, v TEXT);' };
const m2: Migration = { version: 2, name: '0002-b', sql: 'CREATE TABLE b(id INTEGER PRIMARY KEY);' };
const LIST = [m1, m2];

const version = (db: Db) => db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
const tables = (db: Db) =>
  db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name);
const pragma = (db: Db, name: string) => Object.values(db.get<Record<string, number | string>>(`PRAGMA ${name}`)!)[0];

/** What a test can see of a database from outside: its bytes, its folder's file names, and its journal mode. */
function outside(file: string) {
  const raw = new DatabaseSync(file, { readOnly: true });
  const mode = (raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode;
  raw.close();
  return {
    bytes: fs.readFileSync(file),
    names: fs.readdirSync(path.dirname(file)).sort(),
    mode,
  };
}

/** Moves a store, made with the in-house open, to DELETE mode and closes it, so nothing else sits beside the file. */
function closeAsDelete(db: Db) {
  db.exec('PRAGMA journal_mode = DELETE');
  db.close();
}

/**
 * Fills a store at `from`, upgrades it to `to`, reopens it and runs `expect`. For the tests of later migrations:
 * `fill` writes what the old shape holds, `expect` checks that every value is still there.
 */
export function upgradeCheck(from: Migration[], to: Migration[], fill: (db: Db) => void, expect: (db: Db) => void) {
  const dir = makeTemp('store-upgrade-');
  try {
    const file = path.join(dir, 'pets.db');
    const old = openDb(file);
    migrate(old, from);
    fill(old);
    old.close();
    const next = openDb(file);
    migrate(next, to);
    next.close();
    const again = openDb(file);
    try {
      expect(again);
    } finally {
      again.close();
    }
  } finally {
    removeTemp(dir);
  }
}

for (const driver of DRIVERS) {
  const open = (file: string) => openDb(file, driver);
  const fresh = (t: Parameters<typeof tempDir>[0]) => path.join(tempDir(t, 'store-runner-'), 'pets.db');

  test(`${driver}: a fresh database goes to the newest version`, (t) => {
    const db = open(fresh(t));
    assert.deepEqual(migrate(db, LIST), { from: 0, to: 2, applied: [1, 2] });
    assert.equal(version(db), 2);
    const rows = db.all<{ version: number; sha256: string }>(
      'SELECT version, sha256 FROM _migrations ORDER BY version',
    );
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      LIST.map((m) => ({ version: m.version, sha256: sha256(m.sql) })),
    );
    db.close();
  });

  const failures: Array<[string, Migration[], (m: Migration) => void, number]> = [
    [
      'beforeCommit throws on migration 1',
      LIST,
      (m) => {
        if (m.version === 1) throw new Error('stop at 1');
      },
      0,
    ],
    [
      'beforeCommit throws on migration 2',
      LIST,
      (m) => {
        if (m.version === 2) throw new Error('stop at 2');
      },
      1,
    ],
    [
      "migration 2's SQL fails halfway",
      [m1, { ...m2, sql: 'CREATE TABLE b(id INTEGER PRIMARY KEY); INSERT INTO nowhere VALUES(1);' }],
      () => {},
      1,
    ],
  ];
  for (const [name, list, hook, before] of failures) {
    test(`${driver}: a failure at any step leaves the version before it: ${name}`, (t) => {
      const db = open(fresh(t));
      assert.throws(() => migrate(db, list, { beforeCommit: hook }), /stop at|nowhere/);
      assert.equal(version(db), before);
      assert.deepEqual(
        tables(db).filter((n) => n === 'a' || n === 'b'),
        before === 1 ? ['a'] : [],
        'nothing from the failed migration is left',
      );
      // The next run carries on from where it stopped.
      assert.deepEqual(migrate(db, LIST).to, 2);
      assert.equal(version(db), 2);
      assert.equal(pragma(db, 'foreign_keys'), 1);
      db.close();
    });
  }

  test(`${driver}: an applied migration that was edited stops before any write`, (t) => {
    const file = fresh(t);
    const db = open(file);
    migrate(db, LIST);
    closeAsDelete(db);
    const before = outside(file);
    const edited = [m1, { ...m2, sql: `${m2.sql} -- edited` }];
    assert.throws(() => checkCompatible(file, edited, driver), ChangedMigrationError);
    assert.deepEqual(outside(file), before);
  });

  test(`${driver}: a database newer than the app stops before any write`, (t) => {
    const file = fresh(t);
    const db = open(file);
    migrate(db, [...LIST, { version: 3, name: '0003-c', sql: 'CREATE TABLE c(id INTEGER PRIMARY KEY);' }]);
    closeAsDelete(db);
    const before = outside(file);
    assert.equal(before.mode, 'delete');
    assert.throws(
      () => checkCompatible(file, LIST, driver),
      (e) => e instanceof NewerDatabaseError && e.dbVersion === 3 && e.appVersion === 2,
    );
    assert.deepEqual(outside(file), before);
    assert.ok(!before.names.some((n) => n.endsWith('-wal')));
  });

  test(`${driver}: a newer database in WAL mode keeps the rows still in its -wal`, (t) => {
    const dir = tempDir(t, 'store-runner-wal-');
    const live = open(path.join(dir, 'live.db'));
    migrate(live, [...LIST, { version: 3, name: '0003-c', sql: 'CREATE TABLE c(id INTEGER PRIMARY KEY);' }]);
    live.run('INSERT INTO a(id, v) VALUES(1, ?)', ['kept']);
    // Copy while it is open, so the rows are in the -wal and not in the main file: a store after a crash.
    const file = path.join(dir, 'pets.db');
    for (const ext of ['', '-wal', '-shm']) fs.copyFileSync(path.join(dir, `live.db${ext}`), `${file}${ext}`);
    live.close();
    const bytes = fs.readFileSync(file);
    assert.ok(fs.statSync(`${file}-wal`).size > 0, 'the rows are in the -wal');
    const walBytes = fs.readFileSync(`${file}-wal`);
    const names = fs.readdirSync(dir).sort();

    assert.throws(() => checkCompatible(file, LIST, driver), NewerDatabaseError);

    assert.deepEqual(fs.readFileSync(file), bytes, 'the main file is unchanged');
    assert.deepEqual(fs.readFileSync(`${file}-wal`), walBytes, 'the -wal is unchanged');
    assert.deepEqual(fs.readdirSync(dir).sort(), names, 'no new files');
    assert.equal(outside(file).mode, 'wal');
    const raw = new DatabaseSync(file, { readOnly: true });
    assert.deepEqual(
      raw
        .prepare('SELECT v FROM a')
        .all()
        .map((r) => ({ ...r })),
      [{ v: 'kept' }],
    );
    raw.close();
  });

  test(`${driver}: a database whose history is missing a migration is refused`, (t) => {
    const file = fresh(t);
    const db = open(file);
    migrate(db, LIST);
    db.run('DELETE FROM _migrations WHERE version = 1');
    closeAsDelete(db);
    const before = outside(file);
    assert.throws(() => checkCompatible(file, LIST, driver), ChangedMigrationError);
    assert.deepEqual(outside(file), before);
  });

  test(`${driver}: a database with no _migrations table is refused`, (t) => {
    const file = fresh(t);
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA user_version = 1');
    raw.close();
    assert.throws(() => checkCompatible(file, LIST, driver), ChangedMigrationError);
  });

  test(`${driver}: a new or empty database is compatible at version 0`, (t) => {
    const file = fresh(t);
    assert.deepEqual(checkCompatible(file, LIST, driver), { version: 0 });
    const db = open(file);
    migrate(db, LIST);
    db.close();
    assert.deepEqual(checkCompatible(file, LIST, driver), { version: 2 });
  });

  test(`${driver}: foreign keys are off during a migration and checked before commit`, (t) => {
    const file = fresh(t);
    const db = open(file);
    const base: Migration = {
      version: 1,
      name: '0001-pc',
      sql: 'CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id));',
    };
    migrate(db, [base]);
    db.run('INSERT INTO parent(id) VALUES(1), (2)');
    db.run('INSERT INTO child(id, pid) VALUES(10, 1), (11, 2)');
    assert.equal(pragma(db, 'foreign_keys'), 1);

    // A rebuild of the parent: with foreign keys on, DROP TABLE would delete the children.
    const rebuild: Migration = {
      version: 2,
      name: '0002-rebuild',
      sql: `CREATE TABLE parent_new(id INTEGER PRIMARY KEY, extra TEXT NOT NULL DEFAULT '');
        INSERT INTO parent_new(id) SELECT id FROM parent;
        DROP TABLE parent;
        ALTER TABLE parent_new RENAME TO parent;`,
    };
    migrate(db, [base, rebuild]);
    assert.equal(db.all('SELECT id FROM child').length, 2, 'the children survive the rebuild');
    assert.equal(pragma(db, 'foreign_keys'), 1);

    // One that leaves an orphan is refused and rolled back.
    const orphan: Migration = { version: 3, name: '0003-orphan', sql: 'DELETE FROM parent WHERE id = 1;' };
    assert.throws(() => migrate(db, [base, rebuild, orphan]), /foreign key/);
    assert.equal(version(db), 2);
    assert.equal(db.all('SELECT id FROM parent').length, 2);
    assert.equal(pragma(db, 'foreign_keys'), 1);
    db.close();
  });

  test(`${driver}: openDb sets every pragma`, (t) => {
    const db = open(fresh(t));
    assert.equal(pragma(db, 'journal_mode'), 'wal');
    assert.equal(pragma(db, 'synchronous'), 2);
    assert.equal(pragma(db, 'fullfsync'), 1);
    assert.equal(pragma(db, 'checkpoint_fullfsync'), 1);
    assert.equal(pragma(db, 'foreign_keys'), 1);
    assert.equal(pragma(db, 'busy_timeout'), 5000);
    assert.equal(db.file, path.join(path.dirname(db.file), 'pets.db'));
    db.close();
  });

  test(`${driver}: inTransaction rolls back on a throw, refuses to nest, and refuses an async body`, async (t) => {
    const db = open(fresh(t));
    db.exec('CREATE TABLE x(v INTEGER)');
    assert.equal(
      inTransaction(db, () => {
        db.run('INSERT INTO x(v) VALUES(1)');
        return 'ok';
      }),
      'ok',
    );
    assert.throws(
      () =>
        inTransaction(db, () => {
          db.run('INSERT INTO x(v) VALUES(2)');
          throw new Error('boom');
        }),
      /boom/,
    );
    assert.deepEqual(
      db.all<{ v: number }>('SELECT v FROM x').map((r) => r.v),
      [1],
    );

    assert.throws(() => inTransaction(db, () => inTransaction(db, () => 1)), /nest/);
    // The refused nesting left the outer one rolled back, and the connection usable.
    assert.equal(db.all('SELECT v FROM x').length, 1);

    assert.throws(
      () =>
        inTransaction(db, (() => {
          db.run('INSERT INTO x(v) VALUES(3)');
          return Promise.resolve(1);
        }) as () => never),
      /async|promise/i,
    );
    assert.equal(db.all('SELECT v FROM x').length, 1, 'the async body was rolled back');
    // A transaction can follow, so none was left open.
    inTransaction(db, () => db.run('INSERT INTO x(v) VALUES(4)'));
    assert.equal(db.all('SELECT v FROM x').length, 2);
    db.close();
  });

  test(`${driver}: a populated store survives an upgrade with every value`, () => {
    const one: Migration = {
      version: 1,
      name: '0001-items',
      sql: 'CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT NOT NULL, note TEXT, n REAL, raw BLOB);',
    };
    const two: Migration = {
      version: 2,
      name: '0002-rebuild-items',
      sql: `CREATE TABLE items_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, note TEXT, n REAL, raw BLOB, extra TEXT NOT NULL DEFAULT 'x');
        INSERT INTO items_new(id, name, note, n, raw) SELECT id, name, note, n, raw FROM items;
        DROP TABLE items;
        ALTER TABLE items_new RENAME TO items;`,
    };
    const rows = [
      [1, 'one', 'a note', 1.5, new Uint8Array([1, 2, 3])],
      [2, 'twô', null, null, null],
      [3, 'é', '\u{1F600} line\r\n', -2, new Uint8Array([])],
    ] as const;
    upgradeCheck(
      [one],
      [one, two],
      (db) => {
        for (const r of rows) db.run('INSERT INTO items(id, name, note, n, raw) VALUES(?, ?, ?, ?, ?)', [...r]);
      },
      (db) => {
        const got = db.all<{
          id: number;
          name: string;
          note: string | null;
          n: number | null;
          raw: Uint8Array | null;
          extra: string;
        }>('SELECT * FROM items ORDER BY id');
        assert.equal(got.length, rows.length);
        got.forEach((g, i) => {
          const [id, name, note, n, raw] = rows[i];
          assert.equal(g.id, id);
          assert.equal(g.name, name);
          assert.equal(g.note, note);
          assert.equal(g.n, n);
          assert.deepEqual(g.raw && [...g.raw], raw && [...raw]);
          assert.equal(g.extra, 'x');
        });
      },
    );
  });
}

test('the list is checked', () => {
  assert.doesNotThrow(() => checkList(LIST));
  assert.throws(() => checkList([m2, m1]), /version/);
  assert.throws(() => checkList([{ ...m1, sql: 'PRAGMA foreign_keys = OFF;' }]), /pragma/);
  assert.throws(() => checkList([{ ...m1, sql: 'PRAGMA user_version = 5;' }]), /pragma/);
  assert.throws(() => checkList([{ ...m1, sql: 'CREATE TABLE q(a);\nBEGIN;\nCOMMIT;' }]), /transaction/);
  assert.throws(() => checkList([{ ...m1, sql: 'commit;' }]), /transaction/);
});

test('a populated version-1 store upgrades to 2 with every value', () => {
  const sql = [
    "INSERT INTO meta(key, value) VALUES('ready', '1'), ('note', 'é')",
    `INSERT INTO sits(id, key, listed, type, start_day, end_day, place, country, pets_raw, host, arrived, lat, lng, ours, status, status_on, extra, version)
       VALUES(1, 'k1', 1, 'Sit', '2024-01-01', '2024-01-05', 'Paris', 'France', 'Tom', 'Ann', '10:00', 48.85, 2.35, 1, 'done', '2024-02-01', '{"x":1}', 3),
             (2, 'k2', 0, 'Home', '2024-03-01', '2024-03-09', 'Leeds', '', '', '', '', NULL, NULL, 0, 'pending', '', '{}', 1)`,
    "INSERT INTO stories(sit_id, body) VALUES(1, 'A story \u{1F600}')",
    `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, local, local_for, width, height, lat, lng, own, copy, small, small_for, shared, is_out, is_none, caption, print)
       VALUES(10, 1, 'a.jpg', 'photo', 1, 'cloud-1', 'loc-1', 'cloud-1', 4000, 3000, 48.8, 2.3, 'files/10.jpg', 'files/10-shared.jpg', 'small/10.jpg', 'cloud-1', 1, 0, 0, 'Hello', 'a.jpg'),
             (11, 1, 'b.mov', 'video', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 1, 1, NULL, NULL)`,
    "INSERT INTO photo_tags(photo_id, pos, tag) VALUES(10, 0, 'cat'), (10, 1, 'sofa')",
    `INSERT INTO pets(id, type, name, breed, same_as, not_same_as) VALUES('A', 'Cat', 'Tom', 'Tabby', 'B', '["C"]'), ('B', 'Cat', 'Thomas', NULL, NULL, '[]'), ('C', 'Dog', 'Rex', NULL, NULL, '[]')`,
    "INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(1, 0, 'A', 'Cat', 'Tom'), (1, 1, 'C', 'Dog', 'Rex')",
    "INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(10, 0, 'A', 0), (10, 0, 'A', 1), (10, 1, 'missing', 0)",
    "INSERT INTO places(name, lat, lng) VALUES('Paris', 48.85, 2.35), ('Leeds', 53.8, -1.55)",
    "INSERT INTO odd_rows(pos, raw) VALUES(3, 'not,an,entry'), (9, '')",
    `INSERT INTO odd_details(sit_id, name, record) VALUES(2, 'gone.jpg', '{"file":"gone.jpg"}')`,
  ];
  const TABLES = [
    ['meta', 'key'],
    ['sits', 'id'],
    ['stories', 'sit_id'],
    ['photos', 'id'],
    ['photo_tags', 'photo_id, pos'],
    ['pets', 'id'],
    ['sit_pets', 'sit_id, pos'],
    ['photo_pets', 'photo_id, card, pos'],
    ['places', 'name'],
    ['odd_rows', 'pos'],
    ['odd_details', 'sit_id, name'],
  ];
  const dump = (db: Db) =>
    Object.fromEntries(
      TABLES.map(([t, order]) => [t, db.all<object>(`SELECT * FROM ${t} ORDER BY ${order}`).map((r) => ({ ...r }))]),
    );
  let before: ReturnType<typeof dump>;
  upgradeCheck(
    MIGRATIONS.slice(0, 1),
    MIGRATIONS,
    (db) => {
      for (const s of sql) db.run(s);
      before = dump(db);
    },
    (db) => {
      assert.equal(version(db), 2);
      assert.deepEqual(dump(db), before);
      assert.equal(before.sits.length, 2);
      assert.equal(before.photo_pets.length, 3);
      assert.deepEqual(db.all('SELECT * FROM kept'), []);
      assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
      assert.equal(db.get<{ integrity_check: string }>('PRAGMA integrity_check')!.integrity_check, 'ok');
    },
  );
});
