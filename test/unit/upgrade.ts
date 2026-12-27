// A store filled at one migration and upgraded to a later one, for the tests of each migration.
import path from 'node:path';
import { type Db, openDb } from '../../src/main/store/db.ts';
import { type Migration, migrate } from '../../src/main/store/runner.ts';
import { makeTemp, removeTemp } from '../tmp.ts';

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
