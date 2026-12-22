// What is different between what friends see now and what they would see.
import type { Entry, ShareData } from './types.ts';

export interface Changes {
  added: Entry[];
  updated: { entry: Entry; what: string[] }[];
  removed: Entry[];
}
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** "2 photos and 1 video", from the names of their files. */
export function pictures(files: (string | undefined)[]): string {
  const videos = files.filter((f) => f?.endsWith('.mp4')).length;
  const photos = files.length - videos;
  return [(photos || !videos) && count(photos, 'photo'), videos && count(videos, 'video')]
    .filter(Boolean)
    .join(' and ');
}
/** Numbers of entries and pets differ from one copy to the next, so everything is compared by what it says. */
function plain(e: Entry, d: ShareData) {
  const pets = new Map((d.pets || []).map((p) => [p.id, `${p.type}/${p.name}/${p.breed || ''}`]));
  const names = (ids?: string[]) => (ids || []).map((id) => pets.get(id)).sort();
  return {
    about: [e.type, e.end, e.country, e.pets, e.arrived, e.at, e.who.map((w) => [w.type, w.name, w.breed, w.count])],
    story: e.story,
    photos: new Map(
      e.media.map((m) => [m.file, JSON.stringify([m.caption, m.tags, names(m.pets), names(m.cardFor), m.day, m.time])]),
    ),
  };
}
function differences(a: Entry, b: Entry, before: ShareData, after: ShareData): string[] {
  const [x, y] = [plain(a, before), plain(b, after)];
  const fresh = [...y.photos.keys()].filter((f) => !x.photos.has(f));
  const gone = [...x.photos.keys()].filter((f) => !y.photos.has(f));
  const words = [...y.photos].filter(([f, said]) => x.photos.has(f) && x.photos.get(f) !== said).length;
  const moved = !fresh.length && !gone.length && [...x.photos.keys()].join() !== [...y.photos.keys()].join();
  return [
    JSON.stringify([a.place, a.start, x.about]) !== JSON.stringify([b.place, b.start, y.about]) && 'details',
    x.story !== y.story && (y.story ? (x.story ? 'story' : 'story added') : 'story taken out'),
    fresh.length > 0 && `${pictures(fresh)} added`,
    gone.length > 0 && `${pictures(gone)} taken out`,
    words && `what is said about ${count(words, 'photo')}`,
    moved && 'order of the photos',
  ].filter((s) => typeof s === 'string');
}
export function changesBetween(before: ShareData | null, after: ShareData): Changes {
  const old = new Set(before?.entries || []);
  const out: Changes = { added: [], updated: [], removed: [] };
  const left = new Set(after.entries);
  const pairs: [Entry, Entry][] = [];
  // The same place on the same day first. Then one whose place or first day was put right.
  for (const same of [
    (a: Entry, b: Entry) => a.start === b.start && a.place === b.place,
    (a: Entry, b: Entry) => a.start === b.start && a.type === b.type,
    (a: Entry, b: Entry) => a.place === b.place && a.end === b.end,
  ])
    for (const b of left) {
      const a = [...old].find((o) => same(o, b));
      if (!a) continue;
      old.delete(a);
      left.delete(b);
      pairs.push([a, b]);
    }
  for (const [a, b] of pairs) {
    const what = differences(a, b, before!, after);
    if (what.length) out.updated.push({ entry: b, what });
  }
  out.added = [...left];
  out.removed = [...old];
  out.updated.sort((a, b) => (a.entry.start < b.entry.start ? -1 : 1));
  return out;
}
export const howMany = (c: Changes) => c.added.length + c.updated.length + c.removed.length;
