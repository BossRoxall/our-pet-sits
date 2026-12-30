// Photos added from outside, as a lookup in Photos needs them: the ones still waiting, each file's sum and token,
// the photos with the same sum, and the record of each add to Photos. A lookup reads outside the queue and writes what
// it decided in one turn (settle), which checks again that each photo is still the one it read, by its token.
//
// A photo let go of to Photos keeps a file only when it is shared: Selected images is hers to keep. Any other file
// goes to the Trash first, as a copy under the photo's name, and is removed only after the commit that stops naming
// it, as photos.ts lets files go. Nothing here may import electron.
import crypto from 'node:crypto';
import type { Ref, Spot } from '../../shared/types.ts';
import type { AddRecord, Settle, Trash, Twin, UploadBook, Waiting } from '../data/backend.ts';
import { oneAtATime } from '../safely.ts';
import type { Db } from './db.ts';
import { inside, newSmall, putFile, sumOf } from './files.ts';
import { letGo, toTrash } from './photos.ts';
import type { PhotoRow } from './rows.ts';
import { inTransaction } from './runner.ts';

export interface UploadStore {
  db: Db;
  dir: string;
}

interface Row extends PhotoRow {
  /** The entry's key. */
  folder: string;
  local: string | null;
  local_for: string | null;
  small_for: string | null;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
}
type Link = Settle['links'][number];

/**
 * A photo is waiting when it has a file here, no link, and she hasn't kept it in this app only or taken it out. Its
 * file is its own, or its shared copy when it has no own file.
 */
const WAITING =
  '(p.own IS NOT NULL OR p.copy IS NOT NULL) AND p.linked = 0 AND p.cloud IS NULL AND p.app_only = 0 AND p.is_out = 0';
const ROWS = 'SELECT p.*, s.key AS folder FROM photos p JOIN sits s ON s.id = p.sit_id';
const SENDING = 'SELECT 1 FROM photo_adds WHERE sum = ? AND outcome IS NULL';

/** A waiting row, as a lookup is given it. A row with a sum always has a token: the two are made together. */
function waitingOf(dir: string, r: Row, fresh: boolean): Waiting {
  return {
    folder: r.folder,
    name: r.name,
    ref: { id: r.id, token: r.token ?? '' },
    sum: r.sum ?? '',
    kind: r.kind,
    file: inside(dir, (r.own ?? r.copy)!),
    shared: !!r.shared,
    hasSmall: !!r.small,
    fresh,
  };
}

/** The waiting row the ref names, or none: a row deleted and made again under its id has another token. */
const waitingRow = (db: Db, ref: Ref) =>
  db.get<Row>(`${ROWS} WHERE p.id = ? AND p.token = ? AND ${WAITING}`, [ref.id, ref.token]);

/** Opening the store: nothing can still be sending after the app stopped, so an add never answered is unknown. */
export function unfinishedAdds(db: Db): void {
  inTransaction(db, () => void db.run("UPDATE photo_adds SET outcome = 'unknown' WHERE outcome IS NULL"));
}

/**
 * Those still waiting, each with its sum and token. A missing sum is made outside the queue, so that changes needn't
 * wait for every file to be read, and written in one turn of it, only to a photo that still has no sum and the same
 * file. One that changed meanwhile is left for the next look. Once stopped, nothing more is read and nothing written.
 */
async function uploadsOf(s: UploadStore, which: Spot[] | 'waiting', signal?: AbortSignal): Promise<Waiting[]> {
  const { db, dir } = s;
  const found =
    which === 'waiting'
      ? db.all<Row>(`${ROWS} WHERE ${WAITING} ORDER BY p.id`)
      : which.flatMap((w) =>
          db.all<Row>(`${ROWS} WHERE s.key = ? AND p.name = ? AND ${WAITING}`, [w.folder, w.name.normalize('NFC')]),
        );
  const rows = [...new Map(found.map((r) => [r.id, r])).values()];
  const sums = new Map<number, string>();
  for (const r of rows) {
    if (r.sum !== null) continue;
    signal?.throwIfAborted();
    try {
      sums.set(r.id, await sumOf(inside(dir, (r.own ?? r.copy)!), signal));
    } catch {
      signal?.throwIfAborted();
      // a file that can't be read can't be looked for either
    }
  }
  const made = sums.size ? await writeSums(s, rows, sums) : new Map<number, Row>();
  return rows.flatMap((r) => {
    if (r.sum !== null) return [waitingOf(dir, r, false)];
    const now = made.get(r.id);
    return now ? [waitingOf(dir, now, true)] : [];
  });
}

/** Queued. Writes each sum, with a token, to its photo while it has none and the same file. The rows written. */
async function writeSumsNow(s: UploadStore, rows: Row[], sums: Map<number, string>): Promise<Map<number, Row>> {
  const out = new Map<number, Row>();
  inTransaction(s.db, () => {
    for (const r of rows) {
      const sum = sums.get(r.id);
      if (!sum) continue;
      const token = r.token ?? crypto.randomUUID();
      const { changes } = s.db.run(
        `UPDATE photos AS p SET sum = ?, token = ?
         WHERE p.id = ? AND p.sum IS NULL AND p.own IS ? AND p.copy IS ? AND ${WAITING}`,
        [sum, token, r.id, r.own, r.copy],
      );
      if (changes) out.set(r.id, { ...r, sum, token });
    }
  });
  return out;
}

/** The file a link lets go of: none when a shared photo would keep it, as a shared copy. */
const goesOf = (r: Row) => (r.copy ? r.own : r.shared ? null : r.own);

/**
 * The row a link may be written to, or none: it must still be the photo the ref names, waiting, with a small picture
 * to show; a twin must still have the cloud id it was found with; a sure link never gives an entry a cloud id twice
 * (`taken` holds those given in this settle); and only an add's own link goes to a photo whose add is being sent.
 */
function rowFor(db: Db, link: Link, small: string | null | undefined, taken: Set<string>): Row | undefined {
  const r = waitingRow(db, link.ref);
  if (!r || (!r.small && !small)) return undefined;
  if (
    link.twin &&
    db.get<{ cloud: string | null }>('SELECT cloud FROM photos WHERE id = ?', [link.twin.id])?.cloud !== link.twin.cloud
  )
    return undefined;
  if (
    link.why === 'sure' &&
    (taken.has(`${r.sit_id}\n${link.cloud}`) ||
      db.get('SELECT 1 FROM photos WHERE sit_id = ? AND cloud = ? AND id <> ?', [r.sit_id, link.cloud, r.id]))
  )
    return undefined;
  if (link.why !== 'added' && r.sum !== null && db.get(SENDING, [r.sum])) return undefined;
  return r;
}

const pairOf = (a: number | null, b: number | null): [number, number] | null =>
  a === null || b === null ? null : [a, b];

/** Writes an accepted link over its row, inside the caller's transaction. */
function writeLink(db: Db, r: Row, link: Link, small: string | null) {
  const twin = link.twin
    ? db.get<{ width: number | null; height: number | null; lat: number | null; lng: number | null }>(
        'SELECT width, height, lat, lng FROM photos WHERE id = ?',
        [link.twin.id],
      )
    : undefined;
  const size = link.size ?? (twin ? pairOf(twin.width, twin.height) : null);
  const at = link.at ?? (twin ? pairOf(twin.lat, twin.lng) : null);
  // A shared copy stays; a shared photo with only its own file keeps it as its copy, under the same path.
  const copy = r.copy ?? (r.shared ? r.own : null);
  db.run(
    `UPDATE photos SET cloud = ?, linked = 1, width = ?, height = ?, lat = ?, lng = ?, local = ?, local_for = ?,
       own = NULL, copy = ?, small = ?, small_for = ? WHERE id = ?`,
    [
      link.cloud,
      size?.[0] ?? null,
      size?.[1] ?? null,
      at?.[0] ?? null,
      at?.[1] ?? null,
      link.local ?? r.local,
      link.local ? link.cloud : r.local_for,
      copy,
      small ?? r.small,
      small ? null : r.small_for,
      r.id,
    ],
  );
}

async function settleNow(s: UploadStore, settle: Settle, trash: Trash, signal?: AbortSignal): Promise<Ref[]> {
  signal?.throwIfAborted();
  const { db, dir } = s;
  // First the files, outside the transaction: a small picture for each link to a photo with none, and the file it
  // lets go of copied to the Trash. A link either can't be done for is refused, and its photo keeps its file.
  const planned: { link: Link; goes: string | null; small: string | null }[] = [];
  const unnamed: string[] = [];
  const taken = new Set<string>();
  for (const link of settle.links) {
    const r = rowFor(db, link, link.small, taken);
    if (!r) continue;
    let small: string | null = null;
    try {
      // A small picture the photo has already is kept: one made from her file is the photo itself.
      if (link.small && !r.small) {
        small = newSmall(dir, r.id);
        await putFile(dir, link.small, small);
      }
      const goes = goesOf(r);
      if (goes) await toTrash(dir, [[goes, r.name]], trash);
      planned.push({ link, goes, small });
      taken.add(`${r.sit_id}\n${link.cloud}`);
    } catch {
      if (small) unnamed.push(small);
    }
  }
  // Then every change in one transaction, each checked again against the rows as they are now.
  const written: Ref[] = [];
  const goes = [...unnamed];
  inTransaction(db, () => {
    const now = new Set<string>();
    for (const p of planned) {
      const r = rowFor(db, p.link, p.small, now);
      // One that has a small picture now keeps it, and the one put for it is let go.
      const small = r?.small ? null : p.small;
      if (p.small && !small) goes.push(p.small);
      // Its Trash copy was made for this file: one that names another now is left alone.
      if (!r || goesOf(r) !== p.goes) {
        if (small) goes.push(small);
        continue;
      }
      writeLink(db, r, p.link, small);
      now.add(`${r.sit_id}\n${p.link.cloud}`);
      written.push(p.link.ref);
      if (p.goes) goes.push(p.goes);
    }
    for (const ref of settle.keep) {
      const r = waitingRow(db, ref);
      if (!r || (r.sum !== null && db.get(SENDING, [r.sum]))) continue;
      db.run('UPDATE photos SET app_only = 1 WHERE id = ?', [r.id]);
      written.push(ref);
    }
  });
  await letGo(dir, goes);
  return written;
}

async function claimNow(s: UploadStore, sum: string, now: number): Promise<Waiting[] | null> {
  const { db, dir } = s;
  return inTransaction(db, () => {
    if (db.get('SELECT 1 FROM photo_adds WHERE sum = ?', [sum])) return null;
    if (db.get('SELECT 1 FROM photos WHERE sum = ? AND (linked = 1 OR app_only = 1)', [sum])) return null;
    // A photo taken out or deleted since it was read has nothing to add, and its record would hold the sum back.
    const waiting = db.all<Row>(`${ROWS} WHERE p.sum = ? AND ${WAITING} ORDER BY p.id`, [sum]);
    if (!waiting.length) return null;
    db.run('INSERT INTO photo_adds(sum, started) VALUES(?, ?)', [sum, now]);
    return waiting.map((r) => waitingOf(dir, r, false));
  });
}

async function addedNow(
  s: UploadStore,
  sum: string,
  r: { local: string; cloud?: string } | { failed: true } | { unknown: true },
): Promise<void> {
  const { db } = s;
  inTransaction(db, () => {
    if ('failed' in r) db.run('DELETE FROM photo_adds WHERE sum = ?', [sum]);
    else if ('unknown' in r) db.run("UPDATE photo_adds SET outcome = 'unknown' WHERE sum = ?", [sum]);
    else
      db.run("UPDATE photo_adds SET outcome = 'made', local = ?, cloud = ? WHERE sum = ?", [
        r.local,
        r.cloud ?? null,
        sum,
      ]);
  });
}

const writeSums = oneAtATime(writeSumsNow);
const settleAll = oneAtATime(settleNow);
const claim = oneAtATime(claimNow);
const added = oneAtATime(addedNow);

export class StoreUploads implements UploadBook {
  private readonly s: UploadStore;
  constructor(s: UploadStore) {
    this.s = s;
  }
  async waiting() {
    return this.s.db
      .all<{ folder: string; name: string; fresh: number }>(
        `SELECT s.key AS folder, p.name, p.sum IS NULL AS fresh FROM photos p JOIN sits s ON s.id = p.sit_id
         WHERE ${WAITING} ORDER BY p.id`,
      )
      .map((r) => ({ folder: r.folder, name: r.name, fresh: !!r.fresh }));
  }
  uploads(which: Spot[] | 'waiting', signal?: AbortSignal) {
    return uploadsOf(this.s, which, signal);
  }
  async named(refs: Ref[]) {
    const out: Waiting[] = [];
    for (const ref of refs) {
      const r = waitingRow(this.s.db, ref);
      if (r && r.sum !== null && !out.some((w) => w.ref.id === r.id)) out.push(waitingOf(this.s.dir, r, false));
    }
    return out;
  }
  async heldBy(clouds: string[]) {
    const out = new Map<string, Set<string>>();
    for (const cloud of new Set(clouds)) {
      const sums = this.s.db
        .all<{ sum: string }>('SELECT DISTINCT sum FROM photos WHERE cloud = ? AND sum IS NOT NULL', [cloud])
        .map((r) => r.sum);
      if (sums.length) out.set(cloud, new Set(sums));
    }
    return out;
  }
  async twins(sums: string[]) {
    const out = new Map<string, Twin[]>();
    for (const sum of new Set(sums)) {
      const rows = this.s.db.all<Row & { waiting: number }>(
        `SELECT p.*, s.key AS folder, (${WAITING}) AS waiting FROM photos p JOIN sits s ON s.id = p.sit_id
         WHERE p.sum = ? AND p.is_out = 0 ORDER BY p.id`,
        [sum],
      );
      if (rows.length)
        out.set(
          sum,
          rows.map((r): Twin => {
            const size = pairOf(r.width, r.height);
            const at = pairOf(r.lat, r.lng);
            return {
              folder: r.folder,
              name: r.name,
              ref: { id: r.id, token: r.token ?? '' },
              cloud: r.cloud,
              appOnly: !!r.app_only,
              waiting: !!r.waiting,
              ...(size && { size }),
              ...(at && { at }),
            };
          }),
        );
    }
    return out;
  }
  async adds(sums: string[]) {
    const out = new Map<string, AddRecord>();
    for (const sum of new Set(sums)) {
      const r = this.s.db.get<AddRecord>('SELECT sum, outcome, local, cloud FROM photo_adds WHERE sum = ?', [sum]);
      if (r) out.set(sum, { sum: r.sum, outcome: r.outcome, local: r.local, cloud: r.cloud });
    }
    return out;
  }
  settle(settle: Settle, trash: Trash, signal?: AbortSignal) {
    return settleAll(this.s, settle, trash, signal);
  }
  claim(sum: string, now: number) {
    return claim(this.s, sum, now);
  }
  added(sum: string, r: { local: string; cloud?: string } | { failed: true } | { unknown: true }) {
    return added(this.s, sum, r);
  }
}
