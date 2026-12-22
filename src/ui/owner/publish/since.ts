// "Published 2 days ago, 3 changes since": worked out from this computer alone, a moment after anything changes.
import { howMany } from '../../../shared/changes.ts';
import { h, icon } from '../../core/dom.ts';
import { app } from '../../core/state.ts';
import { plural } from '../../core/words.ts';
import { api } from '../owner.ts';
import { CHOICES, plan } from './plan.ts';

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

const when = h('small', { class: 'since', id: 'published-since' });
let last = '';
let timer = 0;
let turn = 0;
async function count() {
  const mine = ++turn;
  const { at, last: made, choices } = await api.siteInfo();
  let text = '';
  if (at && made) {
    const { changes } = await plan(choices || CHOICES, made.data);
    const n = howMany(changes);
    text = `Published ${ago(made.made)}, ${n ? `${plural(n, 'change')} since` : 'no changes since'}`;
  }
  if (mine !== turn) return;
  last = text;
  show();
}
function show() {
  when.textContent = last;
  when.hidden = !last;
}
/** Counts again soon. Several calls in a row count once. */
export function recount() {
  clearTimeout(timer);
  timer = window.setTimeout(() => count().catch(() => {}), 1200);
}
export function publishButton(open: () => unknown) {
  show();
  return h(
    'button',
    { class: 'btn publish', 'aria-label': 'Publish', 'aria-describedby': 'published-since', onclick: () => open() },
    icon('up'),
    h('span', { class: 'two' }, h('span', {}, 'Publish'), when),
  );
}
document.addEventListener('visibilitychange', () => !document.hidden && app.owner && recount());
