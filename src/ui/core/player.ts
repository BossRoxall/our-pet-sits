// The bar of controls for something that moves on by itself: the journey under
// the map and the slideshow. It is always in the same place, so starting and
// stopping never moves anything.
import { calm, choice, h, icon, iconButton } from './dom.ts';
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
  /** The time is up. */
  done(): void;
}
export function player({ thing, start, toggle, step, stop, done }: Player) {
  const play = h('button', { class: 'btn main play', onclick: toggle });
  const back = iconButton('left', `Previous ${thing}`, () => step(-1));
  const next = iconButton('right', `Next ${thing}`, () => step(1));
  const end = iconButton('stop', 'Stop', () => stop?.());
  const bar = h('i', {});
  const time = h(
    'div',
    { class: 'progress', role: 'progressbar', 'aria-label': `Time at this ${thing}`, 'aria-valuemin': '0' },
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

  // The line is the clock. The browser moves it without any help from here, and its end is what
  // moves things on, so what is seen and what happens can't drift apart.
  let line: Animation | null = null;
  let seconds = 0;
  let speak = 0;
  // With less motion asked for, it goes up once a second.
  const timing = () => ({
    duration: seconds * 1000,
    easing: calm.matches ? `steps(${seconds}, end)` : 'linear',
    fill: 'both' as const,
  });
  const spent = () => Number(line?.currentTime || 0) / 1000;
  const say = () => {
    const n = Math.floor(spent());
    time.setAttribute('aria-valuemax', String(app.prefs.journeySeconds));
    time.setAttribute('aria-valuenow', String(n));
    time.setAttribute('aria-valuetext', line ? `${n} of ${app.prefs.journeySeconds} seconds` : 'Not playing');
  };
  function run(on: boolean) {
    clearInterval(speak);
    if (line && line.playState !== 'finished') {
      if (seconds !== app.prefs.journeySeconds) {
        // A new speed carries on from the same part of the way along.
        const part = spent() / seconds;
        seconds = app.prefs.journeySeconds;
        line.effect!.updateTiming(timing());
        line.currentTime = part * seconds * 1000;
      }
      if (on && line.playState !== 'running') line.play();
      if (!on && line.playState !== 'paused') line.pause();
      if (on) speak = window.setInterval(say, 1000);
    }
    say();
  }
  let was = '';
  return {
    box,
    /** Starts the time at a new stop or photo. It runs once draw says so. */
    begin() {
      line?.cancel();
      seconds = app.prefs.journeySeconds;
      line = bar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], timing());
      line.pause();
      line.onfinish = done;
    },
    empty() {
      line?.cancel();
      line = null;
    },
    draw(state: 'off' | 'on' | 'paused', waiting = false) {
      run(state === 'on' && !waiting);
      const key = `${state} ${waiting} ${app.prefs.journeySeconds}`;
      if (key === was) return;
      was = key;
      box.classList.toggle('going', state === 'on');
      time.classList.toggle('waiting', state === 'paused' || waiting);
      end.disabled = state === 'off';
      const text = state === 'on' ? 'Pause' : state === 'paused' ? 'Carry on' : start;
      if (play.textContent !== text) play.replaceChildren(icon(state === 'on' ? 'pause' : 'play'), h('span', {}, text));
      times
        .querySelectorAll('button')
        .forEach((b, i) => b.setAttribute('aria-pressed', String([5, 10, 30][i] === app.prefs.journeySeconds)));
    },
    reach(d: 1 | -1, yes: boolean) {
      (d < 0 ? back : next).disabled = !yes;
    },
    /** When leaving the page. */
    end() {
      line?.cancel();
      clearInterval(speak);
    },
    keys: [
      { keys: ['ArrowLeft'], says: `Previous ${thing}`, run: () => step(-1) },
      { keys: ['ArrowRight'], says: `Next ${thing}`, run: () => step(1) },
      { keys: [' '], says: 'Play or pause', run: toggle },
    ] satisfies Shortcut[],
  };
}
