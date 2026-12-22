import { shareData } from '../../shared/share-data.ts';
import type { MediaItem } from '../../shared/types.ts';
import { h, problem } from '../core/dom.ts';
import { app } from '../core/state.ts';
import { chosen, plural } from '../core/words.ts';
import { api, own } from './owner.ts';
import { shrink } from './thumbs.ts';

export async function shareDialog() {
  if (!(await app.mayLeave())) return;
  const picks = app.entries.flatMap((e, i) => chosen(e).map((m, n) => ({ e, i, m, n })));
  const places = new Set(picks.map((p) => p.i)).size;
  const only = h('input', { type: 'checkbox', checked: places > 0, disabled: !places });
  const stories = h('input', { type: 'checkbox', checked: true });
  const box = h(
    'dialog',
    { 'aria-label': 'Make a copy to share', onclose: () => box.remove() },
    h('h2', {}, 'Make a copy to share'),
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
      'p',
      {},
      'Owners’ names from the list and the exact spots where photos were taken are left out. Names written in the stories stay.',
    ),
    h(
      'div',
      { class: 'tools' },
      h('button', { class: 'btn', onclick: () => box.close() }, 'Cancel'),
      h('button', { class: 'btn main', onclick: run }, 'Make the copy'),
    ),
  );
  document.body.append(box);
  box.showModal();

  async function run() {
    const opts = { only: only.checked, stories: stories.checked };
    try {
      if (!(await api.shareStart())) return;
    } catch (e) {
      box.close();
      return problem(e);
    }
    const bar = h('progress', { max: picks.length || 1, value: 0 });
    let stop = false;
    box.addEventListener('cancel', (e) => {
      e.preventDefault();
      stop = true;
    });
    box.replaceChildren(
      h('h2', {}, 'Making the copy'),
      h('p', {}, bar),
      h(
        'div',
        { class: 'tools' },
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
          return box.close();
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
      await api.shareFinish(shareData(app.entries, files, opts));
      box.replaceChildren(
        h('h2', {}, 'Your copy is ready'),
        h('p', {}, 'Send the whole folder. Your friends open “Open me” inside it.'),
        left
          ? h(
              'p',
              {},
              `${plural(left, 'photo or video', 'photos or videos')} could not be read and ${left === 1 ? 'was' : 'were'} left out.`,
            )
          : '',
        h('div', { class: 'tools' }, h('button', { class: 'btn main', onclick: () => box.close() }, 'Done')),
      );
    } catch (e) {
      await api.shareCancel();
      box.close();
      problem(e);
    }
  }
}
