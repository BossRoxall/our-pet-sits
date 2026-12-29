import type { Range } from '../../shared/search.ts';
import type { Entry, MediaItem } from '../../shared/types.ts';

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const ymd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
};
export const longDay = (s: string) => {
  const { y, m, d } = ymd(s);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
const two = (n: number) => String(n).padStart(2, '0');
/** The day of an ISO time, in this Mac's time, as longDay says it. */
export function longDayOf(iso: string) {
  const d = new Date(iso);
  return longDay(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`);
}
/** "<day> at <h:mm>" in this Mac's time, the hour as on a 24-hour clock. */
export function longDayAt(iso: string) {
  const d = new Date(iso);
  return `${longDayOf(iso)} at ${d.getHours()}:${two(d.getMinutes())}`;
}
export const longMonth = (s: string) => `${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
export function dates(e: Pick<Entry, 'start' | 'end'>) {
  const a = ymd(e.start);
  const b = ymd(e.end);
  if (e.start === e.end) return longDay(e.start);
  if (a.y !== b.y) return `${longDay(e.start)} to ${longDay(e.end)}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} to ${longDay(e.end)}`;
  return `${a.d} to ${longDay(e.end)}`;
}
export function rangeText({ from, to }: Range) {
  if (from && to) return from === to ? longMonth(from) : `${longMonth(from)} to ${longMonth(to)}`;
  return from ? `From ${longMonth(from)}` : to ? `Up to ${longMonth(to)}` : '';
}
export const kindText = (e: Entry) => (e.type === 'Sit' ? e.country : e.type === 'Home' ? 'At home' : 'Between sits');
/** A count as it is written: 27,725. */
export const count = (n: number) => n.toLocaleString('en-GB');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
/**
 * How long is left, going by how fast it has gone so far: nothing in the first 5 seconds, when that says little, nor
 * before anything is done or once all of it is.
 */
export function timeLeft(ms: number, done: number, of: number): string | null {
  if (ms < 5000 || done <= 0 || done >= of) return null;
  const left = (ms * (of - done)) / done;
  if (left < 60_000) return 'less than a minute left';
  return `about ${plural(Math.round(left / 60_000), 'minute')} left`;
}
/**
 * The time left for steps of a long job, each measured from when it was first heard of: a new step, or a count that
 * goes back (the same step begun again), starts the measure again.
 */
export function pacer() {
  let from = { step: '', at: 0, done: 0 };
  return (p: { step: string; done: number; of: number }, now = Date.now()) => {
    if (from.step !== p.step || p.done < from.done) from = { step: p.step, at: now, done: p.done };
    return timeLeft(now - from.at, p.done - from.done, p.of - from.done);
  };
}
export const chosen = (e: Entry) => e.media.filter((m) => m.selected);
export const best = (e: Entry) => {
  const s = chosen(e);
  return s.length ? s : e.media.filter((m) => m.kind === 'photo');
};
/** A few photos spread across the stay, rather than five of the front door. */
export const spread = (list: MediaItem[], n: number) =>
  list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);

const DAY = 86_400_000;
export function ago(made: string, now = new Date()): string {
  const d = new Date(made);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `on ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

/** How long ago an update check finished: in minutes and hours for the last day, then as `ago` says it. */
export function checkedAgo(iso: string, now = new Date()): string {
  const minutes = (now.getTime() - new Date(iso).getTime()) / 60_000;
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${plural(Math.floor(minutes), 'minute')} ago`;
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
  return ago(iso, now);
}
