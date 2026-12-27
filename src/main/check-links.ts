// The check of every Photos link that runs once a launch. It asks Photos about each cloud id, looks again for the
// ones that missed, and hands the store what it found in one go (recordCheck). A miss is counted only when Photos
// says plainly that it has no such item, and only when the library looks like the one the links came from: another
// library, a drive that isn't there, or iCloud still filling a new Mac would make most of them miss. Nothing here
// may import electron.
import { lookAgain } from './connect.ts';
import type { LinkBook, Relink } from './data/backend.ts';
import type { Photos } from './photos.ts';

/** Cloud ids asked about at a time, so a stop is heard between them. */
export const BATCH = 500;

export interface Checked {
  checked: number;
  missed: number;
  relinked: number;
  recorded: boolean;
  changed: boolean;
}
export type Skipped = { skipped: 'not a store' | 'not allowed' | 'stopped' } | { skipped: 'failed'; why: string };

/** Whether a check's misses count: not if nothing was found, few answers were clear, or far more missed than usual. */
const counts = (checked: number, found: number, missed: number) => {
  const clear = found + missed;
  return found > 0 && clear * 2 >= checked && !(missed > 10 && missed * 10 > clear);
};

/**
 * Checks the links of a store, with full access to Photos only: with some photos only, all the rest would miss.
 * One that is stopped or fails writes nothing. `changed` is whether the photos marked as not found changed.
 */
export async function checkLinks(
  book: LinkBook,
  photos: Pick<Photos, 'may' | 'here' | 'list'>,
  launch: string,
  { now = Date.now(), signal, batch = BATCH }: { now?: number; signal?: AbortSignal; batch?: number } = {},
): Promise<Checked | Skipped> {
  if (!book.recordCheck) return { skipped: 'not a store' };
  try {
    if ((await photos.may()) !== 'yes') return { skipped: 'not allowed' };
    const links: { key: string; cloud: string }[] = [];
    for (const folder of await book.folders())
      for (const [name, l] of await book.links(folder))
        if (l.cloud && !l.out) links.push({ key: `${folder}\n${name}`, cloud: l.cloud });
    const clouds = [...new Set(links.map((l) => l.cloud))];
    const found = new Set<string>();
    const missed = new Set<string>();
    for (let at = 0; at < clouds.length; at += batch) {
      signal?.throwIfAborted();
      const some = await photos.here(clouds.slice(at, at + batch));
      for (const c of [...Object.keys(some.ids), ...some.several]) found.add(c);
      for (const c of some.missing) missed.add(c);
    }
    const record = counts(clouds.length, found.size, missed.size);
    // Such a check looks for nothing again, so a wrong library can never relink her photos to its copies.
    let relinks: Relink[] = [];
    if (record) {
      // A marked photo waits for Connect to Photos, so one deleted from Photos isn't looked for on every launch.
      const marked = (await book.markedPhotos?.()) ?? new Set<string>();
      const eligible = new Set(links.filter((l) => missed.has(l.cloud) && !marked.has(l.key)).map((l) => l.key));
      if (eligible.size) relinks = await lookAgain(book, photos, { found, eligible }, { signal });
    }
    if ((await photos.may()) !== 'yes') return { skipped: 'not allowed' };
    const changed = await book.recordCheck(
      { found: [...found], missed: [...missed], relinks, launch, record },
      now,
      signal,
    );
    return { checked: clouds.length, missed: missed.size, relinked: relinks.length, recorded: record, changed };
  } catch (e) {
    if (signal?.aborted) return { skipped: 'stopped' };
    return { skipped: 'failed', why: e instanceof Error ? e.message : String(e) };
  }
}
