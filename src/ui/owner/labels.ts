// The pets and tags of one photo, or of many at once. Pets are picked, never typed; tags are typed,
// and a tag that already exists is offered before a new one is made.
import { cleanTag, tagKey } from '../../shared/details.ts';
import type { Entry, MediaItem, PhotoChange } from '../../shared/types.ts';
import type { Pet } from '../../shared/who.ts';
import { combo } from '../core/combo.ts';
import { h, icon, reason } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { petDetail, pets, tags } from '../core/pets.ts';
import { plural } from '../core/words.ts';
import { changePhotos } from './change.ts';
import { tagsDialog } from './tags-dialog.ts';

export function labels(
  entry: () => Entry,
  list: () => MediaItem[],
  changed: (list: MediaItem[]) => void,
  everywhere = false,
) {
  const said = h('p', { class: 'hint', role: 'status' });
  const petRow = h('div', { class: 'about-line', role: 'group', 'aria-label': 'Pets in it' });
  const tagRow = h('div', { class: 'about-line', role: 'group', 'aria-label': 'Tags' });
  const box = h('div', { class: 'labels' }, petRow, tagRow, said);

  async function apply(change: PhotoChange, words: string, back: string) {
    const on = list();
    if (!on.length) return;
    try {
      if (!(await changePhotos(entry(), on, change))) return;
      changed(on);
      draw();
      said.textContent = words;
      box.querySelector<HTMLElement>(`[data-back="${CSS.escape(back)}"]`)?.focus();
    } catch (err) {
      said.textContent = reason(err);
    }
  }
  const have = (key: 'pets' | 'tags' | 'cardFor', is: (v: string) => boolean) =>
    list().filter((m) => m[key]?.some(is)).length;
  const some = (n: number) => (n < list().length ? `${n} of ${list().length}` : '');

  function petButton(p: Pet) {
    const n = have('pets', (id) => id === p.id);
    const all = n > 0 && n === list().length;
    return h(
      'button',
      {
        type: 'button',
        class: 'chip toggle',
        'aria-pressed': all ? 'true' : n ? 'mixed' : 'false',
        'data-back': p.id,
        'data-tip': petDetail(p),
        onclick: () =>
          apply(
            all ? { removePets: [p.id] } : { addPets: [p.id] },
            all ? `${p.title} taken off` : `${p.title} added`,
            p.id,
          ),
      },
      p.title,
      n > 0 && some(n) && h('small', {}, some(n)),
    );
  }
  const add = async (text: string) => {
    const name = tags().find((t) => tagKey(t.name) === tagKey(text))?.name || cleanTag(text);
    if (name) await apply({ addTags: [name] }, `“${name}” added`, 'add-tag');
  };
  function draw() {
    const every = pets();
    const here = new Set((entry()?.who || []).map((w) => w.id));
    const also = new Set(list().flatMap((m) => m.pets || []));
    const shown = every.filter((p) => here.has(p.id) || also.has(p.id));
    // Those of this sit come first, in the order the list has them.
    shown.sort((a, b) => Number(here.has(b.id)) - Number(here.has(a.id)));
    const others = every.filter((p) => !shown.includes(p)).sort((a, b) => a.title.localeCompare(b.title));
    const one = list().length === 1 ? list()[0] : null;
    petRow.replaceChildren(
      h('span', { class: 'about-name' }, 'Pets'),
      ...shown.map(petButton),
      others.length
        ? combo({
            label: 'Another pet',
            value: '',
            placeholder: shown.length ? 'Another pet' : 'Choose a pet',
            class: 'add',
            none: 'No pet of that name. Pets are added with Edit, on their sit.',
            options: others.map((p) => ({ value: p.id, text: p.title, detail: petDetail(p) })),
            changed: (id) => {
              const p = others.find((x) => x.id === id);
              if (p) apply({ addPets: [id] }, `${p.title} added`, id);
            },
          }).box
        : '',
      ...(one?.kind === 'photo' ? shown.filter((p) => one.pets?.includes(p.id)) : []).map((p) =>
        one!.cardFor?.includes(p.id)
          ? h('span', { class: 'hint' }, `This is ${p.title}’s picture`)
          : h(
              'button',
              {
                type: 'button',
                class: 'btn small',
                onclick: () =>
                  apply({ addCard: [p.id] }, `This photo now stands for ${p.title} on the Pets page`, p.id),
              },
              `Use as ${p.title}’s picture`,
            ),
      ),
    );

    const known = tags();
    const on = known.filter((t) => have('tags', (x) => tagKey(x) === tagKey(t.name)));
    const adder = combo({
      label: 'Add a tag',
      value: '',
      free: true,
      placeholder: 'Add a tag',
      class: 'add',
      none: 'A new tag. Press Enter to add it.',
      options: known
        .filter((t) => have('tags', (x) => tagKey(x) === tagKey(t.name)) < list().length)
        .map((t) => ({ value: t.name, text: t.name, detail: plural(t.count, 'photo') })),
      changed: (_v, o) => o && add(o.value),
      enter: add,
    });
    adder.input.dataset.back = 'add-tag';
    adder.input.maxLength = 60;
    tagRow.replaceChildren(
      h('span', { class: 'about-name' }, 'Tags'),
      ...on.map((t) => {
        const n = have('tags', (x) => tagKey(x) === tagKey(t.name));
        return h(
          'button',
          {
            type: 'button',
            class: 'chip',
            'aria-label': `${t.name} ${some(n)}, take this tag off`.replace(' ,', ','),
            onclick: () => apply({ removeTags: [t.name] }, `“${t.name}” taken off`, 'add-tag'),
          },
          t.name,
          some(n) && ' ', // keeps the words apart, as in the name that is read out
          some(n) && h('small', {}, some(n)),
          icon('close'),
        );
      }),
      adder.box,
      h('button', { type: 'button', class: 'btn small', onclick: () => add(adder.input.value) }, 'Add'),
      everywhere && known.length
        ? h('button', { type: 'button', class: 'btn small', onclick: () => tagsDialog() }, 'Change tags everywhere')
        : '',
    );
    for (const b of box.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'))
      b.disabled = !list().length;
  }
  draw();
  return {
    box,
    draw() {
      said.textContent = '';
      draw();
    },
    /** A word typed but not added would be lost. Answers false to stay. */
    async mayLeave() {
      const tag = cleanTag(tagRow.querySelector('input')?.value || '');
      if (!tag || !list().length) return true;
      const pick = await ask(
        `Add the tag “${tag}” first?`,
        ['It was typed but not added.'],
        [
          { text: 'Don’t add it', value: 'no' },
          { text: 'Add it', value: 'yes', main: true },
        ],
      );
      if (pick === 'yes') await add(tag);
      else if (pick === 'no') draw();
      return !!pick && !tagRow.querySelector('input')?.value;
    },
  };
}
