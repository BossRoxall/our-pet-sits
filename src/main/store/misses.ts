// Which photos the window is told aren't in Photos, worked out from the rows each time it loads. A photo is marked
// only after it has missed on two launches a day apart, so one bad check, or iCloud still filling a new Mac, marks
// nothing. The move reads the store without marks (read.ts), as the folder has none. Nothing here may import electron.
import type { Loaded } from '../data/backend.ts';
import { PHOTOS } from '../links.ts';
import type { Db } from './db.ts';

/** How long, in ms, from the first miss to the latest before a photo is marked. */
export const MARK_AFTER = 86_400_000;

const key = (folder: string, name: string) => `${folder}\n${name}`;
const keys = (rows: { folder: string; name: string }[]) => new Set(rows.map((r) => key(r.folder, r.name)));

/**
 * The photos marked 'missed', as `${folder}\n${name}`: their cloud id is still the one that missed, on two launches
 * at least MARK_AFTER apart.
 */
export function missedPhotos(db: Db): Set<string> {
  return keys(
    db.all<{ folder: string; name: string }>(
      `SELECT s.key AS folder, p.name FROM link_misses m JOIN photos p ON p.id = m.photo_id JOIN sits s ON s.id = p.sit_id
       WHERE m.cloud = p.cloud AND m.last - m.since >= ? AND m.last_launch <> m.since_launch`,
      [MARK_AFTER],
    ),
  );
}

/**
 * Marks each photo shown from Photos that has missed (missedPhotos), or that was never found there: a link with no
 * cloud id. One shown from a file here is never marked, since there is something to show.
 */
export function markNotFound(db: Db, loaded: Loaded): Loaded {
  const missed = missedPhotos(db);
  const never = keys(
    db.all<{ folder: string; name: string }>(
      'SELECT s.key AS folder, p.name FROM photos p JOIN sits s ON s.id = p.sit_id WHERE p.linked = 1 AND p.cloud IS NULL',
    ),
  );
  for (const e of loaded.entries)
    for (const m of e.media) {
      if (m.from !== PHOTOS || e.folder === null) continue;
      const k = key(e.folder, m.name);
      if (missed.has(k)) m.notFound = 'missed';
      else if (never.has(k)) m.notFound = 'never';
    }
  return loaded;
}
