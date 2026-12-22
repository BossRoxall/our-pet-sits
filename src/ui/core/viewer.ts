// One photo or video filling the window. As a slideshow it fills the screen and moves on by itself.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { choice, h, icon } from './dom.ts';
import { app, setPrefs } from './state.ts';
import { longDay } from './words.ts';

let closeOpen: (() => void) | null = null;
export const closeViewer = () => closeOpen?.();
export const viewerOpen = () => !!closeOpen;

export function viewer(e: Entry, list: MediaItem[], first: MediaItem, { slides = false, changed = () => {} } = {}) {
  closeViewer();
  let at = Math.max(0, list.indexOf(first));
  let running = slides;
  let left = 0;
  const before = document.activeElement as HTMLElement | null;
  const stage = h('div', { class: 'stage' });
  const label = h('p', { 'aria-live': 'polite' });
  const bar = h('i', {});
  const select = h('span', {});
  const prev = h('button', { class: 'arrow', 'aria-label': 'Previous photo', onclick: () => move(-1) }, icon('left'));
  const next = h('button', { class: 'arrow', 'aria-label': 'Next photo', onclick: () => move(1) }, icon('right'));
  const pause = h('button', {
    class: 'btn',
    onclick: () => {
      running = !running;
      said();
    },
  });
  const said = () => pause.replaceChildren(icon(running ? 'pause' : 'play'), running ? 'Pause' : 'Play');
  const box = h(
    'div',
    {
      class: `viewer${slides ? ' slides' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': `Photos from ${e.place}`,
    },
    h(
      'div',
      { class: 'top' },
      label,
      slides && pause,
      slides &&
        choice(
          'Time for each photo',
          [
            [5, '5s'],
            [10, '10s'],
            [30, '30s'],
          ],
          app.prefs.journeySeconds,
          (journeySeconds) => {
            setPrefs({ journeySeconds });
            left = journeySeconds;
          },
        ),
      select,
      h('button', { class: 'btn', onclick: () => close() }, 'Close'),
    ),
    prev,
    stage,
    next,
    slides && h('div', { class: 'countdown' }, bar),
  );

  function draw() {
    const m = list[at];
    left = app.prefs.journeySeconds;
    stage.querySelector('video')?.pause();
    stage.replaceChildren(
      m.kind === 'video'
        ? h('video', {
            src: app.mediaUrl(e, m),
            controls: true,
            autoplay: true,
            onended: () => {
              if (running) move(1);
            },
          })
        : h('img', { src: app.mediaUrl(e, m), alt: `Photo from ${e.place}` }),
    );
    label.textContent = `${m.day ? `${longDay(m.day)}, ` : ''}${at + 1} of ${list.length}`;
    if (app.owner && !slides) select.replaceChildren(app.owner.selectButton(e, m, changed));
    prev.disabled = !slides && at === 0;
    next.disabled = !slides && at === list.length - 1;
    const after = list[(at + 1) % list.length];
    if (after?.kind === 'photo') new Image().src = app.mediaUrl(e, after);
  }
  function move(step: number) {
    const to = slides ? (at + step + list.length) % list.length : at + step;
    if (!list[to]) return;
    at = to;
    draw();
  }
  const timer = slides
    ? setInterval(() => {
        if (running && list[at].kind === 'photo' && !document.hidden) left -= 0.1;
        bar.style.transform = `scaleX(${list[at].kind === 'photo' ? left / app.prefs.journeySeconds : 0})`;
        if (left <= 0) move(1);
      }, 100)
    : 0;

  const keys = (k: KeyboardEvent) => {
    if (k.key === 'Escape') close();
    else if (k.key === 'ArrowLeft') move(-1);
    else if (k.key === 'ArrowRight') move(1);
    else if (k.key === ' ' && slides && !(document.activeElement instanceof HTMLButtonElement)) pause.click();
    else if (k.key === 'Tab') {
      const f = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), video')];
      f[(f.indexOf(document.activeElement as HTMLElement) + (k.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    } else return;
    k.preventDefault();
    k.stopPropagation();
  };
  const leftFull = () => {
    if (!document.fullscreenElement && closeOpen === close) close();
  };
  function close() {
    closeOpen = null;
    clearInterval(timer);
    document.removeEventListener('keydown', keys, true);
    document.removeEventListener('fullscreenchange', leftFull);
    if (document.fullscreenElement) document.exitFullscreen();
    box.remove();
    if (before?.isConnected) before.focus({ preventScroll: true });
  }
  closeOpen = close;
  document.addEventListener('keydown', keys, true);
  document.body.append(box);
  said();
  draw();
  next.focus();
  if (slides)
    box
      .requestFullscreen?.()
      .then(() => document.addEventListener('fullscreenchange', leftFull))
      .catch(() => {});
}
