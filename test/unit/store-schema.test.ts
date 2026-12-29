// The schema: it applies, its cascades and deferred pet links work, and no migration drops what it did not copy.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { type Db, openDb } from '../../src/main/store/db.ts';
import { LATEST, MIGRATIONS } from '../../src/main/store/migrations/index.ts';
import { inTransaction, migrate, sha256 } from '../../src/main/store/runner.ts';
import { tempDir } from '../tmp.ts';
import { upgradeCheck } from './upgrade.ts';

function store(t: Parameters<typeof tempDir>[0]) {
  const db = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(db, MIGRATIONS);
  return db;
}
const count = (db: Db, table: string) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n;

test('the first schema applies and passes its own checks', (t) => {
  const db = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  assert.equal(migrate(db, MIGRATIONS).to, LATEST);
  assert.equal(db.get<{ integrity_check: string }>('PRAGMA integrity_check')!.integrity_check, 'ok');
  assert.deepEqual(db.all('PRAGMA foreign_key_check'), []);
  const have = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name);
  for (const name of [
    'meta',
    'sits',
    'stories',
    'photos',
    'photo_tags',
    'pets',
    'sit_pets',
    'photo_pets',
    'places',
    'odd_rows',
    'odd_details',
    '_migrations',
  ])
    assert.ok(have.includes(name), `table ${name}`);
  db.close();
});

const tablesOf = (db: Db) =>
  db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name);

test('the second migration adds kept and nothing else', (t) => {
  const one = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(one, MIGRATIONS.slice(0, 1));
  const before = tablesOf(one);
  one.close();
  const db = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(db, MIGRATIONS.slice(0, 2));
  assert.deepEqual(tablesOf(db), [...before, 'kept'].sort());
  assert.deepEqual(
    db
      .all<{ name: string; type: string; notnull: number; pk: number }>('PRAGMA table_info(kept)')
      .map((c) => [c.name, c.type, c.notnull, c.pk]),
    [
      ['id', 'INTEGER', 0, 1],
      ['path', 'TEXT', 1, 0],
      ['file', 'TEXT', 1, 0],
      ['size', 'INTEGER', 1, 0],
      ['kind', 'TEXT', 1, 0],
    ],
  );
  db.run("INSERT INTO kept(path, file, size, kind) VALUES('a/b.txt', 'kept/1.txt', 3, 'other')");
  assert.throws(() => db.run("INSERT INTO kept(path, file, size, kind) VALUES('a/b.txt', 'kept/2.txt', 3, 'other')"));
  assert.throws(() => db.run("INSERT INTO kept(path, file, size, kind) VALUES('c', 'kept/3', 3, 'bogus')"));
  assert.throws(() => db.run("INSERT INTO kept(path, file, size, kind) VALUES('d', 'kept/4', NULL, 'list')"));
  for (const kind of ['list', 'paper', 'other'])
    db.run('INSERT INTO kept(path, file, size, kind) VALUES(?, ?, 0, ?)', [kind, `kept/${kind}`, kind]);
  db.close();
});

test('the third migration adds link_misses and nothing else, and a photo’s misses go with it', (t) => {
  const two = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(two, MIGRATIONS.slice(0, 2));
  const before = tablesOf(two);
  two.close();
  const db = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(db, MIGRATIONS.slice(0, 3));
  assert.deepEqual(tablesOf(db), [...before, 'link_misses'].sort());
  assert.deepEqual(
    db
      .all<{ name: string; type: string; notnull: number; pk: number }>('PRAGMA table_info(link_misses)')
      .map((c) => [c.name, c.type, c.notnull, c.pk]),
    [
      ['photo_id', 'INTEGER', 0, 1],
      ['cloud', 'TEXT', 1, 0],
      ['since', 'INTEGER', 1, 0],
      ['since_launch', 'TEXT', 1, 0],
      ['last', 'INTEGER', 1, 0],
      ['last_launch', 'TEXT', 1, 0],
    ],
  );
  db.run(
    "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
  );
  db.run("INSERT INTO photos(id, sit_id, name, kind, linked, cloud) VALUES(1, 1, 'p.jpg', 'photo', 1, 'c')");
  db.run("INSERT INTO link_misses VALUES(1, 'c', 1, 'a', 2, 'b')");
  assert.throws(() => db.run("INSERT INTO link_misses VALUES(1, 'c', 1, 'a', 2, 'b')"));
  assert.throws(() => db.run("INSERT INTO link_misses VALUES(2, 'c', 1, 'a', 2, 'b')"), /FOREIGN KEY/);
  db.run('DELETE FROM photos WHERE id = 1');
  assert.equal(count(db, 'link_misses'), 0);
  db.close();
});

test('the fourth migration adds photo_adds and three photo columns, and nothing else', (t) => {
  const three = openDb(path.join(tempDir(t, 'store-schema-'), 'pets.db'));
  migrate(three, MIGRATIONS.slice(0, 3));
  const before = tablesOf(three);
  const columns = (db: Db, table: string) =>
    db
      .all<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>(
        `PRAGMA table_info(${table})`,
      )
      .map((c) => [c.name, c.type, c.notnull, c.dflt_value, c.pk]);
  const photosBefore = columns(three, 'photos');
  three.close();
  const db = store(t);
  assert.equal(LATEST, 5);
  assert.deepEqual(tablesOf(db), [...before, 'photo_adds'].sort());
  assert.deepEqual(columns(db, 'photos'), [
    ...photosBefore,
    ['sum', 'TEXT', 0, null, 0],
    ['token', 'TEXT', 0, null, 0],
    ['app_only', 'INTEGER', 1, '0', 0],
  ]);
  assert.deepEqual(columns(db, 'photo_adds'), [
    ['sum', 'TEXT', 0, null, 1],
    ['started', 'INTEGER', 1, null, 0],
    ['outcome', 'TEXT', 0, null, 0],
    ['local', 'TEXT', 0, null, 0],
    ['cloud', 'TEXT', 0, null, 0],
  ]);
  assert.ok(
    db.get("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'photos_by_sum' AND tbl_name = 'photos'"),
  );
  db.run("INSERT INTO photo_adds(sum, started) VALUES('s', 1)");
  assert.throws(() => db.run("INSERT INTO photo_adds(sum, started) VALUES('s', 2)"));
  assert.throws(() => db.run("INSERT INTO photo_adds(sum, started, outcome) VALUES('t', 1, 'bogus')"), /CHECK/);
  assert.throws(() => db.run("INSERT INTO photo_adds(sum) VALUES('u')"), /NOT NULL/);
  for (const outcome of ['made', 'unknown', null])
    db.run('INSERT INTO photo_adds(sum, started, outcome) VALUES(?, 1, ?)', [`sum-${outcome}`, outcome]);
  assert.equal(count(db, 'photo_adds'), 4);
  db.close();
});

test('the fifth migration gives each store an id of its own, and keeps every row', (t) => {
  /** Every row of every table but _migrations, with the store id left out. */
  const rows = (db: Db) =>
    Object.fromEntries(
      tablesOf(db)
        .filter((name) => name !== '_migrations' && name !== 'sqlite_sequence')
        .map((name) => [
          name,
          db
            .all<Record<string, unknown>>(`SELECT * FROM ${name}`)
            .filter((r) => !(name === 'meta' && r.key === 'store_id')),
        ]),
    );
  let had: ReturnType<typeof rows> = {};
  upgradeCheck(
    MIGRATIONS.slice(0, 4),
    MIGRATIONS.slice(0, 5),
    (db) => {
      db.run("INSERT INTO meta(key, value) VALUES('ready', '1')");
      db.run(
        "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
      );
      db.run("INSERT INTO photos(id, sit_id, name, kind, own, sum) VALUES(1, 1, 'p.jpg', 'photo', 'files/1.jpg', 's')");
      db.run("INSERT INTO kept(path, file, size, kind) VALUES('a.txt', 'kept/1.txt', 3, 'other')");
      db.run("INSERT INTO photo_adds(sum, started, outcome) VALUES('s', 1, 'made')");
      had = rows(db);
    },
    (db) => {
      assert.deepEqual(rows(db), had);
      assert.match(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'store_id'")!.value, /^[0-9a-f]{32}$/);
    },
  );
  const id = (db: Db) => db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'store_id'")!.value;
  const [a, b] = [store(t), store(t)];
  assert.notEqual(id(a), id(b));
  a.close();
  b.close();
});

test('deleting a sit takes its story, photos and their tags and pets with it', (t) => {
  const db = store(t);
  db.run(
    "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
  );
  db.run(
    "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(2, 'b', 'Home', '2024-02-01', '2024-02-05', 'Leeds')",
  );
  for (const sit of [1, 2]) {
    db.run('INSERT INTO stories(sit_id, body) VALUES(?, ?)', [sit, 'story']);
    db.run("INSERT INTO photos(id, sit_id, name, kind) VALUES(?, ?, 'p.jpg', 'photo')", [sit * 10, sit]);
    db.run("INSERT INTO photo_tags(photo_id, pos, tag) VALUES(?, 0, 'cat')", [sit * 10]);
    db.run("INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(?, 0, 'x', 'Cat', 'Tom')", [sit]);
    db.run("INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(?, 0, 'x', 0), (?, 0, 'x', 1)", [
      sit * 10,
      sit * 10,
    ]);
    db.run("INSERT INTO odd_details(sit_id, name, record) VALUES(?, 'n', '{}')", [sit]);
  }
  db.run('DELETE FROM sits WHERE id = 1');
  for (const table of ['stories', 'photos', 'photo_tags', 'sit_pets', 'odd_details'])
    assert.equal(count(db, table), 1, table);
  assert.equal(count(db, 'photo_pets'), 2);
  assert.equal(db.get<{ sit_id: number }>('SELECT sit_id FROM photos')!.sit_id, 2);
  db.close();
});

test('pets can point at a pet that comes later, and at none', (t) => {
  const db = store(t);
  inTransaction(db, () => {
    db.run("INSERT INTO pets(id, type, name, same_as) VALUES('A', 'Cat', 'Tom', 'B')");
    db.run("INSERT INTO pets(id, type, name) VALUES('B', 'Cat', 'Thomas')");
    db.run("INSERT INTO pets(id, type, name, same_as) VALUES('C', 'Dog', 'Rex', NULL)");
  });
  assert.equal(count(db, 'pets'), 3);
  // A pointer that is still dangling at COMMIT is refused, and the whole transaction goes.
  assert.throws(() =>
    inTransaction(db, () => {
      db.run("INSERT INTO pets(id, type, name, same_as) VALUES('D', 'Cat', 'Dee', 'nobody')");
    }),
  );
  assert.equal(count(db, 'pets'), 3);

  // A photo can name a pet id with no pets row, as a Photo details.json can.
  db.run(
    "INSERT INTO sits(id, key, type, start_day, end_day, place) VALUES(1, 'a', 'Sit', '2024-01-01', '2024-01-05', 'Paris')",
  );
  db.run("INSERT INTO photos(id, sit_id, name, kind) VALUES(1, 1, 'p.jpg', 'photo')");
  db.run("INSERT INTO photo_pets(photo_id, pos, pet_id) VALUES(1, 0, 'no-such-pet')");
  assert.equal(count(db, 'photo_pets'), 1);
  db.close();
});

test('no migration drops data without copying it', () => {
  assert.ok(MIGRATIONS.length > 0);
  for (const m of MIGRATIONS) {
    assert.doesNotMatch(m.sql, /\bDROP\s+COLUMN\b/i, `migration ${m.version} drops a column`);
    for (const drop of m.sql.matchAll(/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?/gi)) {
      const copied = new RegExp(`INSERT\\s+INTO[\\s\\S]*?SELECT[\\s\\S]*?FROM\\s+"?${drop[1]}"?\\b`, 'i');
      assert.match(m.sql.slice(0, drop.index), copied, `migration ${m.version} drops ${drop[1]} before copying it`);
    }
  }
});

test('a migration that has shipped never changes', () => {
  // Each store keeps the SHA-256 of every migration applied to it, and refuses to open if one differs. So a
  // migration must never be edited once it has shipped: a change goes in a new migration, added after the others.
  const SHIPPED: Record<number, string> = {
    1: '0730054e2f1d4e71a6c629419c4e1abcafefa5dbe375753eeb311b56a304b4d8',
    2: 'e47bf42a2189cee7435348bfdec41b33f0e8c1ef7c7eef668856ee95cfae998e',
    3: '7ffd4a9b796427c9ddd9d55b2450cc3e235bb4dd827d4f546ea5ff55d86b9b3c',
    4: '8a6913ebd4585663012ee23b5c445e494dc927c9a6fdc2cce940a041d8b2ddbd',
    5: '471c30eefdb32b1c1a6df1872937d64c6757542c6566b8fc442374d33512d675',
  };
  assert.deepEqual(
    Object.fromEntries(MIGRATIONS.filter((m) => m.version in SHIPPED).map((m) => [m.version, sha256(m.sql)])),
    SHIPPED,
  );
  assert.ok(
    Object.keys(SHIPPED).every((v) => MIGRATIONS.some((m) => m.version === Number(v))),
    'no shipped migration is gone',
  );
});
