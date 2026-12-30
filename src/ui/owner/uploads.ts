// Photos added from outside, looked for in Photos once they are here. The lookup links the sure ones itself; the near
// ones are hers to choose, side by side; those not found are asked about once, all together; and those the app can't
// tell about are never offered for adding.
import type { Group, NearUpload, Spot } from '../../shared/types.ts';
import { h, note, problem } from '../core/dom.ts';
import { buttons } from '../core/overlay.ts';
import { api, reload } from './owner.ts';
import { progress, things, working } from './photos-dialogs.ts';
import { chooseSame, placeOf } from './same-photo.ts';

const TITLE = 'Looking in Photos';
const ASK = 'Add to Photos?';
/** Pictures shown in the question, one for each. */
const SHOWN = 12;
const btn = (text: string, run: () => unknown, kind = '') =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick: () => run() }, text);
const FAILED = 'The app couldn’t look in Photos just now. Connect to Photos can look again.';
/** Keep needs full access, as looking does, so without it nothing is kept. */
const NOT_KEPT = 'Nothing was changed. Photos can’t be reached just now, so the app will ask again later.';
const groupOf = ({ folder, name, refs }: Group): Group => ({ folder, name, refs });

/** Looks for these, or for every one still waiting, in Photos, and asks what it has to. Resolves once it is over. */
export function lookDialog(which: Spot[] | 'waiting'): Promise<void> {
  return new Promise((over) => {
    let changed = false;
    let ended = false;
    const chosen = new Map<NearUpload, string>();
    const none = new Set<NearUpload>();
    /** Whatever was sent and not answered yet, so that the end waits for it. */
    let pending: Promise<unknown> = Promise.resolve();
    let linking: Promise<void> | null = null;
    /** Those she chose, in one call, however the choosing ends. */
    const link = () =>
      (linking ??= (async () => {
        const some = [...chosen].map(([p, cloud]) => {
          const size = p.like.find((l) => l.cloud === cloud)?.size;
          return { refs: p.refs, cloud, ...(size && { size }) };
        });
        if (!some.length) return;
        try {
          if (await api.uploadsLink(some)) changed = true;
        } catch (e) {
          problem(e);
        }
      })());
    const end = async () => {
      if (ended) return;
      ended = true;
      await link();
      await pending;
      if (changed) await reload().catch(problem);
      over();
    };
    const { d, run } = working(TITLE, 'photos-dialog', () => void end());
    const focusMain = () => d.box.querySelector<HTMLElement>('.main, .actions .btn')?.focus();

    function next(left: Group[], unsure: Group[]) {
      if (!d.box.open) return;
      if (left.length) return question(left, () => next([], unsure));
      if (unsure.length) return notSure(unsure);
      d.close();
    }

    /** Those not found, all at once. Closing it leaves them waiting. */
    function question(groups: Group[], then: () => void) {
      const n = groups.length;
      const solo = n === 1;
      const keep = btn(solo ? 'Keep it in this app only' : 'Keep them in this app only', async () => {
        keep.disabled = add.disabled = true;
        try {
          if (!(await api.uploadsKeep(groups.flatMap((g) => g.refs)))) {
            note(NOT_KEPT);
            return d.close();
          }
          changed = true;
          then();
        } catch (e) {
          problem(e);
          d.close();
        }
      });
      const add = h(
        'button',
        {
          type: 'button',
          class: 'btn main',
          onclick: async () => {
            keep.disabled = add.disabled = true;
            const adding = api.uploadsAdd(groups.map(groupOf)).then((r) => {
              if (r.added) changed = true;
              return r;
            });
            pending = adding.catch(() => {});
            try {
              const r = await adding;
              const lost = r.failed + r.unknown;
              if (lost) notAdded(lost, then);
              else then();
            } catch (e) {
              problem(e);
              d.close();
            }
          },
        },
        'Add to Photos',
        h('span', { class: 'tag' }, 'Recommended'),
      );
      d.fill(
        ASK,
        solo
          ? 'The app looked in Photos and didn’t find this one.'
          : `The app looked in Photos and didn’t find these ${n}.`,
        h('div', { class: 'grid upload-pictures' }, ...groups.slice(0, SHOWN).map((g) => placeOf(g).picture)),
        n > SHOWN && h('p', { class: 'hint' }, `and ${n - SHOWN} more`),
        solo
          ? 'Added to Photos, it’s kept with the rest of your photos and on your other devices. Kept in this app only, it stays here and nowhere else.'
          : 'Added to Photos, they’re kept with the rest of your photos and on your other devices. Kept in this app only, they stay here and nowhere else.',
        buttons(keep, add),
      );
      add.focus();
    }
    function notAdded(n: number, then: () => void) {
      if (!d.box.open) return;
      d.fill(
        'Add to Photos',
        n === 1
          ? '1 couldn’t be added to Photos. It’s kept in this app for now, and Connect to Photos can look for it again.'
          : `${n} couldn’t be added to Photos. They’re kept in this app for now, and Connect to Photos can look for them again.`,
        buttons(btn('OK', then, 'main')),
      );
      focusMain();
    }

    /** Neither found nor surely missing, so never offered for adding. */
    function notSure(groups: Group[]) {
      const solo = groups.length === 1;
      const keep = btn(`Keep ${solo ? 'it' : 'them'} in this app only`, async () => {
        keep.disabled = true;
        try {
          if (await api.uploadsKeep(groups.flatMap((g) => g.refs))) changed = true;
          else note(NOT_KEPT);
        } catch (e) {
          problem(e);
        }
        d.close();
      });
      d.fill(
        TITLE,
        `The app couldn’t tell whether ${things(groups.length)} ${solo ? 'is' : 'are'} in Photos already, so ${solo ? 'it isn’t' : 'they aren’t'} added.`,
        buttons(
          btn('Look again later', () => d.close()),
          keep,
        ),
      );
      focusMain();
    }

    (async () => {
      progress(d, TITLE, 'Looking in Photos');
      let r: Awaited<ReturnType<typeof api.uploadsLook>>;
      try {
        r = await run(() => api.uploadsLook(which));
      } catch (e) {
        problem(e);
        return d.close();
      }
      if (!d.box.open) return;
      if ('skipped' in r) {
        if (r.skipped === 'failed') problem(new Error(FAILED));
        return d.close();
      }
      if (r.found) {
        changed = true;
        note(`${things(r.found)} found in Photos.`);
      }
      const { left, unsure } = r;
      if (!r.near.length) return next(left, unsure);
      // So that the photos here have their pictures.
      await reload().catch(problem);
      if (!d.box.open) return;
      let chose = false;
      /** Done, or Finish later: what she chose is linked, and those not found are asked about. Only once. */
      const onward = async () => {
        if (chose) return;
        chose = true;
        d.fill(TITLE, h('p', { role: 'status' }, 'One moment...'));
        await link();
        // One whose add was lost may be in Photos already, so it is never offered for adding.
        const notIt = [...none];
        next(
          [...left, ...notIt.filter((p) => !p.noAdd).map(groupOf)],
          [...unsure, ...notIt.filter((p) => p.noAdd).map(groupOf)],
        );
      };
      chooseSame(d, r.near, {
        decide: async (p, cloud) => {
          if (chose) return;
          chosen.delete(p);
          none.delete(p);
          if (cloud) chosen.set(p, cloud);
          else none.add(p);
        },
        undecide: async (p) => {
          if (chose) return;
          chosen.delete(p);
          none.delete(p);
        },
        leave: onward,
        done: onward,
      });
    })();
  });
}
