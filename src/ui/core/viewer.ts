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
  let left = 0;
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
          tick(0);
        },
        step: move,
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
    left = app.prefs.journeySeconds;
    loaded = false;
    stage.querySelector('video')?.pause();
    const done = () => {
      loaded = true;
    };
    stage.replaceChildren(
      m.kind === 'video'
        ? h('video', {
            src: app.mediaUrl(e, m),
            controls: true,
            autoplay: running || !slides,
            onended: () => {
              if (running) move(1);
            },
          })
        : h('img', { src: app.mediaUrl(e, m), alt: `Photo from ${e.place}`, onload: done, onerror: done }),
    );
    label.textContent = `${m.day ? `${longDay(m.day)}, ` : ''}${at + 1} of ${list.length}`;
    if (app.owner && !slides) select.replaceChildren(app.owner.selectButton(e, m, changed));
    prev.disabled = !slides && at === 0;
    next.disabled = !slides && at === list.length - 1;
    const after = list[(at + 1) % list.length];
    if (after?.kind === 'photo') new Image().src = app.mediaUrl(e, after);
    tick(0);
  }
  function move(step: 1 | -1) {
    const to = slides ? (at + step + list.length) % list.length : at + step;
    if (!list[to]) return;
    at = to;
    draw();
  }
  function tick(seconds: number) {
    if (!controls) return;
    const photo = list[at].kind === 'photo';
    // Someone reading the list of shortcuts shouldn't miss anything.
    const waiting = !photo || !loaded || document.hidden || !!document.querySelector('dialog.help');
    if (running && !waiting) left -= seconds;
    controls.draw(running ? 'on' : 'paused', { left, waiting });
    if (left <= 0) move(1);
  }
  const timer = slides ? setInterval(() => tick(0.1), 100) : 0;
  const unwatch = onPrefs(() => {
    left = app.prefs.journeySeconds;
    tick(0);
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
