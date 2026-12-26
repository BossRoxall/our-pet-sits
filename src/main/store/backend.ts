// The store side of the Backend. load(), saving entries, statuses and deletions, adding, sharing and removing
// photos, and their captions, tags and pets so far; the links come with the tasks that write them.
// Nothing here may import electron.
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
import type { Backend, LinkBook, Loaded, Trash } from '../data/backend.ts';
import type { Linked } from '../links.ts';
import type { Db } from './db.ts';
import * as Details from './details.ts';
import * as E from './entries.ts';
import { clearIncoming } from './files.ts';
import { openStore } from './paths.ts';
import * as P from './photos.ts';
import { readStore } from './read.ts';

const notYet = () => new Error('not yet');

class StoreLinks implements LinkBook {
  async folders(): Promise<string[]> {
    throw notYet();
  }
  async links(_folder: string): Promise<Map<string, Linked>> {
    throw notYet();
  }
  async names(_folder: string): Promise<Set<string>> {
    throw notYet();
  }
  async put(_changes: Map<string, Map<string, Linked>>): Promise<void> {
    throw notYet();
  }
  async smallFile(_folder: string, _name: string): Promise<string | null> {
    throw notYet();
  }
}

export interface StoreOptions {
  /** Makes a 560 px small picture of a file, or null when it can't. */
  thumb?: (file: string) => Promise<string | null>;
  /** Whether Photos on this Mac has the photo with this cloud id now. */
  resolves?: (cloud: string) => Promise<boolean>;
  /** Where a shared copy goes when unsharing lets it go. Without one, the copy is kept. */
  trash?: Trash;
}

export class StoreBackend implements Backend {
  readonly kind = 'store';
  readonly links: LinkBook = new StoreLinks();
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
    this.photos = { db: this.db, dir, thumb: opts.thumb, resolves: opts.resolves, trash: opts.trash };
  }
  close() {
    this.db.close();
  }
  async load(): Promise<Loaded | null> {
    return readStore(this.db);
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
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<string>): Promise<void> {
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
