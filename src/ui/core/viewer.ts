// One photo or video filling the window. As a slideshow it fills the screen and moves on by itself.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { h, iconButton } from './dom.ts';
import { helpButton } from './help.ts';
import { dialog } from './overlay.ts';
import { petNames } from './pets.ts';
import { altText } from './photos.ts';
import { player } from './player.ts';
import { app, go, onPrefs, type Shot } from './state.ts';
import { longDay } from './words.ts';

let closeOpen: (() => void) | null = null;
export const closeViewer = () => closeOpen?.();

interface Options {
  slides?: boolean;
  /** Start with the keyboard in the caption box, ready to type. */
  caption?: boolean;
  changed?: (m: MediaItem) => void;
  closed?: () => void;
  /** Called once one has been taken out of its entry from here. Without it, nothing here takes one out. */
  removed?: (m: MediaItem) => void;
}
export const viewer = (e: Entry, list: MediaItem[], first: MediaItem, options: Options = {}) =>
  viewShots(
    list.map((m) => ({ e, m })),
    first,
    `${options.slides ? 'Slideshow of' : 'Photos from'} ${e.place}`,
    options,
  );

/** Photos that can be from several sits. Then each says where it is from, and leads to that story. */
export function viewShots(
  list: Shot[],
  first: MediaItem,
  title: string,
  { slides = false, caption = false, changed = () => {}, closed = () => {}, removed }: Options = {},
) {
  closeViewer();
  const mixed = list.some((x) => x.e !== list[0].e);
  let at = Math.max(
    0,
    list.findIndex((x) => x.m === first),
  );
  let running = slides;
  let loaded = false;
  const stage = h('div', { class: 'stage' });
  const label = h('p', { 'aria-live': 'polite' });
  const select = h('span', { class: 'row-tools' });
  const words = h('p', { class: 'caption', role: 'status' });
  const notice = h('div', { class: 'notice' });
  const about = app.owner && !slides ? app.owner.aboutPhoto(() => step(1), changed) : null;
  const prev = iconButton('left', 'Previous photo', () => turn(-1), { class: 'arrow' });
  const next = iconButton('right', 'Next photo', () => turn(1), { class: 'arrow' });
  const controls = slides
    ? player({
        thing: 'photo',
        start: 'Play',
        toggle: () => {
          running = !running;
          const video = stage.querySelector('video');
          if (video) running ? video.play().catch(() => {}) : video.pause();
          tick();
        },
        step: move,
        done: () => move(1),
      })
    : null;
  // The screen is filled by what is inside the dialog, because a dialog itself can't be.
  const full = h(
    'div',
    {
      class: `viewer${slides ? ' slides' : ''}`,
      tabindex: '-1',
      autofocus: true,
      // As in the player: a mouse press leaves the keys with the photo.
      onmousedown: (m: Event) => {
        if ((m.target as Element).closest('button')) m.preventDefault();
      },
    },
    h('div', { class: 'top' }, label, select, helpButton(), h('button', { class: 'btn', onclick: leave }, 'Close')),
    prev,
    stage,
    next,
    app.owner && notice,
    about ? about.box : words,
    controls?.box,
  );

  // A finger drawn across a photo turns to the next one. Not while two are zooming in, or a video is being wound.
  let from: { x: number; y: number } | null = null;
  stage.addEventListener('touchstart', (e) => {
    const [t] = e.touches;
    const video = stage.querySelector('video')?.getBoundingClientRect();
    const winding = video && t.clientY > video.bottom - Math.max(70, video.height / 4);
    const near = (window.visualViewport?.scale ?? 1) > 1.05;
    from = e.touches.length === 1 && !winding && !near ? { x: t.clientX, y: t.clientY } : null;
  });
  stage.addEventListener('touchend', (e) => {
    const [t] = e.changedTouches;
    if (!from) return;
    const [x, y] = [t.clientX - from.x, t.clientY - from.y];
    from = null;
    if (Math.abs(x) > 45 && Math.abs(x) > 1.5 * Math.abs(y)) turn(x < 0 ? 1 : -1);
  });

  function draw() {
    const { e, m } = list[at];
    loaded = false;
    controls?.begin();
    stage.querySelector('video')?.pause();
    // Taken out from here, it closes, and the page that opened it draws itself again.
    const gone =
      removed && !slides
        ? () => {
            d.close();
            removed(m);
          }
        : null;
    if (app.owner) notice.replaceChildren(app.owner.notFoundNote(e, m, gone));
    if (app.owner?.isAway(m)) fetchAway(e, m);
    else if (m.kind === 'video') {
      stage.replaceChildren(
        h('video', {
          src: app.mediaUrl(e, m),
          controls: true,
          autoplay: running || !slides,
          onended: () => {
            if (running) move(1);
          },
        }),
      );
    } else {
      // The last photo stays until this one is ready to draw, so there is no flash of nothing in between.
      const img = h('img', { src: app.mediaUrl(e, m), alt: altText(e, m) });
      const swap = () => {
        if (list[at].m === m && !img.isConnected) stage.replaceChildren(img);
      };
      const slow = setTimeout(swap, 400);
      img
        .decode()
        .catch(() => {})
        .then(() => {
          clearTimeout(slow);
          swap();
          if (list[at].m !== m) return;
          loaded = true;
          tick();
        });
    }
    label.textContent = `${mixed ? `${e.place}, ` : ''}${m.day ? `${longDay(m.day)}, ` : ''}${at + 1} of ${list.length}`;
    const marks = slides ? '' : [petNames(m).join(', '), (m.tags || []).join(', ')].filter(Boolean).join('. ');
    words.replaceChildren(m.caption || '', marks ? h('small', {}, marks) : '');
    words.hidden = !m.caption && !marks;
    about?.show(e, m);
    if (!slides)
      select.replaceChildren(
        ...(mixed ? [h('button', { class: 'btn', onclick: () => read(e) }, 'Read the story')] : []),
        ...(app.owner ? [app.owner.selectButton(e, m, () => changed(m))] : []),
      );
    prev.disabled = !slides && at === 0;
    next.disabled = !slides && at === list.length - 1;
    const after = list[(at + 1) % list.length];
    if (after?.m.kind === 'photo') new Image().src = app.mediaUrl(after.e, after.m);
    tick();
  }
  /** One that is kept in Photos: its small picture first, until the full one comes from there or from iCloud. */
  function fetchAway(e: Entry, m: MediaItem) {
    const still = () => list[at].m === m && full.isConnected;
    const says = h('p', { class: 'getting', role: 'status' });
    const small = h('img', { src: app.thumbUrl(e, m), alt: altText(e, m) });
    small.onerror = () => small.remove();
    const box = h('div', { class: 'away' }, small, says);
    stage.replaceChildren(box);
    // Most are here at once, and then there is nothing to say.
    const slow = setTimeout(() => {
      says.textContent = `Getting the full ${m.kind} from Photos`;
    }, 700);
    const ready = () => {
      clearTimeout(slow);
      if (!still()) return;
      loaded = true;
      tick();
    };
    const failed = async () => {
      clearTimeout(slow);
      const text = await app.owner!.whyAway(e, m);
      if (still())
        says.replaceChildren(text, h('button', { class: 'btn', onclick: () => fetchAway(e, m) }, 'Try again'));
      ready(); // a slideshow goes on with the small one
    };
    if (m.kind === 'photo') {
      const img = h('img', { alt: altText(e, m) });
      img.src = app.mediaUrl(e, m);
      img.decode().then(() => {
        if (still()) stage.replaceChildren(img);
        ready();
      }, failed);
      return;
    }
    const video = h('video', {
      controls: true,
      autoplay: running || !slides,
      onloadeddata: () => {
        if (still()) stage.replaceChildren(video);
        ready();
      },
      onerror: () => failed().then(() => still() && running && move(1)),
      onended: () => {
        if (running) move(1);
      },
    });
    video.src = app.mediaUrl(e, m);
  }
  function step(by: 1 | -1) {
    const to = slides ? (at + by + list.length) % list.length : at + by;
    if (!list[to]) return false;
    at = to;
    draw();
    return true;
  }
  function move(by: 1 | -1) {
    step(by);
  }
  async function turn(by: 1 | -1) {
    if (!about || (await about.mayLeave())) step(by);
  }
  async function leave() {
    if (!about || (await about.mayLeave())) d.close();
  }
  async function read(e: Entry) {
    if (about && !(await about.mayLeave())) return;
    d.close();
    const { page } = app.view;
    go({ page: 'story', id: e.id, from: page === 'story' || page === 'form' ? app.view.from : page });
  }
  function tick() {
    if (!controls) return;
    const photo = list[at].m.kind === 'photo';
    // Someone reading the list of shortcuts shouldn't miss anything.
    const waiting = !photo || !loaded || document.hidden || !!document.querySelector('dialog.help');
    controls.draw(running ? 'on' : 'paused', waiting);
  }
  // Only to notice the list of shortcuts opening, or the window being hidden.
  const timer = slides ? setInterval(tick, 250) : 0;
  const unwatch = onPrefs(() => {
    tick();
  });

  const leftFull = () => {
    if (!document.fullscreenElement && !document.querySelector('dialog.help')) d.close();
  };
  const d = dialog(title, [full], {
    class: 'viewer-dialog',
    bare: true,
    first: true,
    mayClose: () => about?.mayLeave() ?? true,
    keysTitle: slides ? 'Slideshow' : 'Photos',
    keys: controls?.keys || [
      { keys: ['ArrowLeft'], says: 'Previous photo', run: () => turn(-1) },
      { keys: ['ArrowRight'], says: 'Next photo', run: () => turn(1) },
      ...(about
        ? [{ keys: ['c'], says: 'Write a caption', run: () => about.box.querySelector('input')?.focus() }]
        : []),
    ],
    closed: () => {
      closeOpen = null;
      clearInterval(timer);
      controls?.end();
      unwatch();
      stage.querySelector('video')?.pause();
      document.removeEventListener('fullscreenchange', leftFull);
      if (document.fullscreenElement) document.exitFullscreen();
      closed();
    },
  });
  closeOpen = () => d.close();
  draw();
  const typing = caption && about?.box.querySelector('input');
  if (typing) typing.focus();
  else full.focus();
  // As a Mac fills the screen it takes the keyboard from the window. The app takes it back, but a web page
  // can't, so with a mouse and keys a shared copy fills only the browser's window.
  if (slides && (app.owner || matchMedia('(pointer: coarse)').matches))
    full
      .requestFullscreen?.()
      .then(() => document.addEventListener('fullscreenchange', leftFull))
      .catch(() => {});
}
