// Finds the photos of a light folder in the Photos library, keeps what a person decided about the
// rest, and says which photos in there might belong to an entry.
import path from 'node:path';
import { isDate } from '../shared/names.ts';
import { clock, match, type Wanted } from '../shared/photo-match.ts';
import type { MatchResult, NearPhoto, OwnedEntry, Point, Suggested, Wanting } from '../shared/types.ts';
import type { LinkBook, Relink } from './data/backend.ts';
import * as L from './library.ts';
import type { Linked } from './links.ts';
import type { Item, Photos } from './photos.ts';

const HOURS = 15 * 3600; // more than any time zone
const DAY = 86400;

export async function linkCounts(book: LinkBook) {
  let all = 0;
  let found = 0;
  let none = 0;
  // A photo marked as not found in Photos isn't counted as found, so Connect to Photos offers to look for it.
  const marked = (await book.markedPhotos?.()) ?? new Set<string>();
  for (const folder of await book.folders()) {
    for (const [name, l] of await book.links(folder)) {
      if (l.out) continue;
      all++;
      if (l.cloud && !marked.has(`${folder}\n${name}`)) found++;
      else if (l.none) none++;
    }
  }
  return { all, found, none };
}

/** `only` is for a trial: that many photos that aren't matched yet, spread over the entries. */
export async function matchAll(
  book: LinkBook,
  photos: Pick<Photos, 'here' | 'list' | 'find'>,
  { only, heard, signal }: { only?: number; heard?: (have: number, of: number) => void; signal?: AbortSignal } = {},
): Promise<MatchResult> {
  const work: { folder: string; links: Map<string, Linked>; wanted: Wanted[] }[] = [];
  for (const folder of await book.folders()) work.push({ folder, links: await book.links(folder), wanted: [] });
  // A link that stopped working is looked for again. It stays as it is unless there is a sure one instead.
  const known = work.flatMap((w) => [...w.links.values()].flatMap((l) => (l.cloud ? [l.cloud] : [])));
  const { ids } = known.length ? await photos.here(known) : { ids: {} as Record<string, string> };
  for (const w of work)
    for (const [name, l] of w.links) {
      const kind = L.mediaKind(name);
      if (kind && !l.out && !l.none && !(l.cloud && ids[l.cloud]))
        w.wanted.push({ name, kind, size: l.size, at: l.at });
    }
  if (only !== undefined) {
    const some = new Set<Wanted>();
    for (let n = 0; some.size < only && work.some((w) => w.wanted[n]); n++)
      for (const w of work) if (w.wanted[n] && some.size < only) some.add(w.wanted[n]);
    for (const w of work) w.wanted = w.wanted.filter((x) => some.has(x));
  }
  const busy = work.filter((w) => w.wanted.length);
  const out: MatchResult = { found: 0, near: [], none: 0 };
  if (!busy.length) return out;

  const spans = busy.map(span);
  const items = await lookIn(photos, together(spans), sizesOf(busy.flatMap((w) => w.wanted)), { heard, signal });
  const byId = new Map(items.map((i) => [i.id, i]));
  const changes = new Map<string, Map<string, Linked>>();
  busy.forEach((w, n) => {
    const m = matchIn(w, spans[n], items);
    const sure = new Map<string, Linked>();
    for (const [name, id] of m.sure) {
      const { cloud } = byId.get(id)!;
      if (cloud) sure.set(name, { cloud });
    }
    if (sure.size) changes.set(w.folder, sure);
    out.found += sure.size;
    out.none += m.none.length;
    for (const [name, near] of m.near) {
      const like = near.flatMap((x): NearPhoto['like'] => {
        const i = byId.get(x.id)!;
        return i.cloud
          ? [{ id: i.id, cloud: i.cloud, name: i.name || '', taken: i.taken, size: i.size, why: x.why }]
          : [];
      });
      if (like.length) out.near.push({ folder: w.folder, name, like });
      else out.none++;
    }
  });
  if (changes.size) await book.put(changes);
  return out;
}

type Span = { from: number; until: number };
/** From 15 hours before the earliest time in their names to 15 hours after the latest, or null if none has one. */
function span(w: { wanted: Wanted[] }): Span | null {
  let [from, until] = [Infinity, -Infinity];
  for (const x of w.wanted) {
    const t = clock(x.name);
    if (t === null) continue; // looked for by its size instead
    from = Math.min(from, t);
    until = Math.max(until, t);
  }
  return from === Infinity ? null : { from: from - HOURS, until: until + HOURS };
}
/** The spans there are, with those that overlap put into one, earliest first. */
function together(spans: (Span | null)[]): Span[] {
  const out: Span[] = [];
  for (const s of spans.filter((s) => !!s).sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && s.from <= last.until) last.until = Math.max(last.until, s.until);
    else out.push({ ...s });
  }
  return out;
}

const sameSize = (a: [number, number], b?: [number, number]) =>
  !!b && Math.max(...a) === Math.max(...b) && Math.min(...a) === Math.min(...b);
/** The sizes of those with no time in their name, once each. One with no size can't be matched, so it has none. */
function sizesOf(wanted: Wanted[]) {
  const out = new Map<string, [number, number]>();
  for (const x of wanted)
    if (clock(x.name) === null && x.size) out.set(`${Math.max(...x.size)}x${Math.min(...x.size)}`, x.size);
  return [...out.values()];
}

/**
 * The items taken over each span, and those of each size from any time, once each. Never the whole library: a photo
 * with no time could only be matched by its name and size anyway.
 */
async function lookIn(
  photos: Pick<Photos, 'list' | 'find'>,
  spans: Span[],
  sizes: [number, number][],
  { heard, signal }: { heard?: (have: number, of: number) => void; signal?: AbortSignal },
) {
  const items = new Map<string, Item>();
  // Each list is one step of the bar, and the items within it move it along that step.
  const steps = spans.length + sizes.length;
  const step = (n: number) => (have: number, of: number) =>
    heard?.(n * STEP + Math.round((STEP * have) / (of || 1)), steps * STEP);
  for (const [n, s] of spans.entries())
    for (const i of await photos.list(s.from, s.until, step(n), signal)) items.set(i.id, i);
  for (const [n, size] of sizes.entries()) {
    const found = await photos.find({ w: Math.max(...size), h: Math.min(...size) }, undefined, signal, false);
    for (const i of found) items.set(i.id, i);
    step(spans.length + n)(1, 1);
  }
  return [...items.values()];
}
const STEP = 1000;

/**
 * An entry's wanted photos against the items listed, less those it has linked already. An item counts if it is
 * from the entry's span, or is the size of one of its photos with no time.
 */
function matchIn(w: { links: Map<string, Linked>; wanted: Wanted[] }, s: Span | null, items: Item[]) {
  const used = new Set([...w.links.values()].map((l) => l.cloud).filter(Boolean));
  const sizes = sizesOf(w.wanted);
  const some = items.filter(
    (i) =>
      !(i.cloud && used.has(i.cloud)) &&
      (i.taken === null ||
        (s && i.taken >= s.from && i.taken <= s.until) ||
        sizes.some((z) => sameSize(z, i.size) || sameSize(z, i.before))),
  );
  return match(w.wanted, some);
}

/**
 * Looks again for the `eligible` photos, as `${folder}\n${name}`, whose cloud id missed. It looks one entry at a
 * time, each over its own days, so a long look never holds Photos up for long. The others of an entry that aren't
 * found compete with them as they do in matchAll, so a relink is only ever for a sure one. A name with no time in it
 * can't be sure, so it is left out. Writes nothing: the relinks go to recordCheck.
 */
export async function lookAgain(
  book: LinkBook,
  photos: Pick<Photos, 'list'>,
  c: { found: Set<string>; eligible: Set<string> },
  { signal }: { signal?: AbortSignal } = {},
): Promise<Relink[]> {
  const relinks: Relink[] = [];
  for (const folder of await book.folders()) {
    signal?.throwIfAborted();
    const links = await book.links(folder);
    const wanted: Wanted[] = [];
    for (const [name, l] of links) {
      const kind = L.mediaKind(name);
      if (kind && !l.out && !l.none && clock(name) !== null && !(l.cloud && c.found.has(l.cloud)))
        wanted.push({ name, kind, size: l.size, at: l.at });
    }
    if (!wanted.some((x) => c.eligible.has(`${folder}\n${x.name}`))) continue;
    const s = span({ wanted })!;
    const items = await photos.list(s.from, s.until, undefined, signal);
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const [name, id] of matchIn({ links, wanted }, s, items).sure) {
      const from = links.get(name)!.cloud;
      const to = byId.get(id)!.cloud;
      if (from && to && c.eligible.has(`${folder}\n${name}`)) relinks.push({ folder, name, from, to });
    }
  }
  return relinks;
}

/** What someone said about one that wasn't sure. No `cloud` means that it was none of them. */
export async function decide(book: LinkBook, folder: string, name: string, cloud: string | null) {
  if (!(await book.links(folder)).has(name)) throw new Error('That photo isn’t in this entry any more.');
  await book.put(new Map([[folder, new Map([[name, cloud ? { cloud, none: false } : { none: true }]])]]));
}

/** Takes back what someone said about one, so that it is looked for again. */
export async function undecide(book: LinkBook, folder: string, name: string) {
  if (!(await book.links(folder)).has(name)) throw new Error('That photo isn’t in this entry any more.');
  await book.put(new Map([[folder, new Map([[name, { cloud: undefined, none: undefined }]])]]));
}
/** The same for everything that someone said isn't in Photos. */
export async function askAgain(book: LinkBook) {
  const all = new Map<string, Map<string, Linked>>();
  let n = 0;
  for (const folder of await book.folders()) {
    const said = [...(await book.links(folder))].filter(([, l]) => l.none && !l.cloud && !l.out);
    if (said.length) all.set(folder, new Map(said.map(([name]) => [name, { none: undefined }])));
    n += said.length;
  }
  if (n) await book.put(all);
  return n;
}

const kmApart = (a: Point, b: [number, number]) =>
  111 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180));

/** Photos taken between two days that the entry doesn't have, the ones near its place first. */
export async function suggest(
  book: LinkBook,
  entries: OwnedEntry[],
  photos: Photos,
  want: Wanting,
): Promise<Suggested[]> {
  const { folder, start, end, at } = want;
  if (!isDate(start) || !isDate(end) || end < start) throw new Error('Choose the first and the last day.');
  if (folder && !entries.some((e) => e.folder === folder)) throw new Error('This entry’s folder could not be found.');
  const from = Date.parse(`${start}T00:00:00Z`) / 1000;
  const until = Date.parse(`${end}T00:00:00Z`) / 1000 + DAY;
  // One that doesn't say where it was taken was most likely taken there, and there the clock may differ.
  const named = (i: Item) => localName(i.at || !at ? i : { ...i, at });
  const items = (await photos.list(from - HOURS, until + HOURS)).filter((i) => {
    const day = i.taken !== null && named(i).slice(0, 10);
    return i.cloud && day && day >= start && day <= end;
  });
  const cloudOf = new Map(items.map((i) => [i.id, i.cloud!]));
  const here = new Set<string>();
  const elsewhere = new Map<string, string>();
  for (const e of entries) {
    if (!e.folder) continue;
    const own = e.folder === folder;
    const links = await book.links(e.folder);
    const has = (cloud: string) => {
      if (own) here.add(cloud);
      else if (!elsewhere.has(cloud)) elsewhere.set(cloud, e.place);
    };
    for (const l of links.values()) if (l.cloud && (own || !l.out)) has(l.cloud);
    if (!own && (e.end < start || e.start > end)) continue;
    // Files that were added by hand are in there too, most likely, and so are those nobody has connected yet.
    const have = match(
      e.media
        .filter((m) => !links.get(m.name)?.cloud)
        .map((m) => ({ name: m.name, kind: m.kind, size: links.get(m.name)?.size })),
      items,
    );
    for (const id of have.sure.values()) has(cloudOf.get(id)!);
    if (own)
      for (const near of have.near.values())
        for (const n of near) if (n.why === 'size' || n.why === 'two') here.add(cloudOf.get(n.id)!);
  }
  return items
    .filter((i) => !here.has(i.cloud!))
    .map((i) => ({
      id: i.id,
      cloud: i.cloud!,
      name: named(i),
      kind: i.kind,
      size: i.size,
      at: i.at,
      near: at && i.at ? kmApart(at, i.at) < 40 : null,
      ...(elsewhere.has(i.cloud!) && { other: elsewhere.get(i.cloud!) }),
    }))
    .sort((a, b) => Number(b.near === true) - Number(a.near === true) || a.name.localeCompare(b.name));
}

/**
 * The name the file would have had. Photos knows the moment but doesn't say which time zone it was in.
 * This Mac's is used, unless the photo was taken so far away that the sun was hours apart. It can be an
 * hour out there.
 */
export function localName(i: Pick<Item, 'taken' | 'name' | 'kind' | 'at'>) {
  const t = new Date(i.taken! * 1000);
  const mac = -t.getTimezoneOffset() * 60;
  const sun = i.at ? Math.round(i.at[1] / 15) * 3600 : mac;
  const stamp = new Date((i.taken! + (Math.abs(sun - mac) > 2 * 3600 ? sun : mac)) * 1000).toISOString();
  const name =
    path.basename((i.name || '').replace(/[\\/:]/g, '-')) || (i.kind === 'video' ? 'Video.MOV' : 'Photo.JPG');
  return `${stamp.slice(0, 10)} ${stamp.slice(11, 19).replaceAll(':', '.')} ${name}`;
}

/** Adds them as links with no file. A name the entry has already gets " (2)" and so on (freeNames in links.ts). */
export async function addFromPhotos(book: LinkBook, folder: string, some: Suggested[]) {
  const add = some.map((s): [string, Linked] => {
    if (path.basename(s.name) !== s.name || !L.mediaKind(s.name)) throw new Error('Unknown photo');
    return [
      s.name,
      {
        cloud: s.cloud,
        ...(s.size && { size: s.size }),
        ...(s.at && { at: [Math.round(s.at[0] * 100) / 100, Math.round(s.at[1] * 100) / 100] }),
      },
    ];
  });
  return book.add(folder, add);
}
