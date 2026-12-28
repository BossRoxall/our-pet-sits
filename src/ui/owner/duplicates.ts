// Finds photos that are the same, or nearly, and helps choose which to keep.
import { fingerprint, groups, type Look, SIDE, sharpness } from '../../shared/similar.ts';
import type { FileInfo, MediaItem, OwnedEntry } from '../../shared/types.ts';
import { h, note, problem, reason } from '../core/dom.ts';
import { ask, buttons, dialog } from '../core/overlay.ts';
import { photo } from '../core/photos.ts';
import { app } from '../core/state.ts';
import { viewer } from '../core/viewer.ts';
import { plural } from '../core/words.ts';
import { api, reload, trashWord } from './owner.ts';
import { isAway } from './photos-library.ts';
import { saveThumb } from './thumbs.ts';

async function look(e: OwnedEntry, m: MediaItem): Promise<Look> {
  let r = await fetch(app.thumbUrl(e, m));
  if (!r.ok) {
    await saveThumb(e, m);
    r = await fetch(app.thumbUrl(e, m));
  }
  const src = await createImageBitmap(await r.blob());
  const read = (w: number, ht: number) => {
    const ctx = new OffscreenCanvas(w, ht).getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, ht);
    return ctx.getImageData(0, 0, w, ht).data;
  };
  const sharp = sharpness(read(src.width, src.height), src.width, src.height);
  const print = fingerprint(read(SIDE + 1, SIDE));
  src.close();
  return { name: m.name, sharp, ...print };
}

interface Set_ {
  same: boolean;
  names: string[];
  keep: string;
}
const megapixels = (i?: FileInfo) => (i?.w && i.h ? (i.w * i.h) / 1e6 : 0);
const sizeText = (i?: FileInfo) =>
  [i?.w ? `${i.w} × ${i.h}` : '', i ? `${(i.size / 1048576).toFixed(1)} MB` : ''].filter(Boolean).join(', ');

/** Resolves once its window has closed and whatever was chosen has gone. */
export async function duplicatesDialog(e: OwnedEntry, quietIfNone = false): Promise<void> {
  const bar = h('progress', { max: e.media.length, value: 0 });
  let stopped = false;
  let shut = () => {};
  const closed = new Promise<void>((ok) => {
    shut = ok;
  });
  let removing: Promise<void> = Promise.resolve();
  let ticks = false; // someone has changed what is ticked
  const d = dialog(
    'Looking for duplicates',
    [
      h('p', {}, `Comparing ${plural(e.media.length, 'photo or video', 'photos and videos')} from ${e.place}.`),
      bar,
      buttons(h('button', { class: 'btn', onclick: () => d.close() }, 'Stop')),
    ],
    {
      class: 'wide duplicates',
      mayClose: async () =>
        !ticks ||
        (await ask(
          'Leave without removing any?',
          ['What you ticked here will be forgotten. No photos have been removed.'],
          [
            { text: 'Leave', value: 'yes' },
            { text: 'Keep looking', value: '', main: true },
          ],
        )) === 'yes',
      closed: () => {
        stopped = true;
        shut();
      },
    },
  );
  try {
    const { info, exact } = await api.compareFiles(e.folder!);
    const looks: Look[] = [];
    const sharp = new Map<string, number>();
    const work = e.media.filter((m) => m.kind === 'photo' && !isAway(m));
    bar.max = work.length;
    await Promise.all(
      [0, 1, 2].map(async () => {
        for (let m = work.shift(); m && !stopped; m = work.shift()) {
          try {
            const l = await look(e, m);
            looks.push(l);
            sharp.set(l.name, l.sharp);
          } catch {
            /* unreadable photos can't be compared */
          }
          bar.value++;
        }
      }),
    );
    if (stopped) return;
    const score = (n: string) =>
      (sharp.get(n) || 0) * (1 + megapixels(info[n]) / 12) + (e.media.find((m) => m.name === n)?.selected ? 1e-3 : 0);
    const best = (names: string[]) =>
      [...names].sort((a, b) => score(b) - score(a) || a.length - b.length || a.localeCompare(b))[0];
    // Exact copies count as one picture when looking for near matches.
    const copyOf = new Map(
      exact.flatMap((g) => {
        const k = best(g);
        return g.filter((n) => n !== k).map((n) => [n, k] as const);
      }),
    );
    looks.sort((a, b) => a.name.localeCompare(b.name));
    const sets: Set_[] = [
      ...exact.map((names) => ({ same: true, names, keep: best(names) })),
      ...groups(looks.filter((l) => !copyOf.has(l.name))).map((names) => ({ same: false, names, keep: best(names) })),
    ];
    if (!sets.length) {
      d.close();
      if (!quietIfNone)
        await ask(
          'No duplicates found',
          [`None of the photos from ${e.place} look the same.`],
          [{ text: 'Done', value: '', main: true }],
        );
      return;
    }
    results(sets, info);
    await closed;
    await removing;
  } catch (err) {
    d.close();
    problem(err);
  }

  function results(sets: Set_[], info: Record<string, FileInfo>) {
    const ticked = new Map(sets.map((s) => [s, new Set(s.same ? s.names.filter((n) => n !== s.keep) : [])]));
    const total = () => [...ticked.values()].reduce((a, s) => a + s.size, 0);
    const go = h('button', { class: 'btn main danger', onclick: remove });
    const recount = () => {
      go.textContent = total() ? `Move ${plural(total(), 'photo')} to the ${trashWord}` : `Nothing ticked`;
      go.disabled = !total();
    };
    const draw = (s: Set_) => {
      const chosen = ticked.get(s)!;
      const el = h(
        'section',
        { class: 'dupe-set' },
        h('h3', {}, s.same ? 'Exactly the same' : 'Nearly the same'),
        h(
          'div',
          { class: 'dupes' },
          s.names.map((n) => {
            const m = e.media.find((x) => x.name === n)!;
            const keep = n === s.keep;
            return h(
              'div',
              { class: `dupe${keep ? ' keep' : ''}` },
              h(
                'button',
                {
                  class: 'open',
                  'aria-label': `Look at ${n}`,
                  onclick: () =>
                    viewer(
                      e,
                      s.names.map((x) => e.media.find((y) => y.name === x)!),
                      m,
                    ),
                },
                photo(e, m),
              ),
              h('p', { class: 'name' }, n),
              h('p', { class: 'hint' }, sizeText(info[n]), m.selected ? '. Shared' : ''),
              keep
                ? h('p', { class: 'keeping' }, 'Keep this one')
                : h(
                    'div',
                    { class: 'row-tools' },
                    h(
                      'label',
                      { class: 'check' },
                      h('input', {
                        type: 'checkbox',
                        checked: chosen.has(n),
                        onchange: (ev: Event) => {
                          (ev.target as HTMLInputElement).checked ? chosen.add(n) : chosen.delete(n);
                          ticks = true;
                          recount();
                        },
                      }),
                      'Remove',
                    ),
                    h(
                      'button',
                      {
                        class: 'btn small',
                        onclick: () => {
                          chosen.delete(n);
                          if (s.same) chosen.add(s.keep);
                          s.keep = n;
                          ticks = true;
                          el.replaceWith(draw(s));
                          recount();
                        },
                      },
                      'Keep this instead',
                    ),
                  ),
            );
          }),
        ),
      );
      return el;
    };
    const near = sets.filter((s) => !s.same).length;
    d.fill(
      `Duplicates from ${e.place}`,
      h(
        'p',
        {},
        `The sharpest, largest one in each group is marked to keep. ${near ? 'Photos that are only nearly the same aren’t ticked, so have a look and tick any you don’t want.' : ''}`,
      ),
      h('div', { class: 'dupe-list' }, sets.map(draw)),
      buttons(h('button', { class: 'btn', onclick: () => d.close() }, 'Leave them all'), go),
    );
    recount();

    async function remove() {
      const names = [...ticked.values()].flatMap((s) => [...s]);
      const list = h(
        'ul',
        { class: 'names' },
        names.map((n) => h('li', {}, n)),
      );
      if (
        (await ask(
          `Move ${plural(names.length, 'photo')} to the ${trashWord}?`,
          [list, `You can get them back from the ${trashWord}.`],
          [
            { text: 'Cancel', value: '' },
            { text: `Move to the ${trashWord}`, value: 'yes', main: true, danger: true },
          ],
        )) !== 'yes'
      )
        return;
      d.close();
      // Before the wait for the close goes on, which is a microtask away.
      removing = trashAll();
    }
    async function trashAll() {
      let done = 0;
      const failed: string[] = [];
      for (const [s, set] of ticked) {
        if (!set.size) continue;
        try {
          const r = await api.trashPhotos(e.folder!, [...set], s.keep);
          done += r.done.length;
          failed.push(...r.failed.map((f) => `${f.name}: ${f.why}`));
        } catch (err) {
          failed.push(reason(err));
        }
      }
      await reload();
      note(
        `${plural(done, 'photo')} moved to the ${trashWord}.${failed.length ? ` Left in place: ${failed.join('; ')}` : ''}`,
      );
    }
  }
}
