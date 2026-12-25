// A new version of the app: a notice when it is ready, and a window for someone who asks.
import type { UpdateState } from '../../shared/updates.ts';
import { h, problem, typing } from '../core/dom.ts';
import { buttons, type Dialog, dialog } from '../core/overlay.ts';
import { app } from '../core/state.ts';
import { api } from './owner.ts';

let state: UpdateState = { is: 'idle' };
let later = false; // asked to wait. It goes in place by itself when the app is next closed
let notice: HTMLElement | null = null;
let open: { d: Dialog; draw(): void } | null = null;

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
    const says = {
      off: 'This copy of the app doesn’t update itself.',
      idle: 'Looking for a new version…',
      checking: 'Looking for a new version…',
      latest: 'You have the newest version.',
      getting: `Version ${version} is on its way. You can close this and carry on. The app will say when it is ready.`,
      ready: `Version ${version} is ready. The app closes, and opens again by itself in about half a minute.`,
      failed:
        'It wasn’t possible to look for a new version just now. Check the internet connection, or try again later.',
    }[is];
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

export function startUpdates() {
  const take = (s: UpdateState) => {
    state = s;
    open?.draw();
    look();
  };
  api.onUpdate(take);
  api.onUpdateAsked(updateDialog);
  api.updateState().then(take);
  setInterval(look, 2000);
  // Gone at once when something else begins, and back once that is over.
  document.addEventListener('focusin', () => notice && look());
}
