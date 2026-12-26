// The store side of the Backend. load(), and saving entries, statuses and deletions so far; the other methods come
// with the tasks that write the store.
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
import * as E from './entries.ts';
import { clearIncoming } from './files.ts';
import { openStore } from './paths.ts';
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

export class StoreBackend implements Backend {
  readonly kind = 'store';
  readonly links: LinkBook = new StoreLinks();
  readonly dir: string;
  /** Makes a 560 px small picture of a file, or null when it can't. */
  readonly thumb?: (file: string) => Promise<string | null>;
  private readonly db: Db;
  constructor(dir: string, opts: { thumb?: (file: string) => Promise<string | null> } = {}) {
    this.dir = dir;
    this.thumb = opts.thumb;
    this.db = openStore(dir);
    clearIncoming(dir);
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
  async addPhotos(
    _folder: string,
    _files: string[],
  ): Promise<{ added: string[]; failed: Failure[]; names: (string | null)[] }> {
    throw notYet();
  }
  async trashPhotos(
    _folder: string,
    _names: string[],
    _trash: Trash,
    _keeper?: string,
    _keepShared?: boolean,
  ): Promise<{ done: string[]; failed: Failure[] }> {
    throw notYet();
  }
  async setSelected(_folder: string, _name: string, _on: boolean, _fetch?: () => Promise<string>): Promise<void> {
    throw notYet();
  }
  async changePhotos(_folder: string, _names: string[], _change: PhotoChange): Promise<DetailsResult> {
    throw notYet();
  }
  async changeTag(_tag: string, _to: string | null): Promise<number> {
    throw notYet();
  }
  async samePets(_ids: string[], _same: boolean): Promise<void> {
    throw notYet();
  }
  async splitPet(_id: string, _entry: string): Promise<void> {
    throw notYet();
  }
  async photoSizes(_folder: string): Promise<Record<string, { w: number; h: number }>> {
    throw notYet();
  }
  async compareFiles(_folder: string): Promise<Comparison> {
    throw notYet();
  }
  async mediaFile(_folder: string, _from: MediaFolder, _name: string): Promise<string | null> {
    throw notYet();
  }
}
