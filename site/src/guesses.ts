import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';

const MINUTE = 60_000;
/** Wrong passwords from one place in 15 minutes. */
export const EACH = 10;
/** From one neighbourhood of the internet in an hour, so that one person with many addresses can't use up the rest. */
export const NEAR = 60;
/** And from everywhere in an hour. High, so that a stranger can't easily shut everyone else out. */
export const ALL = 600;

/**
 * Counts tries at the password. There is one of these for the whole world, and it does one
 * thing at a time, so many tries at once from many places still add up.
 */
export class Guesses extends DurableObject<Env> {
  sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS tries (who TEXT, near TEXT, at INTEGER)');
  }
  /** Counts a try before anyone looks at whether it is right. False if there have been too many. */
  async attempt(who: string, near: string): Promise<boolean> {
    const now = Date.now();
    this.sql.exec('DELETE FROM tries WHERE at < ?', now - 60 * MINUTE);
    const { mine, close, all } = this.sql
      .exec<{ mine: number; close: number; all: number }>(
        'SELECT COUNT(*) AS "all", COALESCE(SUM(who = ? AND at > ?), 0) AS mine, COALESCE(SUM(near = ?), 0) AS close FROM tries',
        who,
        now - 15 * MINUTE,
        near,
      )
      .one();
    if (mine >= EACH || close >= NEAR || all >= ALL) return false;
    this.sql.exec('INSERT INTO tries VALUES (?, ?, ?)', who, near, now);
    await this.ctx.storage.setAlarm(now + 61 * MINUTE);
    return true;
  }
  /** It was right, so that one doesn't count. */
  async right(who: string) {
    this.sql.exec('DELETE FROM tries WHERE rowid = (SELECT MAX(rowid) FROM tries WHERE who = ?)', who);
  }
  /** Nobody has tried for an hour: remember nothing about anyone. */
  override async alarm() {
    this.sql.exec('DELETE FROM tries');
  }
}
