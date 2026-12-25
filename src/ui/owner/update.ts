// A new version of the app: a notice when it is ready, and a window for someone who asks.
import type { UpdateState } from '../../shared/updates.ts';
import { h, problem, typing } from '../core/dom.ts';
import { buttons, type Dialog, dialog } from '../core/overlay.ts';
import { app } from '../core/state.ts';
import { checkedAgo } from '../core/words.ts';
import { api } from './owner.ts';

let state: UpdateState = { is: 'idle' };
let later = false; // asked to wait. It goes in place by itself when the app is next closed
let notice: HTMLElement | null = null;
let open: { d: Dialog; draw(): void } | null = null;
let line: { draw(): void } | null = null; // the newest one in Settings. An older one is off the page and draws harmlessly

/** What each state is, in the same words in the Updates window and in Settings. Each adds its own after. */
const SAYS: Record<UpdateState['is'], (version?: string) => string> = {
  off: () => 'This copy doesn’t update itself.',
  idle: () => 'Not checked yet.',
  checking: () => 'Looking for a new version...',
  latest: () => 'You have the newest version.',
  getting: (v) => `Version ${v} is on its way.`,
  ready: (v) => `Version ${v} is ready.`,
  failed: () => 'It wasn’t possible to look for a new version.',
};

async function restart(e: Event) {
  const button = e.currentTarget as HTMLButtonElement;
  if (!(await app.mayLeave())) return;
  button.disabled = true;
  button.textContent = 'Restarting…';
  api.updateNow().catch(problem);
}
const now = () => h('button', { type: 'button', class: 'btn main', onclick: restart }, 'Restart and update');

/** Nobody is in the middle of anything that a notice would get in the way of. */
const quiet = () =>
  !document.hidden &&
  app.view.page !== 'form' &&
  !app.unsaved() &&
  !document.querySelector('dialog[open], .panel, .note, .player.going, .marking, .removing') &&
  !(document.activeElement && typing({ target: document.activeElement } as unknown as Event));

function look() {
  const show = state.is === 'ready' && !later && quiet();
  if (!show) {
    notice?.remove();
    notice = null;
    return;
  }
  if (notice) return;
  const words = h('p', { role: 'status' });
  notice = h(
    'section',
    { class: 'update-notice', 'aria-label': 'New version' },
    words,
    h(
      'button',
      {
        type: 'button',
        class: 'btn',
        onclick: () => {
          later = true;
          look();
        },
      },
      'Later',
    ),
    now(),
  );
  document.body.append(notice);
  // A screen reader says only what is put into a place that is already there.
  words.append(h('strong', {}, 'A new version of Our Pet Sits is ready.'), ' It takes about half a minute.');
}

export function updateDialog() {
  if (open || document.querySelector('dialog[open]:not(.settings)')) return;
  const d = dialog('Updates', [], {
    closed: () => {
      open = null;
    },
  });
  const draw = () => {
    const { is, version } = state;
    const more = {
      getting: ' You can close this and carry on. The app will say when it is ready.',
      ready: ' The app closes, and opens again by itself in about half a minute.',
      failed: ' Check the internet connection, or try again later.',
    }[is as 'getting'];
    // Opening this window starts a check, so one that hasn't begun yet is about to.
    const says = SAYS[is === 'idle' ? 'checking' : is](version) + (more || '');
    const close = (text: string, main = false) =>
      h('button', { type: 'button', class: `btn${main ? ' main' : ''}`, onclick: () => d.close() }, text);
    d.fill(
      'Updates',
      h('p', {}, `This is version ${APP_VERSION}.`),
      h('p', { role: 'status' }, says),
      is === 'ready'
        ? buttons(close('Later'), now())
        : is === 'failed'
          ? buttons(
              close('Close'),
              h('button', { type: 'button', class: 'btn main', onclick: () => api.updateCheck() }, 'Try again'),
            )
          : buttons(close('Close', true)),
    );
    d.box.querySelector<HTMLElement>('.btn.main')?.focus();
  };
  open = { d, draw };
  draw();
  api.updateCheck().catch(problem);
}

/** Whether the app is up to date, in Settings. Opening Settings doesn't start a check. */
export function updatesSettings(): Node {
  // A screen reader says only what is put into a place that is already there.
  const says = h('p', { class: 'update-says', role: 'status' });
  const row = h('div', { class: 'row-tools' });
  const hint = h('p', { class: 'hint' });
  const check = () =>
    h('button', { type: 'button', class: 'btn small', onclick: () => api.updateCheck().catch(problem) }, 'Check now');
  const draw = () => {
    const { is, version, checked } = state;
    const last = checked ? checkedAgo(checked) : 'a while ago';
    const more = { latest: ` Checked ${last}.`, failed: ` Last tried ${last}.` }[is as 'latest'];
    const button = { idle: check, latest: check, failed: check, ready: now }[is as 'idle'];
    says.textContent = `This is version ${APP_VERSION}. ${SAYS[is](version)}${more || ''}`;
    // A button that goes away mustn't take the keyboard with it.
    const had = box.contains(document.activeElement) && document.activeElement !== box;
    const b = button?.();
    row.replaceChildren(...(b ? [b] : []));
    if (had) (b || box).focus();
    hint.textContent =
      is === 'off'
        ? 'This copy is updated by hand.'
        : 'The app also looks by itself every six hours, and tells you when there’s a new version.';
  };
  // Named, so moving the keyboard here says what this is rather than reading out the old words.
  const box = h(
    'div',
    { class: 'setting update-setting', tabindex: '-1', role: 'group', 'aria-label': 'New versions' },
    h('h4', {}, 'New versions'),
    says,
    row,
    hint,
  );
  line = { draw };
  draw();
  return box;
}

export function startUpdates() {
  const take = (s: UpdateState) => {
    state = s;
    open?.draw();
    line?.draw();
    look();
  };
  api.onUpdate(take);
  api.onUpdateAsked(updateDialog);
  api.updateState().then(take);
  setInterval(look, 2000);
  // Gone at once when something else begins, and back once that is over.
  document.addEventListener('focusin', () => notice && look());
}
