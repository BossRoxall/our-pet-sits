// Changing a safety copy for a test, so it stays consistent apart from what the test is about.
import fs from 'node:fs';
import path from 'node:path';
import { type Copy, type CopyNote, NOTE } from '../../src/main/store/copies.ts';
import { type Db, openDb } from '../../src/main/store/db.ts';
import { sumOf } from '../../src/main/store/files.ts';
import { DB } from '../../src/main/store/paths.ts';

/**
 * Changes a copy's pets.db with `edit`, then rewrites its note to match: the version, the store id, the counts and
 * `dbSum`. `note` changes the note after that.
 */
export async function editCopy(c: Copy, edit: (db: Db) => void, note?: (n: CopyNote) => CopyNote): Promise<void> {
  const file = path.join(c.dir, DB);
  const db = openDb(file);
  let next: CopyNote;
  try {
    edit(db);
    const has = (table: string) => !!db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
    const count = (table: string) => (has(table) ? db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n : 0);
    next = {
      ...c.note,
      db: Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version),
      store: has('meta')
        ? (db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'store_id'")?.value ?? '')
        : '',
      sits: count('sits'),
      photos: count('photos'),
    };
    // As VACUUM INTO left it, with no -wal beside it.
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }
  next.dbSum = await sumOf(file);
  if (note) next = note(next);
  fs.writeFileSync(path.join(c.dir, NOTE), JSON.stringify(next, null, 2));
  c.note = next;
}
