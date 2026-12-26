// Every migration, in order. A migration that has shipped is never edited: its checksum is kept in each store.
import type { Migration } from '../runner.ts';
import first from './0001-first.ts';

export const MIGRATIONS: Migration[] = [{ version: 1, name: '0001-first', sql: first }];
export const LATEST = MIGRATIONS.length;
