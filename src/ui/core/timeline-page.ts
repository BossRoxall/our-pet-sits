import { type Filters, type Hit, matches, NO_FILTERS, petKinds, readQuery, snippet } from '../../shared/search.ts';
import type { Entry } from '../../shared/types.ts';
import { h, icon } from './dom.ts';
import { monthRange } from './months.ts';
import { photo } from './photos.ts';
import { app, go } from './state.ts';
import { canOpen } from './story-page.ts';
import { best, dates, plural, rangeText, spread } from './words.ts';

let filters: Filters = { ...NO_FILTERS }; // kept while visiting other pages
export const clearSearch = () => {
  filters = { ...NO_FILTERS };
};

export function timelinePage(main: HTMLElement): () => void {
  main.className = 'scroller';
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
  const results = h('div', { class: 'results' });
  const more = h('div', { class: 'more-filters' });
  const count = h('p', { class: 'count-line', role: 'status' });
  const countries = [...new Set(entries.map((e) => e.country).filter(Boolean))].sort();

  function drawFilters() {
    more.replaceChildren(
      monthRange(filters, (r) => set(r, false)),
      h(
        'label',
        { class: 'month' },
        h('span', {}, 'Country'),
        h(
          'select',
          { onchange: (e: Event) => set({ country: (e.target as HTMLSelectElement).value }, false) },
          h('option', { value: '' }, 'Any'),
          countries.map((c) => h('option', { selected: c === filters.country }, c)),
        ),
      ),
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: filters.photos,
          onchange: (e: Event) => set({ photos: (e.target as HTMLInputElement).checked }, false),
        }),
        'Has photos',
      ),
    );
  }
  function set(part: Partial<Filters>, redraw = true) {
    filters = { ...filters, ...part };
    if ('text' in part && input.value !== filters.text) input.value = filters.text;
    if (redraw) drawFilters();
    draw();
  }
  let wait = 0;
  input.addEventListener('input', () => {
    clearTimeout(wait);
    wait = window.setTimeout(() => set({ text: input.value }, false), 130);
  });

  const row = (e: Entry, hit: Hit) => {
    const pics = spread(best(e), 5);
    const found = hit.inStory && snippet(e.story, hit.inStory);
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
          : e.story && h('span', { class: 'excerpt' }, e.story.slice(0, 400)),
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
            set(part);
            input.focus();
          },
        },
        text,
        icon('close'),
      );
    const active = [
      filters.text.trim() && chip(`“${filters.text.trim()}”`, { text: '' }),
      (filters.from || filters.to) && chip(rangeText(filters), { from: '', to: '' }),
      filters.country && chip(filters.country, { country: '' }),
      filters.photos && chip('Has photos', { photos: false }),
    ].filter((x) => !!x) as Node[];
    if (active.length > 1)
      active.push(h('button', { class: 'btn small', onclick: () => set({ ...NO_FILTERS }) }, 'Clear all'));
    chips.replaceChildren(...active);
    const sits = hits.filter((x) => x.e.type === 'Sit').length;
    count.textContent = active.length
      ? `${plural(hits.length, 'result')}${hits.length ? `, ${plural(sits, 'pet sit')} among them` : ''}`
      : `${plural(sits, 'pet sit')}, with the trips and time at home in between`;
    if (q.range && active.length && hits.length) count.textContent += `. Dates: ${rangeText(q.range)}`;

    if (!hits.length) {
      const kinds = [...new Set(entries.flatMap((e) => [...petKinds(e.pets)]))]
        .filter((k) => ['dog', 'cat', 'fish', 'chicken', 'horse', 'rabbit', 'bird'].includes(k))
        .slice(0, 3);
      results.replaceChildren(
        h(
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
                set({ ...NO_FILTERS });
                input.focus();
              },
            },
            'Show everything',
          ),
        ),
      );
      return;
    }
    const groups = new Map<string, typeof hits>();
    for (const x of hits) groups.set(x.e.start.slice(0, 4), [...(groups.get(x.e.start.slice(0, 4)) || []), x]);
    const heads = new Map<string, HTMLElement>();
    for (const [y, items] of groups)
      heads.set(
        y,
        h(
          'section',
          {},
          h('h2', { class: 'year-head' }, y),
          items.map(({ e, hit }) => row(e, hit)),
        ),
      );
    results.replaceChildren(
      groups.size > 1
        ? h(
            'div',
            { class: 'years', role: 'navigation', 'aria-label': 'Years' },
            [...groups.keys()].map((y) =>
              h(
                'button',
                {
                  onclick: () => {
                    main.scrollTop += heads.get(y)!.getBoundingClientRect().top - main.getBoundingClientRect().top;
                  },
                },
                y,
              ),
            ),
          )
        : '',
      ...heads.values(),
    );
  }

  main.append(
    h(
      'div',
      { class: 'timeline' },
      h(
        'div',
        { class: 'finder', role: 'search' },
        h('label', { class: 'find-box' }, icon('search'), h('span', { class: 'sr' }, 'Search the timeline'), input),
        more,
        chips,
        count,
      ),
      results,
    ),
  );
  drawFilters();
  draw();
  return () => clearTimeout(wait);
}
