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
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const chosen = (e: Entry) => e.media.filter((m) => m.selected);
export const best = (e: Entry) => {
  const s = chosen(e);
  return s.length ? s : e.media.filter((m) => m.kind === 'photo');
};
/** A few photos spread across the stay, rather than five of the front door. */
export const spread = (list: MediaItem[], n: number) =>
  list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
export const paragraphs = (s: string) =>
  s
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
