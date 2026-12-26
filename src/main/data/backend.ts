// The one seam between the window's requests and where the family's data is kept. The folder is one
// side of it (folder.ts); the store is the other.

import type { Status } from '../../shared/status.ts';
import type {
  Comparison,
  DetailsResult,
  Failure,
  MediaFolder,
  OwnedEntry,
  PetRecord,
  PhotoChange,
  RowKey,
  SaveRequest,
  SaveResult,
  Was,
} from '../../shared/types.ts';
import type { Linked } from '../links.ts';

export type Trash = (file: string) => Promise<void>;
export type Loaded = { entries: OwnedEntry[]; pets: PetRecord[]; problems: string[] };

/** The links of each entry, by photo name. `Linked` is the type in links.ts. */
export interface LinkBook {
  /** Every entry that has a folder or key. */
  folders(): Promise<string[]>;
  links(folder: string): Promise<Map<string, Linked>>;
  /** Every media name the entry has: files and links. */
  names(folder: string): Promise<Set<string>>;
  /** Queued. Keyed by folder, not by path. */
  put(changes: Map<string, Map<string, Linked>>): Promise<void>;
  /** A kept small picture, if any. */
  smallFile(folder: string, name: string): Promise<string | null>;
  /** Queued. Store only. */
  keepSmall?(folder: string, name: string, file: string): Promise<void>;
  /** Cloud id to local id. Store only. */
  localIds?(folder: string): Promise<Map<string, string>>;
  /** Queued. Store only. */
  rememberLocal?(pairs: [cloud: string, local: string][]): Promise<void>;
  /** Queued. Store only. */
  forgetLocal?(cloud: string): Promise<void>;
}

export interface Backend {
  readonly kind: 'folder' | 'store';
  readonly links: LinkBook;
  load(): Promise<Loaded | null>;
  saveEntry(req: SaveRequest): Promise<SaveResult>;
  setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string): Promise<RowKey>;
  removeEntry(was: Was, trash: Trash): Promise<void>;
  addPhotos(folder: string, files: string[]): Promise<{ added: string[]; failed: Failure[]; names: (string | null)[] }>;
  trashPhotos(
    folder: string,
    names: string[],
    trash: Trash,
    keeper?: string,
    keepShared?: boolean,
  ): Promise<{ done: string[]; failed: Failure[] }>;
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<string>): Promise<void>;
  changePhotos(folder: string, names: string[], change: PhotoChange): Promise<DetailsResult>;
  changeTag(tag: string, to: string | null): Promise<number>;
  samePets(ids: string[], same: boolean): Promise<void>;
  splitPet(id: string, entry: string): Promise<void>;
  photoSizes(folder: string): Promise<Record<string, { w: number; h: number }>>;
  compareFiles(folder: string): Promise<Comparison>;
  /** The file to serve or read for a photo; null when only Photos has it. */
  mediaFile(folder: string, from: MediaFolder, name: string): Promise<string | null>;
}
