// What people add to their photos: captions, tags and which pets are in them.
// The words here are the ones in "Photo details.json"; docs/files.md describes it.
import type { PhotoChange, PhotoDetails } from './types.ts';

/** "Front  Garden", "front-garden" and "front garden" are one tag. */
export const tagKey = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s_-]+/gu, ' ')
    .trim()
    .toLowerCase();
/** A tag as it is kept: without a leading #, and with single spaces. */
export const cleanTag = (s: string) =>
  s
    .normalize('NFC')
    .replace(/^[\s#]+/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 60);
export const cleanCaption = (s: string) => s.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Each tag once, in the spelling that came first. */
export function oneEach(tags: string[]) {
  const seen = new Map<string, string>();
  for (const t of tags) if (tagKey(t) && !seen.has(tagKey(t))) seen.set(tagKey(t), t);
  return [...seen.values()];
}

const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** The parts of a photo's record that this version knows. */
export function readDetails(v: unknown): PhotoDetails {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: PhotoDetails = {};
  if (typeof r.caption === 'string' && r.caption.trim()) out.caption = r.caption.trim();
  const tags = oneEach(texts(r.tags).map(cleanTag));
  if (tags.length) out.tags = tags;
  const pets = [...new Set(texts(r.pets))];
  if (pets.length) out.pets = pets;
  const cardFor = [...new Set(texts(r.cardFor))];
  if (cardFor.length) out.cardFor = cardFor;
  return out;
}

/** Puts what is known back into a record, leaving anything else in it alone. */
export function writeDetails(record: Record<string, unknown>, d: PhotoDetails) {
  for (const k of ['caption', 'tags', 'pets', 'cardFor'] as const) {
    if (d[k]?.length) record[k] = d[k];
    else delete record[k];
  }
  return record;
}

export function change(d: PhotoDetails, c: PhotoChange): PhotoDetails {
  const out = { ...d };
  if (c.caption !== undefined) out.caption = cleanCaption(c.caption);
  const gone = new Set((c.removeTags || []).map(tagKey));
  out.tags = oneEach([...(d.tags || []).filter((t) => !gone.has(tagKey(t))), ...(c.addTags || []).map(cleanTag)]);
  out.pets = [...new Set([...(d.pets || []).filter((p) => !c.removePets?.includes(p)), ...(c.addPets || [])])];
  out.cardFor = [...new Set([...(d.cardFor || []).filter((p) => !c.removeCard?.includes(p)), ...(c.addCard || [])])];
  return out;
}

/** For two copies of one photo: everything that was said about either. */
export function join(keep: PhotoDetails, other: PhotoDetails): PhotoDetails {
  const [a, b] = [keep.caption || '', other.caption || ''];
  return {
    caption: !b || tagKey(a).includes(tagKey(b)) ? a : !a || tagKey(b).includes(tagKey(a)) ? b : `${a} / ${b}`,
    tags: oneEach([...(keep.tags || []), ...(other.tags || [])]),
    pets: [...new Set([...(keep.pets || []), ...(other.pets || [])])],
    cardFor: [...new Set([...(keep.cardFor || []), ...(other.cardFor || [])])],
  };
}
