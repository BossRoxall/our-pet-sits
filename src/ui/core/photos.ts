// Small pictures that load as they come near the screen. They then stay: Chromium lets go of
// what it doesn't show by itself, and loading a picture a second time makes it keep both.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { h, iconButton } from './dom.ts';
import { app } from './state.ts';

// One that is still on its way when it leaves is called off. Otherwise the pictures on screen
// wait for it, and a page that was closed stays in memory, whole, until its last picture is here.
const near = new IntersectionObserver(
  (seen) => {
    for (const s of seen) {
      const img = s.target.firstElementChild as HTMLImageElement | null;
      if (s.isIntersecting && s.target.isConnected) {
        if (img && !img.getAttribute('src')) img.src = img.dataset.src!;
      } else if (!s.target.isConnected) {
        near.unobserve(s.target);
        // By itself, it can't keep the rest of its page.
        if (img && !img.complete) img.remove();
      } else if (img && !img.complete) img.removeAttribute('src');
    }
  },
  // scrollMargin is the one that reaches into a scrolling part of the page.
  { rootMargin: '900px', scrollMargin: '900px' } as IntersectionObserverInit,
);

/** Its caption is the best description there is. */
export const altText = (e: Entry, m: MediaItem) =>
  m.caption || `${m.kind === 'video' ? 'Video' : 'Photo'} from ${e.place}`;

export function photo(e: Entry, m: MediaItem, alt?: string, now = false) {
  const img = h('img', {
    alt: alt ?? altText(e, m),
    'data-src': app.thumbUrl(e, m),
    decoding: now ? 'sync' : 'async',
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
  if (now) img.src = img.dataset.src!;
  near.observe(box);
  // Not by the name `box`: that would tie the picture to its page until it's here.
  img.addEventListener('load', () => img.parentElement && near.unobserve(img.parentElement), { once: true });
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
  const words = h('p', { class: 'caption', 'aria-hidden': 'true' }); // the photo's own name says it
  const move = (d: number) => {
    at = (at + d + list.length) % list.length;
    draw();
  };
  const box = h('div', { class: 'carousel', role: 'group', 'aria-label': `Photos from ${e.place}` }, stage, words);
  if (list.length > 1)
    box.append(
      iconButton('left', 'Previous photo', () => move(-1), { class: 'nudge left' }),
      iconButton('right', 'Next photo', () => move(1), { class: 'nudge right' }),
      count,
    );
  function draw() {
    stage.replaceChildren(photo(e, list[at], '', true)); // at once, or it would blink
    const { caption } = list[at];
    stage.setAttribute('aria-label', `Open photo ${at + 1} of ${list.length}${caption ? `: ${caption}` : ''}`);
    words.textContent = caption || '';
    words.hidden = !caption;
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
