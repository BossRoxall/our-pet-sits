// What the screens share: the entries, where we are, and the choices from Settings.
import { readPrefs } from '../../shared/prefs.ts';
import { MATCH, type Theme, themeFor } from '../../shared/themes.ts';
import type { Entry, MediaItem, PetRecord, Prefs } from '../../shared/types.ts';
import type { Pet } from '../../shared/who.ts';

export type Tab = 'globe' | 'timeline' | 'pets';
export type Page = Tab | 'story' | 'form';
/** A photo and the entry it belongs to. */
export interface Shot {
  e: Entry;
  m: MediaItem;
}
export interface View {
  page: Page;
  /** Entry being shown, if any. */
  id: string | null;
  from: Tab;
  /** On the Pets page: the one being looked at, or null for all of them. */
  pet: string | null;
}

/** What goes under a photo that fills the window. */
export interface About {
  box: HTMLElement;
  show(e: Entry, m: MediaItem): void;
  /** Asks about anything typed and not saved. Answers false to stay. */
  mayLeave(): Promise<boolean>;
}
export interface Labels {
  box: HTMLElement;
  draw(): void;
  mayLeave(): Promise<boolean>;
}
/** Extra parts that only the family's own app has. A shared copy leaves this empty. */
export interface Owner {
  bar(): Node[];
  /** Under the app's name. */
  version(): Node;
  /** More for the Settings window, one part for each group. `shown` is called when the Photos part makes itself visible. */
  settings(shown: () => void): { site: Node; updates: Node; photos: Node; advanced: Node };
  /** Beside the entry's name, and beside the word Photos. */
  storyTools(e: Entry): Node[];
  photoTools(e: Entry): Node[];
  /** Under the heading of a sit: done, skipped or still to do. Empty where there is nothing to sort. */
  statusBar(e: Entry): Node | '';
  /** On a Timeline row. */
  statusMark(e: Entry): Node | '';
  /** Above the Timeline: how many are left, and a way to the next. */
  nextPendingButton(): Node | '';
  /** Which sits the Timeline shows: all, or only those still to do, done or skipped. */
  statusFilter: {
    picker(changed: () => void): Node;
    keeps(e: Entry): boolean;
    on(): boolean;
    /** Reads after the word "Entries". */
    says(): string;
    /** The chip's words, or nothing when all are shown. */
    chip(): string;
    clear(): void;
  };
  /** Pets and tags for the photos in `list`, which may change. */
  labels(e: () => Entry, list: () => MediaItem[], changed: (list: MediaItem[]) => void, everywhere?: boolean): Labels;
  selectButton(e: Entry, m: MediaItem, changed: () => void): HTMLButtonElement;
  /** Asks, then moves the photos to the Trash. Answers with the names of those that went. */
  trash(e: Entry, list: MediaItem[]): Promise<string[]>;
  /** What the Trash is called on this computer. */
  trashWord: string;
  /** The page holds `count` photos marked for removing, or none. Closing the window asks about them. */
  holding(on: boolean, count?: number): void;
  /** `next` goes to the next photo, and says whether there was one. */
  aboutPhoto(next: () => boolean, changed: (m: MediaItem) => void): About;
  /** On the Pets page: which are the same, above the list and on a pet's own page. */
  sameQuestion(list: Pet[]): Node | '';
  petTools(p: Pet, all: Pet[]): Node[];
  notThisPet(p: Pet, e: Entry): Node | '';
  pictureButton(p: Pet, shot: Shot, changed: () => void): Node;
  form(main: HTMLElement, e: Entry | null): () => void;
  /** It has no file here, only a place in Photos. */
  isAway(m: MediaItem): boolean;
  /** Why it couldn't be had from there, in words. Nothing for one that is marked, whose note says why. */
  whyAway(e: Entry, m: MediaItem): Promise<string>;
  /** On its tile: a mark for one that isn't found in Photos. */
  photoMark(m: MediaItem): Node | '';
  /**
   * Under it when it fills the window, for one that isn't found in Photos. With `gone`, a way to take it out of the
   * entry, and `gone` is called once it is out.
   */
  notFoundNote(e: Entry, m: MediaItem, gone: (() => void) | null): Node | '';
  /** Lets go of the pictures of the page that was left. */
  letGo(): void;
  /** Makes a missing small picture. */
  makeThumb(img: HTMLImageElement, e: Entry, m: MediaItem): void;
}

export const app = {
  root: document.getElementById('app')!,
  entries: [] as Entry[],
  pets: [] as PetRecord[],
  view: { page: 'globe', id: null, from: 'globe', pet: null } as View,
  prefs: readPrefs({}),
  owner: null as Owner | null,
  mediaUrl: (_e: Entry, _m: MediaItem): string => '',
  thumbUrl: (_e: Entry, _m: MediaItem): string => '',
  storePrefs: (_p: Prefs) => {},
  render: () => {},
  /** Whether the page has something typed and not saved. */
  unsaved: () => false,
  /** Called before leaving a page; answers false to stay. */
  mayLeave: async () => true,
};

export async function go(next: Partial<View>) {
  if (!(await app.mayLeave())) return;
  app.mayLeave = async () => true;
  app.unsaved = () => false;
  app.view = { ...app.view, ...next };
  app.render();
}
export const indexOf = (id: string | null) => (id ? app.entries.findIndex((e) => e.id === id) : -1);

// ---------- choices ----------
const dark = matchMedia('(prefers-color-scheme: dark)');
const watchers = new Set<(p: Prefs) => void>();
export const theme = (): Theme => themeFor(app.prefs.theme, dark.matches);
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
export const themeStyle = (t: Theme) =>
  Object.entries(t.c)
    .map(([k, v]) => `--${kebab(k)}:${v}`)
    .join(';');

function apply() {
  const t = theme();
  const el = document.documentElement;
  el.style.cssText = `${themeStyle(t)};color-scheme:${t.dark ? 'dark' : 'light'}`;
  el.dataset.text = app.prefs.textSize;
  el.dataset.spacing = app.prefs.spacing;
  for (const fn of watchers) fn(app.prefs);
}
export function setPrefs(part: Partial<Prefs>) {
  app.prefs = readPrefs({ ...app.prefs, ...part });
  app.storePrefs(app.prefs);
  apply();
}
const TEXT_SIZES = ['normal', 'large', 'larger'] as const;
/** One step through the text sizes, or back to Normal for 0. Stops at either end. */
export function stepTextSize(step: -1 | 0 | 1) {
  const now = TEXT_SIZES.indexOf(app.prefs.textSize);
  const at = step === 0 ? 0 : Math.min(TEXT_SIZES.length - 1, Math.max(0, now + step));
  setPrefs({ textSize: TEXT_SIZES[at] });
  // Settings, if it is open, shows the new size.
  document
    .querySelectorAll('.settings [role="group"][aria-label="Text size"] button')
    .forEach((b, i) => b.setAttribute('aria-pressed', String(i === at)));
}
export function startPrefs(saved: unknown) {
  app.prefs = readPrefs(saved);
  dark.addEventListener('change', () => {
    if (app.prefs.theme === MATCH) apply();
  });
  apply();
}
/** Runs when a choice changes; returns a function that stops watching. */
export function onPrefs(fn: (p: Prefs) => void) {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}
