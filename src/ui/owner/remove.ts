// Removing photos from an entry, from the Remove photos mode on its page.
import { type MediaItem, type OwnedEntry, SHARED_NOW } from '../../shared/types.ts';
import { h, note, problem } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { plural } from '../core/words.ts';
import { api, remember, trashWord } from './owner.ts';
import { isAway } from './photos-library.ts';

/** Asks once, then moves them to the Trash. Those only in Photos only leave the entry. Answers with the names that went. */
export async function trashPhotos(e: OwnedEntry, list: MediaItem[]): Promise<string[]> {
  if (!e.folder || !list.length) return [];
  const names = list.map((m) => m.name);
  const away = list.filter(isAway);
  const all = away.length === names.length;
  // Not found in Photos: there is only the small picture to lose.
  const lost = list.every((m) => m.notFound);
  const go = await ask(
    all
      ? `Take ${plural(names.length, 'photo')} out of this entry?`
      : `Move ${plural(names.length, 'photo')} to the ${trashWord}?`,
    [
      h(
        'ul',
        { class: 'names' },
        names.map((n) => h('li', {}, n)),
      ),
      !all && `You can get them back from the ${trashWord}.`,
      lost && 'It wasn’t found in Photos, so only its small picture is here. Nothing changes in Photos.',
      !lost &&
        away.length > 0 &&
        `${all ? 'They are' : `${plural(away.length, 'photo')} of these ${away.length === 1 ? 'is' : 'are'}`} only in Photos, and nothing changes there. ${all ? 'They only leave this entry.' : 'Those only leave this entry.'}`,
    ],
    [
      { text: 'Cancel', value: '' },
      { text: all ? 'Take out' : `Move to the ${trashWord}`, value: 'yes', main: true, danger: true },
    ],
  );
  if (go !== 'yes') return [];
  try {
    const r = await api.trashPhotos(e.folder, names, undefined, true);
    e.media = e.media.filter((m) => !r.done.includes(m.name));
    // One shared since it was marked is shown as shared now.
    for (const f of r.failed) {
      const m = f.why === SHARED_NOW && list.find((x) => x.name === f.name);
      if (m) m.selected = true;
    }
    remember();
    note(
      `${plural(r.done.length, 'photo')} ${all ? 'taken out of this entry' : `moved to the ${trashWord}`}.${r.failed.length ? ` Left in place: ${r.failed.map((f) => `${f.name}: ${f.why}`).join('; ')}` : ''}`,
    );
    return r.done;
  } catch (err) {
    problem(err);
    return [];
  }
}
