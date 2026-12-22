// The bar of controls for something that moves on by itself: the journey under
// the map and the slideshow. It is always in the same place, so starting and
// stopping never moves anything.
import { choice, h, icon, iconButton } from './dom.ts';
import type { Shortcut } from './keys.ts';
import { app, setPrefs } from './state.ts';

interface Player {
  /** What it steps through: "stop" or "photo". */
  thing: string;
  /** The words on the play button before it has started. */
  start: string;
  toggle(): void;
  step(d: 1 | -1): void;
  /** Left out where Close does the same. */
  stop?(): void;
}
export function player({ thing, start, toggle, step, stop }: Player) {
  const play = h('button', { class: 'btn main play', onclick: toggle });
  const back = iconButton('left', `Previous ${thing}`, () => step(-1));
  const next = iconButton('right', `Next ${thing}`, () => step(1));
  const end = iconButton('stop', 'Stop', () => stop?.());
  const bar = h('i', {});
  const time = h(
    'div',
    { class: 'countdown', role: 'progressbar', 'aria-label': `Time left at this ${thing}`, 'aria-valuemin': '0' },
    bar,
  );
  const times = choice(
    `Seconds at each ${thing}`,
    [
      [5, '5s'],
      [10, '10s'],
      [30, '30s'],
    ],
    app.prefs.journeySeconds,
    (journeySeconds) => setPrefs({ journeySeconds }),
  );
  const box = h(
    'div',
    {
      class: 'player',
      role: 'group',
      'aria-label': `${thing === 'stop' ? 'Journey' : 'Slideshow'} controls`,
      // A mouse press leaves the focus where it was, so that Space always means play and pause.
      onmousedown: (e: Event) => e.preventDefault(),
    },
    time,
    h('div', { class: 'player-row' }, back, play, next, stop && end, times),
  );
  let was = '';
  return {
    box,
    draw(state: 'off' | 'on' | 'paused', { left, waiting = false }: { left: number; waiting?: boolean }) {
      const all = app.prefs.journeySeconds;
      bar.style.transform = `scaleX(${state === 'off' ? 0 : Math.max(0, Math.min(1, left / all)).toFixed(3)})`;
      const secs = String(Math.max(0, Math.ceil(left)));
      const key = `${state} ${waiting} ${secs} ${all}`;
      if (key === was) return;
      was = key;
      time.classList.toggle('waiting', state === 'paused' || waiting);
      time.setAttribute('aria-valuemax', String(all));
      time.setAttribute('aria-valuenow', state === 'off' ? '0' : secs);
      time.setAttribute('aria-valuetext', state === 'off' ? 'Not playing' : `${secs} seconds`);
      end.disabled = state === 'off';
      const text = state === 'on' ? 'Pause' : state === 'paused' ? 'Carry on' : start;
      if (play.textContent !== text) play.replaceChildren(icon(state === 'on' ? 'pause' : 'play'), h('span', {}, text));
      times
        .querySelectorAll('button')
        .forEach((b, i) => b.setAttribute('aria-pressed', String([5, 10, 30][i] === all)));
    },
    reach(d: 1 | -1, yes: boolean) {
      (d < 0 ? back : next).disabled = !yes;
    },
    keys: [
      { keys: ['ArrowLeft'], says: `Previous ${thing}`, run: () => step(-1) },
      { keys: ['ArrowRight'], says: `Next ${thing}`, run: () => step(1) },
      { keys: [' '], says: 'Play or pause', run: toggle },
    ] satisfies Shortcut[],
  };
}
