// The store's migration runner, on PRAGMA user_version.
//
// - One transaction per migration. The migration's SQL, its row in _migrations and the new user_version
//   commit together, so a kill leaves the version before or the one after.
// - Foreign keys are off outside the transaction (SQLite ignores the pragma inside one), so a table rebuild's
//   DROP TABLE can't cascade, and PRAGMA foreign_key_check must be empty before COMMIT.
// - Every applied migration's SHA-256 is kept. A changed one, or a database newer than the app, stops before
//   anything is written. Nothing here may import electron.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { type Db, type Driver, openReadOnly } from './db.ts';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export class NewerDatabaseError extends Error {
  name = 'NewerDatabaseError';
  dbVersion: number;
  appVersion: number;
  constructor(dbVersion: number, appVersion: number) {
    super(`the database is at version ${dbVersion}, newer than this app's ${appVersion}`);
    this.dbVersion = dbVersion;
    this.appVersion = appVersion;
  }
}

export class ChangedMigrationError extends Error {
  name = 'ChangedMigrationError';
  version: number;
  constructor(version: number, detail: string) {
    super(`migration ${version} ${detail}`);
    this.version = version;
  }
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const userVersion = (db: Db) => Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version);
const fkOn = (db: Db) => Number(db.get<{ foreign_keys: number }>('PRAGMA foreign_keys')!.foreign_keys) === 1;

/** Checks the list itself: versions 1..N in order, and nothing in the SQL that the runner does itself. */
export function checkList(list: Migration[]) {
  list.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`migration ${m.name} has version ${m.version}, expected ${i + 1}`);
    if (/\bPRAGMA\s+(foreign_keys|user_version)\b/i.test(m.sql))
      throw new Error(`migration ${m.version} sets a pragma the runner owns`);
    if (/^\s*(BEGIN|COMMIT|END|ROLLBACK)\b/im.test(m.sql))
      throw new Error(`migration ${m.version} has its own transaction statement`);
  });
}

/** Throws if the applied migrations in `_migrations` are not exactly 1..`version`, each as the list has it. */
function checkHistory(db: Db, list: Migration[], version: number) {
  let rows: { version: number; sha256: string }[];
  try {
    rows = db.all('SELECT version, sha256 FROM _migrations ORDER BY version');
  } catch {
    throw new ChangedMigrationError(1, 'is applied but the database has no _migrations table');
  }
  const had = new Map(rows.map((r) => [Number(r.version), r.sha256]));
  for (const m of list.slice(0, version)) {
    const sum = had.get(m.version);
    if (sum === undefined) throw new ChangedMigrationError(m.version, 'is applied but has no record in _migrations');
    if (sum !== sha256(m.sql))
      throw new ChangedMigrationError(m.version, `(${m.name}) was changed after it was applied`);
  }
  for (const v of had.keys())
    if (v < 1 || v > version) throw new ChangedMigrationError(v, 'has a record in _migrations but is not applied');
}

/**
 * Looks at a store before it is opened for writing, over a read-only connection. Throws, having changed nothing
 * (not its content, its journal mode or the folder, and no safety copy), if it is newer than the app or an applied
 * migration is missing or was changed. A file that does not exist yet is at version 0. `immutable` opens it as
 * openReadOnly does, making no -wal or -shm beside it (node:sqlite only, and only right with no -wal there).
 */
export function checkCompatible(
  file: string,
  list: Migration[],
  driver: Driver = 'node',
  opts: { immutable?: boolean } = {},
): { version: number } {
  checkList(list);
  if (!fs.existsSync(file)) return { version: 0 };
  const db = openReadOnly(file, driver, opts);
  try {
    const version = userVersion(db);
    if (version > list.length) throw new NewerDatabaseError(version, list.length);
    if (version > 0) checkHistory(db, list, version);
    return { version };
  } finally {
    db.close();
  }
}

export interface Result {
  from: number;
  to: number;
  applied: number[];
}

/** Brings the database up to the newest migration in the list. Throws, without writing, on a newer or changed one. */
export function migrate(db: Db, list: Migration[], hooks: { beforeCommit?(m: Migration): void } = {}): Result {
  checkList(list);
  const from = userVersion(db);
  if (from > list.length) throw new NewerDatabaseError(from, list.length);
  if (from > 0) checkHistory(db, list, from);
  const applied: number[] = [];
  if (from === list.length) return { from, to: from, applied };

  const restoreFks = fkOn(db);
  db.exec('PRAGMA foreign_keys = OFF');
  if (fkOn(db)) throw new Error('could not turn foreign keys off: is a transaction already open?');
  try {
    for (const m of list.slice(from)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        // Another process may have migrated while this one waited for the lock.
        const now = userVersion(db);
        if (now !== m.version - 1)
          throw new Error(`expected version ${m.version - 1} inside the transaction, found ${now}`);
        db.exec(m.sql);
        db.exec(
          'CREATE TABLE IF NOT EXISTS _migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)',
        );
        db.run('INSERT INTO _migrations(version, name, sha256, applied_at) VALUES(?, ?, ?, ?)', [
          m.version,
          m.name,
          sha256(m.sql),
          new Date().toISOString(),
        ]);
        db.exec(`PRAGMA user_version = ${m.version}`);
        const bad = db.all('PRAGMA foreign_key_check');
        if (bad.length) throw new Error(`migration ${m.version} leaves ${bad.length} rows breaking a foreign key`);
        hooks.beforeCommit?.(m);
        db.exec('COMMIT');
        applied.push(m.version);
      } catch (e) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw e;
      }
    }
  } finally {
    if (restoreFks) db.exec('PRAGMA foreign_keys = ON');
  }
  return { from, to: userVersion(db), applied };
}

const open = new WeakSet<Db>();

/**
 * Runs `fn` in one `BEGIN IMMEDIATE` transaction: COMMIT when it returns, ROLLBACK when it throws. The body is
 * synchronous, because nothing else may write between its statements; one that returns a promise is rolled back and
 * refused. Transactions do not nest.
 */
export function inTransaction<T>(db: Db, fn: () => T extends Promise<unknown> ? never : T): T {
  if (open.has(db)) throw new Error('a transaction is already open: transactions do not nest');
  db.exec('BEGIN IMMEDIATE');
  open.add(db);
  try {
    const result = fn() as T;
    if (typeof (result as { then?: unknown } | null)?.then === 'function') {
      // Nobody will wait on it, so its failure must not surface as an unhandled rejection.
      Promise.resolve(result).catch(() => {});
      throw new Error('the body of a transaction must be synchronous, but it returned a promise (async)');
    }
    db.exec('COMMIT');
    return result;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  } finally {
    open.delete(db);
  }
}
