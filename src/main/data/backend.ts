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
  Ref,
  RowKey,
  SaveRequest,
  SaveResult,
  Spot,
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

/** A photo still waiting to be looked for in Photos, with the file to look for. */
export interface Waiting extends Spot {
  ref: Ref;
  sum: string;
  kind: 'photo' | 'video';
  file: string;
  shared: boolean;
  hasSmall: boolean;
  fresh: boolean;
}
/** A photo with the same sum as one being looked for. */
export interface Twin extends Spot {
  ref: Ref;
  cloud: string | null;
  appOnly: boolean;
  waiting: boolean;
  size?: [number, number];
  at?: [number, number];
}
/** An add to Photos: null while it is being sent. */
export interface AddRecord {
  sum: string;
  outcome: 'made' | 'unknown' | null;
  local: string | null;
  cloud: string | null;
}
/** Why a lookup linked a photo. Not `Why` in photo-match.ts, which is why two photos look alike. */
export type LinkWhy = 'sure' | 'twin' | 'chosen' | 'added';
/** Everything a lookup decided: the photos to link, and the ones she keeps in this app only. */
export interface Settle {
  links: {
    ref: Ref;
    cloud: string;
    why: LinkWhy;
    local?: string;
    size?: [number, number];
    at?: [number, number];
    small?: string;
    twin?: { id: number; cloud: string };
  }[];
  keep: Ref[];
}

/** The photos added from outside, and what is known of looking for each in Photos. Store only. */
export interface UploadBook {
  /** The waiting photos. `fresh` are those never looked for (no sum yet). */
  waiting(): Promise<(Spot & { fresh: boolean })[]>;
  /**
   * Those still waiting, by spot or all of them, each with its file. A missing sum or token is made outside the queue
   * until `signal` stops it, and saved in a turn of it. One whose photo changed meanwhile is left out.
   */
  uploads(which: Spot[] | 'waiting', signal?: AbortSignal): Promise<Waiting[]>;
  /** The photos these refs still name that are waiting and have a sum, in the order asked. Writes nothing. */
  named(refs: Ref[]): Promise<Waiting[]>;
  /**
   * The sums of the photos with a file of their own once that each cloud id is linked to, out or not. A photo linked
   * straight from Photos has no sum. Writes nothing.
   */
  heldBy(clouds: string[]): Promise<Map<string, Set<string>>>;
  /** Every photo that isn't out, by sum, for the sums asked about. */
  twins(sums: string[]): Promise<Map<string, Twin[]>>;
  /** Add records, by sum. */
  adds(sums: string[]): Promise<Map<string, AddRecord>>;
  /**
   * Queued, one transaction after the Trash copies: everything a lookup decided. Throws, writing nothing, if `signal`
   * is aborted when its turn comes. Says the refs written.
   */
  settle(s: Settle, trash: Trash, signal?: AbortSignal): Promise<Ref[]>;
  /**
   * Queued. Makes an add record for the sum, unless one exists or a photo with that sum is linked or kept. Says the
   * photos still waiting with that sum, or null.
   */
  claim(sum: string, now: number): Promise<Waiting[] | null>;
  /** Queued. Writes what an add came to. `failed` removes the record. */
  added(sum: string, r: { local: string; cloud?: string } | { failed: true } | { unknown: true }): Promise<void>;
}

export interface Backend {
  readonly kind: 'folder' | 'store';
  readonly links: LinkBook;
  /** Photos added from outside, looked for in Photos. Store only. */
  readonly uploads?: UploadBook;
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
