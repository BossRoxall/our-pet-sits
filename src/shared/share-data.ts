import type { Entry, MediaItem, ShareData } from './types.ts';

/** What goes in a shared copy. Listed field by field, so nothing private can slip in. */
export function shareData(
  entries: Entry[],
  files: Map<MediaItem, { file: string; thumb: string }>,
  { only, stories }: { only: boolean; stories: boolean },
): ShareData {
  return {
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
                  ...f,
                },
              ]
            : [];
        }),
      })),
  };
}
