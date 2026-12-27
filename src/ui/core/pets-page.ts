// Every pet, and a page for each one: its sits, what the stories say about it, and its photos.
import { snippet } from '../../shared/search.ts';
import { openWords } from '../../shared/story.ts';
import type { Entry } from '../../shared/types.ts';
import { findPet, kindOf, type Pet } from '../../shared/who.ts';
import { combo } from './combo.ts';
import { choice, h, icon } from './dom.ts';
import { useKeys } from './keys.ts';
import { pets } from './pets.ts';
import { altText, photo } from './photos.ts';
import { app, go, type Shot } from './state.ts';
import { canOpen } from './story-page.ts';
import { viewShots } from './viewer.ts';
import { dates, longMonth, plural } from './words.ts';

type Order = 'name' | 'old' | 'new';
let looking = { text: '', type: '', order: 'name' as Order }; // kept while visiting other pages

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const what = (p: Pet) => (p.name ? kindOf(p) : p.breed);
const openStory = (e: Entry) => go({ page: 'story', id: e.id, from: 'pets' });
/** The photo that stands for a pet, or a paw where there is none yet. */
const picture = (p: Pet) =>
  p.card ? photo(p.card.e, p.card.m, '') : h('span', { class: 'ph none', 'aria-hidden': 'true' }, icon('paw'));

export function petsPage(main: HTMLElement): () => void {
  const all = pets();
  const one = app.view.pet ? findPet(all, app.view.pet, app.pets) : null;
  return one ? petPage(main, one, all) : listPage(main, all);
}

function listPage(main: HTMLElement, all: Pet[]) {
  main.className = 'pets-page';
  const input = h('input', {
    type: 'search',
    id: 'find',
    placeholder: 'A pet’s name, a breed or a place',
    value: looking.text,
    autocomplete: 'off',
    spellcheck: 'false',
    oninput: () => set({ text: input.value }),
  });
  const count = h('p', { class: 'count-line', role: 'status' });
  const results = h('div', { class: 'pets-list' });
  const list = h('div', { class: 'scroller', tabindex: '-1' }, results);
  const types = [...new Set(all.map((p) => p.type))].sort();
  if (!types.includes(looking.type)) looking.type = '';
  const typeChanged = (type: string) => set({ type });
  const typePicker =
    types.length > 3
      ? combo({
          label: 'Type of pet',
          value: looking.type,
          placeholder: 'All types',
          options: [{ value: '', text: 'All types' }, ...types.map((t) => ({ value: t, text: t }))],
          changed: typeChanged,
        }).box
      : choice('Type of pet', [['', 'All'], ...types.map((t): [string, string] => [t, t])], looking.type, typeChanged);

  function set(part: Partial<typeof looking>) {
    looking = { ...looking, ...part };
    draw();
    list.scrollTop = 0;
  }
  const card = (p: Pet) =>
    h(
      'li',
      { class: 'pet-card' },
      h(
        'button',
        { class: 'open', onclick: () => go({ page: 'pets', pet: p.id }) },
        picture(p),
        h('span', {}, h('strong', { class: 'place' }, p.title), what(p) && h('span', { class: 'when' }, what(p))),
      ),
      h(
        'ul',
        { class: 'stays' },
        p.stays.map((e) => {
          const text = `${e.place.split(',')[0]}, ${longMonth(e.start)}`;
          return h('li', {}, canOpen(e) ? h('button', { class: 'link', onclick: () => openStory(e) }, text) : text);
        }),
      ),
    );
  function draw() {
    const want = plain(looking.text).split(/\s+/).filter(Boolean);
    const found = all.filter((p) => {
      if (looking.type && p.type !== looking.type) return false;
      const words = plain([p.title, p.type, p.breed, ...p.stays.map((e) => e.place)].join(' '));
      return want.every((w) => words.includes(w));
    });
    const when = (p: Pet) => (looking.order === 'new' ? p.stays.at(-1) : p.stays[0])?.start || '';
    if (looking.order === 'name') found.sort((a, b) => a.title.localeCompare(b.title));
    else
      found.sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0) * (looking.order === 'new' ? -1 : 1));
    // "2 dogs in Little Marrow" would come before every name.
    const named = found.filter((p) => p.name || looking.order !== 'name');
    const others = found.filter((p) => !named.includes(p));
    const known = found.filter((p) => p.name).length;
    const rest = found.length - known;
    count.textContent = [
      (known || !rest) && plural(known, 'pet'),
      rest && `${rest} ${known ? 'more ' : ''}${rest === 1 ? 'entry' : 'entries'} without names`,
    ]
      .filter(Boolean)
      .join(', and ');
    const group = (ps: Pet[]) => h('ul', { class: 'pet-cards' }, ps.map(card));
    results.replaceChildren(
      ...(looking.text || looking.type ? [] : [app.owner?.sameQuestion(all) || '']),
      found.length
        ? named.length
          ? group(named)
          : ''
        : h(
            'div',
            { class: 'nothing' },
            h('h2', {}, all.length ? 'No pet like that' : 'No pets yet'),
            h(
              'p',
              {},
              all.length
                ? 'Try fewer letters, or choose All types.'
                : app.owner
                  ? 'Pets appear here once a sit has some. Add them with Edit, on the sit.'
                  : 'The sits in this copy have no pets in them.',
            ),
          ),
      ...(others.length
        ? [
            h('h2', {}, 'Without names'),
            app.owner ? h('p', { class: 'hint' }, 'If you remember one, add it with Edit on its sit.') : '',
            group(others),
          ]
        : []),
    );
  }
  main.append(
    h('h1', { class: 'sr' }, 'Pets'),
    h(
      'div',
      { class: 'finder', role: 'search' },
      h(
        'div',
        { class: 'find-row' },
        h('label', { class: 'find-box' }, icon('search'), h('span', { class: 'sr' }, 'Search the pets'), input),
        typePicker,
        choice(
          'Order',
          [
            ['name', 'By name'],
            ['old', 'Oldest first'],
            ['new', 'Newest first'],
          ],
          looking.order,
          (order) => set({ order }),
        ),
      ),
      h('div', { class: 'found-row' }, count),
    ),
    list,
  );
  draw();
  return useKeys('Pets', [
    {
      keys: ['Mod+f', '/'],
      says: 'Search',
      run: () => {
        input.focus();
        input.select();
      },
    },
    {
      keys: ['Escape'],
      says: 'Clear the search, while you are in the search box',
      run: () => {
        if (document.activeElement !== input || !input.value) return false;
        input.value = '';
        set({ text: '' });
      },
    },
  ]);
}

function petPage(main: HTMLElement, p: Pet, all: Pet[]) {
  main.className = 'pets-page one';
  const stay = (e: Entry) => {
    const words = openWords(e.story);
    const found = p.name && snippet(words, p.name, 170);
    const inside = [
      h('strong', { class: 'place' }, e.place),
      h('span', { class: 'when' }, [e.country, dates(e)].filter(Boolean).join('. ')),
      found
        ? h('span', { class: 'excerpt found' }, found[0], h('mark', {}, found[1]), found[2])
        : words && h('span', { class: 'excerpt' }, words.slice(0, 400)),
    ];
    return h(
      'li',
      {},
      canOpen(e)
        ? h('button', { class: 'stay', onclick: () => openStory(e) }, inside)
        : h('div', { class: 'stay' }, inside),
      p.stays.length > 1 && app.owner?.notThisPet(p, e),
    );
  };
  const face = h('div', { class: 'face' }, picture(p));
  const shown = p.photos.filter((x) => app.owner || x.m.selected);
  const tile = (x: Shot) =>
    h(
      'div',
      { class: 'tile' },
      h(
        'button',
        {
          class: 'open',
          'aria-label': `Open ${x.m.kind} from ${x.e.place}${x.m.caption ? `: ${x.m.caption}` : ''}`,
          onclick: () =>
            viewShots(shown, x.m, `Photos of ${p.title}`, { changed: () => app.render(), removed: () => app.render() }),
        },
        photo(x.e, x.m, altText(x.e, x.m)),
      ),
      x.m.kind === 'photo' && app.owner?.pictureButton(p, x, () => app.render()),
      x.m.caption && h('p', { class: 'caption', 'aria-hidden': 'true' }, x.m.caption),
    );
  main.append(
    h(
      'div',
      { class: 'story-bar' },
      h(
        'div',
        { class: 'story-bar-row' },
        h(
          'button',
          { class: 'btn back', onclick: () => go({ page: 'pets', pet: null }) },
          icon('left'),
          'Back to all pets',
        ),
      ),
    ),
    h(
      'div',
      { class: 'scroller', tabindex: '-1' },
      h(
        'article',
        { class: 'chapter' },
        h(
          'header',
          {},
          face,
          h('div', {}, h('h1', {}, p.title), what(p) && h('p', { class: 'when' }, what(p))),
          app.owner && h('div', { class: 'row-tools' }, app.owner.petTools(p, all)),
        ),
        h('h2', {}, p.stays.length === 1 ? 'The sit' : `${p.stays.length} sits`),
        h('ul', { class: 'pet-stays' }, p.stays.map(stay)),
        h('h2', {}, shown.length ? `Photos (${shown.length})` : 'Photos'),
        shown.length
          ? h('div', { class: 'grid' }, shown.map(tile))
          : h(
              'p',
              { class: 'hint' },
              app.owner
                ? `None yet. Open a photo from a sit, press Tags and pets, and pick ${p.name || 'this one'}.`
                : 'There are none in this copy.',
            ),
      ),
    ),
  );
  return () => {};
}
