// Choosing months: two lists that work the same in every browser.
import type { Range } from '../../shared/search.ts';
import { combo } from './combo.ts';
import { h } from './dom.ts';
import { app } from './state.ts';
import { MONTHS } from './words.ts';

const today = () => new Date().toISOString().slice(0, 7);
export const firstMonth = () => app.entries[0]?.start.slice(0, 7) || today();
export const lastMonth = () => app.entries.reduce((a, e) => (e.end > a ? e.end : a), '').slice(0, 7) || today();

function pick(label: string, value: string, changed: (v: string) => void) {
  let [year, month] = value ? value.split('-') : ['', ''];
  const send = () => {
    // A year by itself means all of it.
    if (year) changed(`${year}-${month || (label === 'From' ? '01' : '12')}`);
    else if (!month) changed('');
  };
  const years: string[] = [];
  for (let y = Number(firstMonth().slice(0, 4)); y <= Number(lastMonth().slice(0, 4)); y++) years.push(String(y));
  const months = combo({
    label: `${label}, month`,
    class: 'pick-month',
    value: month,
    placeholder: 'Any month',
    options: [
      { value: '', text: 'Any month' },
      ...MONTHS.map((text, i) => ({ value: String(i + 1).padStart(2, '0'), text })),
    ],
    changed: (v) => {
      month = v;
      send();
    },
  });
  const yearBox = combo({
    label: `${label}, year`,
    class: 'pick-year',
    value: year,
    placeholder: 'Any year',
    options: [{ value: '', text: 'Any year' }, ...years.map((y) => ({ value: y, text: y }))],
    changed: (v) => {
      year = v;
      send();
    },
  });
  return h('div', { class: 'month' }, h('span', {}, label), months.box, yearBox.box);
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
