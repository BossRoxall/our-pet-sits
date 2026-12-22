import { byWords, nextIndex, vehicle } from '../../shared/journey.ts';
import { inRange, type Range } from '../../shared/search.ts';
import { plainStory } from '../../shared/story.ts';
import type { Entry } from '../../shared/types.ts';
import { choice, h, icon, iconButton, note } from './dom.ts';
import { useKeys } from './keys.ts';
import { sitMap } from './map.ts';
import { carousel } from './photos.ts';
import { player } from './player.ts';
import { MAP_SHAPES, MAP_TYPES } from './settings.ts';
import { app, go, indexOf, onPrefs, setPrefs } from './state.ts';
import { canOpen } from './story-page.ts';
import { strip } from './strip.ts';
import { viewer } from './viewer.ts';
import { best, dates, kindText, longMonth, plural, rangeText } from './words.ts';

let range: Range = { from: '', to: '' }; // kept while visiting other pages

export function globePage(main: HTMLElement): () => void {
  main.className = 'globe-page';
  const { entries } = app;
  const shown = (e: Entry) => inRange(e, range);
  let at = indexOf(app.view.id);
  if (at >= 0 && !shown(entries[at])) at = -1;

  const wrap = h('div', { class: 'globe-wrap' });
  const card = h('aside', { class: 'card', 'aria-label': 'This stop' });
  const message = h('p', { class: 'map-note', role: 'status', hidden: true });
  // The one thing said aloud when the stop changes, rather than the whole card.
  const said = h('p', { class: 'sr', role: 'status' });
  const types = choice(
    'Map',
    MAP_TYPES.map((x) => [...x]),
    app.prefs.mapType,
    (mapType) => setPrefs({ mapType }),
  );
  const shapes = choice(
    'Shape of the map',
    MAP_SHAPES.map((x) => [...x]),
    app.prefs.mapShape,
    (mapShape) => setPrefs({ mapShape }),
  );
  wrap.append(
    h('div', { class: 'map-types' }, shapes, types),
    message,
    h(
      'div',
      { class: 'zoom' },
      iconButton('plus', 'Zoom in', () => map.zoomBy(1), { class: '' }),
      iconButton('minus', 'Zoom out', () => map.zoomBy(-1), { class: '' }),
      h('button', { class: 'world', 'data-tip': 'All of the map', onclick: () => overview() }, 'All'),
    ),
    h(
      'div',
      { class: 'key' },
      (
        [
          ['sit', 'Pet sit'],
          ['between', 'Between sits'],
          ['home', 'At home'],
        ] as const
      ).map(([c, t]) => h('span', {}, h('i', { class: c }), t)),
    ),
  );

  // ---------- the journey ----------
  let playing = false;
  let paused = false;
  let hovering = false;
  const controls = player({
    thing: 'stop',
    start: 'Play the journey',
    toggle: () => {
      if (!playing) return start();
      paused = !paused;
      map.held = paused;
      drawJourney();
    },
    step: jump,
    stop,
    done: () => {
      const next = step(at, 1);
      if (next >= 0) return travel(next, at);
      stop();
      note('That’s the end of the journey.');
    },
  });
  const line = strip(
    range,
    (i) => {
      stop();
      if (shown(entries[i])) show(i);
      else note('That one is outside the dates you chose. Press Clear to see everything.');
    },
    (r) => {
      range = r;
      filter();
    },
  );
  main.append(
    h('h1', { class: 'sr' }, 'Globe'),
    wrap,
    controls.box,
    card,
    h('div', { class: 'ribbon' }, line.track, line.side),
    said,
  );
  // Made last, so it knows the room it has.
  const map = sitMap(
    wrap,
    (list) => {
      stop();
      if (list.length === 1) show(list[0]);
      else showList(list);
    },
    (text) => {
      message.textContent = text;
      message.hidden = !text;
    },
  );

  const step = (from: number, d: 1 | -1, ok = shown) => nextIndex(entries, from, d, ok);
  function start() {
    const next = step(at, 1);
    const first = next < 0 || at < 0 ? step(-1, 1) : at;
    if (first < 0) return;
    playing = true;
    paused = false;
    travel(first, first === at ? first : -1);
  }
  function stop() {
    if (!playing) return;
    paused = false;
    playing = false;
    controls.empty();
    map.stopTrip();
    drawJourney();
  }
  /** Goes to a stop and starts the time there. `from` is where the vehicle sets off. */
  async function travel(i: number, from: number) {
    controls.empty();
    at = i;
    app.view.id = entries[i].id;
    line.mark(i);
    paused = false;
    phase = 'travel';
    drawJourney();
    drawCard(from >= 0 && from !== i ? from : -1);
    if (from < 0) map.goTo(i);
    const there = from < 0 ? true : await map.travel(from, i);
    if (!there || !playing || at !== i) return;
    phase = 'stay';
    controls.begin();
    drawJourney();
  }
  let phase: 'travel' | 'stay' = 'stay';
  function jump(d: 1 | -1) {
    const next = step(at, d);
    if (next < 0) return;
    if (playing) travel(next, at);
    else show(next);
  }
  function overview() {
    stop();
    show(-1);
  }
  function drawJourney() {
    const waiting = playing && (phase === 'travel' || hovering || document.hidden);
    controls.draw(playing ? (paused ? 'paused' : 'on') : 'off', waiting);
    controls.reach(-1, step(at, -1) >= 0);
    controls.reach(1, step(at, 1) >= 0);
  }
  // Someone reading or using the card shouldn't have it change under them.
  const hold = (yes: boolean) => {
    if (yes === hovering) return;
    hovering = yes;
    drawJourney();
  };
  card.addEventListener('pointerenter', () => hold(true));
  card.addEventListener('pointerleave', () => hold(false));
  card.addEventListener('focusin', (e) => {
    if ((e.target as Element).matches(':focus-visible')) hold(true);
  });
  card.addEventListener('focusout', () => hold(card.matches(':hover')));
  document.addEventListener('visibilitychange', drawJourney);
  const unwatch = onPrefs(() => {
    drawJourney();
    for (const b of [...shapes.children, ...types.children])
      b.setAttribute(
        'aria-pressed',
        String([app.prefs.mapShape, app.prefs.mapType].some((x) => x === b.textContent!.toLowerCase())),
      );
  });

  // ---------- the card ----------
  function filter() {
    stop();
    map.show(entries.flatMap((e, i) => (shown(e) ? [{ e, i }] : [])));
    if (at >= 0 && !shown(entries[at])) show(-1);
    else drawCard();
    drawJourney();
  }
  function show(i: number) {
    at = i;
    app.view.id = i < 0 ? null : entries[i].id;
    line.mark(i);
    if (i < 0) map.overview();
    else map.goTo(i);
    drawCard();
    drawJourney();
  }
  const arrow = (text: string, i: number, dir: 'left' | 'right') =>
    h(
      'button',
      {
        class: 'btn',
        disabled: i < 0,
        'data-tip': i < 0 ? null : entries[i].place,
        onclick: () => (playing ? travel(i, at) : show(i)),
      },
      dir === 'left' && icon('left'),
      text,
      dir === 'right' && icon('right'),
    );
  function drawCard(from = -1) {
    card.scrollTop = 0;
    if (at < 0) return intro();
    const e = entries[at];
    const pics = best(e);
    const text = plainStory(e.story).slice(0, 600);
    const sit = (x: Entry) => shown(x) && x.type === 'Sit';
    const came =
      from >= 0 && entries[from].at && e.at
        ? `From ${entries[from].place} ${byWords[vehicle(entries[from].at, e.at, e.arrived)]}`
        : '';
    said.textContent = [e.place, dates(e), came].filter(Boolean).join('. ');
    const had = card.contains(document.activeElement) ? document.activeElement?.textContent : null;
    card.replaceChildren(
      pics.length ? carousel(e, pics, (m) => viewer(e, pics, m)) : '',
      h(
        'div',
        { class: 'body' },
        h(
          'div',
          {},
          h('h2', {}, e.place),
          h('p', { class: 'when' }, kindText(e)),
          h('p', { class: 'when' }, dates(e)),
          came && h('p', { class: 'came' }, came),
        ),
        e.pets && h('p', { class: 'pets' }, e.pets),
        text && h('p', { class: 'excerpt' }, text),
      ),
      h(
        'div',
        { class: 'steps' },
        canOpen(e) &&
          h(
            'button',
            { class: 'btn main read', onclick: () => go({ page: 'story', id: e.id, from: 'globe' }) },
            e.story ? 'Read the story' : e.media.length ? 'See the photos' : 'Open',
          ),
        arrow('Previous sit', step(at, -1, sit), 'left'),
        arrow('Next sit', step(at, 1, sit), 'right'),
      ),
    );
    // Pressing Next over and over from the keyboard should keep working.
    if (had)
      [...card.querySelectorAll<HTMLElement>('.steps .btn:not(:disabled)')].find((b) => b.textContent === had)?.focus();
  }
  function showList(list: number[]) {
    card.scrollTop = 0;
    card.replaceChildren(
      h(
        'div',
        { class: 'body' },
        h('h2', {}, new Set(list.map((i) => entries[i].place)).size === 1 ? entries[list[0]].place : 'Around here'),
        h('p', { class: 'when' }, `${plural(list.length, 'visit')}. Choose one.`),
        h(
          'div',
          { class: 'pick' },
          list.map((i) =>
            h(
              'button',
              { onclick: () => show(i) },
              h('strong', {}, entries[i].place),
              h('span', {}, `${dates(entries[i])}. ${entries[i].pets || kindText(entries[i])}`),
            ),
          ),
        ),
      ),
    );
  }
  function intro() {
    const sits = entries.filter((e) => e.type === 'Sit' && shown(e));
    const countries = new Set(sits.map((e) => e.country).filter(Boolean));
    if (!sits.length) {
      card.replaceChildren(
        h(
          'div',
          { class: 'body' },
          h('h2', {}, entries.some((e) => e.type === 'Sit') ? 'No sits in those dates' : 'No sits yet'),
          h(
            'p',
            {},
            range.from || range.to
              ? 'Choose other dates on the strip below, or press Clear.'
              : 'They appear here once the first one is added.',
          ),
        ),
      );
      return;
    }
    const last = sits[sits.length - 1];
    card.replaceChildren(
      h(
        'div',
        { class: 'body' },
        range.from || range.to ? h('p', { class: 'came' }, rangeText(range)) : '',
        h('h2', {}, `${plural(sits.length, 'pet sit')} in ${plural(countries.size, 'country', 'countries')}`),
        h(
          'p',
          {},
          sits.length > 1
            ? `From ${sits[0].place} in ${longMonth(sits[0].start)} to ${last.place} in ${longMonth(last.start)}, and the travels in between.`
            : `${last.place}, ${longMonth(last.start)}.`,
        ),
        h('p', {}, 'Click a dot on the map, or start at the beginning and follow along.'),
        h(
          'div',
          {},
          h('button', { class: 'btn main', onclick: () => show(entries.indexOf(sits[0])) }, 'Start at the first sit'),
        ),
      ),
    );
  }

  map.show(entries.flatMap((e, i) => (shown(e) ? [{ e, i }] : [])));
  const release = useKeys(
    'Globe',
    [
      ...controls.keys,
      {
        keys: ['Escape'],
        says: 'Stop the journey',
        run: () => {
          if (!playing) return false;
          stop();
        },
      },
      { keys: ['+', '='], says: 'Zoom in', run: () => map.zoomBy(1) },
      { keys: ['-'], says: 'Zoom out', run: () => map.zoomBy(-1) },
      { keys: ['0'], says: 'Show the whole map', run: overview },
    ],
    // The arrow keys move a map that has the focus, except during a journey.
    { first: (): boolean => playing },
  );
  drawJourney();
  if (at >= 0) show(at);
  else intro();
  return () => {
    playing = false;
    controls.end();
    document.removeEventListener('visibilitychange', drawJourney);
    unwatch();
    release();
    line.close();
    map.destroy();
  };
}
