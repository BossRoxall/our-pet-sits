// What publishing would send, from what is in the folder now.
import { type Changes, changesBetween } from '../../../shared/changes.ts';
import { shareData } from '../../../shared/share-data.ts';
import { localDay, type Outgoing, outgoing } from '../../../shared/sharing.ts';
import type { PublishChoices, Source } from '../../../shared/site.ts';
import type { Entry, MediaItem, ShareData } from '../../../shared/types.ts';
import { app } from '../../core/state.ts';
import { chosen } from '../../core/words.ts';
import { api, own } from '../owner.ts';

export interface Photo {
  id: string;
  e: Entry;
  m: MediaItem;
  from: Source;
}
export interface Plan {
  out: Outgoing;
  data: ShareData;
  photos: Photo[];
  /** Photos and videos that couldn't be read. */
  unreadable: number;
  changes: Changes;
}
export const CHOICES: PublishChoices = { only: true, stories: true, over: true };

// Photos that turned out to be damaged, so that they don't count as a change for ever.
const BAD = 'unreadable photos';
const bad = () => new Set<string>(JSON.parse(localStorage.getItem(BAD) || '[]'));
export const isBad = (id: string) => localStorage.setItem(BAD, JSON.stringify([...bad().add(id)]));

export async function plan(choices: PublishChoices, before: ShareData | null): Promise<Plan> {
  const out = outgoing(app.entries.map(own), {
    stories: choices.stories,
    today: choices.over ? localDay() : '',
  });
  const picks = out.entries.flatMap((e) =>
    chosen(e).map((m) => ({ e, m, from: { folder: e.folder!, from: m.from, name: m.name } })),
  );
  const ids = await api.siteNames(picks.map((p) => p.from));
  const no = bad();
  const photos = picks.flatMap((p, i) => (ids[i] && !no.has(ids[i]) ? [{ ...p, id: ids[i] }] : []));
  const data = dataFor(out, photos, choices);
  return { out, data, photos, unreadable: picks.length - photos.length, changes: changesBetween(before, data) };
}
export const dataFor = (out: Outgoing, photos: Photo[], choices: PublishChoices) =>
  shareData(
    out.entries,
    new Map(photos.map(({ m, id }) => [m, { file: `${id}.${ending(m)}`, thumb: `${id}-small.jpg` }])),
    choices,
    app.pets,
  );
export const ending = (m: MediaItem) => (m.kind === 'video' ? 'mp4' : 'jpg');
