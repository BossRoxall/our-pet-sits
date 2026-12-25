// What may leave the house, decided in one place for the web site, the folder and the book.
import { brokenMarks, looksPrivate, publicStory } from './story.ts';
import type { OwnedEntry } from './types.ts';

export interface Outgoing {
  /** Copies, whose stories have no private words left in them. */
  entries: Omit<OwnedEntry, 'status' | 'statusOn'>[];
  /** Kept just for us. */
  ours: OwnedEntry[];
  /** Not over yet, so sharing it would say the house is empty, or when it will be. */
  away: OwnedEntry[];
  /** Folders that no row of the list belongs to. The row says whether an entry is private, so nobody can tell. */
  stray: OwnedEntry[];
  /** Nobody can tell which words are private here. Nothing may be shared until this is empty. */
  broken: { e: OwnedEntry; lines: string[] }[];
}

/** Everything about an entry that would be shared besides its story. */
const around = (e: OwnedEntry) => [
  e.place,
  e.country,
  e.pets,
  ...e.who.flatMap((w) => [w.type, w.name, w.breed || '']),
  ...e.media.flatMap((m) => [m.caption || '', ...(m.tags || [])]),
];

/** `today` is a day such as 2030-02-01. Leave it out to include what isn't over yet. */
export function outgoing(all: OwnedEntry[], { stories = true, today = '' } = {}): Outgoing {
  const out: Outgoing = { entries: [], ours: [], away: [], stray: [], broken: [] };
  for (const e of all) {
    if (e.ours) out.ours.push(e);
    else if (!e.row) out.stray.push(e);
    else if (today && e.end >= today) out.away.push(e);
    else {
      const lines = [...(stories ? brokenMarks(e.story) : []), ...around(e).filter(looksPrivate)];
      if (lines.length) out.broken.push({ e, lines });
      else {
        const { status: _status, statusOn: _statusOn, ...shared } = e;
        out.entries.push({ ...shared, story: stories ? publicStory(e.story) : '' });
      }
    }
  }
  return out;
}

/** Today here, not in Greenwich. */
export const localDay = (d = new Date()) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
