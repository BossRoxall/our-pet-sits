// The years and months beside the timeline. Each month in the list has a mark as
// wide as the number of sits in it. Click or drag to go there; the month being
// looked at stays lit while the list scrolls.
import { calm, h } from './dom.ts';
import { bend, widen } from './lens.ts';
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
    if (byKeys) aim(middle(i));
  }

  // ---------- the lens ----------
  let rest: { top: number; height: number }[] = []; // where each mark is with no lens
  let yearTops: number[] = [];
  let height = 0;
  let over = -1; // the one lit under the pointer
  let byKeys = false;
  let goal = 0;
  let at = 0;
  let want = 0;
  let strength = 0;
  let moving = 0;
  const reach = () => Math.min(90, height / 4);
  const middle = (i: number) => rest[i].top + rest[i].height / 2;
  const seen = (y: number) => bend(y, at, height, reach(), strength);
  function measure() {
    const r = track.getBoundingClientRect();
    height = r.height;
    for (const el of [...marks, ...years.values()]) el.style.transform = '';
    rest = marks.map((m) => {
      const b = m.getBoundingClientRect();
      return { top: b.top - r.top, height: b.height };
    });
    yearTops = [...years.values()].map((y) => y.getBoundingClientRect().top - r.top);
    bendAll();
  }
  function bendAll() {
    const off = strength < 0.004;
    marks.forEach((m, i) => {
      const { top, height: tall } = rest[i];
      if (off || !tall) {
        m.style.transform = '';
        return;
      }
      const a = seen(top);
      const wide = widen(top + tall / 2, at, reach(), strength);
      m.style.transform = `translateY(${(a - top).toFixed(2)}px) scale(${wide.toFixed(3)},${((seen(top + tall) - a) / tall).toFixed(3)})`;
    });
    let n = 0;
    for (const y of years.values()) {
      y.style.transform = off ? '' : `translateY(${(seen(yearTops[n]) - yearTops[n]).toFixed(2)}px)`;
      n++;
    }
    if (!tip.hidden && told >= 0) tip.style.top = `${track.offsetTop + seen(middle(told))}px`;
  }
  let before = 0;
  function glide(t: number) {
    const part = 1 - Math.exp(-Math.min(50, t - before || 8) / 45);
    before = t;
    strength += (want - strength) * part;
    // A pointer is followed exactly. The keys move in jumps, so there the lens slides.
    at = byKeys ? at + (goal - at) * part : goal;
    const still = Math.abs(want - strength) < 0.004 && Math.abs(goal - at) < 0.2;
    if (still) {
      strength = want;
      at = goal;
    }
    bendAll();
    moving = still ? 0 : requestAnimationFrame(glide);
  }
  /** Puts the lens over a height in the rail, or takes it away. */
  function aim(y: number | null) {
    if (y !== null) {
      goal = Math.max(0, Math.min(height, y));
      if (strength < 0.004) at = goal;
    }
    want = y === null || calm.matches ? 0 : 1;
    if (!moving && (want || strength)) {
      before = performance.now();
      moving = requestAnimationFrame(glide);
    }
  }
  function point(i: number) {
    if (i === over) return;
    marks[over]?.classList.remove('over');
    over = i;
    marks[i]?.classList.add('over');
  }
  const sized = new ResizeObserver(() => marks.length && measure());
  sized.observe(track);

  let fade = 0;
  let told = -1;
  function say(i: number, stay = false) {
    clearTimeout(fade);
    tip.textContent = label(months[i]);
    tip.hidden = false;
    told = i;
    tip.style.top = `${track.offsetTop + seen(middle(i))}px`;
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
  /** The month under the pointer, or the nearest one that has something in it, as they are drawn now. */
  const under = (e: PointerEvent) => {
    const y = e.clientY - track.getBoundingClientRect().top;
    const off = (i: number) => {
      const { top, height: tall } = rest[i];
      return Math.max(seen(top) - y, y - seen(top + tall), 0);
    };
    return stops.reduce((a, b) => (off(b) < off(a) ? b : a), stops[0]);
  };
  const follow = (e: PointerEvent) => {
    byKeys = false;
    aim(e.clientY - track.getBoundingClientRect().top);
    // Where the lens is headed, not where it still is.
    at = goal;
    const i = under(e);
    point(i);
    return i;
  };
  let dragging = false;
  box.addEventListener('pointerdown', (e) => {
    if (e.button || !stops.length) return;
    dragging = true;
    box.setPointerCapture(e.pointerId);
    const i = follow(e);
    go(i);
    say(i, true);
  });
  box.addEventListener('pointermove', (e) => {
    if (!stops.length) return;
    const i = follow(e);
    if (dragging && i !== asked) go(i);
    say(i, true);
  });
  const leave = () => {
    point(-1);
    tip.hidden = true;
    byKeys = box.matches(':focus-visible');
    aim(byKeys && now >= 0 ? middle(now) : null);
  };
  const drop = () => {
    dragging = false;
    if (!box.matches(':hover')) leave();
  };
  box.addEventListener('pointerup', drop);
  box.addEventListener('pointercancel', drop);
  box.addEventListener('pointerleave', () => {
    if (!dragging) leave();
  });
  box.addEventListener('focus', () => {
    byKeys = box.matches(':focus-visible') && over < 0;
    if (byKeys && now >= 0) aim(middle(now));
  });
  box.addEventListener('blur', () => {
    if (byKeys) aim(null);
    byKeys = false;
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
    byKeys = true;
    point(-1);
    go(i);
    aim(middle(i));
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
      over = told = -1;
      strength = want = 0;
      // Before it is on the page there is nothing to measure; the observer does it then.
      measure();
      look();
    },
    stop() {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(moving);
      sized.disconnect();
      clearTimeout(fade);
    },
  };
}
