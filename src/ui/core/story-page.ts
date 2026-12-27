import type { Entry, MediaItem, StoryView } from '../../shared/types.ts';
import { findPet } from '../../shared/who.ts';
import { choice, h, icon, note } from './dom.ts';
import { useKeys } from './keys.ts';
import { ask } from './overlay.ts';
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
// Made out here: one made in the page would keep the whole page alive after it is left.
const nothingToAsk = async () => true;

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
  /** While photos are marked for removing, the view stays as it is. */
  const lockViews = (locked: boolean) =>
    views.querySelectorAll('button').forEach((b, n) => {
      b.disabled =
        locked ||
        (STORY_VIEWS[n][0] === 'gallery' && !e.media.length) ||
        (STORY_VIEWS[n][0] === 'reader' && !words.length);
    });
  lockViews(false);
  const slideshow = h('button', { class: 'btn', onclick: () => slides() }, icon('play'), 'Slideshow');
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
      app.owner?.statusBar(e),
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
        h('div', { class: 'row-tools views' }, views, e.media.length > 0 && slideshow),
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
  // Marking photos to give a tag or a pet to all at once, or to remove them.
  let mode: null | 'tags' | 'remove' = null;
  let lastMarked: MediaItem | null = null;
  let releaseMode = () => {};
  /** Photos are marked for removing, and anything that redraws the page would forget them. */
  const holding = () => mode === 'remove' && marked.size > 0;
  /** So that closing the window asks about them too. */
  const tell = () => app.owner?.holding(holding(), marked.size);
  /** A shared photo can't be removed. */
  const markable = (m: MediaItem) => mode !== 'remove' || !m.selected;
  const videos = () => e.media.filter((m) => m.kind === 'video');
  const now = () => {
    const it = app.owner ? showing.get(e.id) || 'all' : 'selected';
    // The button for videos is only there when there are others as well.
    const v = videos();
    return it === 'videos' && (!v.length || v.length === e.media.length) ? 'all' : it;
  };
  const listed = () => ({ all: e.media, selected: chosen(e), videos: videos() })[now()];
  const forget = async () => {
    if (!holding()) return true;
    const yes =
      (await ask(
        `Leave without removing the ${plural(marked.size, 'marked photo')}?`,
        ['Nothing has been removed. Only the marks are forgotten.'],
        [
          { text: 'Leave', value: 'yes' },
          { text: 'Keep them marked', value: '', main: true },
        ],
      )) === 'yes';
    // Forgotten now, so closing the window doesn't ask a second time.
    if (yes) app.owner?.holding(false, 0);
    return yes;
  };
  const done = async () => (await app.mayLeave()) && setMode(null);
  /** Draws the photos again where they were, with the focus on Done, or on the button of the mode that was `left`. */
  function redraw(left: typeof mode = null) {
    const page = photos.closest('.scroller');
    const at = page?.scrollTop || 0;
    drawPhotos();
    if (page) page.scrollTop = at;
    photos.querySelector<HTMLElement>(left ? `.to-${left}` : '.marks')?.focus({ preventScroll: true });
  }
  function setMode(next: typeof mode) {
    const left = mode;
    mode = next;
    marked.clear();
    lastMarked = null;
    tell();
    releaseMode();
    releaseMode = () => {};
    if (next === 'remove') {
      showing.set(e.id, 'all');
      // Each photo is a button, so these work by themselves. They are here for the list.
      releaseMode = useKeys('Removing photos', [
        { keys: [' ', 'Enter'], says: 'Mark or unmark this photo', elsewhere: true, run: () => false },
        {
          keys: ['Shift+ ', 'Shift+Enter'],
          says: 'Mark or unmark the run from the last one to this one',
          elsewhere: true,
          run: () => false,
        },
        { keys: ['Escape'], says: 'Done', run: done },
      ]);
    }
    redraw(next ? null : left);
  }
  function drawPhotos() {
    if (!e.media.length && mode) return setMode(null);
    lockViews(false);
    // In the Remove photos mode nothing opens full size.
    slideshow.disabled = mode === 'remove';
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
    // Only on the Shared list, and only while something is shared.
    const write = h(
      'button',
      {
        class: 'btn small main',
        onclick: () =>
          viewer(e, chosen(e), chosen(e)[0], { changed: refresh, caption: true, removed: () => app.render() }),
      },
      'Write captions',
    );
    const recount = () => {
      only.textContent = `Shared (${chosen(e).length})`;
      write.hidden = now() !== 'selected' || !chosen(e).length;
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
      if (mode) return;
      tile?.classList.toggle('shared', m.selected);
      // One that was just pressed has drawn itself, and keeps the keyboard.
      const tick = tile?.querySelector('.tick');
      if (tick !== document.activeElement) tick?.replaceWith(app.owner!.selectButton(e, m, () => refresh(m)));
      // In the Shared list a photo fades rather than vanishing, so nothing jumps
      // and a mistaken press can be taken back.
      tile?.classList.toggle('gone', now() === 'selected' && !m.selected);
    };
    const about = (m: MediaItem) =>
      `${m.kind}${m.time ? ` taken at ${m.time}` : ''}${m.caption ? `: ${m.caption}` : ''}`;
    const nameOf = (m: MediaItem) =>
      markable(m) ? `${mode ? 'Mark' : 'Open'} ${about(m)}` : `Shared, can’t remove ${about(m)}`;
    // The button above it says the same.
    const words = (m: MediaItem) => h('p', { class: 'caption', 'aria-hidden': 'true', hidden: !m.caption }, m.caption);
    const badge = (m: MediaItem) => {
      if (mode === 'tags') return h('span', { class: 'mark-box', 'aria-hidden': 'true' }, icon('check'));
      if (mode === 'remove')
        return markable(m)
          ? h('span', { class: 'mark-box', 'aria-hidden': 'true' }, icon('bin'))
          : h('span', { class: 'no-remove', 'aria-hidden': 'true' }, 'Shared, can’t remove');
      return app.owner && app.owner.selectButton(e, m, () => refresh(m));
    };
    const tileFor = (m: MediaItem) => {
      const tile = h(
        'div',
        { class: `tile${app.owner && m.selected && mode !== 'tags' ? ' shared' : ''}` },
        h(
          'button',
          {
            class: 'open',
            'aria-label': nameOf(m),
            'aria-disabled': !markable(m) && 'true',
            onclick: (k: MouseEvent) =>
              mode
                ? mark(m, k.shiftKey)
                : viewer(e, listed().includes(m) ? listed() : [m], m, {
                    changed: refresh,
                    removed: () => app.render(),
                  }),
          },
          photo(e, m),
        ),
        badge(m),
        app.owner?.photoMark(m),
        words(m),
      );
      tiles.set(m, tile);
      return tile;
    };
    const together =
      mode === 'tags'
        ? app.owner!.labels(
            () => e,
            () => [...marked],
            (list) => {
              for (const m of list) refresh(m);
            },
            true,
          )
        : null;
    app.mayLeave = mode === 'remove' ? forget : together?.mayLeave || (async () => true);
    const count = h(mode === 'remove' ? 'span' : 'strong', { role: 'status' });
    const trash = h('button', {
      class: 'btn small main danger',
      hidden: true,
      onclick: async () => {
        const list = [...marked];
        const gone = await app.owner!.trash(e, list);
        // Kept marked: those that failed, unless they turned out to be shared.
        for (const m of list) if (gone.includes(m.name) || m.selected) marked.delete(m);
        lastMarked = null;
        redraw();
      },
    });
    const showMarks = () => {
      if (mode === 'remove') {
        count.textContent = `Removing photos: ${marked.size} marked`;
        const n = marked.size;
        trash.hidden = !n;
        trash.textContent = [...marked].every((m) => app.owner!.isAway(m))
          ? `Take ${n} out`
          : `Move ${n} to the ${app.owner!.trashWord}`;
      } else
        count.textContent = marked.size
          ? `${plural(marked.size, 'photo')} marked`
          : 'Click photos to mark them. Hold Shift for a whole run.';
      for (const [m, tile] of tiles) {
        tile.classList.toggle(mode === 'remove' ? 'marked-remove' : 'marked', marked.has(m));
        tile.querySelector('.open')?.setAttribute('aria-pressed', String(marked.has(m)));
      }
      lockViews(holding());
      tell();
      together?.draw();
    };
    function mark(m: MediaItem, run: boolean) {
      if (!markable(m)) return;
      const list = listed();
      const on = !marked.has(m);
      const from = lastMarked ? list.indexOf(lastMarked) : -1;
      const to = list.indexOf(m);
      for (const x of run && from >= 0 ? list.slice(Math.min(from, to), Math.max(from, to) + 1) : [m])
        if (markable(x)) on ? marked.add(x) : marked.delete(x);
      lastMarked = m;
      showMarks();
    }
    const allOrNone = () =>
      h(
        'button',
        {
          class: 'btn small',
          onclick: () => {
            const can = listed().filter(markable);
            const all = marked.size < can.length;
            for (const m of can) all ? marked.add(m) : marked.delete(m);
            showMarks();
          },
        },
        'All or none',
      );
    const markHead = () =>
      h(
        'div',
        { class: 'photos-head marking' },
        h('h2', {}, 'Tags and pets'),
        count,
        h(
          'div',
          { class: 'row-tools' },
          allOrNone(),
          h('button', { class: 'btn small main marks', onclick: done }, 'Done'),
        ),
        together!.box,
      );
    const removeHead = () =>
      h(
        'div',
        { class: 'photos-head removing' },
        h('h2', {}, count),
        h(
          'span',
          { class: 'hint' },
          listed().some(markable)
            ? 'Click photos to mark them. Hold Shift for a whole run. Click again to unmark.'
            : 'Every photo here is shared. Stop sharing one to remove it.',
        ),
        h(
          'div',
          { class: 'row-tools' },
          allOrNone(),
          trash,
          h('button', { class: 'btn small marks', onclick: done }, 'Done'),
        ),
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
            videos().length > 0 && videos().length < e.media.length && show('videos', `Videos (${videos().length})`),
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
            h('button', { class: 'btn small to-tags', onclick: () => setMode('tags') }, 'Tags and pets'),
            h('button', { class: 'btn small to-remove', onclick: () => setMode('remove') }, 'Remove photos'),
            write,
            app.owner.photoTools(e),
          ),
      );
    photos.replaceChildren(
      mode === 'tags' ? markHead() : mode === 'remove' ? removeHead() : usualHead(),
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
    if (mode) showMarks();
  }
  if (view !== 'reader') drawPhotos();

  const release = useKeys('Story', [
    { keys: ['ArrowLeft'], says: 'Previous entry', run: () => !holding() && prev && go({ id: prev.id }) },
    { keys: ['ArrowRight'], says: 'Next entry', run: () => !holding() && next && go({ id: next.id }) },
  ]);
  if (app.prefs.storyView === 'reader' && !words.length && !app.owner)
    note('There’s no story for this one, so here are the photos.');
  return () => {
    voice?.stop();
    release();
    releaseMode();
    // Not a question left behind for a page that has no photos drawn.
    app.mayLeave = nothingToAsk;
    app.owner?.holding(false);
    leaveStrip();
  };
}
