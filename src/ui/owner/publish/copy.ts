import { shareData } from '../../../shared/share-data.ts';
import { localDay, outgoing } from '../../../shared/sharing.ts';
import type { Entry, MediaItem } from '../../../shared/types.ts';
import { h, problem } from '../../core/dom.ts';
import { ask, buttons, dialog } from '../../core/overlay.ts';
import { app } from '../../core/state.ts';
import { chosen, plural } from '../../core/words.ts';
import { stopIfBroken, strayText } from '../broken.ts';
import { api, own } from '../owner.ts';
import { shrink } from '../thumbs.ts';

export async function copyDialog() {
  if (!(await app.mayLeave())) return;
  const all = app.entries.map(own);
  const picksFrom = (entries: Entry[]) => entries.flatMap((e, i) => chosen(e).map((m, n) => ({ e, i, m, n })));
  const could = outgoing(all, { stories: false });
  const picks = picksFrom(could.entries);
  const places = new Set(picks.map((p) => p.i)).size;
  const only = h('input', { type: 'checkbox', checked: places > 0, disabled: !places });
  const stories = h('input', { type: 'checkbox', checked: true });
  const over = h('input', { type: 'checkbox', checked: true });
  const nothing = h(
    'p',
    { class: 'warn', role: 'alert', hidden: true },
    'With these choices nothing is left to copy. Untick one, or select some photos first.',
  );
  let making = false;
  let stop = false;
  const d = dialog(
    'Save an offline copy',
    [
      h(
        'p',
        {},
        picks.length
          ? `This makes a folder your friends can open in any web browser. It will have the ${plural(picks.length, 'photo or video', 'photos and videos')} you selected, from ${plural(places, 'entry', 'entries')}.`
          : 'This makes a folder your friends can open in any web browser. You haven’t selected any photos yet, so it would only have the stories.',
      ),
      h('p', {}, 'Your friends can look but can’t change anything.'),
      h('label', { class: 'check' }, only, h('span', {}, 'Only include entries with selected photos')),
      h(
        'label',
        { class: 'check' },
        stories,
        h(
          'span',
          {},
          'Include the stories. They say candid things about some homes and owners, so read them first if owners might see this.',
        ),
      ),
      h(
        'label',
        { class: 'check' },
        over,
        h('span', {}, 'Leave out anything that isn’t over yet, so nobody can tell when you’re away'),
      ),
      h(
        'p',
        {},
        'Anything marked Just for us is left out. Owners’ names from the list and the exact spots where photos were taken are left out too. Captions, tags and pets’ names go with the photos, and names written in the stories stay.',
      ),
      could.stray.length > 0 && h('p', { class: 'hint' }, `Left out: ${strayText(could)}`),
      nothing,
      buttons(
        h('button', { class: 'btn', onclick: () => d.close() }, 'Cancel'),
        h('button', { class: 'btn main', onclick: run }, 'Make the copy'),
      ),
    ],
    {
      mayClose: async () => {
        if (!making) return true;
        if (
          (await ask(
            'Stop making the copy?',
            ['What has been copied so far will be removed.'],
            [
              { text: 'Stop', value: 'stop' },
              { text: 'Carry on', value: '', main: true },
            ],
          )) === 'stop'
        )
          stop = true;
        return !making;
      },
    },
  );

  async function run() {
    const opts = { only: only.checked, stories: stories.checked };
    const out = outgoing(all, { stories: opts.stories, today: over.checked ? localDay() : '' });
    if (await stopIfBroken(out)) return;
    if (!out.entries.some((e) => !opts.only || chosen(e).length)) {
      nothing.hidden = false;
      return;
    }
    const picks = picksFrom(out.entries);
    try {
      if (!(await api.shareStart())) return;
    } catch (e) {
      d.close();
      return problem(e);
    }
    const bar = h('progress', { 'aria-label': 'Photos copied', max: picks.length || 1, value: 0 });
    making = true;
    d.fill(
      'Making the copy',
      h('p', {}, bar),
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
    try {
      const files = new Map<MediaItem, { file: string; thumb: string }>();
      let left = 0;
      for (const { e, i, m, n } of picks) {
        if (stop) {
          await api.shareCancel();
          making = false;
          return d.close();
        }
        const id = `${String(i + 1).padStart(3, '0')}-${String(n + 1).padStart(3, '0')}`;
        const file = `${id}.${m.kind === 'video' ? 'mp4' : 'jpg'}`;
        try {
          await api.sharePhoto(`${id}-small.jpg`, await shrink(e, m));
          if (m.kind === 'video') await api.shareVideo(file, own(e).folder!, m.from, m.name);
          else await api.sharePhoto(file, await shrink(e, m, { edge: 2000, quality: 0.86 }));
          files.set(m, { file, thumb: `${id}-small.jpg` });
        } catch {
          left++;
        }
        bar.value++;
      }
      await api.shareFinish(shareData(out.entries, files, opts, app.pets));
      making = false;
      d.fill(
        'Your copy is ready',
        h('p', {}, 'Send the whole folder. Your friends open “Open me” inside it.'),
        left
          ? h(
              'p',
              {},
              `${plural(left, 'photo or video', 'photos or videos')} could not be read and ${left === 1 ? 'was' : 'were'} left out.`,
            )
          : '',
        buttons(h('button', { class: 'btn main', onclick: () => d.close() }, 'Done')),
      );
    } catch (e) {
      await api.shareCancel();
      making = false;
      d.close();
      problem(e);
    }
  }
}
