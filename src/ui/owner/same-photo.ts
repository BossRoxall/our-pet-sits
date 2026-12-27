// The window part that asks which picture in Photos a photo here is, where the app wasn't sure: for Connect to
// Photos, and for photos added from outside. What an answer does is the caller's.
import type { NearPhoto, Spot } from '../../shared/types.ts';
import { h, problem } from '../core/dom.ts';
import { buttons, type Dialog } from '../core/overlay.ts';
import { app } from '../core/state.ts';
import { own } from './owner.ts';

const btn = (text: string, run: () => unknown, kind = '') =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick: () => run() }, text);

export const WHY = {
  two: 'Another one is just like it',
  size: 'It has another size, so it may be cropped',
  name: 'It has another name',
  time: 'There is no time to compare',
  here: 'This entry has it already',
};

export const small = (src: string) => {
  const img = h('img', { src, alt: '', loading: 'lazy' });
  img.onerror = () => img.remove();
  return h('span', { class: 'ph' }, img);
};
/** Its entry, and its small picture here. */
export const placeOf = (one: Spot) => {
  const e = app.entries.find((x) => own(x).folder === one.folder);
  const m = e?.media.find((x) => x.name === one.name);
  return { e, picture: e && m ? small(app.thumbUrl(e, m)) : h('span', { class: 'ph' }) };
};
const inPhotos = (id: string) => small(`/asset/${encodeURIComponent(id)}`);

export interface Choosing<T> {
  /** She said which it is, or (null) that it is none of these. */
  decide(p: T, cloud: string | null): Promise<void>;
  /** Takes back what was said, with Back. */
  undecide(p: T): Promise<void>;
  /** Finish later. */
  leave(): void;
  /** There are no more. */
  done(): void;
}

/** Those with one likely photo come first, many on a page, and then those with several. */
export function chooseSame<T extends { folder: string; name: string; like: NearPhoto['like'] }>(
  d: Dialog,
  all: T[],
  how: Choosing<T>,
) {
  const said = new Map<T, string | null>();
  const PAGE = 12;
  function many(pairs: T[], others: T[], from = 0) {
    const page = pairs.slice(from, from + PAGE);
    if (!page.length) return others.length ? one(others) : how.done();
    const ticked = new Set<T>();
    const boxes = page.map((p) => {
      const box = h('input', {
        type: 'checkbox',
        'aria-label': `Same photo: ${p.name}`,
        onchange: () => {
          box.checked ? ticked.add(p) : ticked.delete(p);
          recount();
        },
      });
      return box;
    });
    const save = btn('Connect', connect, 'main');
    const skip = btn('Skip these', () => many(pairs, others, from + PAGE));
    const recount = () => {
      save.disabled = !ticked.size;
      save.textContent = ticked.size ? `Connect ${ticked.size} and go on` : 'Connect';
    };
    async function connect() {
      save.disabled = true;
      skip.disabled = true;
      try {
        for (const p of ticked) await how.decide(p, p.like[0].cloud);
        many(pairs, others, from + PAGE);
      } catch (e) {
        problem(e);
        skip.disabled = false;
        recount();
      }
    }
    d.fill(
      'Are these the same?',
      h(
        'p',
        { role: 'status' },
        `${from + 1} to ${from + page.length} of ${pairs.length}. On the left is the photo here, on the right the one in Photos. Tick those that are the same picture, even if one is cropped.`,
      ),
      buttons(
        btn(
          'Tick all',
          () => {
            for (const [i, box] of boxes.entries()) {
              box.checked = true;
              ticked.add(page[i]);
            }
            recount();
          },
          'small',
        ),
      ),
      h(
        'div',
        { class: 'offers pairs' },
        page.map((p, i) => {
          const { e, picture } = placeOf(p);
          return h(
            'label',
            { class: 'offer' },
            h('span', { class: 'pair' }, picture, inPhotos(p.like[0].id)),
            h('span', { class: 'check' }, boxes[i], 'The same'),
            h('span', { class: 'hint' }, `${e ? `${e.place}. ` : ''}${WHY[p.like[0].why]}.`),
          );
        }),
      ),
      buttons(btn('Finish later', how.leave), skip, save),
    );
    recount();
    boxes[0]?.focus();
  }

  /** One at a time, with everything it might be. */
  function one(all: T[], at = 0, before: number[] = []) {
    const it = all[at];
    if (!it) return how.done();
    // One picture in Photos is one photo here.
    const spoken = new Set(all.flatMap((o) => (o !== it && o.folder === it.folder && said.get(o)) || []));
    const like = it.like.filter((l) => !spoken.has(l.cloud));
    const next = () => one(all, at + 1, [...before, at]);
    if (!like.length) return one(all, at + 1, before);
    const say = async (cloud: string | null) => {
      try {
        await how.decide(it, cloud);
        said.set(it, cloud);
        next();
      } catch (e) {
        problem(e);
      }
    };
    const back = async () => {
      const to = before.at(-1)!;
      try {
        if (said.has(all[to])) await how.undecide(all[to]);
        said.delete(all[to]);
        one(all, to, before.slice(0, -1));
      } catch (e) {
        problem(e);
      }
    };
    const { e, picture } = placeOf(it);
    d.fill(
      'Which one is it?',
      h('p', { role: 'status' }, `${at + 1} of ${all.length}. ${e ? `From ${e.place}.` : ''}`),
      h(
        'div',
        { class: 'which' },
        h('section', {}, h('h3', {}, 'The one here'), picture, h('p', { class: 'hint' }, it.name)),
        h(
          'section',
          {},
          h('h3', {}, 'In Photos'),
          h(
            'div',
            { class: 'grid' },
            like.map((l, n) =>
              h(
                'button',
                { type: 'button', class: 'like', onclick: () => say(l.cloud) },
                inPhotos(l.id),
                h('strong', {}, like.length > 1 ? `It’s this one (${n + 1})` : 'It’s this one'),
                h('span', { class: 'hint' }, WHY[l.why]),
                h('span', { class: 'hint' }, [l.name, l.size?.join(' × ')].filter(Boolean).join(', ')),
              ),
            ),
          ),
        ),
      ),
      buttons(
        btn('Finish later', how.leave),
        ...(before.length ? [btn('Back', back)] : []),
        btn('None of these', () => say(null)),
        btn('Skip', next),
      ),
    );
    d.box.querySelector<HTMLElement>('.like')?.focus();
  }

  const pairs = all.filter((n) => n.like.length === 1);
  const others = all.filter((n) => n.like.length > 1);
  if (pairs.length > 1) many(pairs, others);
  else one([...pairs, ...others]);
}
