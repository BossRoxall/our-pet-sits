// One photo or video filling the window. As a slideshow it fills the screen and moves on by itself.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { h, iconButton } from './dom.ts';
import { helpButton } from './help.ts';
import { dialog } from './overlay.ts';
import { player } from './player.ts';
import { app, onPrefs } from './state.ts';
import { longDay } from './words.ts';

let closeOpen: (() => void) | null = null;
export const closeViewer = () => closeOpen?.();

export function viewer(e: Entry, list: MediaItem[], first: MediaItem, { slides = false, changed = () => {} } = {}) {
  closeViewer();
  let at = Math.max(0, list.indexOf(first));
  let running = slides;
  let loaded = false;
  const stage = h('div', { class: 'stage' });
  const label = h('p', { 'aria-live': 'polite' });
  const select = h('span', {});
  const prev = iconButton('left', 'Previous photo', () => move(-1), { class: 'arrow' });
  const next = iconButton('right', 'Next photo', () => move(1), { class: 'arrow' });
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
    h(
      'div',
      { class: 'top' },
      label,
      select,
      helpButton(),
      h('button', { class: 'btn', onclick: () => d.close() }, 'Close'),
    ),
    prev,
    stage,
    next,
    controls?.box,
  );

  function draw() {
    const m = list[at];
    loaded = false;
    controls?.begin();
    stage.querySelector('video')?.pause();
    if (m.kind === 'video') {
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
      const img = h('img', { src: app.mediaUrl(e, m), alt: `Photo from ${e.place}` });
      const swap = () => {
        if (list[at] === m && !img.isConnected) stage.replaceChildren(img);
      };
      const slow = setTimeout(swap, 400);
      img
        .decode()
        .catch(() => {})
        .then(() => {
          clearTimeout(slow);
          swap();
          if (list[at] !== m) return;
          loaded = true;
          tick();
        });
    }
    label.textContent = `${m.day ? `${longDay(m.day)}, ` : ''}${at + 1} of ${list.length}`;
    if (app.owner && !slides) select.replaceChildren(app.owner.selectButton(e, m, changed));
    prev.disabled = !slides && at === 0;
    next.disabled = !slides && at === list.length - 1;
    const after = list[(at + 1) % list.length];
    if (after?.kind === 'photo') new Image().src = app.mediaUrl(e, after);
    tick();
  }
  function move(step: 1 | -1) {
    const to = slides ? (at + step + list.length) % list.length : at + step;
    if (!list[to]) return;
    at = to;
    draw();
  }
  function tick() {
    if (!controls) return;
    const photo = list[at].kind === 'photo';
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
  const d = dialog(slides ? `Slideshow of ${e.place}` : `Photos from ${e.place}`, [full], {
    class: 'viewer-dialog',
    bare: true,
    first: true,
    keysTitle: slides ? 'Slideshow' : 'Photos',
    keys: controls?.keys || [
      { keys: ['ArrowLeft'], says: 'Previous photo', run: () => move(-1) },
      { keys: ['ArrowRight'], says: 'Next photo', run: () => move(1) },
    ],
    closed: () => {
      closeOpen = null;
      clearInterval(timer);
      controls?.end();
      unwatch();
      stage.querySelector('video')?.pause();
      document.removeEventListener('fullscreenchange', leftFull);
      if (document.fullscreenElement) document.exitFullscreen();
    },
  });
  closeOpen = () => d.close();
  draw();
  full.focus();
  if (slides)
    full
      .requestFullscreen?.()
      .then(() => document.addEventListener('fullscreenchange', leftFull))
      .catch(() => {});
}
