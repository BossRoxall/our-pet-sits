// Saves what someone says about their photos, and puts the answer on the screen's own copy of them.
import type { Entry, MediaItem, PhotoChange } from '../../shared/types.ts';
import { h } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { app } from '../core/state.ts';
import { api, own, remember } from './owner.ts';

/** Saves a change, asking first if the same caption was changed somewhere else. Null means nothing was saved. */
export async function send(folder: string, names: string[], change: PhotoChange) {
  const r = await api.changePhotos(folder, names, change);
  if (!r.conflict) return r;
  const { caption } = r.conflict;
  const pick = await ask(
    'This caption was changed somewhere else',
    [
      h('p', {}, h('strong', {}, 'There now: '), caption || 'No caption'),
      h('p', {}, h('strong', {}, 'Yours: '), change.caption || 'No caption'),
    ],
    [
      { text: 'Keep the one there now', value: 'theirs' },
      { text: 'Use mine', value: 'mine', main: true },
    ],
  );
  if (!pick) return null;
  return send(folder, names, { ...change, captionWas: caption, ...(pick === 'theirs' && { caption }) });
}

/** Returns false if nothing was saved. */
export async function changePhotos(e: Entry, list: MediaItem[], change: PhotoChange): Promise<boolean> {
  const r = await send(
    own(e).folder!,
    list.map((m) => m.name),
    change,
  );
  if (!r) return false;
  // A pet may just have been given its own record, and so another id.
  const renew = (ids?: string[]) => ids?.map((id) => r.ids[id] || id);
  if (Object.keys(r.ids).length)
    for (const x of app.entries) {
      for (const w of x.who) w.id = r.ids[w.id] || w.id;
      for (const m of x.media) {
        if (m.pets) m.pets = renew(m.pets);
        if (m.cardFor) m.cardFor = renew(m.cardFor);
      }
    }
  const cards = renew(change.addCard) || [];
  if (cards.length)
    for (const x of app.entries)
      for (const m of x.media)
        if (m.cardFor?.some((id) => cards.includes(id))) {
          m.cardFor = m.cardFor.filter((id) => !cards.includes(id));
          if (!m.cardFor.length) delete m.cardFor;
        }
  app.pets = r.pets;
  for (const m of e.media) {
    const d = r.photos[m.name];
    if (!d) continue;
    for (const k of ['caption', 'tags', 'pets', 'cardFor'] as const) delete m[k];
    Object.assign(m, d);
  }
  remember();
  return true;
}
