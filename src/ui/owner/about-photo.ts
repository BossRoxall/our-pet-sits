// Under a photo that fills the window: what to say about it.

import { cleanCaption } from '../../shared/details.ts';
import type { Entry, MediaItem } from '../../shared/types.ts';
import { h, reason } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { type About, app } from '../core/state.ts';
import { changePhotos } from './change.ts';
import { labels } from './labels.ts';
import { api } from './owner.ts';

let open = false; // whether tags and pets are showing; stays for the next photo

export function aboutPhoto(next: () => boolean, changed: (m: MediaItem) => void): About {
  let e: Entry;
  let m: MediaItem;
  const caption = h('input', {
    type: 'text',
    id: 'caption',
    maxlength: '500',
    autocomplete: 'off',
    placeholder: 'Say what is happening here',
    oninput: () => draw(),
    onkeydown: (k: KeyboardEvent) => {
      if (k.isComposing) return;
      if (k.key === 'Enter') save(true);
      else if (k.key === 'Escape' && dirty()) {
        caption.value = m.caption || '';
        draw();
      } else return;
      k.preventDefault();
      k.stopPropagation();
    },
  });
  const button = h('button', { type: 'button', class: 'btn main', onclick: () => save(false) }, 'Save');
  const extra = labels(
    () => e,
    () => (m ? [m] : []),
    () => {
      count();
      changed(m);
    },
  );
  const more = h('button', {
    type: 'button',
    class: 'btn',
    onclick: () => {
      open = !open;
      count();
      if (open) extra.box.querySelector('button')?.focus();
    },
  });
  /** Says how many there are, so they are not forgotten while they are folded away. */
  function count() {
    const n = (m?.tags?.length || 0) + (m?.pets?.length || 0);
    more.textContent = `Tags and pets${n ? ` (${n})` : ''}`;
    more.setAttribute('aria-expanded', String(open));
    extra.box.hidden = !open;
  }
  const usual = 'Enter saves and goes to the next photo';
  const said = h('span', { class: 'hint', role: 'status' }, usual);
  const box = h(
    'div',
    { class: 'about' },
    h('div', { class: 'about-line' }, h('label', { for: 'caption' }, 'Caption'), caption, button, said, more),
    extra.box,
  );
  const dirty = () => !!m && cleanCaption(caption.value) !== (m.caption || '');
  function draw() {
    said.textContent = usual;
    button.disabled = !dirty();
    api.setUnsaved(dirty() || app.unsaved());
  }
  let busy = false;
  async function save(on: boolean) {
    if (busy) return;
    busy = true;
    try {
      const was = dirty();
      if (was && !(await changePhotos(e, [m], { caption: caption.value, captionWas: m.caption || '' }))) return;
      caption.value = m.caption || '';
      draw();
      if (was) changed(m);
      const another = on && next();
      if (another) caption.select();
      if (was) said.textContent = another ? 'Saved. This is the next one' : 'Saved';
    } catch (err) {
      said.textContent = reason(err);
    } finally {
      busy = false;
    }
  }
  return {
    box,
    show(entry, item) {
      e = entry;
      m = item;
      extra.draw();
      count();
      caption.value = m.caption || '';
      draw();
    },
    async mayLeave() {
      if (!(await extra.mayLeave())) return false;
      if (!dirty()) return true;
      const pick = await ask(
        'Save this caption first?',
        [cleanCaption(caption.value) || 'The caption is empty now.'],
        [
          { text: 'Don’t save', value: 'no' },
          { text: 'Save', value: 'yes', main: true },
        ],
      );
      if (pick === 'yes') await save(false);
      else if (pick === 'no') {
        caption.value = m.caption || '';
        draw();
      }
      return !dirty();
    },
  };
}
