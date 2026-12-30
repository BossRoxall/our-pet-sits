import type { Why } from './photo-match.ts';
import type { Online, PublishChoices, Result, SiteInfo, Source } from './site.ts';
import type { Status } from './status.ts';
import type { UpdateState } from './updates.ts';

export type EntryType = 'Sit' | 'Between' | 'Home';
export type Vehicle = 'Car' | 'Plane' | 'Train' | 'Ferry';
/** Latitude, longitude. Town level: two decimal places. */
export type Point = [number, number];
/** The two folders a photo's file can be in. "Photos" is the Photos library: there is no file here. */
export type MediaFolder = 'All images' | 'Selected images' | 'Photos';
/** Where a photo is: its entry's folder (or key) and its name there. */
export interface Spot {
  folder: string;
  name: string;
}
/** One photo row as it was when it was read. The token is never reused, so a ref never names a row made since. */
export interface Ref {
  id: number;
  token: string;
}

/** What someone has said about a photo. */
export interface PhotoDetails {
  caption?: string;
  tags?: string[];
  /** Ids of the pets in it. */
  pets?: string[];
  /** Ids of the pets it was chosen to stand for on the Pets page. */
  cardFor?: string[];
}
/** Only what is to change. Lists are added to and taken from, so two changes can't undo each other. */
export interface PhotoChange {
  caption?: string;
  /** The caption as it was when someone started to change it. */
  captionWas?: string;
  addTags?: string[];
  removeTags?: string[];
  addPets?: string[];
  removePets?: string[];
  addCard?: string[];
  removeCard?: string[];
}
export interface MediaItem extends PhotoDetails {
  name: string;
  kind: 'photo' | 'video';
  day: string | null;
  time: string | null;
  selected: boolean;
  from: MediaFolder;
  /** The second or two of video that a phone saved with a Live Photo. It isn't listed by itself. */
  clip?: string;
  /** Only in a shared copy: names of the copied files. */
  file?: string;
  thumb?: string;
  /**
   * Only from the store, and only on one shown from Photos: 'missed' when Photos has said on two launches a day apart
   * that it has no such photo, 'never' when it was never found there.
   */
  notFound?: 'missed' | 'never';
}

/** Something odd that the move found in the folder and carried over as it is. */
export type Noticed = {
  /** The file it is in, from the folder's root, with '/' between parts. */
  file: string;
  /** What was noticed and what was done about it, in a sentence for people. */
  what: string;
};

/** What the move page shows before the move: what will move, the room it needs, and anything that stops it. */
export interface MovePlan {
  sits: number;
  stories: number;
  photos: number;
  /** Photos shared on the web site: each has its shared copy. */
  shared: number;
  /** Photos with a full file here and no cloud id, which come across as "in this app only". */
  onlyHere: number;
  /** Files that aren't pictures, kept as they are. */
  kept: number;
  /** Bytes of free space the move needs. */
  need: number;
  /** Bytes free where the store goes. */
  free: number;
  /** An estimate, at least 1. */
  minutes: number;
  /** Why the move can't start, for people. Empty means it can. */
  blocked: string[];
  noticed: Noticed[];
}
export type MoveProgress = { step: 'looking' | 'copying' | 'checking'; done: number; of: number };
export type MoveResult =
  /** `moved` is what the page showed, which is what moved: the move refuses a folder that changed since. */
  { ok: true; moved?: Pick<MovePlan, 'sits' | 'stories' | 'photos'> } | { ok: false; why: string; handedOff: boolean };

export interface LightDone {
  photos: number;
  selected: number;
  /** How many have no small picture, because nothing could be made of the file. */
  without: number;
}
export interface PhotosState {
  /** Null where the app can't reach Photos at all, as on Windows. */
  may: 'yes' | 'some' | 'no' | 'restricted' | 'ask' | null;
  light: boolean;
  /** Photos that are only known by name, and how many of them have been found in Photos. */
  all: number;
  found: number;
  /** Those that someone said aren't there. */
  none: number;
  /** Photos added from outside that are still to be looked for in Photos, and those never looked for. 0 for a folder. */
  waiting: number;
  fresh: number;
}
/** One that wasn't sure, and what it might be. */
export interface NearPhoto {
  folder: string;
  name: string;
  like: {
    id: string;
    cloud: string;
    name: string;
    taken: number | null;
    size?: [number, number];
    why: Why;
  }[];
}
/** One picture, and every waiting photo with its sum: they share one answer. */
export interface Group extends Spot {
  refs: Ref[];
}
/** One added from outside that wasn't sure, and what it might be. */
export interface NearUpload extends Group {
  like: NearPhoto['like'];
  /** An add of it was sent and its answer lost, so if none of these is it, it isn't offered for adding. */
  noAdd?: true;
}
/** What a lookup of photos added from outside found. `looked` and `found` count pictures, not photos. */
export interface UploadsFound {
  looked: number;
  found: number;
  near: NearUpload[];
  /** Not in Photos: hers to add to it, or keep in this app only. */
  left: Group[];
  /** Neither found nor surely missing, so never offered for adding. */
  unsure: Group[];
}
export type UploadsLook =
  UploadsFound | { skipped: 'not a store' | 'not allowed' | 'stopped' | 'failed'; why?: string };
/** A link she chose for a whole group. */
export interface UploadChoice {
  refs: Ref[];
  cloud: string;
  size?: [number, number];
}
export interface UploadsAdded {
  added: number;
  failed: number;
  unknown: number;
  /** Of those added, the ones Photos gave no cloud id for yet. */
  noCloud: number;
}
export interface MatchResult {
  found: number;
  near: NearPhoto[];
  none: number;
}
export interface Suggested {
  id: string;
  cloud: string;
  name: string;
  kind: 'photo' | 'video';
  size?: [number, number];
  at?: [number, number];
  /** Taken near the entry's place. Null if either doesn't say where it is. */
  near: boolean | null;
  /** The place of another entry that has it. */
  other?: string;
}
/** Which photos to look for in Photos: what the form says now, saved or not. */
export interface Wanting {
  folder: string | null;
  start: string;
  end: string;
  at: Point | null;
}
export type PhotoTrouble =
  | 'denied'
  | 'offline'
  | 'away'
  | 'gone'
  | 'drive'
  | 'disk'
  | 'cancelled'
  | 'failed'
  /** Nobody has found it in the library yet. */
  | 'unmatched';

/** A pet at one sit. */
export interface Here {
  id: string;
  type: string;
  name: string;
  breed: string;
  /** More than one where they have no names. 0 is "some". */
  count: number;
}
/** A line of Pets.json. */
export interface PetRecord {
  id: string;
  type: string;
  name: string;
  breed?: string;
  /** Someone said these two are one pet. */
  sameAs?: string;
  /** Someone said they aren't, so the app doesn't ask again. */
  notSameAs?: string[];
}
/** What a change to photos came to. */
export type DetailsResult =
  | { photos: Record<string, PhotoDetails>; ids: Record<string, string>; pets: PetRecord[]; conflict?: undefined }
  | { conflict: { name: string; caption: string } };

/** Identifies a line of timeline.csv, and shows later whether it has changed. */
export interface RowKey {
  i: number;
  raw: string;
}

export interface Entry {
  id: string;
  type: EntryType;
  start: string;
  end: string;
  place: string;
  country: string;
  pets: string;
  arrived: string;
  at: Point | null;
  /** As in the file. See shared/story.ts for reading it. */
  story: string;
  media: MediaItem[];
  /** The pets column, one pet at a time. */
  who: Here[];
}

/** What the family's own app also knows. None of this goes in a shared copy. */
export interface OwnedEntry extends Entry {
  petsRaw: string;
  host: string;
  folder: string | null;
  row: RowKey | null;
  storyHash: string | null;
  /** The whole entry is just for us: it is never shared. */
  ours: boolean;
  /** Whether the entry has been dealt with, and the day it was. Family only: never shared. */
  status: Status;
  statusOn: string;
}

export type FieldName = 'type' | 'start' | 'end' | 'place' | 'country' | 'pets' | 'arrived' | 'lat' | 'lng' | 'ours';
export type Fields = Partial<Record<FieldName, string>>;

export interface SaveRequest {
  /** The entry as it was when the form opened, or null for a new one. */
  was: { folder: string | null; row: RowKey | null; storyHash: string | null } | null;
  /** Only the values that changed. */
  fields: Fields;
  /** Left out when the story wasn't changed. */
  story?: string;
  /** Photos are about to be added, so make a folder even for time at home. */
  needsFolder?: boolean;
}
export interface Conflict {
  story?: { text: string; hash: string | null };
  details?: { row: RowKey; values: Required<Fields> };
}
export type SaveResult = { folder: string | null; conflict?: undefined } | { conflict: Conflict };

/** An entry as it was when it was drawn. */
export type Was = NonNullable<SaveRequest['was']>;

export interface Failure {
  name: string;
  why: string;
}
/** Why trashPhotos with keepShared left a photo. The window looks for it, to show the photo as shared. */
export const SHARED_NOW = 'It is shared now, so it was left.';
export interface FileInfo {
  size: number;
  w?: number;
  h?: number;
}
export interface Comparison {
  info: Record<string, FileInfo>;
  exact: string[][];
}
export interface Place {
  name: string;
  region: string;
  country: string;
  at: Point;
}

export type MapType = 'simple' | 'street' | 'satellite';
export type StoryView = 'above' | 'side' | 'gallery' | 'reader';
export interface Prefs {
  theme: string;
  textSize: 'normal' | 'large' | 'larger';
  spacing: 'comfortable' | 'compact';
  journeySeconds: 5 | 10 | 30;
  mapType: MapType;
  mapShape: 'globe' | 'flat';
  storyView: StoryView;
  /** Whether shortcuts of one character, such as ?, work. */
  singleKeys: boolean;
}

export type LoadResult =
  | {
      ok: true;
      entries: OwnedEntry[];
      pets: PetRecord[];
      problems: string[];
      /** The folder is in iCloud Drive, and nobody has said yet that it may stay there. */
      cloud?: boolean;
      /** Whether this came from the PetSits folder or from the app's own store. */
      where: 'folder' | 'store';
    }
  | {
      ok: false;
      /**
       * "gone" is a folder that was chosen before, and "wrong" one with no timeline in it. "store" is the app's own
       * store, which can't be opened: `problem` says why.
       */
      reason: 'missing' | 'gone' | 'wrong' | 'permission' | 'error' | 'cloud' | 'store';
      problem?: 'newer' | 'damaged' | 'missing' | 'busy' | 'unrestored';
      message?: string;
      /** Where it was looked for. */
      where?: string;
      /** The name of the drive it is on, if that isn't connected. */
      drive?: string;
    }
  | {
      ok: false;
      /** A light folder, and no store yet: the app offers to move it into its own store. */
      reason: 'move';
      plan: MovePlan;
      /** The folder. */
      where: string;
      /** How far the move has come, while it runs. */
      moving?: MoveProgress;
      /** How the last move ended, until the page moves on. */
      result?: MoveResult;
    };

export interface ShareData {
  made: string;
  entries: Entry[];
  pets?: PetRecord[];
}

/**
 * The safety copies: when the newest daily one was made, when the newest in iCloud Drive was, how many stay, and
 * whether they have stopped being made.
 */
export interface CopiesState {
  /** ISO, the newest daily copy. */
  last: string | null;
  cloudLast: string | null;
  keep: number;
  cloud: 'on' | 'off' | 'no-drive';
  /** How many files the newest daily copy couldn't find. */
  missing: number;
  /**
   * The newest daily copy is more than 2 days old, or there is none and the store first ran with copies more than a
   * day ago.
   */
  stale: boolean;
}
export interface CopyListed {
  name: string;
  where: 'here' | 'icloud';
  /** ISO. */
  made: string;
  why: 'daily' | 'before restore';
  sits: number;
  photos: number;
}
/** ok: the app restarts now. */
export type RestoreResult = { ok: true } | { ok: false; why: string };
export type Restored = { ok: true; made: string } | { ok: false; why: string; made: string };

/** What the window may ask the app to do. Shared copies have none of this. */
export interface Api {
  platform: string;
  load(): Promise<LoadResult>;
  chooseFolder(): Promise<LoadResult | null>;
  /** Whether the folder is in iCloud Drive. */
  inCloud(): Promise<boolean>;
  /** It may stay there, so don't bring it up again. */
  letCloud(): Promise<void>;
  /** Whether the folder is on another drive, not on this Mac. */
  onOtherDrive(): Promise<boolean>;
  /** Shows the whole folder in Finder. */
  showRoot(): Promise<void>;
  /** The folder the app's store was moved from, if it is still there, and the day it was moved. */
  oldFolder(): Promise<{ where: string; on: string } | null>;
  /** Shows the old folder in Finder. It is never opened or changed. */
  showOldFolder(): Promise<void>;
  /** The day this version was first opened on this computer, as 2030-02-01. */
  versionSince(): Promise<string>;
  getPrefs(): Promise<Partial<Prefs>>;
  setPrefs(prefs: Prefs): Promise<void>;
  photosState(): Promise<PhotosState>;
  /** macOS asks its question, the first time. */
  photosAsk(): Promise<PhotosState>;
  photosSettings(): Promise<void>;
  /** Looks for everything that hasn't been found, or for `only` so many. Null if it was stopped. */
  photosMatch(only?: number): Promise<MatchResult | null>;
  photosDecide(folder: string, name: string, cloud: string | null): Promise<void>;
  /** Takes back what was said about one. */
  photosUndecide(folder: string, name: string): Promise<void>;
  /** Forgets every "none of these", so that they are looked for again. Says how many there were. */
  photosAskAgain(): Promise<number>;
  photosSuggest(want: Wanting): Promise<Suggested[]>;
  photosAdd(folder: string, some: Suggested[]): Promise<string[]>;
  /** Looks for photos added from outside in Photos: these, or every one still waiting. Links the sure ones. */
  uploadsLook(which: Spot[] | 'waiting'): Promise<UploadsLook>;
  /** Links the ones she chose, each whole group to its item. Says how many photos were linked. */
  uploadsLink(chosen: UploadChoice[]): Promise<number>;
  /** Puts each group into Photos once, and links it. */
  uploadsAdd(groups: Group[]): Promise<UploadsAdded>;
  /** Keeps these in this app only. Says how many. */
  uploadsKeep(refs: Ref[]): Promise<number>;
  /** How many photos to offer to look for, once: those never looked for, until she has been offered. */
  uploadsOffer(): Promise<number>;
  /** She has been offered it, so it isn't offered again. */
  uploadsOffered(): Promise<void>;
  lightPlan(): Promise<{ photos: number; selected: number; bytes: number }>;
  /** Asks where. Null if they changed their mind, then or later. */
  lightMake(): Promise<LightDone | null>;
  /** Stops making a light folder, or looking for photos. */
  photosStop(): Promise<void>;
  onPhotosProgress(fn: (done: number, of: number) => void): void;
  /**
   * Moves the light folder into the app's own store, as the plan the page was shown says. Only one move runs: asked
   * again while it runs, this is the same move.
   */
  moveStart(): Promise<MoveResult>;
  /** The move that runs, to wait for its end, or null if none does. It never starts one. */
  moveJoin(): Promise<MoveResult | null>;
  /** Not now: the folder is used for this launch, and the move is offered again next time. */
  moveLater(): Promise<LoadResult>;
  /** Looks at the folder again, for a new plan. */
  movePlanAgain(): Promise<LoadResult>;
  /** The page has said the move worked ("Carry on"): from now on the app opens the store's timeline. */
  moveSeen(): Promise<LoadResult>;
  /** How far the move, or the look at the folder before it, has come. The function given back stops listening. */
  onMoveProgress(fn: (p: MoveProgress) => void): () => void;
  /** Why a photo that is kept in Photos couldn't be had, or null. */
  photoTrouble(folder: string, name: string): Promise<PhotoTrouble | null>;
  /** Shares or unshares a photo. Says where its picture is shown from now. */
  setSelected(folder: string, name: string, on: boolean): Promise<MediaFolder>;
  saveThumb(folder: string, sub: string, name: string, bytes: Uint8Array): Promise<void>;
  showFolder(folder: string): Promise<string>;
  /** Puts words on the clipboard. */
  copy(text: string): Promise<void>;
  saveEntry(request: SaveRequest): Promise<SaveResult>;
  /** Marks an entry done, skipped or still to do. Returns its line's new key, for the next change. */
  setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string): Promise<RowKey>;
  /** Takes an entry off the timeline. It goes to the Trash a little later, unless it is undone. */
  deleteEntry(was: Was): Promise<void>;
  undoDelete(): Promise<boolean>;
  /** `names` has what each file is called now, or null for one that failed. */
  addPhotos(folder: string, files: File[]): Promise<{ added: string[]; failed: Failure[]; names: (string | null)[] }>;
  /** `keeper` takes over a shared copy. With `keepShared`, a photo that is shared is left where it is. */
  trashPhotos(
    folder: string,
    names: string[],
    keeper?: string,
    keepShared?: boolean,
  ): Promise<{ done: string[]; failed: Failure[] }>;
  changePhotos(folder: string, names: string[], change: PhotoChange): Promise<DetailsResult>;
  /** Renames a tag everywhere, joining it to one that is already called that. Null takes it off every photo. */
  changeTag(tag: string, to: string | null): Promise<number>;
  /** These are one pet, or they aren't. */
  samePets(ids: string[], same: boolean): Promise<void>;
  /** The pet at this sit is a different one after all. */
  splitPet(id: string, entry: string): Promise<void>;
  compareFiles(folder: string): Promise<Comparison>;
  findPlaces(text: string): Promise<Place[]>;
  setUnsaved(unsaved: boolean): void;
  /** How many photos are marked for removing, so that closing the window asks about them. */
  setMarked(count: number): void;
  shareStart(): Promise<boolean>;
  sharePhoto(name: string, bytes: Uint8Array): Promise<void>;
  shareVideo(name: string, folder: string, sub: string, original: string): Promise<void>;
  shareFinish(data: ShareData): Promise<void>;
  shareCancel(): Promise<void>;
  /** Pixels of the selected photos in a folder, by name. */
  photoSizes(folder: string): Promise<Record<string, { w: number; h: number }>>;
  /** Asks where to save the book. False if they changed their mind. */
  bookStart(title: string, bleed: number): Promise<boolean>;
  /** Photos for the next pages, which ask for them as /book/<id>. */
  bookPhoto(id: string, bytes: Uint8Array): Promise<void>;
  bookPages(html: string[], size: { w: number; h: number }): Promise<void>;
  bookFinish(title: string, chapters: { title: string; page: number }[]): Promise<void>;
  bookCancel(): Promise<void>;
  siteInfo(): Promise<SiteInfo>;
  siteChoices(choices: PublishChoices): Promise<void>;
  siteConnect(at: string, key: string): Promise<Result<Online>>;
  siteStatus(): Promise<Result<Online>>;
  sitePassword(phrase: string): Promise<Result<Online>>;
  siteNames(list: Source[]): Promise<(string | null)[]>;
  /** Opens the site as it would be, from this computer. `phone` makes the window as narrow as one. */
  sitePreview(data: ShareData, photos: [string, Source][], phone: boolean): Promise<void>;
  /** Of these files, which the site doesn't have yet. */
  publishStart(files: string[]): Promise<Result<{ need: string[]; stored: number; nearlyFull: number }>>;
  publishPhoto(name: string, bytes: Uint8Array): Promise<Result<void>>;
  publishVideo(name: string, from: Source): Promise<Result<void>>;
  publishFinish(data: ShareData): Promise<Result<Online>>;
  publishStop(): Promise<void>;
  siteUndo(): Promise<Result<Online>>;
  siteOffline(): Promise<Result<Online>>;
  /** How far a large file, or the clearing up, has come. */
  onSending(fn: (done: number, of: number) => void): void;
  /** Lets go of pictures that aren't shown any more. */
  letGo(): void;
  /** ⌘+, ⌘− and ⌘0 in the View menu: one step bigger or smaller, or back to Normal. */
  onTextSize(fn: (step: -1 | 0 | 1) => void): void;
  onFocus(fn: () => void): void;
  updateState(): Promise<UpdateState>;
  updateCheck(): Promise<void>;
  /** Closes the app, puts the new version in place and opens it. */
  updateNow(): Promise<void>;
  onUpdate(fn: (s: UpdateState) => void): void;
  /** "Check for Updates" was chosen in the menu. */
  onUpdateAsked(fn: () => void): void;
  /** Something that finished later didn't work. */
  onProblem(fn: (text: string) => void): void;
  copiesState(): Promise<CopiesState>;
  /** Also keeps the safety copies in iCloud Drive, or stops. Throws when there is no iCloud Drive to turn on. */
  setCloudCopies(on: boolean): Promise<CopiesState>;
  /** Every copy here and in iCloud Drive, newest first, and how many in iCloud Drive couldn't be read. */
  listCopies(): Promise<{ copies: CopyListed[]; unread: number }>;
  restoreCopy(name: string, where: 'here' | 'icloud'): Promise<RestoreResult>;
  /** What the last restart's restore did, asked once after load; then null. */
  restored(): Promise<Restored | null>;
  onRestoreProgress(fn: (p: { step: 'fetching' | 'copying' | 'checking'; done: number; of: number }) => void): void;
}
