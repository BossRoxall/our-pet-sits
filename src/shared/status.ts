// Whether each entry has been dealt with: sorted, skipped, or still to do. Kept in the "Status" column of timeline.csv.
import type { OwnedEntry } from './types.ts';

export type Status = 'pending' | 'done' | 'skipped';

/** `Done 2030-02-24` and `Skipped` (in any case) are read; anything else is still to do. */
export function readStatus(cell: string): { status: Status; on: string } {
  const m = /^\s*(done|skipped)(?:\s+(\d{4}-\d\d-\d\d))?\s*$/i.exec(cell);
  return m ? { status: m[1].toLowerCase() as Status, on: m[2] || '' } : { status: 'pending', on: '' };
}

export function statusCell(status: Status, on: string): string {
  if (status === 'pending') return '';
  const word = status === 'done' ? 'Done' : 'Skipped';
  return on ? `${word} ${on}` : word;
}

/** Every sit has one. Time between or at home has one only once it has photos or a story. */
export const hasStatus = (e: OwnedEntry): boolean =>
  !!e.row && (e.type === 'Sit' || e.media.length > 0 || e.story.trim() !== '');

/** The earliest entry that is still to do. */
export function nextPending(entries: OwnedEntry[]): OwnedEntry | null {
  const later = (a: OwnedEntry, b: OwnedEntry) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end);
  let next: OwnedEntry | null = null;
  for (const e of entries) if (hasStatus(e) && e.status === 'pending' && (!next || later(e, next) < 0)) next = e;
  return next;
}

export function statusCount(entries: OwnedEntry[]): Record<Status, number> {
  const count: Record<Status, number> = { pending: 0, done: 0, skipped: 0 };
  for (const e of entries) if (hasStatus(e)) count[e.status]++;
  return count;
}
