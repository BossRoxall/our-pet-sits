// The one place where a tag is renamed, joined to another or removed.
import { cleanTag, tagKey } from '../../shared/details.ts';
import { h, reason } from '../core/dom.ts';
import { ask, dialog } from '../core/overlay.ts';
import { type Tag, tags } from '../core/pets.ts';
import { app } from '../core/state.ts';
import { plural } from '../core/words.ts';
import { api, reload } from './owner.ts';

export async function tagsDialog() {
  // The page is drawn again afterwards, which closes a photo that is open.
  if (!(await app.mayLeave())) return;
  const said = h('p', { class: 'hint', role: 'status' });
  const list = h('ul', { class: 'tag-list' });
  let editing: string | null = null;
  const d = dialog('Tags', [], { class: 'wide' });

  async function change(t: Tag, to: string | null, words: string) {
    try {
      await api.changeTag(t.name, to);
      editing = null;
      await reload();
      said.textContent = words;
      draw();
    } catch (err) {
      said.textContent = reason(err);
    }
  }
  function row(t: Tag) {
    const count = h('span', { class: 'hint' }, plural(t.count, 'photo'));
    if (editing !== t.name) {
      const rename = h(
        'button',
        {
          class: 'btn small',
          'aria-label': `Rename ${t.name}`,
          onclick: () => {
            editing = t.name;
            draw();
            list.querySelector('input')?.select();
          },
        },
        'Rename',
      );
      const remove = h(
        'button',
        {
          class: 'btn small',
          'aria-label': `Remove ${t.name}`,
          onclick: async () => {
            if (
              (await ask(
                `Remove “${t.name}” from ${plural(t.count, 'photo')}?`,
                ['The photos stay. Only the tag goes.'],
                [
                  { text: 'Cancel', value: '' },
                  { text: 'Remove the tag', value: 'yes', main: true, danger: true },
                ],
              )) === 'yes'
            )
              change(t, null, `“${t.name}” is gone.`);
          },
        },
        'Remove',
      );
      return h('li', {}, h('strong', {}, t.name), count, rename, remove);
    }
    const save = h('button', { class: 'btn small main' }, 'Rename');
    const input = h('input', {
      type: 'text',
      value: t.name,
      maxlength: '60',
      'aria-label': `New name for ${t.name}`,
      oninput: () => look(),
      onkeydown: (k: KeyboardEvent) => {
        if (k.key === 'Enter' && !k.isComposing) save.click();
        else if (k.key === 'Escape') {
          editing = null;
          draw();
        } else return;
        k.preventDefault();
        k.stopPropagation();
      },
    });
    const other = () => tags().find((x) => tagKey(x.name) === tagKey(input.value) && x.name !== t.name);
    const look = () => {
      const o = other();
      save.textContent = o ? `Join with “${o.name}”` : 'Rename';
      count.textContent = o ? `${o.name} is on ${plural(o.count, 'photo')} already` : plural(t.count, 'photo');
      save.disabled = !cleanTag(input.value) || cleanTag(input.value) === t.name;
    };
    save.addEventListener('click', () => {
      if (save.disabled) return;
      const o = other();
      change(
        t,
        input.value,
        o ? `“${t.name}” is part of “${o.name}” now.` : `“${t.name}” is called “${cleanTag(input.value)}” now.`,
      );
    });
    look();
    return h(
      'li',
      {},
      input,
      count,
      save,
      h(
        'button',
        {
          class: 'btn small',
          onclick: () => {
            editing = null;
            draw();
          },
        },
        'Cancel',
      ),
    );
  }
  function draw() {
    const all = tags();
    list.replaceChildren(...all.map(row));
    d.fill(
      'Tags',
      h(
        'p',
        {},
        all.length
          ? 'A change here is made on every photo with that tag. Give one the name of another to join the two.'
          : 'No photo has a tag yet. Open a photo and press Tags and pets to add the first one.',
      ),
      list,
      said,
    );
  }
  draw();
  list.querySelector('button')?.focus();
}
