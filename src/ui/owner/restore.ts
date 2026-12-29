// Putting the app's data back from a safety copy: the list to choose from, how far it has come, and what the
// first launch afterwards says about it.
import type { CopyListed, RestoreResult } from '../../shared/types.ts';
import { h, problem } from '../core/dom.ts';
import { buttons, dialog } from '../core/overlay.ts';
import { count, longDayAt, plural } from '../core/words.ts';
import { api } from './owner.ts';

const TITLE = 'Restore to a previous version';
const COULD_NOT = 'The app couldn’t restore that safety copy, so nothing has changed.';
const STEPS = {
  fetching: 'Fetching the copy from iCloud Drive...',
  copying: 'Putting the copy together...',
  checking: 'Checking it...',
};

let moving: ((p: { step: keyof typeof STEPS; done: number; of: number }) => void) | null = null;
let listening = false;
const listen = () => {
  if (listening) return;
  listening = true;
  api.onRestoreProgress((p) => moving?.(p));
};

/** The same copy twice, once here and once in iCloud Drive: iCloud Drive's name is this one's and the store's. */
const sameCopy = (a: CopyListed, b: CopyListed) => a.made === b.made && b.name.startsWith(`${a.name} `);

export function restoreDialog() {
  listen();
  let busy = false;
  // Shown at once: the copies in iCloud Drive can take a while to look at.
  const d = dialog(
    TITLE,
    [
      h('p', { role: 'status' }, 'Looking for safety copies...'),
      buttons(h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel')),
    ],
    { mayClose: () => !busy },
  );
  api
    .listCopies()
    .then(({ copies, unread }) => {
      if (!d.box.open) return;
      const here = copies.filter((c) => c.where === 'here');
      draw(
        copies.filter((c) => c.where === 'here' || !here.some((l) => sameCopy(l, c))),
        unread,
      );
    })
    .catch((e) => {
      d.close();
      problem(e);
    });

  function draw(copies: CopyListed[], unread: number) {
    let chosen: CopyListed | null = null;
    const status = h('p', { role: 'status' });
    const sure = h('p', { hidden: true });
    const go = h(
      'button',
      { type: 'button', class: 'btn main', disabled: true, onclick: () => run() },
      'Restore',
    ) as HTMLButtonElement;
    const cancel = h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel');
    const rows = copies.map((c) => {
      const radio = h('input', {
        type: 'radio',
        name: 'copy',
        onchange: () => {
          chosen = c;
          sure.textContent = `Everything goes back to how it was on ${longDayAt(c.made)}. The changes since then are put aside in a safety copy, so you can get them back by restoring that copy. The app checks the copy, then restarts to put it in place.`;
          sure.hidden = false;
          go.disabled = false;
        },
      }) as HTMLInputElement;
      return h(
        'label',
        { class: 'copy' },
        radio,
        h(
          'span',
          {},
          h(
            'span',
            {},
            longDayAt(c.made),
            ' ',
            h('span', { class: 'copy-kind' }, c.why === 'daily' ? 'Daily' : 'Before a restore'),
          ),
          c.why === 'before restore' && h('span', { class: 'hint' }, 'What you had just before a restore'),
          h('span', { class: 'hint' }, `${plural(c.sits, 'sit')}, ${plural(c.photos, 'photo')}`),
          h('span', { class: 'hint' }, c.where === 'here' ? 'On this Mac' : 'In iCloud Drive'),
        ),
      );
    });
    const list = h('div', { class: 'copies', role: 'radiogroup', 'aria-label': 'Safety copies' }, rows);
    const lock = (on: boolean) => {
      for (const el of d.box.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, .actions button'))
        el.disabled = on || (el === go && !chosen);
    };
    async function run() {
      if (!chosen) return;
      const c = chosen;
      busy = true;
      lock(true);
      moving = (p) => {
        status.textContent = `${STEPS[p.step]} ${count(p.done)} of ${count(p.of)}`;
      };
      let answer: RestoreResult;
      try {
        answer = await api.restoreCopy(c.name, c.where);
      } catch {
        answer = { ok: false, why: COULD_NOT };
      }
      moving = null;
      if (answer.ok) {
        status.textContent = 'Restarting...';
        return;
      }
      busy = false;
      const close = h('button', { type: 'button', class: 'btn main', onclick: () => d.close() }, 'Close');
      d.fill(TITLE, h('p', { role: 'alert' }, answer.why), buttons(close));
      close.focus();
    }
    d.fill(
      TITLE,
      !copies.length && 'There are no safety copies yet. The first is made a few minutes after the app opens.',
      unread > 0 && 'Some copies in iCloud Drive aren’t on this Mac yet, so they aren’t listed.',
      copies.length > 0 && list,
      sure,
      status,
      buttons(cancel, go),
    );
    (list.querySelector('input') ?? cancel).focus();
  }
}

/** Once, after a restart that was a restore: whether it worked. */
export async function sayRestored() {
  const r = await api.restored();
  if (!r) return;
  const ok = h('button', { type: 'button', class: 'btn main' }, 'OK') as HTMLButtonElement;
  const d = dialog(TITLE, [
    r.ok
      ? `Your sits are back to how they were on ${longDayAt(r.made)}. What you had before is in a safety copy made just now.`
      : r.why,
    buttons(ok),
  ]);
  ok.addEventListener('click', () => d.close());
  ok.focus();
}
