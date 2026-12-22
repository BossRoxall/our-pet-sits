export type EntryType = 'Sit' | 'Between' | 'Home';
export type Vehicle = 'Car' | 'Plane' | 'Train' | 'Ferry';
/** Latitude, longitude. Town level: two decimal places. */
export type Point = [number, number];
export type MediaFolder = 'All images' | 'Selected images';

export interface MediaItem {
  name: string;
  kind: 'photo' | 'video';
  day: string | null;
  time: string | null;
  selected: boolean;
  from: MediaFolder;
  /** Only in a shared copy: names of the copied files. */
  file?: string;
  thumb?: string;
}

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
}

/** What the family's own app also knows. None of this goes in a shared copy. */
export interface OwnedEntry extends Entry {
  petsRaw: string;
  host: string;
  folder: string | null;
  row: RowKey | null;
  storyHash: string | null;
}

export type FieldName = 'type' | 'start' | 'end' | 'place' | 'country' | 'pets' | 'arrived' | 'lat' | 'lng';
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
  storyView: StoryView;
  /** Whether shortcuts of one character, such as ?, work. */
  singleKeys: boolean;
}

export type LoadResult =
  { ok: true; entries: OwnedEntry[] } | { ok: false; reason: 'missing' | 'permission' | 'error'; message?: string };

export interface ShareData {
  made: string;
  entries: Entry[];
}

/** What the window may ask the app to do. Shared copies have none of this. */
export interface Api {
  platform: string;
  load(): Promise<LoadResult>;
  chooseFolder(): Promise<LoadResult | null>;
  getPrefs(): Promise<Partial<Prefs>>;
  setPrefs(prefs: Prefs): Promise<void>;
  setSelected(folder: string, name: string, on: boolean): Promise<void>;
  saveThumb(folder: string, sub: string, name: string, bytes: Uint8Array): Promise<void>;
  showFolder(folder: string): Promise<string>;
  saveEntry(request: SaveRequest): Promise<SaveResult>;
  /** Takes an entry off the timeline. It goes to the Trash a little later, unless it is undone. */
  deleteEntry(was: Was): Promise<void>;
  undoDelete(): Promise<boolean>;
  addPhotos(folder: string, files: File[]): Promise<{ added: string[]; failed: Failure[] }>;
  trashPhotos(folder: string, names: string[], keeper?: string): Promise<{ done: string[]; failed: Failure[] }>;
  compareFiles(folder: string): Promise<Comparison>;
  findPlaces(text: string): Promise<Place[]>;
  setUnsaved(unsaved: boolean): void;
  shareStart(): Promise<boolean>;
  sharePhoto(name: string, bytes: Uint8Array): Promise<void>;
  shareVideo(name: string, folder: string, sub: string, original: string): Promise<void>;
  shareFinish(data: ShareData): Promise<void>;
  shareCancel(): Promise<void>;
  onFocus(fn: () => void): void;
  /** Something that finished later didn't work. */
  onProblem(fn: (text: string) => void): void;
}
