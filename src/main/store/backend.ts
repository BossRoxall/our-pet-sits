// The store side of the Backend. load(), saving entries, statuses and deletions, adding, sharing and removing
// photos, their captions, tags and pets, their Photos library links (links.ts), and the photos added from outside
// that are looked for in Photos (uploads.ts).
// Nothing here may import electron.
import fs from 'node:fs';
import path from 'node:path';
import type { Status } from '../../shared/status.ts';
import type {
  Comparison,
  DetailsResult,
  Failure,
  MediaFolder,
  PhotoChange,
  RowKey,
  SaveRequest,
  SaveResult,
  Was,
} from '../../shared/types.ts';
import type { Backend, Fetched, LinkBook, Loaded, Trash, UploadBook } from '../data/backend.ts';
import type { Db } from './db.ts';
import * as Details from './details.ts';
import * as E from './entries.ts';
import { clearIncoming } from './files.ts';
import { StoreLinks } from './links.ts';
import { markNotFound } from './misses.ts';
import { MOVING, openStore } from './paths.ts';
import * as P from './photos.ts';
import { readStore } from './read.ts';
import { ADDS, type AddRow, mergeAdds, RESTORING } from './restore.ts';
import { inTransaction } from './runner.ts';
import { StoreUploads, unfinishedAdds } from './uploads.ts';

export interface StoreOptions {
  /** Makes a 560 px small picture of a file, or null when it can't. */
  thumb?: (file: string) => Promise<string | null>;
  /** Whether Photos on this Mac has the photo with this cloud id now. */
  resolves?: (cloud: string) => Promise<boolean>;
  /**
   * Where a shared copy goes when unsharing lets it go, and an old small picture when a photo is relinked. Without
   * one, the copy is kept, and the small picture is left unreferenced.
   */
  trash?: Trash;
}

/** Flushes a folder's list of names to the disk, for the constructor, which can't wait. */
function flushSync(dir: string) {
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export class StoreBackend implements Backend {
  readonly kind = 'store';
  readonly links: LinkBook;
  readonly uploads: UploadBook;
  readonly dir: string;
  /** Makes a 560 px small picture of a file, or null when it can't. */
  readonly thumb?: (file: string) => Promise<string | null>;
  private readonly db: Db;
  private readonly photos: P.Store;
  constructor(dir: string, opts: StoreOptions = {}) {
    this.dir = dir;
    this.thumb = opts.thumb;
    this.db = openStore(dir);
    clearIncoming(dir);
    // The move's marker comes in with the handoff and goes just after it. One left by a stop between the two means
    // nothing now: this is the store.
    fs.rmSync(path.join(dir, MOVING), { force: true });
    // A restore brings the old store's adds to Photos, merged once the store is migrated, so none is sent again.
    // Merged before unfinishedAdds, so an add the old store never heard back about is unknown here too.
    const adds = path.join(dir, ADDS);
    if (fs.existsSync(adds)) {
      const rows = JSON.parse(fs.readFileSync(adds, 'utf8')) as AddRow[];
      inTransaction(this.db, () => mergeAdds(this.db, rows));
      fs.rmSync(adds);
      flushSync(dir);
    }
    unfinishedAdds(this.db);
    // The restore's marker comes in with the swap and goes once the store opens, as the move's does.
    fs.rmSync(path.join(dir, RESTORING), { force: true });
    this.photos = { db: this.db, dir, thumb: opts.thumb, resolves: opts.resolves, trash: opts.trash };
    this.links = new StoreLinks({ db: this.db, dir, trash: opts.trash });
    this.uploads = new StoreUploads({ db: this.db, dir });
  }
  /** Where the folder this store was moved from was, and the day, when it was made by a move. */
  moved(): { from: string; on: string } | null {
    const row = (key: string) => this.db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key])?.value;
    const from = row('moved_from');
    const on = row('moved_on');
    return from && on ? { from, on } : null;
  }
  /**
   * When the store first ran with safety copies, as an ISO time: when migration 5, which gave it the store_id every
   * copy carries, ran. Null when its records don't say.
   */
  begun(): string | null {
    try {
      return this.db.get<{ at: string }>('SELECT applied_at AS at FROM _migrations WHERE version = 5')?.at ?? null;
    } catch {
      return null;
    }
  }
  private closed = false;
  close() {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
  /** The store as the window sees it: what readStore gives, with the photos not found in Photos marked. */
  async load(): Promise<Loaded | null> {
    return markNotFound(this.db, readStore(this.db));
  }
  saveEntry(req: SaveRequest): Promise<SaveResult> {
    return E.saveEntry(this.db, req);
  }
  setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string): Promise<RowKey> {
    return E.setStatus(this.db, was, status, on);
  }
  removeEntry(was: Was, trash: Trash): Promise<void> {
    return E.removeEntry(this.db, this.dir, was, trash);
  }
  addPhotos(
    folder: string,
    files: string[],
  ): Promise<{ added: string[]; failed: Failure[]; names: (string | null)[] }> {
    return P.addPhotos(this.photos, folder, files);
  }
  trashPhotos(
    folder: string,
    names: string[],
    trash: Trash,
    keeper?: string,
    keepShared?: boolean,
  ): Promise<{ done: string[]; failed: Failure[] }> {
    return P.trashPhotos(this.photos, folder, names, trash, keeper, keepShared === true);
  }
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<Fetched>): Promise<MediaFolder> {
    return P.setSelected(this.photos, folder, name, on, fetch);
  }
  changePhotos(folder: string, names: string[], change: PhotoChange): Promise<DetailsResult> {
    return Details.changePhotos(this.db, folder, names, change);
  }
  changeTag(tag: string, to: string | null): Promise<number> {
    return Details.changeTag(this.db, tag, to);
  }
  samePets(ids: string[], same: boolean): Promise<void> {
    return Details.samePets(this.db, ids, same);
  }
  splitPet(id: string, entry: string): Promise<void> {
    return Details.splitPet(this.db, id, entry);
  }
  photoSizes(folder: string): Promise<Record<string, { w: number; h: number }>> {
    return P.photoSizes(this.photos, folder);
  }
  compareFiles(folder: string): Promise<Comparison> {
    return P.compareFiles(this.photos, folder);
  }
  async mediaFile(folder: string, from: MediaFolder, name: string): Promise<string | null> {
    return P.mediaFile(this.photos, folder, from, name);
  }
}
