// The store's one door to SQLite. Everything else talks to `Db`, so the app's node:sqlite and the tests'
// better-sqlite3 look the same. Nothing here may import electron.
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export type Param = string | number | bigint | null | Uint8Array;

export interface Db {
  exec(sql: string): void;
  run(sql: string, p?: Param[]): { changes: number; lastInsertRowid: number };
  get<T>(sql: string, p?: Param[]): T | undefined;
  all<T>(sql: string, p?: Param[]): T[];
  close(): void;
  readonly file: string;
}

export type Driver = 'node' | 'better';

/** The part of a prepared statement that both drivers share. */
interface Statement {
  run(...p: Param[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...p: Param[]): unknown;
  all(...p: Param[]): unknown[];
}
/** The part of a connection that both drivers share. */
interface Raw {
  exec(sql: string): unknown;
  prepare(sql: string): Statement;
  close(): unknown;
}

/** better-sqlite3 is a dev dependency, so it is loaded only when a test asks for it. */
function loadBetter(): new (file: string, options: { readonly?: boolean; timeout?: number }) => Raw {
  return createRequire(import.meta.url)('better-sqlite3');
}

function wrap(raw: Raw, file: string): Db {
  // Prepared statements are kept by their text, so a hot query is parsed once.
  const cache = new Map<string, Statement>();
  const stmt = (sql: string) => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };
  return {
    file,
    exec: (sql) => {
      raw.exec(sql);
    },
    run: (sql, p = []) => {
      const r = stmt(sql).run(...p);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get: <T>(sql: string, p: Param[] = []) => stmt(sql).get(...p) as T | undefined,
    all: <T>(sql: string, p: Param[] = []) => stmt(sql).all(...p) as T[],
    close: () => {
      cache.clear();
      raw.close();
    },
  };
}

/** Opens a store read-write and sets the pragmas the store depends on. */
export function openDb(file: string, driver: Driver = 'node'): Db {
  const raw: Raw =
    driver === 'node'
      ? (new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 }) as unknown as Raw)
      : new (loadBetter())(file, { timeout: 5000 });
  try {
    raw.exec(
      `PRAGMA journal_mode = WAL;
       PRAGMA synchronous = FULL;
       PRAGMA fullfsync = ON;
       PRAGMA checkpoint_fullfsync = ON;
       PRAGMA foreign_keys = ON;
       PRAGMA busy_timeout = 5000;`,
    );
  } catch (e) {
    raw.close();
    throw e;
  }
  return wrap(raw, file);
}

/**
 * Opens a store read-only: no pragma that writes is set, so the file's content and journal mode stay as they are.
 * Even so, SQLite makes a WAL file's -wal and -shm beside it. `immutable` makes nothing, and reads only the file
 * itself, so it is only right for a file with no -wal beside it (node:sqlite only).
 */
export function openReadOnly(file: string, driver: Driver = 'node', opts: { immutable?: boolean } = {}): Db {
  if (opts.immutable && driver !== 'node') throw new Error('only node:sqlite opens a file as immutable');
  const at = opts.immutable ? pathToFileURL(file) : file;
  if (typeof at !== 'string') at.searchParams.set('immutable', '1');
  const raw: Raw =
    driver === 'node'
      ? (new DatabaseSync(at, { readOnly: true, timeout: 5000 }) as unknown as Raw)
      : new (loadBetter())(file, { readonly: true, timeout: 5000 });
  return wrap(raw, file);
}
