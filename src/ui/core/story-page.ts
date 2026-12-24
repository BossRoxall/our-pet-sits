import type { Entry, MediaItem, StoryView } from '../../shared/types.ts';
import { findPet } from '../../shared/who.ts';
import { choice, h, icon, note } from './dom.ts';
import { useKeys } from './keys.ts';
import { pets } from './pets.ts';
import { altText, photo } from './photos.ts';
import { leaveStrip, placeStrip } from './place-map.ts';
import { reader } from './read-aloud.ts';
import { STORY_VIEWS } from './settings.ts';
import { app, go, indexOf, setPrefs } from './state.ts';
import { spoken, storyNodes } from './story-view.ts';
import { viewer } from './viewer.ts';
import { chosen, dates, kindText, longDay, plural } from './words.ts';

export const canOpen = (e: Entry) => !!app.owner || !!e.story || e.media.length > 0;
const backText = () => {
  const { from, pet } = app.view;
  if (from !== 'pets') return `Back to the ${from}`;
  return `Back to ${(pet && findPet(pets(), pet, app.pets)?.title) || 'all pets'}`;
};
const showing = new Map<string, 'all' | 'selected' | 'videos'>(); // by entry id

export function storyPage(main: HTMLElement): () => void {
  const i = indexOf(app.view.id);
  const e = app.entries[i];
  const { from } = app.view;
  const words = storyNodes(e.story);
  // Easy reader has nothing to read without a story.
  let view: StoryView = app.prefs.storyView;
  if (view === 'gallery' && !e.media.length) view = 'above';
  if (view === 'reader' && !words.length) view = 'above';
  main.className = `story-page ${view}`;

  const near = (step: 1 | -1) => {
    let j = i + step;
    while (app.entries[j] && !canOpen(app.entries[j])) j += step;
    return app.entries[j];
  };
  const turn = (to: Entry | undefined, word: string, dir: 'left' | 'right') =>
    h(
      'button',
      {
        class: `btn turn ${dir}`,
        disabled: !to,
        'data-tip': to?.place,
        onclick: () => to && go({ id: to.id }),
      },
      dir === 'left' && icon('left'),
      h('span', {}, h('b', {}, word), to && h('small', {}, to.place)),
      dir === 'right' && icon('right'),
    );
  const [prev, next] = [near(-1), near(1)];
  const views = choice(
    'How to show this story',
    STORY_VIEWS.map((v) => [...v]),
    view,
    (storyView) => {
      setPrefs({ storyView });
      app.render();
    },
  );
  views.querySelectorAll('button').forEach((b, n) => {
    if ((STORY_VIEWS[n][0] === 'gallery' && !e.media.length) || (STORY_VIEWS[n][0] === 'reader' && !words.length))
      (b as HTMLButtonElement).disabled = true;
  });
  const slides = () => {
    const list = listed().length ? listed() : e.media;
    if (list.length) viewer(e, list, list[0], { slides: true });
  };

  const heading = h(
    'header',
    {},
    h(
      'div',
      {},
      h('h1', {}, e.place),
      h('p', { class: 'when' }, `${kindText(e)}, ${dates(e)}`),
      e.pets && h('p', { class: 'pets' }, e.pets),
    ),
    app.owner && h('div', { class: 'row-tools' }, app.owner.storyTools(e)),
  );
  const story = h(
    'div',
    { class: 'story' },
    words.length
      ? words
      : app.owner
        ? h('p', { class: 'empty' }, 'Nothing written here yet. Press Edit to add the story.')
        : '',
  );
  const photos = h('section', { class: 'photos' });
  const voice = view === 'reader' ? reader(spoken(words)) : null;

  const where = placeStrip(e);
  const map = where?.box || '';
  const scroller = (...kids: (Node | string)[]) => h('div', { class: 'scroller', tabindex: '-1' }, ...kids);
  main.append(
    h(
      'div',
      { class: 'story-bar' },
      h(
        'div',
        { class: 'story-bar-row' },
        h('button', { class: 'btn back', onclick: () => go({ page: from }) }, icon('left'), backText()),
        h(
          'div',
          { class: 'row-tools views' },
          views,
          e.media.length > 0 && h('button', { class: 'btn', onclick: slides }, icon('play'), 'Slideshow'),
        ),
        h('div', { class: 'row-tools turns' }, turn(prev, 'Previous', 'left'), turn(next, 'Next', 'right')),
      ),
    ),
  );
  if (view === 'side')
    main.append(
      h('div', { class: 'scroller words', tabindex: '-1' }, map, h('article', {}, heading, story)),
      scroller(photos),
    );
  else if (view === 'gallery') main.append(scroller(map, h('article', { class: 'chapter' }, heading, photos)));
  else if (view === 'reader')
    main.append(
      scroller(
        map,
        h(
          'article',
          { class: 'chapter easy' },
          heading,
          voice?.controls || '',
          story,
          e.media.length
            ? h(
                'button',
                {
                  class: 'btn main',
                  onclick: () => {
                    setPrefs({ storyView: 'gallery' });
                    app.render();
                  },
                },
                'See the photos',
              )
            : '',
        ),
      ),
    );
  else main.append(scroller(map, h('article', { class: 'chapter' }, heading, story, photos)));

  where?.show();

  // ---------- photos ----------
  const marked = new Set<MediaItem>();
  let marking = false; // choosing photos to give a tag or a pet to, all at once
  let lastMarked: MediaItem | null = null;
  const videos = e.media.filter((m) => m.kind === 'video');
  const now = () => {
    const it = app.owner ? showing.get(e.id) || 'all' : 'selected';
    // The button for videos is only there when there are others as well.
    return it === 'videos' && (!videos.length || videos.length === e.media.length) ? 'all' : it;
  };
  const listed = () => ({ all: e.media, selected: chosen(e), videos })[now()];
  function drawPhotos() {
    if (!e.media.length)
      return photos.replaceChildren(
        app.owner
          ? h(
              'div',
              { class: 'photos-head' },
              h('h2', {}, 'Photos'),
              h('span', { class: 'hint' }, 'No photos yet. Press Edit to add some.'),
            )
          : '',
      );
    const show = (which: 'all' | 'selected' | 'videos', text = '') =>
      h(
        'button',
        {
          'aria-pressed': String(now() === which),
          onclick: () => {
            showing.set(e.id, which);
            drawPhotos();
          },
        },
        text,
      );
    const only = show('selected');
    const recount = () => {
      only.textContent = `Shared (${chosen(e).length})`;
    };
    recount();
    const days = new Map<string, MediaItem[]>();
    for (const m of listed()) days.set(m.day || '', [...(days.get(m.day || '') || []), m]);
    const tiles = new Map<MediaItem, HTMLElement>();
    const refresh = (m: MediaItem) => {
      recount();
      const tile = tiles.get(m);
      tile?.querySelector('.caption')?.replaceWith(words(m));
      tile?.querySelector('.open')?.setAttribute('aria-label', nameOf(m));
      tile?.querySelector('img')?.setAttribute('alt', altText(e, m));
      if (marking) return;
      tile?.classList.toggle('shared', m.selected);
      tile?.querySelector('.tick')?.replaceWith(app.owner!.selectButton(e, m, () => refresh(m)));
      // In the Shared list a photo fades rather than vanishing, so nothing jumps
      // and a mistaken press can be taken back.
      tile?.classList.toggle('gone', now() === 'selected' && !m.selected);
    };
    const nameOf = (m: MediaItem) =>
      `${marking ? 'Mark' : 'Open'} ${m.kind}${m.time ? ` taken at ${m.time}` : ''}${m.caption ? `: ${m.caption}` : ''}`;
    // The button above it says the same.
    const words = (m: MediaItem) => h('p', { class: 'caption', 'aria-hidden': 'true', hidden: !m.caption }, m.caption);
    const tileFor = (m: MediaItem) => {
      const tile = h(
        'div',
        { class: `tile${app.owner && m.selected && !marking ? ' shared' : ''}` },
        h(
          'button',
          {
            class: 'open',
            'aria-label': nameOf(m),
            onclick: (k: MouseEvent) =>
              marking ? mark(m, k.shiftKey) : viewer(e, listed().includes(m) ? listed() : [m], m, { changed: refresh }),
          },
          photo(e, m),
        ),
        marking
          ? h('span', { class: 'mark-box', 'aria-hidden': 'true' }, icon('check'))
          : app.owner && app.owner.selectButton(e, m, () => refresh(m)),
        words(m),
      );
      tiles.set(m, tile);
      return tile;
    };
    const together = marking
      ? app.owner!.labels(
          () => e,
          () => [...marked],
          (list) => {
            for (const m of list) refresh(m);
          },
          true,
        )
      : null;
    app.mayLeave = together?.mayLeave || (async () => true);
    const count = h('strong', { role: 'status' });
    const showMarks = () => {
      count.textContent = marked.size
        ? `${plural(marked.size, 'photo')} marked`
        : 'Click photos to mark them. Hold Shift for a whole run.';
      for (const [m, tile] of tiles) {
        tile.classList.toggle('marked', marked.has(m));
        tile.querySelector('.open')?.setAttribute('aria-pressed', String(marked.has(m)));
      }
      together?.draw();
    };
    function mark(m: MediaItem, run: boolean) {
      const list = listed();
      const on = !marked.has(m);
      const from = lastMarked ? list.indexOf(lastMarked) : -1;
      const to = list.indexOf(m);
      for (const x of run && from >= 0 ? list.slice(Math.min(from, to), Math.max(from, to) + 1) : [m])
        on ? marked.add(x) : marked.delete(x);
      lastMarked = m;
      showMarks();
    }
    const setMarking = (on: boolean) => {
      marking = on;
      marked.clear();
      lastMarked = null;
      const page = photos.closest('.scroller');
      const at = page?.scrollTop || 0;
      drawPhotos();
      if (page) page.scrollTop = at;
      photos.querySelector<HTMLElement>('.marks')?.focus({ preventScroll: true });
    };
    const markHead = () =>
      h(
        'div',
        { class: 'photos-head marking' },
        h('h2', {}, 'Tags and pets'),
        count,
        h(
          'div',
          { class: 'row-tools' },
          h(
            'button',
            {
              class: 'btn small',
              onclick: () => {
                const all = marked.size < listed().length;
                for (const m of listed()) all ? marked.add(m) : marked.delete(m);
                showMarks();
              },
            },
            'All or none',
          ),
          h(
            'button',
            { class: 'btn small main marks', onclick: async () => (await app.mayLeave()) && setMarking(false) },
            'Done',
          ),
        ),
        together!.box,
      );
    const usualHead = () =>
      h(
        'div',
        { class: 'photos-head' },
        h('h2', {}, 'Photos'),
        app.owner &&
          h(
            'div',
            { class: 'seg-ctl' },
            show('all', `All (${e.media.length})`),
            only,
            videos.length > 0 && videos.length < e.media.length && show('videos', `Videos (${videos.length})`),
          ),
        app.owner &&
          h(
            'span',
            { class: 'hint' },
            now() === 'selected'
              ? 'These go in the copy you share.'
              : 'Press Share on the ones you want people to see.',
          ),
        app.owner &&
          h(
            'div',
            { class: 'row-tools' },
            h('button', { class: 'btn small marks', onclick: () => setMarking(true) }, 'Tags and pets'),
            app.owner.photoTools(e),
          ),
      );
    photos.replaceChildren(
      marking ? markHead() : usualHead(),
      ...(listed().length
        ? [...days].map(([day, items]) =>
            h(
              'div',
              { class: 'day' },
              h('h3', {}, day ? longDay(day) : 'No date'),
              h('div', { class: 'grid' }, items.map(tileFor)),
            ),
          )
        : [h('p', { class: 'hint pad' }, 'Nothing is shared yet. Go to All and press Share on the ones you like.')]),
    );
    if (marking) showMarks();
  }
  if (view !== 'reader') drawPhotos();

  const release = useKeys('Story', [
    { keys: ['ArrowLeft'], says: 'Previous entry', run: () => prev && go({ id: prev.id }) },
    { keys: ['ArrowRight'], says: 'Next entry', run: () => next && go({ id: next.id }) },
  ]);
  if (app.prefs.storyView === 'reader' && !words.length && !app.owner)
    note('There’s no story for this one, so here are the photos.');
  return () => {
    voice?.stop();
    release();
    leaveStrip();
  };
}
