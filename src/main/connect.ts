// Finds the photos of a light folder in the Photos library, keeps what a person decided about the
// rest, and says which photos in there might belong to an entry.
import path from 'node:path';
import { isDate } from '../shared/names.ts';
import { clock, match, type Wanted } from '../shared/photo-match.ts';
import type { MatchResult, NearPhoto, Point, Suggested, Wanting } from '../shared/types.ts';
import * as L from './library.ts';
import { type Linked, putLinks, readLinks } from './links.ts';
import type { Item, Photos } from './photos.ts';

const HOURS = 15 * 3600; // more than any time zone
const DAY = 86400;

export async function linkCounts(library: L.Library) {
  const { entries } = (await L.readLibrary(library.root))!;
  let all = 0;
  let found = 0;
  let none = 0;
  for (const e of entries) {
    if (!e.folder) continue;
    for (const l of (await readLinks(L.entryDir(library, e.folder))).values()) {
      if (l.out) continue;
      all++;
      if (l.cloud) found++;
      else if (l.none) none++;
    }
  }
  return { all, found, none };
}

/** `only` is for a trial: that many photos that aren't matched yet, spread over the entries. */
export async function matchAll(
  library: L.Library,
  photos: Photos,
  { only, heard, signal }: { only?: number; heard?: (have: number, of: number) => void; signal?: AbortSignal } = {},
): Promise<MatchResult> {
  const { entries } = (await L.readLibrary(library.root))!;
  const work: { folder: string; dir: string; links: Map<string, Linked>; wanted: Wanted[] }[] = [];
  for (const { folder } of entries) {
    if (!folder) continue;
    const dir = L.entryDir(library, folder);
    work.push({ folder, dir, links: await readLinks(dir), wanted: [] });
  }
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

  const span = (w: { wanted: Wanted[] }) => {
    let [from, until] = [Infinity, -Infinity];
    for (const x of w.wanted) {
      const t = clock(x.name);
      if (t === null) return null; // without a time it could be any of them
      from = Math.min(from, t);
      until = Math.max(until, t);
    }
    return { from: from - HOURS, until: until + HOURS };
  };
  const spans = busy.map(span);
  const every = spans.some((s) => !s);
  const items = await photos.list(
    every ? 0 : Math.min(...spans.map((s) => s!.from)),
    every ? Date.now() / 1000 + DAY : Math.max(...spans.map((s) => s!.until)),
    heard,
    signal,
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const changes = new Map<string, Map<string, Linked>>();
  busy.forEach((w, n) => {
    const s = spans[n];
    const used = new Set([...w.links.values()].map((l) => l.cloud).filter(Boolean));
    const some = items.filter(
      (i) => !(i.cloud && used.has(i.cloud)) && (!s || i.taken === null || (i.taken >= s.from && i.taken <= s.until)),
    );
    const m = match(w.wanted, some);
    const sure = new Map<string, Linked>();
    for (const [name, id] of m.sure) {
      const { cloud } = byId.get(id)!;
      if (cloud) sure.set(name, { cloud });
    }
    if (sure.size) changes.set(w.dir, sure);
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
  if (changes.size) await putLinks(library.root, changes);
  return out;
}

/** What someone said about one that wasn't sure. No `cloud` means that it was none of them. */
export async function decide(library: L.Library, folder: string, name: string, cloud: string | null) {
  const dir = L.entryDir(library, folder);
  if (!(await readLinks(dir)).has(name)) throw new Error('That photo isn’t in this entry any more.');
  await putLinks(library.root, new Map([[dir, new Map([[name, cloud ? { cloud, none: false } : { none: true }]])]]));
}

/** Takes back what someone said about one, so that it is looked for again. */
export async function undecide(library: L.Library, folder: string, name: string) {
  const dir = L.entryDir(library, folder);
  if (!(await readLinks(dir)).has(name)) throw new Error('That photo isn’t in this entry any more.');
  await putLinks(library.root, new Map([[dir, new Map([[name, { cloud: undefined, none: undefined }]])]]));
}
/** The same for everything that someone said isn't in Photos. */
export async function askAgain(library: L.Library) {
  const { entries } = (await L.readLibrary(library.root))!;
  const all = new Map<string, Map<string, Linked>>();
  let n = 0;
  for (const { folder } of entries) {
    if (!folder) continue;
    const dir = L.entryDir(library, folder);
    const said = [...(await readLinks(dir))].filter(([, l]) => l.none && !l.cloud && !l.out);
    if (said.length) all.set(dir, new Map(said.map(([name]) => [name, { none: undefined }])));
    n += said.length;
  }
  if (n) await putLinks(library.root, all);
  return n;
}

const kmApart = (a: Point, b: [number, number]) =>
  111 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180));

/** Photos taken between two days that the entry doesn't have, the ones near its place first. */
export async function suggest(library: L.Library, photos: Photos, want: Wanting): Promise<Suggested[]> {
  const { folder, start, end, at } = want;
  if (!isDate(start) || !isDate(end) || end < start) throw new Error('Choose the first and the last day.');
  const { entries } = (await L.readLibrary(library.root))!;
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
    const links = await readLinks(L.entryDir(library, e.folder));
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

export async function addFromPhotos(library: L.Library, folder: string, some: Suggested[]) {
  const dir = L.entryDir(library, folder);
  const taken = new Set([...(await L.readMedia(dir)).map((m) => m.name), ...(await readLinks(dir)).keys()]);
  const add = new Map<string, Linked>();
  for (const s of some) {
    if (path.basename(s.name) !== s.name || !L.mediaKind(s.name)) throw new Error('Unknown photo');
    const dot = s.name.lastIndexOf('.');
    let name = s.name;
    for (let n = 2; taken.has(name); n++) name = `${s.name.slice(0, dot)} (${n})${s.name.slice(dot)}`;
    taken.add(name);
    add.set(name, {
      cloud: s.cloud,
      ...(s.size && { size: s.size }),
      ...(s.at && { at: [Math.round(s.at[0] * 100) / 100, Math.round(s.at[1] * 100) / 100] }),
    });
  }
  await putLinks(library.root, new Map([[dir, add]]));
  return [...add.keys()];
}
