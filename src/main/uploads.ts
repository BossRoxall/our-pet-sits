// Photos she added from outside (an email, a message), looked for in her Photos library a batch at a time. A sure
// one becomes a link, near ones are for her to choose from, and for the rest she answers once: put them into Photos,
// or keep them in this app only. Every file with the same sum is one picture and shares one answer.
//
// The helper is asked outside the store's queue, and what it found is written in one settle, which checks each photo
// is still the one that was read. Nothing goes into Photos without her asking, and nothing goes in twice: an add is
// claimed in the store before it is sent, and one whose answer was lost is never sent again. Nothing here may import
// electron.
import { farApart, sameMoment } from '../shared/photo-match.ts';
import { fingerprint, type Print } from '../shared/similar.ts';
import type {
  Group,
  NearPhoto,
  NearUpload,
  Ref,
  Spot,
  UploadChoice,
  UploadsAdded,
  UploadsLook,
} from '../shared/types.ts';
import { type Candidate, type Incoming, matchUploads, wallOf } from '../shared/upload-match.ts';
import type { LinkBook, Settle, Trash, Twin, UploadBook, Waiting } from './data/backend.ts';
import { facts } from './facts.ts';
import { joinLive, mediaItem } from './library.ts';
import { type Item, type Photos, PhotosError } from './photos.ts';

export type Which = Spot[] | 'waiting';
export type Thumb = (file: string) => Promise<string | null>;
type Ph = Pick<Photos, 'may' | 'list' | 'find' | 'print' | 'here' | 'clouds'>;
/** More items than this of one size, or one length, and an undated one can't be told from the rest. */
export const MAX_SAME_SIZE = 400;
/** More than any time zone. */
const HOURS = 15 * 3600;
/** Two videos this close in length can be one. */
const LENGTH = 0.5;
/** Prints asked for at once. */
const AT_ONCE = 4;
const STAMP = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d /;

const bySpot = (a: Spot, b: Spot) =>
  a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
const sameSize = (a?: [number, number], b?: [number, number]) =>
  !!a && !!b && Math.max(...a) === Math.max(...b) && Math.min(...a) === Math.min(...b);

/** One picture in a lookup: every waiting photo with its sum, by entry and name, and what was decided for it. */
interface Pic {
  sum: string;
  rows: Waiting[];
  twins: Twin[];
  /** Linked as something else already is: an add's record, or a twin's link. */
  follow?: { cloud: string; local?: string; twin?: { id: number; cloud: string } };
  sure?: Item;
  near?: NearPhoto['like'];
  keep?: boolean;
  left?: boolean;
  unsure?: boolean;
  /** An add of it was sent and nobody knows whether it was made, so it is never offered for adding. */
  noLeft?: boolean;
  incoming?: Incoming;
}

/** The waiting photos asked about and every other waiting photo with one of their sums, as pictures. */
async function picturesOf(book: UploadBook, which: Which): Promise<Pic[]> {
  const batch = await book.uploads(which);
  const sums = [...new Set(batch.map((w) => w.sum))];
  const twins = await book.twins(sums);
  const rows = new Map(batch.map((w) => [w.ref.id, w]));
  const more = sums.flatMap((sum) =>
    (twins.get(sum) || [])
      .filter((t) => t.waiting && !rows.has(t.ref.id))
      .map((t) => ({ folder: t.folder, name: t.name })),
  );
  if (more.length)
    for (const w of await book.uploads(more)) if (sums.includes(w.sum) && !rows.has(w.ref.id)) rows.set(w.ref.id, w);
  const bySum = new Map<string, Waiting[]>();
  for (const w of rows.values()) bySum.set(w.sum, [...(bySum.get(w.sum) || []), w]);
  return [...bySum].map(([sum, some]) => ({ sum, rows: some.sort(bySpot), twins: twins.get(sum) || [] }));
}

/** What the add records and the twins already say: those that follow a link, those kept, and those unsure. */
async function fromWhatIsKnown(book: UploadBook, photos: Ph, pics: Pic[]) {
  const adds = await book.adds(pics.map((p) => p.sum));
  const locals = new Map<string, Pic[]>();
  /** Records with a cloud id, followed only once Photos says it still has the item. */
  const made = new Map<Pic, { cloud: string; local?: string }>();
  for (const p of pics) {
    const r = adds.get(p.sum);
    if (!r) continue;
    if (r.outcome !== 'made') p.noLeft = true;
    else if (r.cloud) made.set(p, { cloud: r.cloud, ...(r.local && { local: r.local }) });
    else if (r.local) locals.set(r.local, [...(locals.get(r.local) || []), p]);
    else p.unsure = true;
  }
  if (locals.size) {
    const ids = await photos.clouds([...locals.keys()]);
    for (const [local, some] of locals)
      for (const p of some) {
        if (ids[local]) p.follow = { cloud: ids[local], local };
        else p.unsure = true;
      }
  }
  const open = pics.filter((p) => !p.follow && !p.unsure && !made.has(p));
  const linked = (p: Pic) => p.twins.filter((t) => t.cloud !== null && !t.waiting);
  const clouds = [
    ...new Set([...[...made.values()].map((m) => m.cloud), ...open.flatMap((p) => linked(p).map((t) => t.cloud!))]),
  ];
  const { ids, missing } = clouds.length
    ? await photos.here(clouds)
    : { ids: {} as Record<string, string>, missing: [] as string[] };
  const gone = new Set(missing);
  // One whose item is gone, or unclear, is unsure: never left, since its record keeps it from being added again.
  for (const [p, m] of made) {
    if (ids[m.cloud]) p.follow = m;
    else p.unsure = true;
  }
  for (const p of open) {
    const to = linked(p).find((t) => ids[t.cloud!]);
    if (to) p.follow = { cloud: to.cloud!, twin: { id: to.ref.id, cloud: to.cloud! } };
    else if (p.twins.some((t) => t.appOnly)) p.keep = true;
    else if (linked(p).some((t) => !gone.has(t.cloud!))) p.unsure = true;
  }
}

/** The facts of each picture still to look for, from its first photo, one request at a time. */
async function readFiles(photos: Ph, pics: Pic[], signal?: AbortSignal) {
  for (const p of pics) {
    const [u] = p.rows;
    let print: Awaited<ReturnType<Ph['print']>> = {};
    try {
      print = await photos.print({ path: u.file }, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    const f = await facts(u.file);
    const size = print.size ?? f.size;
    p.incoming = {
      key: p.sum,
      group: p.sum,
      name: u.name,
      kind: u.kind,
      still: !print.animated,
      ...(size && { size }),
      ...(f.at && { at: f.at }),
      ...(print.rgba && { print: fingerprint(print.rgba) }),
      ...(print.duration !== undefined && { duration: print.duration }),
      ...(f.plain && { plain: true }),
    };
  }
}

/** Runs `fn` over `list`, `n` at a time. */
async function inTurn<T>(list: T[], n: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await fn(list[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
}

/** Whether a photo item could be this one by kind and time or size, so it is worth printing. */
function worthPrinting(u: Incoming, i: Item) {
  if (i.kind !== 'photo' || u.kind !== 'photo' || farApart(u.at, i.at)) return false;
  const wall = wallOf(u);
  return wall !== null ? sameMoment(wall, i.taken) : sameSize(u.size, i.size) || sameSize(u.size, i.before);
}

/** Every item any of them could be, with its prints and where it is linked already. */
async function candidatesOf(
  links: LinkBook,
  photos: Ph,
  pics: Pic[],
  o: { signal?: AbortSignal; heard?: (have: number, of: number) => void },
) {
  const { signal } = o;
  const items = new Map<string, Item>();
  const take = (some: Item[]) => {
    for (const i of some) if (!items.has(i.id)) items.set(i.id, i);
  };
  // The dated ones of each entry over their days, one entry at a time.
  const times = new Map<string, number[]>();
  for (const p of pics) {
    const t = wallOf(p.incoming!);
    if (t !== null) times.set(p.rows[0].folder, [...(times.get(p.rows[0].folder) || []), t]);
  }
  for (const some of times.values())
    take(await photos.list(Math.min(...some) - HOURS, Math.max(...some) + HOURS, undefined, signal, { all: true }));
  // The undated ones by size or length, from any time. Too many alike, and there is no telling which.
  const alike = new Map<string, { only: Parameters<Ph['find']>[0]; pics: Pic[] }>();
  for (const p of pics) {
    const u = p.incoming!;
    if (wallOf(u) !== null) continue;
    let only: Parameters<Ph['find']>[0] | null = null;
    if (u.kind === 'photo' && u.size) only = { w: Math.max(...u.size), h: Math.min(...u.size) };
    if (u.kind === 'video' && u.duration !== undefined) only = { dmin: u.duration - LENGTH, dmax: u.duration + LENGTH };
    if (!only) continue;
    const key = JSON.stringify(only);
    alike.set(key, { only, pics: [...(alike.get(key)?.pics || []), p] });
  }
  for (const { only, pics: some } of alike.values()) {
    const found = await photos.find(only, MAX_SAME_SIZE + 1, signal);
    if (found.length > MAX_SAME_SIZE) for (const p of some) p.unsure = true;
    else take(found);
  }

  // Where each cloud id is linked already: an entry of the picture's has it, out or not.
  const cloudsIn = new Map<string, Set<string>>();
  for (const folder of new Set(pics.flatMap((p) => p.rows.map((r) => r.folder))))
    cloudsIn.set(folder, new Set([...(await links.links(folder)).values()].flatMap((l) => (l.cloud ? [l.cloud] : []))));
  const hereOf = (cloud?: string) =>
    new Set(cloud ? pics.filter((p) => p.rows.some((r) => cloudsIn.get(r.folder)?.has(cloud))).map((p) => p.sum) : []);

  // A print of each photo item one could be, once, four at a time. A video has no picture to compare.
  const wanted = pics.filter((p) => !p.unsure && p.incoming?.print).map((p) => p.incoming!);
  const toPrint = [...items.values()].filter((i) => wanted.some((u) => worthPrinting(u, i)));
  const prints = new Map<string, { prints: Print[]; unread: boolean }>();
  const of = toPrint.reduce((n, i) => n + (i.edited ? 2 : 1), 0);
  let have = 0;
  if (of) o.heard?.(0, of);
  await inTurn(toPrint, AT_ONCE, async (i) => {
    const got: Print[] = [];
    let unread = false;
    for (const original of i.edited ? [false, true] : [false]) {
      try {
        const p = await photos.print(original ? { id: i.id, original: true } : { id: i.id }, signal);
        if (p.rgba) got.push(fingerprint(p.rgba));
        else unread = true;
      } catch (e) {
        if (signal?.aborted) throw e;
        unread = true;
      }
      o.heard?.(++have, of);
    }
    prints.set(i.id, { prints: got, unread });
  });
  signal?.throwIfAborted();

  const pool = [...items.values()].map(
    (i): Candidate => ({
      id: i.id,
      cloud: i.cloud,
      name: i.name,
      kind: i.kind,
      taken: i.taken,
      size: i.size,
      before: i.before,
      at: i.at,
      duration: i.duration,
      prints: prints.get(i.id)?.prints ?? [],
      ...(prints.get(i.id)?.unread && { unread: true }),
      here: hereOf(i.cloud),
    }),
  );
  return { items, pool };
}

const groupOf = (rows: Waiting[]): Group => ({
  folder: rows[0].folder,
  name: rows[0].name,
  refs: rows.map((r) => r.ref),
});

/**
 * Looks for the photos in Photos, and links the sure ones and those that follow a link already made. Writes nothing
 * unless Photos allows full access, before it starts and again just before it writes, and nothing once stopped.
 */
export async function lookUp(
  book: UploadBook | undefined,
  links: LinkBook,
  photos: Ph,
  which: Which,
  o: { trash: Trash; thumb: Thumb; signal?: AbortSignal; heard?: (have: number, of: number) => void },
): Promise<UploadsLook> {
  if (!book) return { skipped: 'not a store' };
  const { signal } = o;
  try {
    if ((await photos.may()) !== 'yes') return { skipped: 'not allowed' };
    const pics = await picturesOf(book, which);
    await fromWhatIsKnown(book, photos, pics);
    const look = pics.filter((p) => !p.follow && !p.keep && !p.unsure);
    await readFiles(photos, look, signal);
    const { items, pool } = await candidatesOf(links, photos, look, o);
    const asked = look.filter((p) => !p.unsure);
    const verdicts = matchUploads(
      asked.map((p) => p.incoming!),
      pool,
    );
    // The matcher only knows the claims in this batch. An item that another upload, of other bytes, is linked to
    // already is offered, never sure: a photo straight from Photos (no sum) may be in two sits, a file can't be two.
    const sureClouds = [...verdicts.values()].flatMap((v) => ('sure' in v ? [items.get(v.sure)!.cloud!] : []));
    const held = sureClouds.length ? await book.heldBy(sureClouds) : new Map<string, Set<string>>();
    for (const p of asked) {
      let v = verdicts.get(p.sum)!;
      if ('sure' in v && [...(held.get(items.get(v.sure)!.cloud!) ?? [])].some((sum) => sum !== p.sum))
        v = { near: [{ id: v.sure, why: 'two' }] };
      if ('sure' in v) p.sure = items.get(v.sure);
      else if ('near' in v && !p.noLeft)
        p.near = v.near.flatMap(({ id, why }) => {
          const i = items.get(id)!;
          return i.cloud ? [{ id, cloud: i.cloud, name: i.name || '', taken: i.taken, size: i.size, why }] : [];
        });
      else if ('none' in v && !p.noLeft) p.left = true;
      else p.unsure = true;
      if (p.near && !p.near.length) {
        p.near = undefined;
        p.unsure = true;
      }
    }

    // A small picture for each photo to be linked that has none. One that can't be made leaves its picture unsure.
    const smalls = new Map<number, string>();
    for (const p of pics.filter((x) => x.follow || x.sure))
      for (const r of p.rows) {
        if (r.hasSmall) continue;
        const small = await o.thumb(r.file).catch(() => null);
        if (small) smalls.set(r.ref.id, small);
        else {
          p.follow = p.sure = undefined;
          p.unsure = true;
          break;
        }
      }
    const linking = pics.filter((p) => p.follow || p.sure);

    // The moving part of a Live Photo goes with its still: kept here once the still is linked.
    const keep: Ref[] = pics.filter((p) => p.keep).flatMap((p) => p.rows.map((r) => r.ref));
    const clips = new Set<number>();
    const linkedSums = new Set(linking.map((p) => p.sum));
    const all = pics.flatMap((p) => p.rows.map((r) => ({ r, p })));
    for (const folder of new Set(all.map((x) => x.r.folder))) {
      const here = all.filter((x) => x.r.folder === folder);
      const media = here.map((x) => mediaItem(x.r.name, x.r.shared, 'All images'));
      joinLive(media);
      for (const m of media) {
        if (!m.clip || !linkedSums.has(here.find((x) => x.r.name === m.name)!.p.sum)) continue;
        const clip = here.find((x) => x.r.name === m.clip)!;
        if (linkedSums.has(clip.p.sum) || clip.p.keep) continue;
        keep.push(clip.r.ref);
        clips.add(clip.r.ref.id);
      }
    }

    if ((await photos.may()) !== 'yes') return { skipped: 'not allowed' };
    const settle: Settle = { links: [], keep };
    for (const p of linking) {
      const entries = new Set<string>();
      for (const r of p.rows) {
        const small = smalls.get(r.ref.id);
        if (p.sure) {
          // Sure once in each entry: a second copy in the same entry goes with the first.
          const why = entries.has(r.folder) ? 'twin' : 'sure';
          entries.add(r.folder);
          settle.links.push({ ref: r.ref, cloud: p.sure.cloud!, why, size: p.sure.size, at: p.sure.at, small });
        } else settle.links.push({ ref: r.ref, cloud: p.follow!.cloud, why: 'twin', ...p.follow, small });
      }
    }
    signal?.throwIfAborted();
    const written = settle.links.length || keep.length ? await book.settle(settle, o.trash, signal) : [];

    const done = new Set(written.map((r) => r.id));
    const rest = (p: Pic) => p.rows.filter((r) => !clips.has(r.ref.id));
    const answer = (p: Pic) => (rest(p).length ? [groupOf(rest(p))] : []);
    return {
      looked: pics.length,
      found: linking.filter((p) => p.rows.some((r) => done.has(r.ref.id))).length,
      near: pics.flatMap((p): NearUpload[] => (p.near ? answer(p).map((g) => ({ ...g, like: p.near! })) : [])),
      left: pics.filter((p) => p.left).flatMap(answer),
      unsure: pics.filter((p) => p.unsure).flatMap(answer),
    };
  } catch (e) {
    if (signal?.aborted) return { skipped: 'stopped' };
    if (e instanceof PhotosError && e.why === 'denied') return { skipped: 'not allowed' };
    // Fixed words only: a message could name a photo or where it is.
    return { skipped: 'failed', why: e instanceof PhotosError ? e.why : 'failed' };
  }
}

/** Links what she chose, each whole group, to items Photos still has. Says how many photos were linked. */
export async function linkChosen(
  book: UploadBook,
  photos: Pick<Photos, 'may' | 'here'>,
  chosen: UploadChoice[],
  o: { trash: Trash; thumb: Thumb },
): Promise<number> {
  if ((await photos.may()) !== 'yes') return 0;
  const clouds = [...new Set(chosen.map((c) => c.cloud))];
  if (!clouds.length) return 0;
  const { ids } = await photos.here(clouds);
  const links: Settle['links'] = [];
  for (const c of chosen) {
    if (!ids[c.cloud]) continue;
    for (const r of await book.named(c.refs)) {
      const small = r.hasSmall ? undefined : await o.thumb(r.file).catch(() => null);
      if (small === null) continue;
      const f = await facts(r.file);
      links.push({ ref: r.ref, cloud: c.cloud, why: 'chosen', size: c.size ?? f.size, at: f.at, small });
    }
  }
  return links.length ? (await book.settle({ links, keep: [] }, o.trash)).length : 0;
}

/**
 * Puts each group into Photos, once, and links its photos to the new item. Each is claimed in the store before it is
 * sent, so one that is linked, kept or being added already is passed over. An add whose answer doesn't come is
 * unknown, never sent again, and stops the rest, which stay waiting.
 */
export async function addToPhotos(
  book: UploadBook,
  photos: Pick<Photos, 'may' | 'add'>,
  groups: Group[],
  o: { trash: Trash; thumb: Thumb; within?: number },
): Promise<UploadsAdded> {
  const out = { added: 0, failed: 0, unknown: 0, noCloud: 0 };
  if ((await photos.may().catch(() => null)) !== 'yes') return { ...out, failed: groups.length };
  for (const [n, g] of groups.entries()) {
    const sum = (await book.named(g.refs))[0]?.sum;
    const claimed = sum ? await book.claim(sum, Date.now()) : null;
    if (!sum || !claimed) continue;
    const from = claimed.find((w) => w.folder === g.folder && w.name === g.name) ?? claimed.sort(bySpot)[0];
    let made: { local: string; cloudId?: string };
    try {
      made = await photos.add(from.file, from.kind, from.name.replace(STAMP, ''), o.within);
    } catch (e) {
      if (e instanceof PhotosError && e.sure) {
        await book.added(sum, { failed: true });
        out.failed++;
        // Not allowed now, so none of the rest would be either.
        if (e.why !== 'denied') continue;
        out.failed += groups.length - n - 1;
        break;
      }
      await book.added(sum, { unknown: true });
      out.unknown++;
      break;
    }
    await book.added(sum, { local: made.local, ...(made.cloudId && { cloud: made.cloudId }) });
    out.added++;
    if (!made.cloudId) {
      out.noCloud++;
      continue;
    }
    // A photo whose link can't be made now is linked by the next lookup, from the record.
    const links: Settle['links'] = [];
    for (const r of claimed) {
      const small = r.hasSmall ? undefined : await o.thumb(r.file).catch(() => null);
      if (small === null) continue;
      const f = await facts(r.file);
      links.push({ ref: r.ref, cloud: made.cloudId, why: 'added', local: made.local, size: f.size, at: f.at, small });
    }
    if (links.length) await book.settle({ links, keep: [] }, o.trash).catch(() => {});
  }
  return out;
}

const NO_TRASH: Trash = async () => {
  throw new Error('Keeping a photo sends nothing to the Trash.');
};
/** Keeps them in this app only, so they aren't looked for again. Says how many. */
export async function keepInApp(book: UploadBook, refs: Ref[]): Promise<number> {
  return refs.length ? (await book.settle({ links: [], keep: refs }, NO_TRASH)).length : 0;
}
