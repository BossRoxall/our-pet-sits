// One photo's rows, read and written inside other store changes. Nothing here is queued or opens a transaction:
// the caller has already taken its turn, and the writes are part of its transaction. Nothing here may import electron.
import { readDetails } from '../../shared/details.ts';
import type { PhotoDetails } from '../../shared/types.ts';
import type { Db } from './db.ts';

export interface PhotoRow {
  id: number;
  sit_id: number;
  name: string;
  kind: 'photo' | 'video';
  linked: number;
  cloud: string | null;
  own: string | null;
  copy: string | null;
  small: string | null;
  shared: number;
  is_out: number;
  is_none: number;
  caption: string | null;
  /** SHA-256 of its file as the store holds it, made when it is added or first looked for in Photos. */
  sum: string | null;
  /** Random, and never given to another row: what a Ref is checked against. */
  token: string | null;
  /** She chose to keep it in this app only. */
  app_only: number;
}

/** The photo called `name` in the entry with this key. Names are kept in NFC. */
export function photoRow(db: Db, key: string, name: string): PhotoRow | undefined {
  return db.get<PhotoRow>('SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.name = ?', [
    key,
    name.normalize('NFC'),
  ]);
}

/**
 * What has been said about a photo, tidied as the window is shown it. The store keeps it as it was written, and
 * read.ts tidies it the same way (readDetails), so the two never disagree.
 */
export function detailsOf(db: Db, photoId: number): PhotoDetails {
  const caption = db.get<{ caption: string | null }>('SELECT caption FROM photos WHERE id = ?', [photoId])?.caption;
  const tags = db.all<{ tag: string }>('SELECT tag FROM photo_tags WHERE photo_id = ? ORDER BY pos', [photoId]);
  const pets = db.all<{ pet_id: string; card: number }>(
    'SELECT pet_id, card FROM photo_pets WHERE photo_id = ? ORDER BY card, pos',
    [photoId],
  );
  return readDetails({
    caption: caption ?? undefined,
    tags: tags.map((t) => t.tag),
    pets: pets.filter((p) => !p.card).map((p) => p.pet_id),
    cardFor: pets.filter((p) => p.card).map((p) => p.pet_id),
  });
}

/** Puts a photo's caption, tags, pets and cards in place of what it had. An empty one is none. */
export function setDetails(db: Db, photoId: number, d: PhotoDetails): void {
  db.run('UPDATE photos SET caption = ? WHERE id = ?', [d.caption || null, photoId]);
  db.run('DELETE FROM photo_tags WHERE photo_id = ?', [photoId]);
  for (const [pos, tag] of (d.tags || []).entries())
    db.run('INSERT INTO photo_tags(photo_id, pos, tag) VALUES(?, ?, ?)', [photoId, pos, tag]);
  db.run('DELETE FROM photo_pets WHERE photo_id = ?', [photoId]);
  for (const [card, ids] of [d.pets || [], d.cardFor || []].entries())
    for (const [pos, id] of ids.entries())
      db.run('INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(?, ?, ?, ?)', [photoId, pos, id, card]);
}
