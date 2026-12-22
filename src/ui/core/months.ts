// Choosing months: two lists that work the same in every browser.
import type { Range } from '../../shared/search.ts';
import { h } from './dom.ts';
import { app } from './state.ts';
import { MONTHS } from './words.ts';

const today = () => new Date().toISOString().slice(0, 7);
export const firstMonth = () => app.entries[0]?.start.slice(0, 7) || today();
export const lastMonth = () => app.entries.reduce((a, e) => (e.end > a ? e.end : a), '').slice(0, 7) || today();

function pick(label: string, value: string, changed: (v: string) => void) {
  const month = h(
    'select',
    { 'aria-label': `${label}, month`, onchange: () => send() },
    h('option', { value: '' }, 'Any'),
    MONTHS.map((m, i) => h('option', { value: String(i + 1).padStart(2, '0') }, m)),
  );
  const years: string[] = [];
  for (let y = Number(firstMonth().slice(0, 4)); y <= Number(lastMonth().slice(0, 4)); y++) years.push(String(y));
  const year = h(
    'select',
    { 'aria-label': `${label}, year`, onchange: () => send() },
    h('option', { value: '' }, 'year'),
    years.map((y) => h('option', {}, y)),
  );
  [year.value, month.value] = value ? value.split('-') : ['', ''];
  const send = () => {
    // A year by itself means all of it.
    if (year.value) changed(`${year.value}-${month.value || (label === 'From' ? '01' : '12')}`);
    else if (!month.value) changed('');
  };
  return h('span', { class: 'month' }, h('span', {}, label), month, year);
}
export function monthRange(range: Range, changed: (r: Range) => void) {
  let now = { ...range };
  const set = (part: Partial<Range>) => {
    now = { ...now, ...part };
    // The wrong way round is still a clear request.
    changed(now.from && now.to && now.from > now.to ? { from: now.to, to: now.from } : now);
  };
  return h(
    'div',
    { class: 'months' },
    pick('From', range.from, (from) => set({ from })),
    pick('To', range.to, (to) => set({ to })),
  );
}
