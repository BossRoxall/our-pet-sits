import type { Entry, MediaItem, StoryView } from '../../shared/types.ts';
import { choice, h, icon, note, typing } from './dom.ts';
import { photo } from './photos.ts';
import { reader } from './read-aloud.ts';
import { STORY_VIEWS } from './settings.ts';
import { app, go, indexOf, setPrefs } from './state.ts';
import { viewer, viewerOpen } from './viewer.ts';
import { chosen, dates, kindText, longDay, paragraphs } from './words.ts';

export const canOpen = (e: Entry) => !!app.owner || !!e.story || e.media.length > 0;
const showAll = new Map<string, boolean>(); // entry id -> showing "All" rather than "Selected"

export function storyPage(main: HTMLElement): () => void {
  const i = indexOf(app.view.id);
  const e = app.entries[i];
  const { from } = app.view;
  const paras = paragraphs(e.story);
  // Easy reader has nothing to read without a story.
  let view: StoryView = app.prefs.storyView;
  if (view === 'gallery' && !e.media.length) view = 'above';
  if (view === 'reader' && !paras.length) view = 'above';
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
        'aria-label': to ? `${word}: ${to.place}` : word,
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
    if ((STORY_VIEWS[n][0] === 'gallery' && !e.media.length) || (STORY_VIEWS[n][0] === 'reader' && !paras.length))
      (b as HTMLButtonElement).disabled = true;
  });
  const slides = () => {
    const list = listed().length ? listed() : e.media;
    if (list.length) viewer(e, list, list[0], { slides: true });
  };

  const heading = h(
    'header',
    {},
    h('h1', {}, e.place),
    h('p', { class: 'when' }, `${kindText(e)}, ${dates(e)}`),
    e.pets && h('p', { class: 'pets' }, e.pets),
  );
  const words = paras.map((p) => h('p', {}, p));
  const story = h(
    'div',
    { class: 'story' },
    words.length
      ? words
      : app.owner
        ? h('p', { class: 'empty' }, 'Nothing written here yet. Press Edit to add the story.')
        : '',
  );
  const tools = app.owner ? h('div', { class: 'tools' }, app.owner.storyTools(e)) : '';
  const photos = h('section', { class: 'photos' });
  const voice = view === 'reader' ? reader(words) : null;

  const scroller = (...kids: (Node | string)[]) => h('div', { class: 'scroller', tabindex: '-1' }, ...kids);
  main.append(
    h(
      'div',
      { class: 'story-bar' },
      h(
        'button',
        { class: 'btn back', onclick: () => go({ page: from }) },
        from === 'globe' ? 'Back to the globe' : 'Back to the timeline',
      ),
      h('div', { class: 'row-tools' }, turn(prev, 'Previous', 'left'), turn(next, 'Next', 'right')),
      h(
        'div',
        { class: 'row-tools views' },
        views,
        e.media.length > 0 && h('button', { class: 'btn', onclick: slides }, icon('play'), 'Slideshow'),
      ),
    ),
  );
  if (view === 'side')
    main.append(
      h('div', { class: 'scroller words', tabindex: '-1' }, h('article', {}, heading, tools, story)),
      scroller(photos),
    );
  else if (view === 'gallery') main.append(scroller(h('article', { class: 'chapter' }, heading, tools, photos)));
  else if (view === 'reader')
    main.append(
      scroller(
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
  else main.append(scroller(h('article', { class: 'chapter' }, heading, tools, story, photos)));

  // ---------- photos ----------
  const listed = () => (!app.owner || showAll.get(e.id) === false ? chosen(e) : e.media);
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
    const all = listed() === e.media;
    const only = h('button', {
      'aria-pressed': String(!all),
      onclick: () => {
        showAll.set(e.id, false);
        drawPhotos();
      },
    });
    const recount = () => {
      only.textContent = `Selected (${chosen(e).length})`;
    };
    recount();
    const days = new Map<string, MediaItem[]>();
    for (const m of listed()) days.set(m.day || '', [...(days.get(m.day || '') || []), m]);
    const tiles = new Map<MediaItem, HTMLElement>();
    const refresh = (m: MediaItem) => {
      recount();
      const tile = tiles.get(m);
      tile?.classList.toggle('on', m.selected);
      tile?.querySelector('.tick')?.replaceWith(app.owner!.selectButton(e, m, () => refresh(m)));
      // In the Selected list a photo fades rather than vanishing, so nothing jumps
      // and a mistaken press can be taken back.
      tile?.classList.toggle('gone', !all && !m.selected);
    };
    const tileFor = (m: MediaItem) => {
      const tile = h(
        'div',
        { class: `tile${app.owner && m.selected ? ' on' : ''}` },
        h(
          'button',
          {
            class: 'open',
            'aria-label': `Open ${m.kind}${m.time ? ` taken at ${m.time}` : ''}`,
            onclick: () => viewer(e, listed().includes(m) ? listed() : [m], m, { changed: () => refresh(m) }),
          },
          photo(e, m),
        ),
        app.owner && app.owner.selectButton(e, m, () => refresh(m)),
      );
      tiles.set(m, tile);
      return tile;
    };
    photos.replaceChildren(
      h(
        'div',
        { class: 'photos-head' },
        h('h2', {}, 'Photos'),
        app.owner &&
          h(
            'div',
            { class: 'seg-ctl' },
            h(
              'button',
              {
                'aria-pressed': String(all),
                onclick: () => {
                  showAll.set(e.id, true);
                  drawPhotos();
                },
              },
              `All (${e.media.length})`,
            ),
            only,
          ),
        app.owner &&
          h(
            'span',
            { class: 'hint' },
            all ? 'Select the ones you want people to see.' : 'These go in the copy you share.',
          ),
      ),
      ...(listed().length
        ? [...days].map(([day, items]) =>
            h(
              'div',
              { class: 'day' },
              h('h3', {}, day ? longDay(day) : 'No date'),
              h('div', { class: 'grid' }, items.map(tileFor)),
            ),
          )
        : [h('p', { class: 'hint pad' }, 'None selected yet. Go to All and press Select on the ones you like.')]),
    );
  }
  if (view !== 'reader') drawPhotos();

  const keys = (k: KeyboardEvent) => {
    if (viewerOpen() || typing(k) || k.metaKey || k.ctrlKey || k.altKey || document.querySelector('dialog[open]'))
      return;
    const to = k.key === 'ArrowLeft' ? prev : k.key === 'ArrowRight' ? next : null;
    if (to) {
      k.preventDefault();
      go({ id: to.id });
    }
  };
  document.addEventListener('keydown', keys);
  // Page Down and the space bar should scroll straight away.
  main.querySelector<HTMLElement>('.scroller')?.focus({ preventScroll: true });
  if (app.prefs.storyView === 'reader' && !paras.length && !app.owner)
    note('There’s no story for this one, so here are the photos.');
  return () => {
    voice?.stop();
    document.removeEventListener('keydown', keys);
  };
}
