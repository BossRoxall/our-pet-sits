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
/** A full photo fetched from Photos, and the cloud id it was fetched for. */
export interface Fetched {
  file: string;
  cloud: string;
}
export type Loaded = { entries: OwnedEntry[]; pets: PetRecord[]; problems: string[] };

/** A link that missed, and the cloud id a check found for it instead. */
export interface Relink {
  folder: string;
  name: string;
  from: string;
  to: string;
}

/** The links of each entry, by photo name. `Linked` is the type in links.ts. */
export interface LinkBook {
  /** Every entry that has a folder or key. */
  folders(): Promise<string[]>;
  links(folder: string): Promise<Map<string, Linked>>;
  /** Every media name the entry has: files and links. */
  names(folder: string): Promise<Set<string>>;
  /** Queued. Keyed by folder, not by path. */
  put(changes: Map<string, Map<string, Linked>>): Promise<void>;
  /**
   * Queued. Adds links with no file, each under the name asked for, or the first free one after it (freeNames in
   * links.ts). Names are given out in the same turn as the links are written, so two at once never share one.
   * Says the names given, in order.
   */
  add(folder: string, links: [name: string, link: Linked][]): Promise<string[]>;
  /** A kept small picture, if any. */
  smallFile(folder: string, name: string): Promise<string | null>;
  /** Queued. Store only. Keeps a small picture, only while the photo still has the cloud id it was fetched for. */
  keepSmall?(folder: string, name: string, cloud: string, file: string): Promise<void>;
  /** The photos shown from Photos that have no small picture kept yet. Store only. */
  missingSmalls?(): Promise<{ folder: string; name: string; cloud: string }[]>;
  /** Cloud id to local id. Store only. */
  localIds?(folder: string): Promise<Map<string, string>>;
  /** Queued. Store only. */
  rememberLocal?(pairs: [cloud: string, local: string][]): Promise<void>;
  /** Queued. Store only. */
  forgetLocal?(cloud: string): Promise<void>;
  /** The photos marked as not found in Photos because they missed, as `${folder}\n${name}`. Store only. */
  markedPhotos?(): Promise<Set<string>>;
  /**
   * Queued, and one transaction. Store only. Writes what a check of the links found: relinks, made only where the
   * photo still has the cloud id that missed, misses cleared for the cloud ids found, and with `record`, misses
   * counted for the ones that missed. Throws, writing nothing, if `signal` is aborted by the time its turn comes.
   * Says whether that changed which photos are marked.
   */
  recordCheck?(
    c: { found: string[]; missed: string[]; relinks: Relink[]; launch: string; record: boolean },
    now: number,
    signal?: AbortSignal,
  ): Promise<boolean>;
}

export interface Backend {
  readonly kind: 'folder' | 'store';
  readonly links: LinkBook;
  /** Lets go of what it holds open. A store has its database; a folder has nothing. */
  close?(): void;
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
  /**
   * Shares or unshares a photo. `fetch` gets one that is only in Photos. Says where the photo's picture is shown from
   * now, as the next load() will say.
   */
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<Fetched>): Promise<MediaFolder>;
  changePhotos(folder: string, names: string[], change: PhotoChange): Promise<DetailsResult>;
  changeTag(tag: string, to: string | null): Promise<number>;
  samePets(ids: string[], same: boolean): Promise<void>;
  splitPet(id: string, entry: string): Promise<void>;
  photoSizes(folder: string): Promise<Record<string, { w: number; h: number }>>;
  compareFiles(folder: string): Promise<Comparison>;
  /** The file to serve or read for a photo; null when only Photos has it. */
  mediaFile(folder: string, from: MediaFolder, name: string): Promise<string | null>;
}
