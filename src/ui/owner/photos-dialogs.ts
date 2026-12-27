// The windows for photos that are in the Photos library: making a light folder, connecting to Photos,
// choosing where the app wasn't sure, and adding photos to an entry.
import type { MatchResult, NearPhoto, PhotosState, Suggested, Wanting } from '../../shared/types.ts';
import { h, problem, reason } from '../core/dom.ts';
import { ask, buttons, type Dialog, dialog } from '../core/overlay.ts';
import { app } from '../core/state.ts';
import { dates, longDay, plural } from '../core/words.ts';
import { api, inStore, own, reload } from './owner.ts';

const btn = (text: string, run: () => unknown, kind = '') =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick: () => run() }, text);
const gigabytes = (n: number) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);
const things = (n: number) => plural(n, 'photo or video', 'photos and videos');

let moving: ((done: number, of: number) => void) | null = null;
/** Shows how far something has come, with a button that stops it. */
function progress(d: Dialog, title: string, text: string) {
  const bar = h('progress', { 'aria-label': title });
  const count = h('p', { class: 'hint' });
  moving = (done, of) => {
    bar.max = of || 1;
    bar.value = done;
    count.textContent = of ? `${done.toLocaleString('en-GB')} of ${of.toLocaleString('en-GB')}` : '';
  };
  const stop = btn('Stop', () => {
    stop.disabled = true;
    api.photosStop();
  });
  d.fill(title, h('p', { role: 'status' }, text), bar, count, buttons(stop));
  stop.focus();
}
/** A window with work in it that isn't left half way by accident. */
function working(title: string, kind = '', closed?: () => void) {
  let busy = false;
  const d = dialog(title, [], {
    class: kind,
    mayClose: async () => {
      if (!busy) return true;
      const stop = await ask(
        'Stop now?',
        ['Nothing is lost. You can start again whenever you like.'],
        [
          { text: 'Stop', value: 'stop' },
          { text: 'Carry on', value: '', main: true },
        ],
      );
      if (stop && busy) api.photosStop();
      return false;
    },
    closed: () => {
      moving = null;
      closed?.();
    },
  });
  const run = async <T>(work: () => Promise<T>) => {
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  };
  const failed = (e: unknown, again: () => unknown) => {
    d.fill(
      title,
      h('p', { role: 'alert' }, reason(e)),
      buttons(
        btn('Close', () => d.close()),
        btn('Try again', again, 'main'),
      ),
    );
  };
  return { d, run, failed };
}

// ---------- a light folder ----------
export async function lightDialog() {
  const title = 'Make a light folder';
  const { d, run, failed } = working(title);
  d.fill(title, h('p', { role: 'status' }, 'Counting the photos...'));
  const begin = async () => {
    try {
      const plan = await api.lightPlan();
      if (!d.box.open) return;
      d.fill(
        title,
        'This makes a copy of the PetSits folder for a Mac that has the same photos in its Photos app. It has every story, caption, tag and pet, and the shared photos in full.',
        `The other ${things(plan.photos)} go in as small pictures. On that Mac the app opens the full ones from Photos.`,
        `It will take up about ${gigabytes(plan.bytes)}. Nothing in this folder changes.`,
        h(
          'p',
          {},
          h('strong', {}, 'Afterwards, write in the new folder only.'),
          ' What is changed in one of them doesn’t reach the other. Keep this one: it has all the full photos.',
        ),
        buttons(
          btn('Cancel', () => d.close()),
          btn('Choose where', make, 'main'),
        ),
      );
      d.box.querySelector<HTMLElement>('.main')?.focus();
    } catch (e) {
      failed(e, begin);
    }
  };
  async function make() {
    try {
      progress(d, title, 'Copying. This can take a while, and you can leave it to it.');
      const done = await run(api.lightMake);
      if (!done) return d.close();
      d.fill(
        'The light folder is ready',
        `It has ${things(done.selected)} in full and ${things(done.photos)} as small pictures.`,
        done.without > 0 &&
          `No small picture could be made of ${things(done.without)}. They are in the list all the same.`,
        'Copy it to the home folder of the other Mac, beside Documents and not in it, and open Our Pet Sits there. Then choose Connect to Photos in Settings.',
        buttons(btn('Done', () => d.close(), 'main')),
      );
      d.box.querySelector<HTMLElement>('.main')?.focus();
    } catch (e) {
      failed(e, begin);
    }
  }
  await begin();
}

// ---------- connecting ----------
const TITLE = 'Connect to Photos';
/** From a form that isn't saved yet only the permission is seen to, and then `then` carries on there. */
export async function connectDialog(then?: () => void, closed?: () => void) {
  const { d, run, failed } = working(TITLE, 'photos-dialog', closed);
  d.fill(TITLE, h('p', { role: 'status' }, 'One moment...'));
  let changed = false;
  const leave = async () => {
    d.close();
    if (changed) await reload().catch(problem);
  };
  const start = async () => {
    try {
      show(await api.photosState());
    } catch (e) {
      failed(e, start);
    }
  };
  function show(s: PhotosState) {
    if (!d.box.open) return;
    if (then && (s.may === 'yes' || s.may === 'some')) {
      then();
      d.close();
      return;
    }
    const left = s.all - s.found - s.none;
    if (s.may === 'ask')
      d.fill(
        TITLE,
        'The app can show the full photos from the Photos app on this Mac.',
        'Your Mac will ask whether Our Pet Sits may see your photos. Choose “Allow Full Access”. That is what Apple calls it, but the app only looks. It never changes or deletes anything in Photos.',
        buttons(
          btn('Not now', () => d.close()),
          btn(
            'Continue',
            async () => {
              try {
                show(await api.photosAsk());
              } catch (e) {
                failed(e, start);
              }
            },
            'main',
          ),
        ),
      );
    else if (s.may === 'no')
      d.fill(
        TITLE,
        'Our Pet Sits isn’t allowed to look in Photos. Stories and shared photos still work without it.',
        'To allow it, open System Settings, find Our Pet Sits in the list, and choose Full Access. Then come back here.',
        buttons(
          btn('Look again', start),
          btn('Open System Settings', () => api.photosSettings().catch(problem), 'main'),
        ),
      );
    else if (!s.may || s.may === 'restricted')
      d.fill(
        TITLE,
        s.may
          ? 'This Mac doesn’t let apps look in Photos. Whoever looks after it can change that.'
          : 'Photos can’t be reached from here.',
        buttons(btn('Close', () => d.close(), 'main')),
      );
    else
      d.fill(
        TITLE,
        s.may === 'some' &&
          'Only some of your photos are allowed, so the others can’t be found. You can allow all of them in System Settings.',
        s.found > 0 && `${things(s.found)} ${s.found === 1 ? 'is' : 'are'} connected.`,
        left
          ? `${things(left)} ${left === 1 ? 'hasn’t' : 'haven’t'} been found in Photos yet. The app looks for the same name, time and size, and asks you about any it isn’t sure of.`
          : s.found
            ? s.none
              ? 'There is nothing else to look for.'
              : 'Everything has been found.'
            : `There is nothing to look for ${inStore() ? 'yet' : 'in this folder'}. Check for photos, beside the dates of an entry, finds ones to add.`,
        s.none > 0 &&
          h(
            'p',
            {},
            `You said that ${things(s.none)} ${s.none === 1 ? 'isn’t' : 'aren’t'} in Photos. `,
            btn('Ask me again', again, 'small'),
          ),
        buttons(
          ...(s.may === 'some' ? [btn('Open System Settings', () => api.photosSettings().catch(problem))] : []),
          ...(left
            ? [
                ...(s.found ? [] : [btn('Try ten first', () => find(10))]),
                btn(s.found ? 'Look for the rest' : 'Look for all of them', () => find(), 'main'),
              ]
            : [btn('Done', leave, 'main')]),
        ),
      );
    d.box.querySelector<HTMLElement>('.main')?.focus();
  }
  /** Forgets every "none of these", and looks for those photos again. */
  async function again() {
    try {
      await api.photosAskAgain();
      await find();
    } catch (e) {
      failed(e, start);
    }
  }
  async function find(only?: number) {
    try {
      progress(d, TITLE, 'Looking through Photos...');
      const r = await run(() => api.photosMatch(only));
      if (!r) return start();
      if (r.found) changed = true;
      result(r);
    } catch (e) {
      failed(e, start);
    }
  }
  function result(r: MatchResult) {
    d.fill(
      TITLE,
      h('p', { role: 'status' }, r.found ? `Found ${things(r.found)}.` : 'No sure matches this time.'),
      r.near.length > 0 &&
        `${things(r.near.length)} might be there. You can say which is which, now or another day, or leave them: they keep their small picture.`,
      r.none > 0 &&
        `${things(r.none)} ${r.none === 1 ? 'isn’t' : 'aren’t'} there. ${r.none === 1 ? 'It keeps its' : 'They keep their'} small picture here.`,
      buttons(
        btn('Back', start),
        ...(r.near.length
          ? [btn('Done', leave), btn('Choose', () => choose(r.near), 'main')]
          : [btn('Done', leave, 'main')]),
      ),
    );
    d.box.querySelector<HTMLElement>('.main')?.focus();
  }
  const small = (src: string) => {
    const img = h('img', { src, alt: '', loading: 'lazy' });
    img.onerror = () => img.remove();
    return h('span', { class: 'ph' }, img);
  };
  const placeOf = (one: NearPhoto) => {
    const e = app.entries.find((x) => own(x).folder === one.folder);
    const m = e?.media.find((x) => x.name === one.name);
    return { e, picture: e && m ? small(app.thumbUrl(e, m)) : h('span', { class: 'ph' }) };
  };
  const inPhotos = (id: string) => small(`/asset/${encodeURIComponent(id)}`);
  const last = () => {
    d.fill(
      TITLE,
      h('p', { role: 'status' }, 'That was the last one.'),
      'Any that you left keep their small picture. Look for the rest brings them back another day.',
      buttons(btn('Done', leave, 'main')),
    );
    d.box.querySelector<HTMLElement>('.main')?.focus();
  };

  /** Those with one likely photo come first, many on a page, and then those with several. */
  function choose(all: NearPhoto[]) {
    const pairs = all.filter((n) => n.like.length === 1);
    const others = all.filter((n) => n.like.length > 1);
    if (pairs.length > 1) many(pairs, others);
    else one([...pairs, ...others]);
  }
  const PAGE = 12;
  function many(pairs: NearPhoto[], others: NearPhoto[], from = 0) {
    const page = pairs.slice(from, from + PAGE);
    if (!page.length) return others.length ? one(others) : last();
    const ticked = new Set<NearPhoto>();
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
        for (const p of ticked) {
          await api.photosDecide(p.folder, p.name, p.like[0].cloud);
          changed = true;
        }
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
      buttons(btn('Finish later', leave), skip, save),
    );
    recount();
    boxes[0]?.focus();
  }

  /** One at a time, with everything it might be. */
  function one(all: NearPhoto[], at = 0, before: number[] = []) {
    const it = all[at];
    if (!it) return last();
    // One picture in Photos is one photo here.
    const spoken = new Set(all.flatMap((o) => (o !== it && o.folder === it.folder && said.get(o)) || []));
    const like = it.like.filter((l) => !spoken.has(l.cloud));
    const next = () => one(all, at + 1, [...before, at]);
    if (!like.length) return one(all, at + 1, before);
    const say = async (cloud: string | null) => {
      try {
        await api.photosDecide(it.folder, it.name, cloud);
        said.set(it, cloud);
        changed = true;
        next();
      } catch (e) {
        problem(e);
      }
    };
    const back = async () => {
      const to = before.at(-1)!;
      try {
        if (said.has(all[to])) await api.photosUndecide(all[to].folder, all[to].name);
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
        btn('Finish later', leave),
        ...(before.length ? [btn('Back', back)] : []),
        btn('None of these', () => say(null)),
        btn('Skip', next),
      ),
    );
    d.box.querySelector<HTMLElement>('.like')?.focus();
  }
  const said = new Map<NearPhoto, string | null>();
  await start();
}
const WHY = {
  two: 'Another one is just like it',
  size: 'It has another size, so it may be cropped',
  name: 'It has another name',
  time: 'There is no time to compare',
  here: 'This entry has it already',
};

// ---------- photos for an entry ----------
const SHOWN = 200;
/** Photos from the days on the form. Resolves with the ones to add, and adds nothing itself. */
export function suggestDialog(want: Wanting & { place: string }, chosen: Set<string>): Promise<Suggested[]> {
  return new Promise((ok) => {
    let added: Suggested[] = [];
    let handed = false; // to another window, which ends in a new one of these
    const days = dates(want);
    const title = `Photos from ${days}`;
    const picked = new Set<Suggested>();
    let all: Suggested[] = [];
    const d = dialog(title, [h('p', { role: 'status' }, 'Looking in Photos...')], {
      class: 'wide photos-dialog',
      closed: () => handed || ok(added),
    });
    const stop = (...text: (string | Node)[]) => {
      d.fill(title, ...text, buttons(btn('Close', () => d.close(), 'main')));
      d.box.querySelector<HTMLElement>('.main')?.focus();
    };
    const load = async () => {
      const { may } = await api.photosState();
      if (may !== 'yes' && may !== 'some') {
        d.fill(
          title,
          'To find photos, the app has to be connected to Photos on this Mac first. What you typed on the page stays there.',
          buttons(
            btn('Cancel', () => d.close()),
            btn(
              TITLE,
              () => {
                handed = true;
                d.close();
                let on = false;
                connectDialog(
                  () => {
                    on = true;
                    suggestDialog(want, chosen).then(ok);
                  },
                  () => on || ok([]),
                );
              },
              'main',
            ),
          ),
        );
        return;
      }
      const { place, ...rest } = want;
      const found = await api.photosSuggest(rest);
      if (!d.box.open) return;
      all = found.filter((s) => !chosen.has(s.cloud));
      const some = may === 'some' && 'The app may only see some of your photos, so there may be more.';
      if (!all.length)
        return stop(
          found.length || want.folder
            ? `There are no other photos in Photos from ${days}.`
            : `There are no photos in Photos from ${days}. If that’s a surprise, check the dates.`,
          some || '',
        );
      const add = btn('Add', save, 'main');
      const recount = () => {
        add.disabled = !picked.size;
        add.textContent = picked.size ? `Add ${things(picked.size)}` : 'Add';
      };
      let first: HTMLInputElement | null = null;
      const group = (name: string, some: Suggested[]) => {
        if (!some.length) return null;
        const grid = h('div', { class: 'grid' });
        const mine: { s: Suggested; box: HTMLInputElement }[] = [];
        const more = btn('', () => show(true), 'small');
        const show = (move: boolean) => {
          const next = some.slice(mine.length, mine.length + SHOWN).map((s) => {
            const box = h('input', {
              type: 'checkbox',
              'aria-label': `${s.kind === 'video' ? 'Video' : 'Photo'}, ${longDay(s.name.slice(0, 10))}, ${s.name.slice(11, 16).replace('.', ':')}${s.other ? `, also in ${s.other}` : ''}`,
              onchange: () => {
                box.checked ? picked.add(s) : picked.delete(s);
                recount();
              },
            });
            return { s, box };
          });
          mine.push(...next);
          grid.append(
            ...next.map(({ s, box }) =>
              h(
                'label',
                { class: 'offer' },
                h(
                  'span',
                  { class: `ph ${s.kind}` },
                  h('img', { src: `/asset/${encodeURIComponent(s.id)}`, alt: '', loading: 'lazy', decoding: 'async' }),
                ),
                h('span', { class: 'check' }, box, longDay(s.name.slice(0, 10))),
                s.other && h('span', { class: 'hint' }, `Also in ${s.other}`),
              ),
            ),
          );
          const left = some.length - mine.length;
          more.hidden = !left;
          more.textContent = `Show ${Math.min(left, SHOWN)} more`;
          tickAll.textContent = left ? `Tick these ${mine.length}` : 'Tick all';
          first ||= next[0].box;
          if (move) next[0].box.focus();
        };
        const tickAll = btn(
          'Tick all',
          () => {
            for (const { s, box } of mine) {
              box.checked = true;
              picked.add(s);
            }
            recount();
          },
          'small',
        );
        show(false);
        return h(
          'section',
          {},
          h(
            'div',
            { class: 'photos-head flat' },
            h('h3', {}, `${name} (${some.length.toLocaleString('en-GB')})`),
            tickAll,
          ),
          grid,
          more,
        );
      };
      const free = all.filter((s) => !s.other);
      d.fill(
        title,
        'Tick the ones that belong here. They are added when you save the page, and stay in Photos too.',
        some,
        h(
          'div',
          { class: 'offers' },
          ...(want.at
            ? [
                group(
                  `Near ${place || 'the pin'}`,
                  free.filter((s) => s.near),
                ),
                group(
                  'Without a place',
                  free.filter((s) => s.near === null),
                ),
                group(
                  'Taken somewhere else',
                  free.filter((s) => s.near === false),
                ),
              ]
            : [group('Taken on those days', free)]),
          group(
            'Already in another entry',
            all.filter((s) => s.other),
          ),
        ),
        buttons(
          btn('Cancel', () => d.close()),
          add,
        ),
      );
      recount();
      (first as HTMLInputElement | null)?.focus();
    };
    function save() {
      added = all.filter((s) => picked.has(s));
      d.close();
    }
    load().catch((err) => stop(h('p', { role: 'alert' }, reason(err))));
  });
}

// ---------- in Settings ----------
export function photosSettings(shown: () => void) {
  const row = h('div', { class: 'row-tools' });
  const hint = h('p', { class: 'hint' });
  const box = h('div', { class: 'setting', hidden: true }, h('h4', {}, 'Your Photos library'), row, hint);
  if (app.entries.length)
    api
      .photosState()
      .then((s) => {
        const connect = s.may && (s.light || s.all > 0);
        if (connect) row.append(btn(TITLE, () => connectDialog()));
        hint.textContent = inStore()
          ? connect
            ? 'The app keeps a small picture of every photo. The full photos come from the Photos app on this Mac.'
            : 'The app keeps a small picture of every photo. Connect to Photos to see them in full.'
          : s.light
            ? connect
              ? 'This folder has small pictures. The full photos come from the Photos app on this Mac.'
              : 'This folder has small pictures only. The full photos are in the folder it was made from.'
            : 'Shows the full photos from the Photos app on this Mac.';
        box.hidden = !connect && !s.light;
        if (!box.hidden) shown();
      })
      .catch(() => {}); // the folder went away while Settings was open
  return box;
}
export const startPhotos = () => api.onPhotosProgress((done, of) => moving?.(done, of));
