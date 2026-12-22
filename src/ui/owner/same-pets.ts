// Whether two pets are the same one. The app only ever asks; it never decides.
import type { Entry } from '../../shared/types.ts';
import { lookAlikes, type Pet } from '../../shared/who.ts';
import { combo } from '../core/combo.ts';
import { h, note, problem } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { petDetail } from '../core/pets.ts';
import { app, type Shot } from '../core/state.ts';
import { longMonth } from '../core/words.ts';
import { changePhotos } from './change.ts';
import { api, reload } from './owner.ts';

const later = new Set<string>(); // asked and put off, until the app is opened again
const spoken = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

async function answer(ids: string[], same: boolean, words: string) {
  try {
    await api.samePets(ids, same);
    await reload();
    note(words);
  } catch (err) {
    problem(err);
  }
}

/** One question at a time, about pets with one name in one place. */
export function sameQuestion(all: Pet[]) {
  const groups = lookAlikes(all, app.pets).filter((g) => !later.has(g[0].id));
  if (!groups.length) return '';
  const [g] = groups;
  const { name, type } = g[0];
  const place = g[0].stays[0].place.split(',')[0];
  const when = spoken(g.flatMap((p) => p.stays.map((e) => longMonth(e.start))));
  const ids = g.map((p) => p.id);
  return h(
    'section',
    { class: 'question', 'aria-label': 'Are these the same pet?' },
    h('h2', {}, `Is it the same ${name} each time?`),
    h('p', {}, `A ${type.toLowerCase()} called ${name} was in ${place} in ${when}.`),
    h(
      'div',
      { class: 'row-tools' },
      groups.length > 1 && h('span', { class: 'hint' }, `1 of ${groups.length} to answer`),
      h(
        'button',
        {
          class: 'btn',
          onclick: () => {
            later.add(g[0].id);
            app.render();
          },
        },
        'Ask me later',
      ),
      h(
        'button',
        { class: 'btn', onclick: () => answer(ids, false, `Kept as different pets called ${name}.`) },
        'Different pets',
      ),
      h(
        'button',
        { class: 'btn main', onclick: () => answer(ids, true, `${name} is one pet now, with ${ids.length} sits.`) },
        'The same pet',
      ),
    ),
  );
}

/** For the ones the app wouldn't think of: another spelling, or another house. */
export function petTools(p: Pet, all: Pet[]) {
  const others = all.filter((o) => o !== p && o.type === p.type).sort((a, b) => a.title.localeCompare(b.title));
  if (!others.length) return [];
  const box = combo({
    label: 'The same pet as',
    value: '',
    placeholder: 'The same pet as...',
    class: 'add',
    none: `No other ${p.type.toLowerCase()} of that name.`,
    options: others.map((o) => ({ value: o.id, text: o.title, detail: petDetail(o) })),
    changed: async (id) => {
      const o = others.find((x) => x.id === id);
      if (!o) return;
      const yes = await ask(
        `Are ${p.title} and ${o.title} the same pet?`,
        [
          h('p', {}, h('strong', {}, `${p.title}. `), petDetail(p)),
          h('p', {}, h('strong', {}, `${o.title}. `), petDetail(o)),
          'Their sits and photos will be on one page. You can take a sit off again later.',
        ],
        [
          { text: 'Cancel', value: '' },
          { text: 'Yes, the same pet', value: 'yes', main: true },
        ],
      );
      if (yes) answer([p.id, o.id], true, 'They are one pet now.');
      else app.render();
    },
  });
  return [box.box];
}

export const notThisPet = (p: Pet, e: Entry) =>
  h(
    'button',
    {
      class: 'btn small',
      'aria-label': `A different ${p.name || 'one'}, in ${e.place}, ${longMonth(e.start)}`,
      onclick: async () => {
        try {
          await api.splitPet(p.id, e.id);
          await reload();
          note(`The ${p.name || p.type.toLowerCase()} of ${longMonth(e.start)} is a pet of its own now.`);
        } catch (err) {
          problem(err);
        }
      },
    },
    `A different ${p.name || 'one'}`,
  );

export function pictureButton(p: Pet, { e, m }: Shot, changed: () => void) {
  const on = p.card?.m === m;
  return h(
    'button',
    {
      class: 'tick',
      'aria-pressed': String(on),
      onclick: async () => {
        if (on) return;
        try {
          if (await changePhotos(e, [m], { addCard: [p.id] })) changed();
        } catch (err) {
          problem(err);
        }
      },
    },
    on ? 'Main picture' : 'Use as main picture',
  );
}
