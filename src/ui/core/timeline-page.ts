import {
  type Atom,
  type Clause,
  countryKey,
  type Filters,
  type Hit,
  inCountry,
  kind,
  knownIn,
  matches,
  type Namer,
  NO_FILTERS,
  petKinds,
  photoMatches,
  type Query,
  readQuery,
  sayAll,
  sayClause,
  snippet,
} from '../../shared/search.ts';
import { openWords } from '../../shared/story.ts';
import type { Entry } from '../../shared/types.ts';
import { findPet } from '../../shared/who.ts';
import { combo, type Option } from './combo.ts';
import { choice, h, icon, iconButton } from './dom.ts';
import { useKeys } from './keys.ts';
import { monthRange } from './months.ts';
import { panel } from './overlay.ts';
import { petDetail, pets, tags } from './pets.ts';
import { photo } from './photos.ts';
import { type RailItem, rail } from './rail.ts';
import { app, go, type Shot } from './state.ts';
import { canOpen } from './story-page.ts';
import { viewShots } from './viewer.ts';
import { best, dates, plural, rangeText, spread } from './words.ts';

// Kept while visiting other pages.
let filters: Filters = { ...NO_FILTERS };
let as: 'entries' | 'photos' = 'entries';
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const kept = (e: Entry) => app.owner?.statusFilter.keeps(e) ?? true;
/** Adds the status words, if any, to what the other filters say: "with Pip, marked done". */
const withStatus = (says: string) => [says, app.owner?.statusFilter.says()].filter(Boolean).join(', ');

/** What the timeline is showing now and how to say it, or null when it shows everything. */
export function found(): { entries: Entry[]; says: string } | null {
  const known = knownIn(app.entries);
  const q = readQuery(filters.text, known);
  if (
    !filters.text.trim() &&
    !filters.clauses.length &&
    !filters.from &&
    !filters.to &&
    !filters.photos &&
    !app.owner?.statusFilter.on()
  )
    return null;
  const everyPet = pets();
  const pet = (id: string) => findPet(everyPet, id, app.pets)?.title || 'a pet that has gone';
  const says = [
    withStatus(sayAll(filters, q, { pet, countries: known.countries }, 'entries')),
    (filters.from || filters.to) && rangeText(filters),
  ];
  return {
    entries: app.entries.filter((e) => kept(e) && matches(e, filters, q)),
    says: says.filter(Boolean).join('. '),
  };
}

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
  const known = knownIn(entries);
  const everyPet = pets();
  const namer: Namer = {
    pet: (id) => findPet(everyPet, id, app.pets)?.title || 'a pet that has gone',
    countries: known.countries,
  };
  const showAs = h('div', {});

  const toggle = h('button', { class: 'btn' });
  const hung = h('div', { class: 'hang' }, toggle);
  // What was typed becomes a chip, so that it can be turned round here like the others.
  toggle.addEventListener('click', () => keep());
  const more = panel(toggle, hung, 'Filters', () => [
    h(
      'div',
      { class: 'pickers' },
      pickers(),
      monthRange(filters, (r) => set(r)),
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
    app.owner?.statusFilter.picker(() => set({})) ?? false,
    filters.clauses.length > 0 && chosen(),
  ]);
  /** Each adds a chip, and is then empty again for the next one. */
  function pickers() {
    const pick = (name: string, kind: Atom['kind'], options: Option[]) =>
      options.length > 0 &&
      h(
        'div',
        { class: 'month' },
        h('span', {}, name),
        combo({
          label: name,
          value: '',
          placeholder: `Choose a ${name.toLowerCase()}`,
          options,
          changed: (value) => {
            const same = (c: Clause) => c.any.length === 1 && c.any[0].kind === kind && c.any[0].value === value;
            if (value && !filters.clauses.some(same))
              set({ clauses: [...filters.clauses, { not: false, any: [{ kind, value }] }] }, true);
            else more.redraw();
          },
        }).box,
      );
    const inUk = known.countries.filter((c) => c !== 'UK' && inCountry(c, 'uk')).length;
    return h(
      'div',
      { class: 'months' },
      pick(
        'Tag',
        'tag',
        tags().map((t) => ({ value: t.name, text: t.name, detail: plural(t.count, 'photo') })),
      ),
      pick(
        'Pet',
        'pet',
        everyPet
          .toSorted((x, y) => x.title.localeCompare(y.title))
          .map((p) => ({ value: p.id, text: p.title, detail: petDetail(p) })),
      ),
      pick(
        'Type of pet',
        'type',
        [...new Set(everyPet.map((p) => kind(p.type.toLowerCase())))].sort().map((t) => ({ value: t, text: t })),
      ),
      pick('Country', 'country', [
        ...(inUk ? [{ value: 'uk', text: 'UK', detail: 'All of its nations' }] : []),
        ...known.countries.toSorted().map((c) => ({ value: countryKey(c), text: c })),
      ]),
    );
  }
  /** What has been chosen, each to be included or left out. */
  function chosen() {
    const change = (i: number, to: Clause | null) =>
      set({ clauses: filters.clauses.flatMap((c, n) => (n === i ? to || [] : c)) }, true);
    return h(
      'div',
      { class: 'wanted' },
      h(
        'ul',
        {},
        filters.clauses.map((c, i) => {
          const name = capital(sayClause({ ...c, not: false }, namer, 'chip'));
          return h(
            'li',
            {},
            h('strong', {}, name),
            choice(
              name,
              [
                ['in', 'Include'],
                ['out', 'Exclude'],
              ],
              c.not ? 'out' : 'in',
              (v) => change(i, { ...c, not: v === 'out' }),
            ),
            iconButton('close', `Remove ${name}`, () => change(i, null)),
          );
        }),
      ),
      filters.clauses.filter((c) => !c.not).length > 1 &&
        choice(
          'How many of these must be right',
          [
            ['all', 'Match all'],
            ['any', 'Match any'],
          ],
          filters.any ? 'any' : 'all',
          (v) => set({ any: v === 'any' }, true),
        ),
    );
  }
  /** Turns what is in the search box into chips. */
  function keep() {
    const q = readQuery(filters.text, known);
    if (!q.clauses.length && !q.range) return;
    clearTimeout(wait);
    set({ text: '', clauses: [...filters.clauses, ...q.clauses], ...q.range }, true);
  }
  function set(part: Partial<Filters>, redraw = false) {
    filters = { ...filters, ...part };
    if ('text' in part && input.value !== filters.text) input.value = filters.text;
    if (redraw) more.redraw();
    draw();
    list.scrollTop = 0;
  }
  const clearAll = () => {
    app.owner?.statusFilter.clear();
    set({ ...NO_FILTERS }, true);
  };
  let wait = 0;
  input.addEventListener('keydown', (k) => {
    if (k.key !== 'Enter' || k.isComposing || !input.value.trim()) return;
    k.preventDefault();
    filters = { ...filters, text: input.value };
    keep();
  });
  input.addEventListener('input', () => {
    clearTimeout(wait);
    wait = window.setTimeout(() => set({ text: input.value }), 130);
  });

  const row = (e: Entry, hit: Hit) => {
    const pics = spread(best(e), 5);
    const words = openWords(e.story);
    const found = hit.inStory && snippet(words, hit.inStory);
    return h(
      canOpen(e) ? 'button' : 'div',
      { class: `row ${e.type}`, onclick: canOpen(e) && (() => go({ page: 'story', id: e.id, from: 'timeline' })) },
      h('span', { class: 'when' }, dates(e).replace(` ${e.start.slice(0, 4)}`, '')),
      h(
        'span',
        {},
        h('strong', { class: 'place' }, e.place),
        app.owner?.statusMark(e),
        e.type === 'Sit' && h('span', { class: 'when' }, [e.country, e.pets].filter(Boolean).join('. ')),
        found
          ? h('span', { class: 'excerpt found' }, found[0], h('mark', {}, found[1]), found[2])
          : hit.inStory && app.owner
            ? h('span', { class: 'excerpt' }, 'Found in words that are just for us.')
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

  const photosIn = (q: Query): Shot[] =>
    entries.flatMap((e) =>
      e.media
        .filter((m) => kept(e) && (app.owner || m.selected) && photoMatches(e, m, filters, q))
        .map((m) => ({ e, m })),
    );
  /** The photos themselves, under the name of the entry each is from. */
  function drawPhotos(shots: Shot[]) {
    const items: RailItem[] = [];
    const groups = new Map<Entry, Shot[]>();
    for (const x of shots) groups.set(x.e, [...(groups.get(x.e) || []), x]);
    results.replaceChildren(
      ...[...groups].map(([e, some]) => {
        const box = h(
          'section',
          { class: 'day' },
          h('h2', {}, e.place, h('span', { class: 'when' }, dates(e))),
          h(
            'div',
            { class: 'grid' },
            some.map(({ m }) =>
              h(
                'div',
                { class: 'tile' },
                h(
                  'button',
                  {
                    class: 'open',
                    'aria-label': `Open ${m.kind} from ${e.place}${m.caption ? `: ${m.caption}` : ''}`,
                    onclick: () =>
                      viewShots(shots, m, 'Photos that were found', {
                        changed: () => {
                          stale = true;
                        },
                        closed,
                        removed: () => app.render(),
                      }),
                  },
                  photo(e, m),
                ),
                m.caption && h('p', { class: 'caption', 'aria-hidden': 'true' }, m.caption),
              ),
            ),
          ),
        );
        items.push({ month: e.start.slice(0, 7), sit: e.type === 'Sit', row: box });
        return box;
      }),
    );
    dateRail.show(items);
  }
  /** A photo that lost its tag may not belong here any more. */
  let stale = false;
  const closed = () => {
    if (stale && main.isConnected) {
      const at = list.scrollTop;
      draw();
      list.scrollTop = at;
    }
    stale = false;
  };
  function draw() {
    const q = readQuery(filters.text, known);
    const hits = entries.flatMap((e) => {
      const hit = kept(e) && matches(e, filters, q);
      return hit ? [{ e, hit }] : [];
    });
    const chip = (text: string, part: () => Partial<Filters>) =>
      h(
        'button',
        {
          class: 'chip',
          'aria-label': `Remove: ${text}`,
          onclick: () => {
            set(part(), true);
            input.focus();
          },
        },
        text,
        icon('close'),
      );
    const extra: Node[] = filters.clauses.map((c) =>
      chip(capital(sayClause(c, namer, 'chip')), () => ({ clauses: filters.clauses.filter((x) => x !== c) })),
    );
    if (filters.from || filters.to) extra.push(chip(rangeText(filters), () => ({ from: '', to: '' })));
    if (filters.photos) extra.push(chip('Has photos', () => ({ photos: false })));
    const status = app.owner?.statusFilter;
    if (status?.on())
      extra.push(
        chip(status.chip(), () => {
          status.clear();
          return {};
        }),
      );
    const on = extra.length;
    toggle.replaceChildren(
      icon('filter'),
      'Filters',
      on ? h('span', { class: 'badge' }, on, h('span', { class: 'sr' }, ' on')) : '',
    );
    const text = filters.text.trim();
    if (on > 1 || (on && text)) extra.push(h('button', { class: 'btn small', onclick: () => clearAll() }, 'Clear all'));
    chips.replaceChildren(...extra);
    const asking = !!(on || text);
    showAs.replaceChildren(
      asking && entries.some((e) => e.media.length)
        ? choice(
            'Show what was found as',
            [
              ['entries', 'Entries'],
              ['photos', 'Photos'],
            ],
            as,
            (v) => {
              as = v;
              draw();
              list.scrollTop = 0;
            },
          )
        : '',
    );
    const dated = q.range ? `. Dates: ${rangeText(q.range)}` : '';
    if (asking && as === 'photos') {
      const shots = hits.length || filters.any ? photosIn(q) : [];
      const says = withStatus(sayAll(filters, q, namer, 'photos'));
      count.textContent = `${plural(shots.length, 'photo')}${says && ` ${says}`}${shots.length ? dated : ''}`;
      if (shots.length) return drawPhotos(shots);
      if (hits.length) {
        dateRail.show([]);
        results.replaceChildren(
          h(
            'div',
            { class: 'nothing' },
            h('h2', {}, 'No photos like that'),
            h(
              'p',
              {},
              `There ${hits.length === 1 ? 'is' : 'are'} ${plural(hits.length, 'entry', 'entries')} that fit, but no photo by itself does.`,
            ),
            h(
              'button',
              {
                class: 'btn main',
                onclick: () => {
                  as = 'entries';
                  draw();
                },
              },
              'Show the entries',
            ),
          ),
        );
        return;
      }
    } else {
      const sits = hits.filter((x) => x.e.type === 'Sit').length;
      const says = withStatus(sayAll(filters, q, namer, 'entries'));
      count.textContent = !asking
        ? `${plural(sits, 'pet sit')}, with the trips and time at home in between`
        : `${sits === hits.length ? plural(sits, 'pet sit') : plural(hits.length, 'entry', 'entries')}${says && ` ${says}`}${
            sits === hits.length ? '' : `. ${sits} of them ${sits === 1 ? 'is a pet sit' : 'are pet sits'}`
          }${hits.length ? dated : ''}`;
    }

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
                `Check the spelling, or try fewer words. You can search for a town, a country, a pet’s name, ${kinds.length ? `a kind of pet (${kinds.join(', ')})` : 'a kind of pet'}, a month such as “May 2022”, a tag, or any word from a story.`,
              ),
              h(
                'button',
                {
                  class: 'btn main',
                  onclick: () => {
                    clearAll();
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
      { class: 'finder' },
      app.owner?.nextPendingButton() || '',
      h(
        'div',
        { class: 'find-all', role: 'search' },
        h(
          'div',
          { class: 'find-row' },
          h('label', { class: 'find-box' }, icon('search'), h('span', { class: 'sr' }, 'Search the timeline'), input),
          hung,
        ),
        h('div', { class: 'found-row' }, count, chips, showAs),
      ),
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
    { keys: ['Enter'], says: 'Keep what you typed as a filter, and type another', run: () => false },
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
