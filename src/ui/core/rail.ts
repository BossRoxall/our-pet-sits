// The years and months beside the timeline. Each month in the list has a mark as
// wide as the number of sits in it. Click or drag to go there; the month being
// looked at stays lit while the list scrolls.
import { h } from './dom.ts';
import { longMonth, plural } from './words.ts';

export interface RailItem {
  /** "2022-05" */
  month: string;
  sit: boolean;
  row: HTMLElement;
}
const label = (m: string) => longMonth(`${m}-01`);

export function rail(list: HTMLElement) {
  let items: RailItem[] = [];
  let months: string[] = []; // every month of each year shown, in order
  let stops: number[] = []; // which of them have something in the list
  let now = -1;
  let asked = -1; // where someone chose to go; kept while the end of the list stops it reaching the top
  let marks: HTMLElement[] = [];
  let years = new Map<string, HTMLElement>();
  const tip = h('span', { class: 'rail-tip', hidden: true });
  const track = h('div', { class: 'rail-track' });
  const box = h(
    'div',
    {
      class: 'rail',
      role: 'slider',
      tabindex: '0',
      'aria-label': 'Go to a month',
      'aria-orientation': 'vertical',
    },
    track,
    tip,
  );

  const first = (i: number) => items.find((x) => x.month === months[i]);
  const sits = (i: number) => items.filter((x) => x.month === months[i] && x.sit).length;
  const headHeight = () => list.querySelector<HTMLElement>('.year-head')?.offsetHeight || 0;

  function light(i: number) {
    if (i === now || i < 0) return;
    marks[now]?.classList.remove('now');
    if (months[now]?.slice(0, 4) !== months[i].slice(0, 4))
      years.get(months[now]?.slice(0, 4) || '')?.classList.remove('now');
    now = i;
    marks[i].classList.add('now');
    years.get(months[i].slice(0, 4))?.classList.add('now');
    box.setAttribute('aria-valuenow', String(stops.indexOf(i)));
    const n = sits(i);
    box.setAttribute('aria-valuetext', `${label(months[i])}${n ? `, ${plural(n, 'sit')}` : ''}`);
  }
  let fade = 0;
  function say(i: number, stay = false) {
    clearTimeout(fade);
    tip.textContent = label(months[i]);
    tip.hidden = false;
    tip.style.top = `${((i + 0.5) / months.length) * 100}%`;
    if (!stay)
      fade = window.setTimeout(() => {
        tip.hidden = true;
      }, 900);
  }

  /** Which month is at the top of the list now. */
  function look() {
    if (!items.length) return;
    const line = list.getBoundingClientRect().top + headHeight() + 8;
    const end = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
    if (asked >= 0) {
      const at = first(asked)!.row.getBoundingClientRect();
      if (end && at.top < list.getBoundingClientRect().bottom && at.bottom > line) return light(asked);
      if (Math.abs(at.top - line) > 30) asked = -1;
    }
    const seen = items.find((x) => x.row.getBoundingClientRect().bottom > line) || items[items.length - 1];
    light(months.indexOf((end && asked < 0 ? items[items.length - 1] : seen).month));
  }
  let frame = 0;
  let quiet = 0; // a new list isn't someone scrolling
  const scrolled = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const was = now;
      look();
      if (now !== was && !dragging && performance.now() > quiet) say(now);
    });
  };
  list.addEventListener('scroll', scrolled, { passive: true });
  // Rows drawn on the way can change height after the last movement.
  list.addEventListener('scrollend', scrolled);

  function go(i: number) {
    const to = first(i);
    if (!to) return;
    asked = i;
    light(i);
    // Rows that were never on screen only have a guessed height, so look again once they are drawn.
    const settle = (n: number) => {
      const off = to.row.getBoundingClientRect().top - list.getBoundingClientRect().top - headHeight();
      if (Math.abs(off) > 1) list.scrollTop += off;
      if (n && asked === i) requestAnimationFrame(() => settle(n - 1));
    };
    settle(4);
  }
  /** The month under the pointer, or the nearest one that has something in it. */
  const under = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    const i = Math.floor(((e.clientY - r.top) / r.height) * months.length);
    return stops.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a), stops[0]);
  };
  let dragging = false;
  box.addEventListener('pointerdown', (e) => {
    if (e.button || !stops.length) return;
    dragging = true;
    box.setPointerCapture(e.pointerId);
    const i = under(e);
    go(i);
    say(i, true);
  });
  box.addEventListener('pointermove', (e) => {
    if (!stops.length) return;
    const i = under(e);
    if (dragging && i !== asked) go(i);
    say(i, true);
  });
  const drop = () => {
    dragging = false;
  };
  box.addEventListener('pointerup', drop);
  box.addEventListener('pointercancel', drop);
  box.addEventListener('pointerleave', () => {
    if (!dragging) tip.hidden = true;
  });
  box.addEventListener('keydown', (k) => {
    if (k.metaKey || k.ctrlKey || k.altKey) return;
    const at = stops.indexOf(now);
    const year = (d: 1 | -1) => {
      const y = months[now].slice(0, 4);
      const other =
        d > 0 ? stops.find((s) => months[s].slice(0, 4) > y) : stops.findLast((s) => months[s].slice(0, 4) < y);
      if (other === undefined) return d > 0 ? stops[stops.length - 1] : stops[0];
      return stops.find((s) => months[s].slice(0, 4) === months[other].slice(0, 4))!;
    };
    const to = {
      ArrowUp: () => stops[Math.max(0, at - 1)],
      ArrowLeft: () => stops[Math.max(0, at - 1)],
      ArrowDown: () => stops[Math.min(stops.length - 1, at + 1)],
      ArrowRight: () => stops[Math.min(stops.length - 1, at + 1)],
      PageUp: () => year(-1),
      PageDown: () => year(1),
      Home: () => stops[0],
      End: () => stops[stops.length - 1],
    }[k.key];
    if (!to || !stops.length) return;
    k.preventDefault();
    k.stopPropagation();
    const i = to();
    go(i);
    say(i);
  });

  return {
    box,
    /** Draws the rail again for what the list shows now. */
    show(next: RailItem[]) {
      items = next;
      quiet = performance.now() + 300;
      now = asked = -1;
      const shown = [...new Set(items.map((x) => x.month.slice(0, 4)))];
      months = shown.flatMap((y) => Array.from({ length: 12 }, (_, m) => `${y}-${String(m + 1).padStart(2, '0')}`));
      const have = new Set(items.map((x) => x.month));
      stops = months.flatMap((m, i) => (have.has(m) ? [i] : []));
      const most = Math.max(1, ...stops.map(sits));
      marks = months.map((m, i) => {
        const n = sits(i);
        return h('i', {
          class: n ? 'sits' : have.has(m) ? 'other' : null,
          style: n ? `width:${35 + (65 * n) / most}%` : null,
        });
      });
      years = new Map(shown.map((y) => [y, h('span', {}, y)]));
      track.replaceChildren(
        ...shown.map((y, n) =>
          h(
            'div',
            { class: 'rail-year' },
            years.get(y),
            h('div', { class: 'rail-months' }, marks.slice(n * 12, n * 12 + 12)),
          ),
        ),
      );
      tip.hidden = true;
      box.hidden = stops.length < 2;
      box.setAttribute('aria-valuemin', '0');
      box.setAttribute('aria-valuemax', String(Math.max(0, stops.length - 1)));
      look();
    },
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(fade);
    },
  };
}
