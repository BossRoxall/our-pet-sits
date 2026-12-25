// Whether a sit has been dealt with: the bar on its page, the mark on the Timeline and Go to the next pending sit.
import { hasStatus, nextPending, type Status, statusCount } from '../../shared/status.ts';
import type { Entry, OwnedEntry } from '../../shared/types.ts';
import { choice, h, icon, problem } from '../core/dom.ts';
import { app, go } from '../core/state.ts';
import { longDay } from '../core/words.ts';
import { api, own, remember } from './owner.ts';

/** The day on this computer, as 2030-02-24. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const owned = () => app.entries as OwnedEntry[];
const goTo = (e: OwnedEntry, part: Parameters<typeof go>[0]) => go({ page: 'story', id: e.id, ...part });

export function statusBar(entry: Entry): Node | '' {
  const e = own(entry);
  if (!hasStatus(e)) return '';
  const box = h('div', { class: 'status-bar', role: 'group', 'aria-label': 'Where this sit is up to' });
  const draw = (busy = false) => {
    const press = (text: string, status: Status, main = false) =>
      h(
        'button',
        { type: 'button', class: `btn${main ? ' main' : ''}`, disabled: busy, onclick: () => set(status) },
        text,
      );
    const next = nextPending(owned());
    box.replaceChildren(
      ...(e.status === 'pending'
        ? [press('Mark as done', 'done', true), press('Skip for now', 'skipped')]
        : [
            h('span', { class: 'status-says', role: 'status' }, e.status === 'done' ? doneText(e) : 'Skipped for now'),
            press('Set back to pending', 'pending'),
            next
              ? h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn main next-pending',
                    disabled: busy,
                    onclick: () => goTo(next, { from: app.view.from }),
                  },
                  'Go to the next pending sit',
                )
              : '',
          ]),
    );
  };
  async function set(status: Status) {
    draw(true);
    try {
      const on = today();
      e.row = await api.setStatus({ folder: e.folder, row: e.row }, status, on);
      e.status = status;
      e.statusOn = status === 'pending' ? '' : on;
      remember();
    } catch (err) {
      problem(err);
    }
    draw();
    // Not on Set back to pending, where a second Enter would undo it.
    (box.querySelector<HTMLElement>('.next-pending') || box.querySelector('button'))?.focus();
  }
  draw();
  return box;
}
const doneText = (e: OwnedEntry) => (e.statusOn ? `Done on ${longDay(e.statusOn)}` : 'Done');

export function statusMark(entry: Entry): Node | '' {
  const e = own(entry);
  if (!hasStatus(e)) return '';
  if (e.status === 'done') return h('span', { class: 'sit-status' }, icon('check'), 'Done');
  return h(
    'span',
    { class: `sit-status${e.status === 'skipped' ? ' skipped' : ''}` },
    e.status === 'skipped' ? 'Skipped' : 'To do',
  );
}

export function nextPendingButton(): Node | '' {
  const count = statusCount(owned());
  const total = count.pending + count.done + count.skipped;
  if (!total) return '';
  const next = nextPending(owned());
  if (!next) return h('p', { class: 'status-next' }, 'Every sit is done or skipped.');
  return h(
    'div',
    { class: 'status-next' },
    h('span', {}, `${count.pending} of ${total} still to do`),
    h(
      'button',
      { type: 'button', class: 'btn main', onclick: () => goTo(next, { from: 'timeline' }) },
      'Go to the next pending sit',
    ),
  );
}

/** Which sits the Timeline shows. Kept across pages, as the other filters are. */
let showing: 'all' | Status = 'all';
const says: Record<Status, string> = { pending: 'still to do', done: 'marked done', skipped: 'skipped for now' };

export const statusFilter = {
  picker(changed: () => void): Node {
    const count = statusCount(owned());
    const word = (text: string, n: number) => `${text} (${n})`;
    return h(
      'div',
      { class: 'status-filter' },
      h('span', { 'aria-hidden': 'true' }, 'Status'),
      choice<'all' | Status>(
        'Status',
        [
          ['all', 'All'],
          ['pending', word('Pending', count.pending)],
          ['done', word('Done', count.done)],
          ['skipped', word('Skipped', count.skipped)],
        ],
        showing,
        (v) => {
          showing = v;
          changed();
        },
      ),
    );
  },
  keeps: (e: Entry): boolean => showing === 'all' || (hasStatus(own(e)) && own(e).status === showing),
  on: (): boolean => showing !== 'all',
  /** Reads after the word "Entries". */
  says: (): string => (showing === 'all' ? '' : says[showing]),
  chip: (): string => (showing === 'all' ? '' : `Status: ${showing[0].toUpperCase()}${showing.slice(1)}`),
  clear: () => {
    showing = 'all';
  },
};
