// The store's Photos library links: which photos are kept in Photos and not here, what this Mac calls them, and
// the small picture kept of each. It does on rows what links.ts does to "Photos library.json", by the same patch
// rules, so connect.ts and FromPhotos work the same on either. Nothing here may import electron.
//
// A small picture fetched from Photos belongs to the cloud id it was fetched for (small_for). When a photo's cloud id
// changes, such a picture and this Mac's id for it are let go in the same commit, so a relinked photo never shows the
// old one. A small picture made from the family's own file (small_for null) is the photo itself, and is always kept.
import type { LinkBook, Trash } from '../data/backend.ts';
import * as L from '../library.ts';
import { freeNames, type Linked } from '../links.ts';
import { oneAtATime } from '../safely.ts';
import type { Db } from './db.ts';
import { inside, newSmall, putFile, trashFile } from './files.ts';
import { missedPhotos } from './misses.ts';
import { freshIds } from './photos.ts';
import { type PhotoRow, photoRow } from './rows.ts';
import { inTransaction } from './runner.ts';

/** The store, and where a small picture it lets go of is sent. Without a Trash, the file is left unreferenced. */
export interface LinkStore {
  db: Db;
  dir: string;
  trash?: Trash;
}

interface LinkRow extends PhotoRow {
  small_for: string | null;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
  local: string | null;
  local_for: string | null;
}

const MISSING = 'This entry’s folder could not be found.';
const sitOf = (db: Db, key: string) => db.get<{ id: number }>('SELECT id FROM sits WHERE key = ?', [key]);
const pair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** A row's link, with only the fields it has, as linkedIn reads them from the file. */
function linkOf(r: LinkRow): Linked {
  return {
    ...(r.cloud && { cloud: r.cloud }),
    ...(r.width !== null && r.height !== null && { size: [r.width, r.height] as [number, number] }),
    ...(r.lat !== null && r.lng !== null && { at: [r.lat, r.lng] as [number, number] }),
    ...(r.is_out ? { out: true } : {}),
    ...(r.is_none ? { none: true } : {}),
  };
}

/** A link's cloud id, size, place and flags, as the columns cloud, width, height, lat, lng, is_out and is_none. */
function columnsOf(link: Linked) {
  const size = pair(link.size) ? link.size : null;
  const at = pair(link.at) ? link.at : null;
  return [
    link.cloud || null,
    size?.[0] ?? null,
    size?.[1] ?? null,
    at?.[0] ?? null,
    at?.[1] ?? null,
    link.out === true ? 1 : 0,
    link.none === true ? 1 : 0,
  ];
}

/**
 * Writes a link over a photo's row, inside the caller's transaction. When the cloud id changes, this Mac's id for it
 * and its misses go with it, and a small picture fetched for another cloud id is added to `letGo`.
 */
function writeLink(db: Db, row: LinkRow, link: Linked, letGo: string[]) {
  const cloud = link.cloud || null;
  const moved = row.cloud !== cloud;
  // Only a picture fetched for another cloud id goes. One made from a file here is still the photo.
  const stale = row.small && row.small_for !== null && row.small_for !== cloud ? row.small : null;
  if (stale) letGo.push(stale);
  db.run(
    `UPDATE photos SET linked = 1, cloud = ?, width = ?, height = ?, lat = ?, lng = ?, is_out = ?, is_none = ?,
       local = CASE WHEN ? THEN NULL ELSE local END, local_for = CASE WHEN ? THEN NULL ELSE local_for END,
       small = CASE WHEN ? THEN NULL ELSE small END, small_for = CASE WHEN ? THEN NULL ELSE small_for END
     WHERE id = ?`,
    [...columnsOf(link), moved ? 1 : 0, moved ? 1 : 0, stale ? 1 : 0, stale ? 1 : 0, row.id],
  );
  if (moved) db.run('DELETE FROM link_misses WHERE photo_id = ?', [row.id]);
}

/** Nothing names them now. Each goes to the Trash; one that can't stays where it is, unreferenced. */
async function trashAll(s: LinkStore, letGo: string[]) {
  if (s.trash)
    for (const f of letGo)
      try {
        await trashFile(s.dir, f, s.trash);
      } catch {}
}

/**
 * putLinksNow's rules: a field given a value sets it, a field given as undefined clears it, and one left out is
 * kept. A name the entry hasn't got becomes a link with no file. All of it is one transaction.
 */
async function putNow(s: LinkStore, all: Map<string, Map<string, Linked>>) {
  const { db } = s;
  const work: { sit: number; name: string; row: LinkRow | undefined; link: Linked }[] = [];
  for (const [folder, changes] of all) {
    const sit = sitOf(db, folder);
    if (!sit) throw new Error(MISSING);
    for (const [name, change] of changes) {
      const nfc = name.normalize('NFC');
      const row = photoRow(db, folder, nfc) as LinkRow | undefined;
      if (!row && !L.mediaKind(nfc)) throw new Error('Unknown photo');
      work.push({ sit: sit.id, name: nfc, row, link: { ...(row?.linked ? linkOf(row) : {}), ...change } });
    }
  }
  const letGo: string[] = [];
  const next = freshIds(s);
  inTransaction(db, () => {
    for (const { sit, name, row, link } of work)
      if (row) writeLink(db, row, link, letGo);
      else
        db.run(
          `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, width, height, lat, lng, is_out, is_none)
             VALUES(?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
          [next(), sit, name, L.mediaKind(name)!, ...columnsOf(link)],
        );
  });
  await trashAll(s, letGo);
}

type Check = Parameters<NonNullable<LinkBook['recordCheck']>>[0];

/**
 * What a check of the links found, in one transaction. A relink goes through only where the photo is still linked
 * to the cloud id that missed, as the check saw it, and no other photo in the entry has the one found, so a choice
 * made in Connect to Photos while the check looked always stands. Then the misses: found ones go, as do those of a
 * photo with another cloud id now, and with `record`, each photo still on a cloud id that missed has it counted.
 */
async function recordNow(s: LinkStore, c: Check, now: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { db } = s;
  const letGo: string[] = [];
  const [before, after] = inTransaction(db, () => {
    const before = missedPhotos(db);
    for (const r of c.relinks) {
      const row = photoRow(db, r.folder, r.name) as LinkRow | undefined;
      if (!row || !row.linked || row.is_out || row.is_none || row.cloud !== r.from) continue;
      const taken = db.get('SELECT 1 FROM photos WHERE sit_id = ? AND cloud = ? AND id <> ?', [
        row.sit_id,
        r.to,
        row.id,
      ]);
      if (!taken) writeLink(db, row, { ...linkOf(row), cloud: r.to }, letGo);
    }
    for (const cloud of c.found) db.run('DELETE FROM link_misses WHERE cloud = ?', [cloud]);
    db.run('DELETE FROM link_misses WHERE cloud IS NOT (SELECT p.cloud FROM photos p WHERE p.id = photo_id)');
    if (c.record)
      for (const cloud of new Set(c.missed))
        db.run(
          `INSERT INTO link_misses(photo_id, cloud, since, since_launch, last, last_launch)
             SELECT id, cloud, ?, ?, ?, ? FROM photos WHERE cloud = ? AND linked = 1 AND is_out = 0
           ON CONFLICT(photo_id) DO UPDATE SET last = excluded.last, last_launch = excluded.last_launch`,
          [now, c.launch, now, c.launch, cloud],
        );
    return [before, missedPhotos(db)];
  });
  await trashAll(s, letGo);
  return before.size !== after.size || [...before].some((k) => !after.has(k));
}

/** Names and links in one turn of the queue, so two adds at once never take one name. */
async function addNow(s: LinkStore, folder: string, links: [string, Linked][]) {
  const taken = s.db
    .all<{ name: string }>('SELECT p.name FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ?', [folder])
    .map((r) => r.name);
  const names = freeNames(
    taken,
    links.map(([n]) => n),
  );
  await putNow(s, new Map([[folder, new Map(links.map(([, l], i) => [names[i], l]))]]));
  return names;
}

/**
 * Keeps a small picture of a photo, but only while it is still linked to the cloud id it was fetched for. It goes
 * under a name of its own, never over a file that is there: one let go of earlier may still be, unreferenced.
 */
async function keepNow(s: LinkStore, folder: string, name: string, cloud: string, file: string) {
  const r = photoRow(s.db, folder, name);
  if (!r || !r.linked || r.cloud !== cloud || r.small) return;
  const small = newSmall(s.dir, r.id);
  await putFile(s.dir, file, small);
  inTransaction(
    s.db,
    () =>
      void s.db.run('UPDATE photos SET small = ?, small_for = ? WHERE id = ? AND cloud = ? AND small IS NULL', [
        small,
        cloud,
        r.id,
        cloud,
      ]),
  );
}

/** This Mac's ids, each only for a row that still has the cloud id it was found for. */
async function rememberNow(s: LinkStore, pairs: [cloud: string, local: string][]) {
  inTransaction(s.db, () => {
    for (const [cloud, local] of pairs)
      s.db.run('UPDATE photos SET local = ?, local_for = cloud WHERE cloud = ?', [local, cloud]);
  });
}

async function forgetNow(s: LinkStore, cloud: string) {
  inTransaction(
    s.db,
    () =>
      void s.db.run('UPDATE photos SET local = NULL, local_for = NULL WHERE cloud = ? OR local_for = ?', [
        cloud,
        cloud,
      ]),
  );
}

const putLinks = oneAtATime(putNow);
const addLinks = oneAtATime(addNow);
const keepSmall = oneAtATime(keepNow);
const rememberLocal = oneAtATime(rememberNow);
const forgetLocal = oneAtATime(forgetNow);
const recordCheck = oneAtATime(recordNow);

export class StoreLinks implements LinkBook {
  private readonly s: LinkStore;
  constructor(s: LinkStore) {
    this.s = s;
  }
  /** Every entry's key, in the order the window lists them. */
  async folders() {
    return this.s.db.all<{ key: string }>('SELECT key FROM sits ORDER BY start_day, end_day, id').map((r) => r.key);
  }
  async links(folder: string) {
    const rows = this.s.db.all<LinkRow>(
      'SELECT p.* FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ? AND p.linked = 1 ORDER BY p.id',
      [folder],
    );
    return new Map(rows.map((r) => [r.name, linkOf(r)]));
  }
  async names(folder: string) {
    const rows = this.s.db.all<{ name: string }>(
      'SELECT p.name FROM photos p JOIN sits s ON s.id = p.sit_id WHERE s.key = ?',
      [folder],
    );
    return new Set(rows.map((r) => r.name));
  }
  put(changes: Map<string, Map<string, Linked>>) {
    return putLinks(this.s, changes);
  }
  add(folder: string, links: [string, Linked][]) {
    return addLinks(this.s, folder, links);
  }
  async smallFile(folder: string, name: string) {
    const small = photoRow(this.s.db, folder, name)?.small;
    return small ? inside(this.s.dir, small) : null;
  }
  keepSmall(folder: string, name: string, cloud: string, file: string) {
    return keepSmall(this.s, folder, name, cloud, file);
  }
  /**
   * The photos shown from Photos that have no small picture kept: the work still to do. One with a file of its own,
   * or taken out of its entry, is shown from that file or not at all.
   */
  async missingSmalls() {
    return this.s.db.all<{ folder: string; name: string; cloud: string }>(
      `SELECT s.key AS folder, p.name, p.cloud FROM photos p JOIN sits s ON s.id = p.sit_id
       WHERE p.linked = 1 AND p.cloud IS NOT NULL AND p.small IS NULL AND p.is_out = 0
         AND p.own IS NULL AND p.copy IS NULL
       ORDER BY p.id`,
    );
  }
  async localIds(folder: string) {
    const rows = this.s.db.all<{ cloud: string; local: string }>(
      `SELECT p.cloud, p.local FROM photos p JOIN sits s ON s.id = p.sit_id
       WHERE s.key = ? AND p.local IS NOT NULL AND p.local_for = p.cloud`,
      [folder],
    );
    return new Map(rows.map((r) => [r.cloud, r.local]));
  }
  rememberLocal(pairs: [cloud: string, local: string][]) {
    return rememberLocal(this.s, pairs);
  }
  forgetLocal(cloud: string) {
    return forgetLocal(this.s, cloud);
  }
  async markedPhotos() {
    return missedPhotos(this.s.db);
  }
  recordCheck(c: Check, now: number, signal?: AbortSignal) {
    return recordCheck(this.s, c, now, signal);
  }
}
