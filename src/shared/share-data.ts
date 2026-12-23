import { looksPrivate } from './story.ts';
import type { Entry, MediaItem, PetRecord, ShareData } from './types.ts';
import { petList } from './who.ts';

/** What goes in a shared copy. Listed field by field, so nothing private can slip in. */
export function shareData(
  entries: Entry[],
  files: Map<MediaItem, { file: string; thumb: string }>,
  { only, stories }: { only: boolean; stories: boolean },
  records: PetRecord[] = [],
): ShareData {
  // Pets get new numbers, because an id can have the name of a folder in it.
  const numbers = new Map<string, string>();
  const number = (id: string) => {
    if (!numbers.has(id)) numbers.set(id, `p${numbers.size + 1}`);
    return numbers.get(id)!;
  };
  const known = new Map(petList(entries, records).map((p) => [p.id, p]));
  const some = (ids?: string[]) => ids?.filter((id) => known.has(id)).map(number);
  const data: ShareData = {
    made: new Date().toISOString().slice(0, 10),
    entries: entries
      .filter((e) => !only || e.media.some((m) => files.has(m)))
      .map((e, i) => ({
        id: `${i + 1}`,
        type: e.type,
        start: e.start,
        end: e.end,
        place: e.place,
        country: e.country,
        pets: e.pets,
        arrived: e.arrived,
        at: e.at && [Math.round(e.at[0] * 100) / 100, Math.round(e.at[1] * 100) / 100],
        story: stories ? e.story : '',
        who: e.who.map(({ id, type, name, breed, count }) => ({ id: number(id), type, name, breed, count })),
        media: e.media.flatMap((m) => {
          const f = files.get(m);
          return f
            ? [
                {
                  name: f.file,
                  kind: m.kind,
                  day: m.day,
                  time: m.time,
                  selected: true,
                  from: 'Selected images' as const,
                  ...(m.caption && { caption: m.caption }),
                  ...(m.tags && { tags: m.tags }),
                  ...(m.pets && { pets: some(m.pets) }),
                  ...(m.cardFor && { cardFor: some(m.cardFor) }),
                  ...f,
                },
              ]
            : [];
        }),
      })),
  };
  // Only the pets that are in this copy, by name.
  data.pets = [...numbers].map(([id, n]) => {
    const { type, name, breed } = known.get(id)!;
    if ([type, name, breed].some(looksPrivate)) throw new Error('A pet’s name has “Just for us” in it.');
    return { id: n, type, name, breed };
  });
  return data;
}
