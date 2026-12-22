// The strip of years under the globe: click a stay to go to it, or drag across to choose dates.
import type { Range } from '../../shared/search.ts';
import type { Entry } from '../../shared/types.ts';
import { h, icon } from './dom.ts';
import { firstMonth, lastMonth, monthRange } from './months.ts';
import { app } from './state.ts';
import { dates, rangeText } from './words.ts';

const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
const startOf = (ym: string) => Date.parse(`${ym}-01`);
const endOf = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return Date.UTC(y, m, 1);
};
const step = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  return monthOf(Date.UTC(y, m - 1 + n, 1));
};

export function strip(range: Range, pick: (i: number) => void, changed: (r: Range) => void) {
  const { entries } = app;
  const firstYear = Number(firstMonth().slice(0, 4));
  const t0 = Date.UTC(firstYear, 0);
  const t1 = endOf(lastMonth());
  const x = (t: number) => ((t - t0) / (t1 - t0)) * 100;
  const clamp = (ym: string) => (ym < firstMonth() ? firstMonth() : ym > lastMonth() ? lastMonth() : ym);
  let now = { ...range };
  /** The dates with any open end filled in. */
  const both = () => ({ from: clamp(now.from || firstMonth()), to: clamp(now.to || lastMonth()) });

  const mark = h('i', { class: 'mark', hidden: true });
  const tip = h('span', { class: 'tip', hidden: true });
  const shade = [h('i', { class: 'shade' }), h('i', { class: 'shade' })];
  const band = h('i', { class: 'band' });
  const grip = (side: 'from' | 'to') =>
    h('button', {
      class: 'grip',
      role: 'slider',
      'aria-label': side === 'from' ? 'First month' : 'Last month',
      onkeydown: (k: KeyboardEvent) => {
        const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12 }[k.key];
        if (!d) return;
        k.preventDefault();
        const all = both();
        const v = clamp(step(all[side], d));
        if (side === 'from' ? v <= all.to : v >= all.from) set({ ...all, [side]: v }, true);
      },
    });
  const grips = { from: grip('from'), to: grip('to') };
  const years: Node[] = [];
  for (let y = firstYear; Date.UTC(y, 0) < t1; y++)
    years.push(h('span', { class: 'year', style: `left:${x(Date.UTC(y, 0))}%` }, y));
  const track = h(
    'div',
    { class: 'track' },
    years,
    entries.map((e) =>
      h('i', {
        class: `seg ${e.type}`,
        style: `left:${x(Date.parse(e.start))}%;width:calc(${x(Date.parse(e.end)) - x(Date.parse(e.start))}% - 1px)`,
      }),
    ),
    ...shade,
    band,
    mark,
    grips.from,
    grips.to,
    tip,
  );

  const text = h('strong', {});
  const clear = h('button', { class: 'btn small', onclick: () => set({ from: '', to: '' }, true) }, 'Clear');
  const panel = h('div', { class: 'date-panel', hidden: true });
  const toggle = h(
    'button',
    {
      class: 'btn small',
      'aria-expanded': 'false',
      onclick: () => open(!!panel.hidden),
    },
    'Choose dates',
  );
  function open(yes: boolean) {
    panel.hidden = !yes;
    toggle.setAttribute('aria-expanded', String(yes));
    if (!yes) return;
    fill();
    panel.querySelector('select')?.focus();
  }
  panel.addEventListener('keydown', (k) => {
    if (k.key !== 'Escape') return;
    open(false);
    toggle.focus();
  });
  const fill = () =>
    panel.replaceChildren(
      monthRange(now, (r) => {
        set(r);
      }),
      h(
        'button',
        {
          class: 'btn small',
          onclick: () => {
            open(false);
            toggle.focus();
          },
        },
        'Done',
      ),
    );
  const set = (r: Range, refill = false) => {
    now = r;
    draw();
    changed(now);
    if (!panel.hidden && refill) fill();
  };

  function draw() {
    const on = !!(now.from || now.to);
    const a = x(startOf(now.from || firstMonth()));
    const b = x(endOf(now.to || lastMonth()));
    for (const el of [...shade, band, grips.from, grips.to, clear, text]) el.hidden = !on;
    shade[0].style.cssText = `left:0;width:${a}%`;
    shade[1].style.cssText = `left:${b}%;right:0`;
    band.style.cssText = `left:${a}%;width:${b - a}%`;
    grips.from.style.left = `${a}%`;
    grips.to.style.left = `${b}%`;
    for (const side of ['from', 'to'] as const)
      grips[side].setAttribute(
        'aria-valuetext',
        rangeText({ from: now[side] || clamp(side === 'from' ? '' : '9999'), to: '' }).replace('From ', ''),
      );
    text.textContent = rangeText(now);
  }

  const time = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    return t0 + (Math.max(0, Math.min(r.width, e.clientX - r.left)) / r.width) * (t1 - t0);
  };
  function nearest(e: PointerEvent) {
    const t = time(e);
    let found = 0;
    let gap = Number.POSITIVE_INFINITY;
    entries.forEach((c: Entry, i) => {
      const [a, b] = [Date.parse(c.start), Date.parse(c.end)];
      const d = t < a ? a - t : t > b ? t - b : 0;
      if (d < gap || (d === gap && c.type === 'Sit')) {
        gap = d;
        found = i;
      }
    });
    return found;
  }
  let drag: { kind: 'new' | 'from' | 'to'; x: number; month: string; moved: boolean } | null = null;
  track.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    track.setPointerCapture(e.pointerId);
    const kind = e.target === grips.from ? 'from' : e.target === grips.to ? 'to' : 'new';
    drag = { kind, x: e.clientX, month: clamp(monthOf(time(e))), moved: false };
  });
  track.addEventListener('pointermove', (e) => {
    if (drag && (drag.moved || Math.abs(e.clientX - drag.x) > 6)) {
      drag.moved = true;
      const m = clamp(monthOf(time(e)));
      if (drag.kind === 'new') now = m < drag.month ? { from: m, to: drag.month } : { from: drag.month, to: m };
      else {
        const { from, to } = both();
        now = drag.kind === 'from' ? { from: m > to ? to : m, to } : { from, to: m < from ? from : m };
      }
      draw();
    }
    const c = entries[nearest(e)];
    if (!c) return;
    tip.hidden = false;
    tip.textContent = drag?.moved ? rangeText(now) : `${c.place}, ${dates(c)}`;
    const r = track.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(r.width - half, e.clientX - r.left))}px`;
  });
  const drop = (e: PointerEvent) => {
    if (!drag) return;
    const was = drag;
    drag = null;
    if (was.moved) set(now, true);
    else if (was.kind === 'new' && e.type === 'pointerup' && entries.length) pick(nearest(e));
  };
  track.addEventListener('pointerup', drop);
  track.addEventListener('pointercancel', drop);
  track.addEventListener('pointerleave', () => {
    tip.hidden = true;
  });
  draw();
  const side = h('div', { class: 'dates-side' }, text, h('div', { class: 'row-tools' }, toggle, clear), panel);
  toggle.prepend(icon('settings'));
  return {
    track,
    side,
    mark(i: number) {
      mark.hidden = i < 0;
      if (i >= 0) mark.style.left = `${x(Date.parse(entries[i].start))}%`;
    },
  };
}
