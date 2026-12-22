import { byWords, nextIndex, vehicle } from '../../shared/journey.ts';
import { inRange, type Range } from '../../shared/search.ts';
import type { Entry } from '../../shared/types.ts';
import { choice, h, icon, note } from './dom.ts';
import { SitMap } from './map.ts';
import { carousel } from './photos.ts';
import { app, go, indexOf, onPrefs, setPrefs } from './state.ts';
import { canOpen } from './story-page.ts';
import { strip } from './strip.ts';
import { viewer } from './viewer.ts';
import { best, dates, kindText, longMonth, paragraphs, plural, rangeText } from './words.ts';

let range: Range = { from: '', to: '' }; // kept while visiting other pages

export function globePage(main: HTMLElement): () => void {
  main.className = 'globe-page';
  const { entries } = app;
  const shown = (e: Entry) => inRange(e, range);
  let at = indexOf(app.view.id);
  if (at >= 0 && !shown(entries[at])) at = -1;

  const wrap = h('div', { class: 'globe-wrap' });
  const card = h('aside', { class: 'card', 'aria-live': 'polite' });
  const message = h('p', { class: 'map-note', role: 'status', hidden: true });
  main.append(wrap, card);
  const types = choice(
    'Map',
    [
      ['simple', 'Simple'],
      ['street', 'Street'],
      ['satellite', 'Satellite'],
    ],
    app.prefs.mapType,
    (mapType) => setPrefs({ mapType }),
  );
  types.classList.add('map-types');
  wrap.append(
    types,
    message,
    h(
      'div',
      { class: 'zoom' },
      h('button', { 'aria-label': 'Zoom in', onclick: () => map.zoomBy(1) }, '+'),
      h('button', { 'aria-label': 'Zoom out', onclick: () => map.zoomBy(-1) }, '−'),
      h(
        'button',
        {
          class: 'world',
          'aria-label': 'Show everything',
          onclick: () => {
            stop();
            show(-1);
          },
        },
        'All',
      ),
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
  let left = 0;
  let timer = 0;
  const bar = h('i', {});
  const status = h('p', {});
  const pause = h('button', {
    class: 'btn',
    onclick: () => {
      paused = !paused;
      map.held = paused;
      drawJourney();
    },
  });
  const times = choice(
    'Time at each stop',
    [
      [5, '5s'],
      [10, '10s'],
      [30, '30s'],
    ],
    app.prefs.journeySeconds,
    (journeySeconds) => setPrefs({ journeySeconds }),
  );
  const journey = h(
    'div',
    { class: 'journey', role: 'group', 'aria-label': 'Journey', hidden: true },
    h('div', { class: 'countdown' }, bar),
    h(
      'div',
      { class: 'row-tools' },
      h('button', { class: 'btn', onclick: () => jump(-1) }, icon('left'), 'Previous'),
      pause,
      h('button', { class: 'btn', onclick: () => jump(1) }, 'Next', icon('right')),
    ),
    h('div', { class: 'row-tools' }, status, times),
  );
  wrap.append(journey);
  const play = h('button', { class: 'btn main play', onclick: () => (playing ? stop() : start()) });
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
  main.append(h('div', { class: 'ribbon' }, play, line.track, line.side));
  // Made last, so it knows the room it has.
  const map = new SitMap(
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
    playing = false;
    clearInterval(timer);
    map.stopTrip();
    drawJourney();
  }
  /** Goes to a stop and counts down there. `from` is where the vehicle sets off. */
  async function travel(i: number, from: number) {
    clearInterval(timer);
    left = app.prefs.journeySeconds;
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
    drawJourney();
    timer = window.setInterval(() => {
      const waiting = paused || hovering || document.hidden;
      if (!waiting) left -= 0.1;
      drawJourney();
      if (left > 0) return;
      const next = step(i, 1);
      if (next < 0) {
        stop();
        note('That’s the end of the journey.');
      } else travel(next, i);
    }, 100);
  }
  let phase: 'travel' | 'stay' = 'stay';
  function jump(d: 1 | -1) {
    const next = step(at, d);
    if (next >= 0) travel(next, at);
  }
  function drawJourney() {
    journey.hidden = !playing;
    main.classList.toggle('playing', playing);
    play.replaceChildren(icon(playing ? 'close' : 'play'), playing ? 'Stop' : 'Play the journey');
    pause.replaceChildren(icon(paused ? 'play' : 'pause'), paused ? 'Carry on' : 'Pause');
    const all = app.prefs.journeySeconds;
    left = Math.min(left, all);
    bar.style.transform = `scaleX(${phase === 'travel' ? 1 : Math.max(0, left / all).toFixed(3)})`;
    const text = paused
      ? 'Paused'
      : phase === 'travel'
        ? 'On the way'
        : hovering
          ? 'Waiting while you look'
          : `Moving on in ${Math.ceil(left)}`;
    if (status.textContent !== text) status.textContent = text;
  }
  // Someone reading or using the card shouldn't have it change under them.
  card.addEventListener('pointerenter', () => {
    hovering = true;
  });
  card.addEventListener('pointerleave', () => {
    hovering = false;
  });
  card.addEventListener('focusin', (e) => {
    if ((e.target as Element).matches(':focus-visible')) hovering = true;
  });
  card.addEventListener('focusout', () => {
    hovering = card.matches(':hover');
  });
  const unwatch = onPrefs(() => {
    if (playing) {
      left = app.prefs.journeySeconds;
      drawJourney();
    }
    types
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.textContent!.toLowerCase() === app.prefs.mapType)));
  });

  // ---------- the card ----------
  function filter() {
    stop();
    map.show(entries.flatMap((e, i) => (shown(e) ? [{ e, i }] : [])));
    if (at >= 0 && !shown(entries[at])) show(-1);
    else drawCard();
  }
  function show(i: number) {
    at = i;
    app.view.id = i < 0 ? null : entries[i].id;
    line.mark(i);
    if (i < 0) map.overview();
    else map.goTo(i);
    drawCard();
  }
  const arrow = (text: string, i: number, dir: 'left' | 'right', cls = '') =>
    h(
      'button',
      {
        class: `btn ${cls}`,
        disabled: i < 0,
        title: i < 0 ? null : entries[i].place,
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
    const text = paragraphs(e.story).slice(0, 3).join(' ').slice(0, 600);
    const sit = (x: Entry) => shown(x) && x.type === 'Sit';
    const came =
      from >= 0 && entries[from].at && e.at
        ? `From ${entries[from].place} ${byWords[vehicle(entries[from].at, e.at, e.arrived)]}`
        : '';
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
        !playing &&
          h(
            'div',
            { class: 'every' },
            'Every stop:',
            arrow('Back', step(at, -1), 'left', 'small'),
            arrow('Forward', step(at, 1), 'right', 'small'),
          ),
      ),
    );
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
        h('p', {}, 'Click a dot on the globe, or start at the beginning and follow along.'),
        h(
          'div',
          {},
          h('button', { class: 'btn main', onclick: () => show(entries.indexOf(sits[0])) }, 'Start at the first sit'),
        ),
      ),
    );
  }

  map.show(entries.flatMap((e, i) => (shown(e) ? [{ e, i }] : [])));
  drawJourney();
  if (at >= 0) show(at);
  else intro();
  return () => {
    playing = false;
    clearInterval(timer);
    unwatch();
    map.destroy();
  };
}
