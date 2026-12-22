// Lays the book out, one sheet of paper at a time. What this makes is both what the preview
// shows and what is printed, so the two can't differ.
import {
  BLEED,
  GAP,
  gallery,
  MARGIN,
  type PageSize,
  type Placed,
  type Row,
  row,
  SHARP,
  type Shape,
  widest,
} from '../../../shared/book.ts';
import type { Entry, MediaItem } from '../../../shared/types.ts';
import { kindOf, petList } from '../../../shared/who.ts';
import { h } from '../../core/dom.ts';
import { altText } from '../../core/photos.ts';
import { app, type Shot } from '../../core/state.ts';
import { storyNodes } from '../../core/story-view.ts';
import { chosen, dates, kindText, longMonth } from '../../core/words.ts';
import { api, own } from '../owner.ts';
import { saveThumb } from '../thumbs.ts';
import { journey, locator, regions } from './maps.ts';

export interface BookOptions {
  title: string;
  entries: Entry[];
  cover: Shot | null;
  size: PageSize;
  bleed: boolean;
  stories: boolean;
  captions: boolean;
  dates: boolean;
  pets: boolean;
  petPages: boolean;
}
export interface Printed extends Shot {
  img: HTMLImageElement;
  w: number;
  h: number;
}
export interface Sheet {
  el: HTMLElement;
  photos: Printed[];
}
export interface Book {
  sheets: Sheet[];
  chapters: { title: string; page: number }[];
  /** Photos with too few pixels to be any bigger, and ones that couldn't be read. */
  small: Shot[];
  unread: Shot[];
}
interface Pic extends Shot, Shape {}

const PX = 96;
const TEXT = 5.5; // how wide the words are, for lines that are easy to follow
const CAPTION = { size: 12, line: 15.5, above: 4 }; // the same as in book.css
const pen = new OffscreenCanvas(1, 1).getContext('2d')!;
function captionHeight(text: string | undefined, w: number) {
  if (!text) return 0;
  pen.font = `${CAPTION.size}px Cabin`;
  let lines = 1;
  let x = 0;
  const space = pen.measureText(' ').width;
  for (const word of text.split(/\s+/)) {
    const long = pen.measureText(word).width;
    if (x && x + long > w * PX - 2) {
      lines++;
      x = 0;
    }
    lines += Math.floor(long / (w * PX)); // one word wider than its photo is broken
    x += long + space;
  }
  return (lines * CAPTION.line + CAPTION.above) / PX;
}

/** Its shape comes from the small picture, which is already the right way up; its pixels from the file. */
async function measure(e: Entry, m: MediaItem, size?: { w: number; h: number }): Promise<Pic | null> {
  const img = new Image();
  const load = () =>
    new Promise<void>((ok, no) => {
      img.onload = () => ok();
      img.onerror = no;
      img.src = app.thumbUrl(e, m);
    });
  try {
    await load().catch(async () => {
      await saveThumb(e, m);
      await load();
    });
  } catch {
    return null;
  }
  const ratio = img.naturalWidth / img.naturalHeight;
  const long = size ? Math.max(size.w, size.h) : 0;
  return { e, m, ratio, px: ratio >= 1 ? long : long * ratio };
}

export async function makeBook(
  o: BookOptions,
  tell: (done: number, all: number) => void,
  stopped: () => boolean,
): Promise<Book | null> {
  const bleed = o.bleed ? BLEED : 0;
  const W = o.size.w - MARGIN.inner - MARGIN.outer;
  const H = o.size.h - MARGIN.top - MARGIN.bottom;
  const inch = (n: number) => `${+n.toFixed(4)}in`;
  const book: Book = { sheets: [], chapters: [], small: [], unread: [] };
  const desk = h('div', { class: 'book-desk', 'aria-hidden': 'true' });
  document.body.append(desk);
  await Promise.all(
    ['12px Cabin', '700 12px Cabin', '16px Literata', 'italic 16px Literata', '700 16px Literata'].map((f) =>
      document.fonts.load(f),
    ),
  );

  // ---------- paper ----------
  let body: HTMLElement; // of the page being filled
  let running = '';
  const paper = (className = '') => {
    const page = h('div', { class: 'book-page', style: `inset:${inch(bleed)}` });
    const el = h(
      'div',
      {
        class: `book-sheet ${className}`,
        style: `width:${inch(o.size.w + bleed * 2)};height:${inch(o.size.h + bleed * 2)}`,
      },
      page,
    );
    book.sheets.push({ el, photos: [] });
    desk.replaceChildren(el);
    return page;
  };
  const sheet = () => book.sheets.at(-1)!;
  /** Odd pages are on the right, so what is bound changes sides. */
  const newPage = () => {
    const page = paper();
    const no = book.sheets.length;
    const right = no % 2 === 1;
    body = h('div', {
      class: 'book-body',
      style: `top:${inch(MARGIN.top)};width:${inch(W)};height:${inch(H)};left:${inch(right ? MARGIN.inner : MARGIN.outer)}`,
    });
    page.append(
      body,
      h(
        'p',
        {
          class: `book-foot ${right ? 'right' : 'left'}`,
          style: `left:${inch(right ? MARGIN.inner : MARGIN.outer)};width:${inch(W)}`,
        },
        h('strong', {}, no),
        h('span', {}, running),
      ),
    );
  };
  const room = () => {
    const last = body.lastElementChild;
    const used = last ? last.getBoundingClientRect().bottom - body.getBoundingClientRect().top : 0;
    return H - used / PX;
  };
  const over = () => room() < -0.005;

  // ---------- photos ----------
  const picture = (p: Pic, w: number, tall: number) => {
    const img = h('img', { alt: altText(p.e, p.m), style: `width:${inch(w)};height:${inch(tall)}` });
    sheet().photos.push({ e: p.e, m: p.m, img, w, h: tall });
    if (p.px && w > widest(p) - 0.01 && !book.small.some((x) => x.m === p.m)) book.small.push({ e: p.e, m: p.m });
    return img;
  };
  const words = (p: Pic) => (o.captions ? p.m.caption : '');
  const rowNode = (r: Row, pics: Pic[], withWords = false) =>
    h(
      'div',
      { class: `book-photos${withWords ? ' lead' : ''}`, style: `height:${inch(r.h)};gap:${inch(GAP)}` },
      r.photos.map((x: Placed) =>
        h(
          'figure',
          { style: `width:${inch(x.w)}` },
          picture(pics[x.i], x.w, x.h),
          words(pics[x.i]) && h('figcaption', {}, words(pics[x.i])),
        ),
      ),
    );
  const cap = (pics: Pic[]) => (i: number, w: number) => captionHeight(words(pics[i]), w);

  // ---------- words ----------
  /** As much of a paragraph as goes in `letters`, and the rest. */
  function cut(node: HTMLElement, letters: number): [HTMLElement, HTMLElement] {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let n = letters;
    let t = walk.nextNode() as Text;
    while (n > t.length) {
      n -= t.length;
      t = walk.nextNode() as Text;
    }
    const range = document.createRange();
    const head = node.cloneNode(false) as HTMLElement;
    const tail = node.cloneNode(false) as HTMLElement;
    range.setStart(node, 0);
    range.setEnd(t, n);
    head.append(range.cloneContents());
    range.setStart(t, n);
    range.setEnd(node, node.childNodes.length);
    tail.append(range.cloneContents());
    tail.classList.add('more');
    return [head, tail];
  }
  /** Puts a paragraph on this page if it fits, or its first lines. Gives back what is left over. */
  function place(node: HTMLElement): HTMLElement | null {
    body.append(node);
    if (!over()) return null;
    const text = node.textContent || '';
    const line = Number.parseFloat(getComputedStyle(node).lineHeight) / PX;
    node.remove();
    if (/^(H2|LI)$/.test(node.tagName)) return node;
    const ends = [...text.matchAll(/\s+/g)].map((m) => m.index + m[0].length).filter((i) => i < text.length);
    const lines = (el: HTMLElement) => {
      body.append(el);
      const n = Math.round(el.getBoundingClientRect().height / PX / line);
      const fits = !over();
      el.remove();
      return { n, fits };
    };
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines(cut(node, ends[mid - 1])[0]).fits) lo = mid;
      else hi = mid - 1;
    }
    if (!lo) return node;
    // Never one line alone, at the foot of a page or at the top of the next.
    let [head, tail] = cut(node, ends[lo - 1]);
    let n = lines(head).n;
    if (lines(tail).n < 2)
      for (const short = n - 1; lo > 1 && n > short; ) {
        lo--;
        [head, tail] = cut(node, ends[lo - 1]);
        n = lines(head).n;
      }
    if (n < 2) return node;
    body.append(head);
    return tail;
  }
  /** Each item of a list and each paragraph of a quotation can go on its own page. */
  const loose = (nodes: HTMLElement[]) =>
    nodes.flatMap((node) => {
      if (/^(P|H2)$/.test(node.tagName)) return [node];
      return [...node.children].map((kid, i) => {
        const one = h('p', { class: `${node.tagName === 'BLOCKQUOTE' ? 'quote' : 'item'}${i ? '' : ' first'}` });
        if (node.tagName !== 'BLOCKQUOTE') one.dataset.mark = node.tagName === 'OL' ? `${i + 1}.` : '•';
        one.append(...kid.childNodes);
        return one;
      });
    });

  // ---------- the front ----------
  const placedEntries = o.entries.filter((e) => e.at);
  const years = (() => {
    const [a, b] = [o.entries[0].start.slice(0, 4), o.entries.at(-1)!.end.slice(0, 4)];
    return a === b ? a : `${a} to ${b}`;
  })();
  async function cover() {
    const page = paper('cover');
    const full = { w: o.size.w + bleed * 2, h: o.size.h + bleed * 2 };
    const band = o.size.h * 0.24;
    if (placedEntries.length > 1) {
      const map = journey(placedEntries, full.w, band + bleed, { pad: 20 });
      sheet().el.prepend(h('div', { class: 'cover-map' }, map));
    }
    const inside = h(
      'div',
      { class: 'cover-in', style: `height:${inch(placedEntries.length > 1 ? o.size.h - band : o.size.h)}` },
      h('p', { class: `cover-title${o.title.length > 26 ? ' long' : ''}` }, o.title),
      h('p', { class: 'cover-years' }, years),
    );
    page.append(inside);
    const p = o.cover && (await measure(o.cover.e, o.cover.m, (await sizesFor(o.cover.e))[o.cover.m.name]));
    if (p) {
      const top = inside.lastElementChild!.getBoundingClientRect().bottom - inside.getBoundingClientRect().top;
      const space = inside.getBoundingClientRect().height / PX - top / PX - 0.75;
      const w = Math.min(o.size.w - 1.2, space * p.ratio);
      inside.append(picture(p, w, w / p.ratio));
    }
  }
  const asked = new Map<Entry, Promise<Record<string, { w: number; h: number }>>>();
  const sizesFor = (e: Entry) => {
    if (!asked.has(e)) asked.set(e, api.photoSizes(own(e).folder!));
    return asked.get(e)!;
  };

  try {
    await cover();
    const imprint = paper();
    imprint.append(
      h(
        'p',
        { class: 'book-imprint', style: `left:${inch(MARGIN.outer)};bottom:${inch(MARGIN.bottom)}` },
        `Made with Our Pet Sits in ${longMonth(new Date().toLocaleDateString('en-CA'))}. Maps from Natural Earth. Place names from GeoNames, CC BY 4.0.`,
      ),
    );

    // The numbers go in at the end, once it is known where everything is.
    const numbers = new Map<Entry | 'pets' | 'map', HTMLElement>();
    const chapterPages = new Map<Entry, number>();
    running = 'Contents';
    newPage();
    body!.append(h('p', { class: 'book-title' }, 'Contents'));
    const line = (key: Entry | 'pets' | 'map', name: string, when = '') => {
      const no = h('span', { class: 'no' }, '000');
      numbers.set(key, no);
      return h('p', { class: 'contents-line' }, h('span', {}, name), when && h('span', { class: 'when' }, when), no);
    };
    const add = (...nodes: HTMLElement[]) => {
      body.append(...nodes);
      if (!over()) return;
      for (const n of nodes) n.remove();
      newPage();
      body.append(...nodes);
    };
    if (placedEntries.length > 1) add(line('map', 'The journey'));
    let year = '';
    for (const e of o.entries) {
      const y = e.start.slice(0, 4);
      const text = line(e, e.place, o.dates ? dates(e).replaceAll(` ${y}`, '') : '');
      // The year never stands at the foot of a page without anything under it.
      add(...(y === year ? [] : [h('p', { class: 'contents-year' }, y)]), text);
      year = y;
    }
    const named = petList(o.entries, app.pets).filter((p) => p.name);
    const withPets = o.petPages && named.length > 0;
    if (withPets) add(line('pets', 'The pets'));

    if (placedEntries.length > 1) {
      running = 'The journey';
      newPage();
      const no = book.sheets.length;
      numbers.get('map')!.textContent = `${no}`;
      book.chapters.push({ title: 'The journey', page: no });
      body!.append(h('p', { class: 'book-title' }, 'The journey'));
      const parts = regions(placedEntries).slice(0, 2);
      const whole = parts.length === 1 && parts[0].length === placedEntries.length;
      const free = room() - 0.1;
      if (whole)
        body!.append(
          h(
            'div',
            { class: 'book-plate' },
            journey(placedEntries, W, Math.min(free, W * 1.25), { names: true, pad: 30 }),
          ),
        );
      else {
        const top = parts.length ? free * 0.36 : Math.min(free, W * 0.75);
        body!.append(h('div', { class: 'book-plate' }, journey(placedEntries, W, top)));
        const below = free - top - GAP - 0.05;
        const side = parts.length > 1 ? (W - GAP) / 2 : W;
        if (parts.length)
          body!.append(
            h(
              'div',
              { class: 'book-plate', style: `gap:${inch(GAP)};margin-top:${inch(GAP)}` },
              parts.map((g) => journey(g, side, below, { names: true, pad: 24 })),
            ),
          );
      }
    }

    // ---------- a chapter for each entry ----------
    let quiet = false; // the page being filled has only short entries on it
    for (const [n, e] of o.entries.entries()) {
      if (stopped()) return null;
      tell(n, o.entries.length);
      // Lets the window draw, and Stop be pressed.
      await new Promise((ok) => setTimeout(ok));
      const media = chosen(e).filter((m) => m.kind === 'photo');
      const sizes = media.length ? await sizesFor(e) : {};
      const pics: Pic[] = [];
      const seen = await Promise.all(media.map((m) => measure(e, m, sizes[m.name])));
      for (const [i, p] of seen.entries()) {
        if (p) pics.push(p);
        else book.unread.push({ e, m: media[i] });
      }
      const text = o.stories ? loose(storyNodes(e.story)) : [];
      const short = !pics.length && text.reduce((c, x) => c + (x.textContent || '').length, 0) < 900;
      const mapW = short ? 1.5 : 2.1;
      const facts = h(
        'div',
        { class: `book-opening${short ? ' short' : ''}` },
        h(
          'div',
          {},
          h('p', { class: 'book-title' }, e.place),
          o.dates && h('p', { class: 'book-when' }, dates(e)),
          h('p', { class: 'book-where' }, kindText(e)),
          o.pets && e.pets && h('p', { class: 'book-pets' }, e.pets),
        ),
        e.at && h('div', { class: 'book-plate' }, locator(e, mapW, short ? 1.05 : 1.5)),
      );
      let started = false;
      if (short && quiet) {
        // Short ones share a page, as long as each is whole.
        const all = [facts, ...text];
        body!.append(...all);
        started = !over();
        if (!started) for (const x of all) x.remove();
      }
      running = e.place;
      if (!started) {
        newPage();
        body!.append(facts);
      } else body!.closest('.book-page')!.querySelector('.book-foot span')!.textContent = '';
      quiet = short;
      const no = book.sheets.length;
      chapterPages.set(e, no);
      numbers.get(e)!.textContent = `${no}`;
      book.chapters.push({ title: e.place, page: no });
      if (started) continue;

      let next = 0;
      /** A row across the top of a page of words. */
      const lead = (most: number) => {
        const left = pics.length - next;
        if (!left) return;
        const count = pics[next].ratio > 1.15 || left < 2 ? 1 : 2;
        body!.append(rowNode(row(pics, next, count, TEXT, most, cap(pics)), pics, true));
        next += count;
      };
      if (text.length) lead(H * 0.45);
      const queue = [...text];
      while (queue.length) {
        const rest = place(queue[0]);
        if (!rest) {
          queue.shift();
          continue;
        }
        queue[0] = rest;
        // A heading goes with what it is about.
        const last = body!.lastElementChild as HTMLElement;
        if (last?.tagName === 'H2') {
          last.remove();
          queue.unshift(last);
        }
        const empty = !body!.children.length;
        newPage();
        if (!empty) lead(H * 0.45);
      }
      const rest = pics.slice(next);
      if (rest.length) {
        const free = room() - 0.12;
        const here = free > 2.6;
        if (!here) newPage();
        for (const [k, rows] of gallery(rest, W, H, cap(rest), here ? free : H).entries()) {
          if (k) newPage();
          for (const r of rows) body!.append(rowNode(r, rest));
        }
      }
    }

    // ---------- the pets ----------
    if (withPets) {
      running = 'The pets';
      newPage();
      const no = book.sheets.length;
      numbers.get('pets')!.textContent = `${no}`;
      book.chapters.push({ title: 'The pets', page: no });
      body!.append(h('p', { class: 'book-title' }, 'The pets'));
      const across = 3;
      const w = (W - 0.25 * (across - 1)) / across;
      const list = named.toSorted((a, b) => a.title.localeCompare(b.title));
      for (let i = 0; i < list.length; i += across) {
        if (stopped()) return null;
        const cards = [];
        const some = list.slice(i, i + across);
        const faces = await Promise.all(
          some.map(async (p) => {
            const good = (x: Shot | null) => !!x && x.m.selected && x.m.kind === 'photo' && o.entries.includes(x.e);
            const card = good(p.card) ? p.card! : p.photos.find(good);
            return card ? measure(card.e, card.m, (await sizesFor(card.e))[card.m.name]) : null;
          }),
        );
        const tall = faces.some(Boolean) ? 1.7 : 0;
        const before = sheet().photos.length;
        const make = () =>
          some.map((p, k) => {
            const f = faces[k];
            const fw = f ? Math.min(w, tall * f.ratio) : 0;
            return h(
              'div',
              { class: 'book-pet', style: `width:${inch(w)}` },
              tall > 0 && h('div', { class: 'face', style: `height:${inch(tall)}` }, f && picture(f, fw, fw / f.ratio)),
              h('p', { class: 'name' }, p.name),
              h('p', {}, kindOf(p)),
              p.stays.map((e) => h('p', { class: 'stay' }, `${e.place.split(',')[0]}, page ${chapterPages.get(e)}`)),
            );
          });
        cards.push(h('div', { class: 'book-pets-row' }, make()));
        body!.append(...cards);
        if (over()) {
          cards[0].remove();
          sheet().photos.length = before;
          newPage();
          body!.append(h('div', { class: 'book-pets-row' }, make()));
        }
      }
    }
    // Paper has two sides.
    if (book.sheets.length % 2) paper();
    tell(1, 1);
    return book;
  } finally {
    desk.remove();
  }
}
/** Whether the cover photo is sharp enough for the size it is printed at. */
export const soft = (p: Printed, px: number) => px > 0 && px / p.w < SHARP;
