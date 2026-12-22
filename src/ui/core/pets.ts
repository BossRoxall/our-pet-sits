// Pets and tags as the screens need them, worked out from the entries.
import { oneEach, tagKey } from '../../shared/details.ts';
import type { MediaItem } from '../../shared/types.ts';
import { kindOf, type Pet, petList } from '../../shared/who.ts';
import { app } from './state.ts';
import { longMonth } from './words.ts';

export const pets = (): Pet[] => petList(app.entries, app.pets);
/** Tells two pets of one name apart: "Dog, beagle. Little Marrow, May 2030". */
export const petDetail = (p: Pet) =>
  [
    p.name ? kindOf(p) : p.breed,
    p.stays[0] &&
      `${p.stays[0].place}, ${longMonth(p.stays[0].start)}${p.stays.length > 1 ? `, and ${p.stays.length - 1} more` : ''}`,
  ]
    .filter(Boolean)
    .join('. ');
export const petNames = (m: MediaItem, list = pets()) =>
  (m.pets || []).flatMap((id) => list.find((p) => p.id === id)?.title || []);

export interface Tag {
  name: string;
  count: number;
}
/** Every tag in use, by name, with how many photos have it. */
export function tags(): Tag[] {
  const all = new Map<string, Tag>();
  for (const e of app.entries)
    for (const m of e.media)
      for (const name of oneEach(m.tags || [])) {
        const t = all.get(tagKey(name));
        if (t) t.count++;
        else all.set(tagKey(name), { name, count: 1 });
      }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}
