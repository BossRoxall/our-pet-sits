// Every migration, in order. A migration that has shipped is never edited: its checksum is kept in each store.
import type { Migration } from '../runner.ts';
import first from './0001-first.ts';
import kept from './0002-kept.ts';
import misses from './0003-misses.ts';
import uploads from './0004-uploads.ts';

export const MIGRATIONS: Migration[] = [
  { version: 1, name: '0001-first', sql: first },
  { version: 2, name: '0002-kept', sql: kept },
  { version: 3, name: '0003-misses', sql: misses },
  { version: 4, name: '0004-uploads', sql: uploads },
];
export const LATEST = MIGRATIONS.length;
