import { type Filters, type Hit, matches, NO_FILTERS, petKinds, readQuery, snippet } from '../../shared/search.ts';
import { plainStory } from '../../shared/story.ts';
import type { Entry } from '../../shared/types.ts';
import { combo } from './combo.ts';
import { choice, h, icon } from './dom.ts';
import { useKeys } from './keys.ts';
import { monthRange } from './months.ts';
import { panel } from './overlay.ts';
import { photo } from './photos.ts';
import { type RailItem, rail } from './rail.ts';
import { app, go } from './state.ts';
import { canOpen } from './story-page.ts';
import { best, dates, plural, rangeText, spread } from './words.ts';

let filters: Filters = { ...NO_FILTERS }; // kept while visiting other pages

export function timelinePage(main: HTMLElement): () => void {
  main.className = 'timeline-page';
  const { entries } = app;
  const input = h('input', {
    type: 'search',
    id: 'find',
    placeholder: 'A place, a pet, or a word from a story',
    value: filters.text,
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const chips = h('div', { class: 'chips' });
  const results = h('div', { class: 'timeline' });
  const list = h('div', { class: 'scroller', tabindex: '-1' }, results);
  const dateRail = rail(list);
  const count = h('p', { class: 'count-line', role: 'status' });
  const countries = [...new Set(entries.map((e) => e.country).filter(Boolean))].sort();

  const toggle = h('button', { class: 'btn' });
  const hung = h('div', { class: 'hang' }, toggle);
  const more = panel(toggle, hung, 'Filters', () => [
    monthRange(filters, (r) => set(r)),
    countries.length > 0 &&
      h(
        'div',
        { class: 'month' },
        // Buttons say it in their own name.
        countries.length > 3 ? h('label', { for: 'in-country' }, 'Country') : h('span', {}, 'Country'),
        countryPicker(),
      ),
    h(
      'label',
      { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: filters.photos,
        onchange: (e: Event) => set({ photos: (e.target as HTMLInputElement).checked }),
      }),
      'Has photos',
    ),
  ]);
  /** A few are quicker to see all at once; more than that are a list to type in. */
  function countryPicker() {
    const changed = (country: string) => set({ country });
    if (countries.length <= 3)
      return choice(
        'Country',
        [['', 'Any'], ...countries.map((c): [string, string] => [c, c])],
        filters.country,
        changed,
      );
    return combo({
      id: 'in-country',
      value: filters.country,
      placeholder: 'Any country',
      options: [{ value: '', text: 'Any country' }, ...countries.map((c) => ({ value: c, text: c }))],
      changed,
    }).box;
  }
  function set(part: Partial<Filters>, redraw = false) {
    filters = { ...filters, ...part };
    if ('text' in part && input.value !== filters.text) input.value = filters.text;
    if (redraw) more.redraw();
    draw();
    list.scrollTop = 0;
  }
  let wait = 0;
  input.addEventListener('input', () => {
    clearTimeout(wait);
    wait = window.setTimeout(() => set({ text: input.value }), 130);
  });

  const row = (e: Entry, hit: Hit) => {
    const pics = spread(best(e), 5);
    const words = plainStory(e.story);
    const found = hit.inStory && snippet(words, hit.inStory);
    return h(
      canOpen(e) ? 'button' : 'div',
      { class: `row ${e.type}`, onclick: canOpen(e) && (() => go({ page: 'story', id: e.id, from: 'timeline' })) },
      h('span', { class: 'when' }, dates(e).replace(` ${e.start.slice(0, 4)}`, '')),
      h(
        'span',
        {},
        h('strong', { class: 'place' }, e.place),
        e.type === 'Sit' && h('span', { class: 'when' }, [e.country, e.pets].filter(Boolean).join('. ')),
        found
          ? h('span', { class: 'excerpt found' }, found[0], h('mark', {}, found[1]), found[2])
          : words && h('span', { class: 'excerpt' }, words.slice(0, 400)),
        pics.length > 0 &&
          h(
            'span',
            { class: 'strip' },
            pics.map((m) => photo(e, m, '')),
          ),
      ),
    );
  };

  function draw() {
    const q = readQuery(filters.text);
    const hits = entries.flatMap((e) => {
      const hit = matches(e, filters, q);
      return hit ? [{ e, hit }] : [];
    });
    const chip = (text: string, part: Partial<Filters>) =>
      h(
        'button',
        {
          class: 'chip',
          'aria-label': `Remove: ${text}`,
          onclick: () => {
            set(part, true);
            input.focus();
          },
        },
        text,
        icon('close'),
      );
    const extra = [
      (filters.from || filters.to) && chip(rangeText(filters), { from: '', to: '' }),
      filters.country && chip(filters.country, { country: '' }),
      filters.photos && chip('Has photos', { photos: false }),
    ].filter((x) => !!x) as Node[];
    const on = extra.length;
    toggle.replaceChildren(
      icon('filter'),
      'Filters',
      on ? h('span', { class: 'badge' }, on, h('span', { class: 'sr' }, ' on')) : '',
    );
    const text = filters.text.trim();
    if (on > 1 || (on && text))
      extra.push(h('button', { class: 'btn small', onclick: () => set({ ...NO_FILTERS }, true) }, 'Clear all'));
    chips.replaceChildren(...extra);
    const sits = hits.filter((x) => x.e.type === 'Sit').length;
    count.textContent =
      on || text
        ? sits === hits.length
          ? plural(sits, 'pet sit')
          : `${plural(hits.length, 'result')}, ${plural(sits, 'pet sit')} among them`
        : `${plural(sits, 'pet sit')}, with the trips and time at home in between`;
    if (q.range && hits.length) count.textContent += `. Dates: ${rangeText(q.range)}`;

    if (!hits.length) {
      dateRail.show([]);
      const kinds = [...new Set(entries.flatMap((e) => [...petKinds(e.pets)]))]
        .filter((k) => ['dog', 'cat', 'fish', 'chicken', 'horse', 'rabbit', 'bird'].includes(k))
        .slice(0, 3);
      results.replaceChildren(
        entries.length
          ? h(
              'div',
              { class: 'nothing' },
              h('h2', {}, 'Nothing found'),
              h(
                'p',
                {},
                `Check the spelling, or try fewer words. You can search for a town, a country, a pet’s name, ${kinds.length ? `a kind of pet (${kinds.join(', ')})` : 'a kind of pet'}, a month such as “May 2022”, or any word from a story.`,
              ),
              h(
                'button',
                {
                  class: 'btn main',
                  onclick: () => {
                    set({ ...NO_FILTERS }, true);
                    input.focus();
                  },
                },
                'Show everything',
              ),
            )
          : h(
              'div',
              { class: 'nothing' },
              h('h2', {}, 'Nothing here yet'),
              h('p', {}, app.owner ? 'Press Add new to put in the first sit.' : 'This copy has no entries in it.'),
            ),
      );
      return;
    }
    const items: RailItem[] = [];
    const years = new Map<string, HTMLElement>();
    for (const { e, hit } of hits) {
      const y = e.start.slice(0, 4);
      if (!years.has(y)) years.set(y, h('section', {}, h('h2', { class: 'year-head' }, y)));
      const el = row(e, hit);
      years.get(y)!.append(el);
      items.push({ month: e.start.slice(0, 7), sit: e.type === 'Sit', row: el });
    }
    results.replaceChildren(...years.values());
    dateRail.show(items);
  }

  main.append(
    h('h1', { class: 'sr' }, 'Timeline'),
    h(
      'div',
      { class: 'finder', role: 'search' },
      h(
        'div',
        { class: 'find-row' },
        h('label', { class: 'find-box' }, icon('search'), h('span', { class: 'sr' }, 'Search the timeline'), input),
        hung,
      ),
      h('div', { class: 'found-row' }, count, chips),
    ),
    list,
    dateRail.box,
  );
  draw();
  const release = useKeys('Timeline', [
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
        set({ text: '' });
      },
    },
  ]);
  return () => {
    clearTimeout(wait);
    release();
    more.close(false);
    dateRail.stop();
  };
}
