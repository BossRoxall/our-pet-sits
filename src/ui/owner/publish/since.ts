// "Published 2 days ago, 3 changes since": worked out from this computer alone, a moment after anything changes.
import { howMany } from '../../../shared/changes.ts';
import { h, icon } from '../../core/dom.ts';
import { app } from '../../core/state.ts';
import { ago, plural } from '../../core/words.ts';
import { api } from '../owner.ts';
import { CHOICES, plan } from './plan.ts';

const when = h('small', { class: 'since' });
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
    { class: 'btn publish', onclick: () => open() },
    icon('up'),
    h('span', { class: 'two' }, h('span', {}, 'Publish'), when),
  );
}
document.addEventListener('visibilitychange', () => !document.hidden && app.owner && recount());
