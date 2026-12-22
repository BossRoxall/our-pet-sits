// Small pictures that load as they come near the screen and let go of their
// memory once they are far away, so a thousand photos scroll smoothly.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { h, icon } from './dom.ts';
import { app } from './state.ts';

const near = new IntersectionObserver(
  (seen) => {
    for (const s of seen) {
      const img = s.target.firstElementChild as HTMLImageElement | null;
      // Its page has gone. Taking src off an image outside the page makes Chromium keep that image
      // for good, along with everything that was around it, so leave it alone.
      if (!s.target.isConnected) near.unobserve(s.target);
      if (!img || !s.target.isConnected) continue;
      if (s.isIntersecting) {
        if (!img.getAttribute('src')) img.src = img.dataset.src!;
      } else if (img.getAttribute('src')) img.removeAttribute('src');
    }
  },
  // scrollMargin is the one that reaches into a scrolling part of the page.
  { rootMargin: '900px', scrollMargin: '900px' } as IntersectionObserverInit,
);

export function photo(e: Entry, m: MediaItem, alt?: string) {
  const img = h('img', {
    alt: alt ?? `${m.kind === 'video' ? 'Video' : 'Photo'} from ${e.place}`,
    'data-src': app.thumbUrl(e, m),
    decoding: 'async',
    draggable: 'false',
  });
  img.onerror = () => {
    if (!img.getAttribute('src')) return;
    img.onerror = null;
    img.classList.add('making');
    img.onload = () => img.classList.remove('making');
    if (app.owner) app.owner.makeThumb(img, e, m);
    else img.remove();
  };
  const box = h('span', { class: `ph ${m.kind}` }, img);
  near.observe(box);
  return box;
}

/** One picture at a time with buttons, arrow keys and swiping. It never moves by itself. */
export function carousel(e: Entry, list: MediaItem[], open: (m: MediaItem) => void) {
  let at = 0;
  const stage = h('button', {
    class: 'slide',
    onclick: () => {
      if (!dragged) open(list[at]);
    },
  });
  const count = h('span', { class: 'count', 'aria-live': 'polite' });
  const move = (d: number) => {
    at = (at + d + list.length) % list.length;
    draw();
  };
  const box = h('div', { class: 'carousel', role: 'group', 'aria-label': `Photos from ${e.place}` }, stage);
  if (list.length > 1)
    box.append(
      h('button', { class: 'nudge left', 'aria-label': 'Previous photo', onclick: () => move(-1) }, icon('left')),
      h('button', { class: 'nudge right', 'aria-label': 'Next photo', onclick: () => move(1) }, icon('right')),
      count,
    );
  function draw() {
    stage.replaceChildren(photo(e, list[at], ''));
    stage.setAttribute('aria-label', `Open photo ${at + 1} of ${list.length}`);
    count.textContent = `${at + 1} of ${list.length}`;
    const next = list[(at + 1) % list.length];
    if (list.length > 1) new Image().src = app.thumbUrl(e, next);
  }
  box.addEventListener('keydown', (k) => {
    if (list.length < 2 || (k.key !== 'ArrowLeft' && k.key !== 'ArrowRight')) return;
    move(k.key === 'ArrowLeft' ? -1 : 1);
    k.preventDefault();
    k.stopPropagation();
  });
  let x0: number | null = null;
  let dragged = false;
  stage.addEventListener('pointerdown', (p) => {
    x0 = p.clientX;
    dragged = false;
  });
  stage.addEventListener('pointerup', (p) => {
    if (x0 !== null && list.length > 1 && Math.abs(p.clientX - x0) > 40) {
      dragged = true;
      move(p.clientX < x0 ? 1 : -1);
    }
    x0 = null;
  });
  let swiped = 0;
  box.addEventListener(
    'wheel',
    (w) => {
      // Two fingers sideways on a trackpad: one photo per swipe.
      if (list.length < 2 || Math.abs(w.deltaX) <= Math.abs(w.deltaY)) return;
      w.preventDefault();
      if (Math.abs(w.deltaX) < 12 || performance.now() - swiped < 450) return;
      swiped = performance.now();
      move(w.deltaX > 0 ? 1 : -1);
    },
    { passive: false },
  );
  draw();
  return box;
}
