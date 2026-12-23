// "Make a book": choose what goes in, look at the pages, then save them as a PDF.
import { BLEED, PAGE_SIZES, pixels } from '../../../shared/book.ts';
import { inRange, type Range } from '../../../shared/search.ts';
import { outgoing } from '../../../shared/sharing.ts';
import type { Entry } from '../../../shared/types.ts';
import { choice, h, icon, note, problem } from '../../core/dom.ts';
import { monthRange } from '../../core/months.ts';
import { ask, buttons, type Dialog, dialog } from '../../core/overlay.ts';
import { photo } from '../../core/photos.ts';
import { app, type Shot } from '../../core/state.ts';
import { found } from '../../core/timeline-page.ts';
import { chosen, dates, plural } from '../../core/words.ts';
import { stopIfBroken, strayText } from '../broken.ts';
import { api, own } from '../owner.ts';
import { shrink } from '../thumbs.ts';
import { forgetShapes } from './maps.ts';
import { type Book, type BookOptions, makeBook } from './pages.ts';

type Which = 'all' | 'dates' | 'found' | 'hand';
// Kept until the app is closed, so a second try starts where the first one ended.
const wish = {
  title: 'Our Pet Sits',
  which: 'all' as Which,
  range: { from: '', to: '' } as Range,
  picked: null as Set<string> | null,
  photosOnly: true,
  size: 'letter',
  bleed: false,
  stories: true,
  captions: true,
  dates: true,
  pets: true,
  petPages: true,
  cover: '',
};
const key = (s: Shot) => `${s.e.id}/${s.m.name}`;
const pictures = (e: Entry) => chosen(e).filter((m) => m.kind === 'photo');

export async function bookDialog() {
  if (!(await app.mayLeave())) return;
  // Copies without the private words, so nothing after this can put them on a page.
  const out = outgoing(app.entries.map(own));
  if (await stopIfBroken(out)) return;
  const open: Entry[] = out.entries;
  let working = false;
  let stop = false;
  const d: Dialog = dialog('Make a book', [], {
    class: 'wide book-dialog',
    keysTitle: 'Make a book',
    keys: [
      { keys: ['ArrowLeft'], says: 'Pages before', run: () => turn(-1) },
      { keys: ['ArrowRight'], says: 'Pages after', run: () => turn(1) },
    ],
    mayClose: async () => {
      if (!working) return true;
      const answer = await ask(
        'Stop making the book?',
        ['The part that is done will be thrown away.'],
        [
          { text: 'Stop', value: 'stop' },
          { text: 'Carry on', value: '', main: true },
        ],
      );
      if (answer === 'stop') stop = true;
      return !working;
    },
    closed: () => {
      stop = true;
      forgetShapes();
    },
  });
  let turn = (_by: number): boolean => false;

  // ---------- choosing ----------
  function choose() {
    turn = () => false;
    const now = found();
    if (wish.which === 'found' && !now) wish.which = 'all';
    wish.picked ||= new Set(open.filter((e) => pictures(e).length).map((e) => e.id));
    // Nobody has selected any yet: a book of stories, rather than one with nothing in it.
    const none = !open.some((e) => pictures(e).length);
    const entries = () => {
      const all =
        wish.which === 'dates'
          ? open.filter((e) => inRange(e, wish.range))
          : wish.which === 'found'
            ? open.filter((e) => now!.entries.some((x) => x.id === e.id))
            : wish.which === 'hand'
              ? open.filter((e) => wish.picked!.has(e.id))
              : open;
      return wish.photosOnly && !none && wish.which !== 'hand' ? all.filter((e) => pictures(e).length) : all;
    };
    const says = h('p', { class: 'count-line', role: 'status' });
    const more = h('div', {});
    const covers = h('div', { class: 'cover-choices', role: 'group', 'aria-label': 'Photo for the cover' });
    const go = h('button', { class: 'btn main', onclick: () => layOut(entries()) }, 'See the pages');
    const only = h(
      'label',
      { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: wish.photosOnly,
        onchange: (e: Event) => {
          wish.photosOnly = (e.target as HTMLInputElement).checked;
          count();
        },
      }),
      'Only entries with selected photos',
    );
    let shown: string | null = null;
    function count() {
      const list = entries();
      const shots = list.flatMap((e) => pictures(e).map((m): Shot => ({ e, m })));
      says.textContent = list.length
        ? `${plural(list.length, 'entry', 'entries')} with ${plural(shots.length, 'selected photo')}, oldest first.`
        : 'Nothing is chosen yet, so there is no book to make.';
      go.disabled = !list.length;
      only.hidden = none || wish.which === 'hand';
      const ids = shots.map(key).join();
      if (ids === shown) return;
      shown = ids;
      if (!shots.some((s) => key(s) === wish.cover)) wish.cover = shots[0] ? key(shots[0]) : '';
      covers.replaceChildren(
        ...shots.map((s) => {
          const b = h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(key(s) === wish.cover),
              'aria-label': `${s.m.caption || 'Photo'}, ${s.e.place}`,
              onclick: () => {
                wish.cover = key(s);
                for (const x of covers.children) x.setAttribute('aria-pressed', String(x === b));
              },
            },
            photo(s.e, s.m, ''),
          );
          return b;
        }),
      );
      if (!shots.length)
        covers.replaceChildren(
          h(
            'p',
            { class: 'hint' },
            none
              ? 'No photos are selected yet, so this book would only have words and maps. To put photos in it, open a story and press Select on the ones you like.'
              : 'No photos are selected in these entries, so the cover has only words.',
          ),
        );
    }
    function which(v: Which) {
      wish.which = v;
      more.replaceChildren(
        v === 'dates'
          ? monthRange(wish.range, (r) => {
              wish.range = r;
              count();
            })
          : v === 'found'
            ? h('p', { class: 'hint' }, now!.says ? `Entries ${now!.says}` : 'What Timeline is showing.')
            : v === 'hand'
              ? byHand()
              : '',
      );
      count();
    }
    function byHand() {
      const boxes = open.map((e) => {
        const n = pictures(e).length;
        return h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: wish.picked!.has(e.id),
            onchange: (x: Event) => {
              if ((x.target as HTMLInputElement).checked) wish.picked!.add(e.id);
              else wish.picked!.delete(e.id);
              count();
            },
          }),
          h(
            'span',
            {},
            h('strong', {}, e.place),
            h('span', { class: 'when' }, `${dates(e)}${n ? `. ${plural(n, 'photo')}` : ''}`),
          ),
        );
      });
      const every = (on: boolean) => {
        wish.picked = new Set(on ? open.map((e) => e.id) : []);
        for (const b of boxes) b.querySelector('input')!.checked = on;
        count();
      };
      return h(
        'div',
        {},
        h(
          'div',
          { class: 'row-tools' },
          h('button', { class: 'btn small', onclick: () => every(true) }, 'Tick all'),
          h('button', { class: 'btn small', onclick: () => every(false) }, 'Tick none'),
        ),
        h('div', { class: 'pick-entries', role: 'group', 'aria-label': 'Entries for the book' }, boxes),
      );
    }
    const tick = (name: 'stories' | 'captions' | 'dates' | 'pets' | 'petPages' | 'bleed', text: string, hint = '') =>
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: wish[name],
          onchange: (e: Event) => {
            wish[name] = (e.target as HTMLInputElement).checked;
          },
        }),
        h('span', {}, text, hint && h('span', { class: 'hint' }, hint)),
      );
    const part = (title: string, ...inside: (Node | string)[]) => h('section', {}, h('h3', {}, title), ...inside);
    const sizeHint = h('p', { class: 'hint' });
    const saySize = () => {
      sizeHint.textContent = PAGE_SIZES.find((s) => s.id === wish.size)!.detail;
    };
    saySize();
    d.fill(
      'Make a book',
      h('p', {}, 'This makes a PDF that you can print at home, or send to a print service.'),
      out.stray.length > 0 && h('p', { class: 'hint' }, `Left out: ${strayText(out)}`),
      part(
        'Title',
        h('input', {
          type: 'text',
          class: 'book-name',
          'aria-label': 'Title',
          value: wish.title,
          maxlength: 80,
          oninput: (e: Event) => {
            wish.title = (e.target as HTMLInputElement).value;
          },
        }),
      ),
      part(
        'What goes in',
        choice<Which>(
          'What goes in',
          [
            ['all', 'Everything'],
            ['dates', 'Between dates'],
            ...(now ? [['found', 'What Timeline shows'] as [Which, string]] : []),
            ['hand', 'I’ll choose'],
          ],
          wish.which,
          which,
        ),
        more,
        only,
        says,
      ),
      part('Photo for the cover', covers),
      part(
        'On the pages',
        h(
          'div',
          { class: 'two' },
          tick(
            'stories',
            'Stories',
            'They say candid things about some homes and owners. Read them first if owners might see this book.',
          ),
          h(
            'div',
            {},
            tick('captions', 'Captions'),
            tick('dates', 'Dates'),
            tick('pets', 'Pets’ names with each sit'),
            tick('petPages', 'Pages about the pets, at the end'),
          ),
        ),
        h(
          'p',
          { class: 'hint' },
          'What you marked Just for us is left out, and so are owners’ names from the list, the exact spots where photos were taken, and videos.',
        ),
      ),
      part(
        'Paper',
        choice(
          'Paper',
          PAGE_SIZES.map((s): [string, string] => [s.id, s.name]),
          wish.size,
          (v) => {
            wish.size = v;
            saySize();
          },
        ),
        sizeHint,
        tick(
          'bleed',
          'Add an edge for a print service to trim',
          '3 mm (0.125 in) on every side. Leave this off to print at home.',
        ),
      ),
      buttons(h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'), go),
    );
    which(wish.which);
  }

  // ---------- waiting ----------
  function wait(title: string, words: string) {
    working = true;
    stop = false;
    const bar = h('progress', { 'aria-label': title, max: 1, value: 0 });
    const says = h('p', { class: 'hint' }, words);
    d.fill(
      title,
      h('p', {}, bar),
      says,
      buttons(
        h(
          'button',
          {
            class: 'btn',
            onclick: () => {
              stop = true;
            },
          },
          'Stop',
        ),
      ),
    );
    return { bar, says };
  }

  async function layOut(entries: Entry[]) {
    turn = () => false;
    const { bar } = wait('Laying out the pages', 'The first time takes longest: up to a minute for a very long book.');
    const options: BookOptions = {
      ...wish,
      title: wish.title.trim() || 'Our Pet Sits',
      entries,
      cover: entries.flatMap((e) => pictures(e).map((m) => ({ e, m }))).find((s) => key(s) === wish.cover) || null,
      size: PAGE_SIZES.find((s) => s.id === wish.size)!,
    };
    try {
      const book = await makeBook(
        options,
        (n, all) => {
          bar.max = all;
          bar.value = n;
        },
        () => stop,
      );
      working = false;
      if (!d.box.isConnected) return;
      if (book) preview(book, options);
      else choose();
    } catch (e) {
      working = false;
      choose();
      problem(e);
    }
  }

  // ---------- looking ----------
  function preview(book: Book, o: BookOptions, at = 0) {
    const bleed = o.bleed ? BLEED : 0;
    const last = Math.floor(book.sheets.length / 2);
    const desk = h('div', { class: 'book-spread' });
    const says = h('p', { class: 'count-line', role: 'status' });
    const slider = h('input', {
      type: 'range',
      min: 0,
      max: last,
      step: 1,
      value: at,
      'aria-label': 'Go to a page',
      oninput: () => show(Number(slider.value)),
    });
    const before = h('button', { class: 'btn', onclick: () => turn(-1) }, icon('left'), 'Back');
    const after = h('button', { class: 'btn', onclick: () => turn(1) }, 'Next', icon('right'));
    /** Two facing pages, as they will be in the hand. The cover is by itself on the right. */
    function show(n: number) {
      at = Math.max(0, Math.min(last, n));
      const pair = [at * 2 - 1, at * 2].filter((i) => book.sheets[i]);
      desk.replaceChildren(
        ...pair.map((i) => {
          const { el, photos } = book.sheets[i];
          for (const p of photos) p.img.src ||= app.thumbUrl(p.e, p.m);
          return h('div', { class: 'leaf', role: 'group', 'aria-label': `Page ${i + 1}` }, el);
        }),
      );
      desk.dataset.only = at ? (pair.length < 2 ? 'left' : '') : 'right';
      const no = pair.map((i) => i + 1);
      says.textContent = `${no.length > 1 ? `Pages ${no.join(' and ')}` : at ? `Page ${no[0]}` : 'The cover'}, of ${book.sheets.length}`;
      slider.value = String(at);
      slider.setAttribute('aria-valuetext', says.textContent);
      before.disabled = at === 0;
      after.disabled = at === last;
      fit();
    }
    function fit() {
      const r = desk.getBoundingClientRect();
      const k = Math.min((r.width - 4) / 2 / (o.size.w * 96), r.height / (o.size.h * 96));
      desk.style.setProperty('--k', String(k));
      desk.style.setProperty('--w', `${o.size.w * 96 * k}px`);
      desk.style.setProperty('--h', `${o.size.h * 96 * k}px`);
      desk.style.setProperty('--off', `${-bleed * 96 * k}px`);
    }
    turn = (by) => {
      if (document.activeElement === slider) return false;
      show(at + by);
      return true;
    };
    const places = (list: Shot[]) => [...new Set(list.map((s) => s.e.place))];
    const names = (list: Shot[]) => {
      const all = places(list);
      return all.length > 4 ? `${all.slice(0, 3).join('; ')} and ${all.length - 3} more places` : all.join('; ');
    };
    const warnings = [
      book.small.length &&
        `${plural(book.small.length, 'photo is a small file', 'photos are small files')}, so ${book.small.length === 1 ? 'it is' : 'they are'} printed small to stay sharp: ${names(book.small)}.`,
      book.unread.length &&
        `${plural(book.unread.length, 'photo')} couldn’t be read and ${book.unread.length === 1 ? 'is' : 'are'} left out: ${names(book.unread)}.`,
    ].filter((x) => !!x);
    d.fill(
      'Your book',
      desk,
      h('div', { class: 'book-turn' }, before, slider, after),
      says,
      warnings.length
        ? h(
            'div',
            { class: 'book-warn' },
            warnings.map((w) => h('p', {}, w)),
          )
        : '',
      buttons(
        h('button', { class: 'btn', onclick: choose }, 'Change something'),
        h('button', { class: 'btn main', onclick: () => save(book, o, at) }, 'Save the book'),
      ),
    );
    new ResizeObserver(fit).observe(desk);
    show(at);
    after.focus();
  }

  // ---------- saving ----------
  async function save(book: Book, o: BookOptions, at: number) {
    const bleed = o.bleed ? BLEED : 0;
    try {
      if (!(await api.bookStart(o.title, bleed))) return;
    } catch (e) {
      return problem(e);
    }
    turn = () => false;
    const { bar, says } = wait('Saving the book', '');
    bar.max = book.sheets.length;
    const size = { w: o.size.w + bleed * 2, h: o.size.h + bleed * 2 };
    try {
      // A few pages at a time, so the photos of a long book are never all in memory.
      let html: string[] = [];
      let photos = 0;
      for (const [i, sheet] of book.sheets.entries()) {
        const el = sheet.el.cloneNode(true) as HTMLElement;
        const images = [...sheet.el.querySelectorAll('img')];
        const copies = [...el.querySelectorAll('img')];
        for (const p of sheet.photos) {
          if (stop) break;
          const id = `${i}-${photos++}`;
          await api.bookPhoto(id, await shrink(p.e, p.m, { edge: pixels(p), quality: 0.88 }));
          copies[images.indexOf(p.img)].src = `/book/${id}`;
        }
        if (stop) {
          await api.bookCancel();
          working = false;
          if (d.box.isConnected) preview(book, o, at);
          return;
        }
        html.push(el.outerHTML);
        if (html.length === 8 || photos > 9 || i === book.sheets.length - 1) {
          await api.bookPages(html, size);
          html = [];
          photos = 0;
        }
        bar.value = i + 1;
        says.textContent = `Page ${i + 1} of ${book.sheets.length}`;
      }
      await api.bookFinish(o.title, book.chapters);
      working = false;
      d.close();
      note(`The book is saved. It has ${book.sheets.length} pages.`);
    } catch (e) {
      await api.bookCancel();
      working = false;
      if (d.box.isConnected) preview(book, o, at);
      problem(e);
    }
  }
  choose();
}
