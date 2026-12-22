// Searching the timeline: words, months, country and photos.
import { parts, single } from './pets.ts';
import { plainStory } from './story.ts';
import type { Entry } from './types.ts';

/** Months as "2022-05", either end optional. */
export interface Range {
  from: string;
  to: string;
}
export interface Filters extends Range {
  text: string;
  country: string;
  photos: boolean;
}
export const NO_FILTERS: Filters = { text: '', from: '', to: '', country: '', photos: false };

export const inRange = (e: Pick<Entry, 'start' | 'end'>, { from, to }: Range) =>
  (!from || e.end.slice(0, 7) >= from) && (!to || e.start.slice(0, 7) <= to);

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase();
const words = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) || [];

/** What people call a country, and what the list calls it. */
const COUNTRIES: Record<string, string[]> = {
  uk: ['england', 'wales', 'scotland', 'northern ireland'],
  britain: ['england', 'wales', 'scotland'],
  usa: ['usa'],
  us: ['usa'],
  america: ['usa'],
  states: ['usa'],
};
/** Kinds of animal, with other words for each. Breeds in the list are found by their own names. */
const KINDS: Record<string, string> = {
  puppy: 'dog',
  pup: 'dog',
  doggy: 'dog',
  kitten: 'cat',
  kitty: 'cat',
  hen: 'chicken',
  cockerel: 'chicken',
  goldfish: 'fish',
  bunny: 'rabbit',
  pony: 'horse',
  turtle: 'tortoise',
  budgie: 'bird',
  parrot: 'bird',
  canary: 'bird',
};
const SHORT: Record<string, string> = { lab: 'labrador', westie: 'west highland terrier', alsatian: 'german shepherd' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const kind = (w: string) => KINDS[single(w)] || single(w);
/** Every kind of animal in a "Pets" cell. "2 poodles" inside "Dogs (…)" is still a dog. */
export function petKinds(pets: string): Set<string> {
  const out = new Set<string>();
  for (const p of parts(pets)) for (const w of words(p.replace(/\(.*/, ''))) if (!/^\d/.test(w)) out.add(kind(w));
  return out;
}

export interface Query {
  terms: string[];
  range: Range | null;
}
/** "ludlow may 2022" is the word "ludlow" and the month May 2022. */
export function readQuery(text: string): Query {
  let range: Range | null = null;
  const rest = plain(text)
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{4})\b/g, (all, m, y) => {
      if (
        !/^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?) /.test(
          all,
        )
      )
        return all;
      const ym = `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}`;
      range = range
        ? { from: range.from < ym ? range.from : ym, to: range.to > ym ? range.to : ym }
        : { from: ym, to: ym };
      return ' ';
    })
    .replace(/\b(20\d\d)\b/g, (all, y) => {
      if (range) return all;
      range = { from: `${y}-01`, to: `${y}-12` };
      return ' ';
    });
  const terms = words(rest).filter((w) => range === null || !['to', 'in', 'and', 'from', 'until'].includes(w));
  return { terms, range };
}

interface Index {
  name: string[];
  countries: string[];
  kinds: Set<string>;
  pets: string[];
  story: string;
}
const cache = new WeakMap<Entry, Index>();
function indexOf(e: Entry): Index {
  let ix = cache.get(e);
  if (!ix) {
    ix = {
      name: words(`${e.place} ${e.country}`),
      countries: words(e.country),
      kinds: petKinds(e.pets),
      pets: words(e.pets),
      story: ` ${words(plainStory(e.story)).join(' ')}`,
    };
    cache.set(e, ix);
  }
  return ix;
}

function hasTerm(ix: Index, term: string): 'list' | 'story' | null {
  const one = single(term);
  if (COUNTRIES[term]?.some((c) => ix.countries.join(' ') === c)) return 'list';
  if (ix.name.some((w) => w.startsWith(term))) return 'list';
  if (ix.kinds.has(kind(term))) return 'list';
  if (ix.pets.some((w) => w.startsWith(one) || (SHORT[one] && SHORT[one].split(' ')[0] === single(w)))) return 'list';
  // Whole words or their beginnings, so "ash" doesn’t find "washing".
  return ix.story.includes(` ${term}`) || (one.length > 2 && ix.story.includes(` ${one}`)) ? 'story' : null;
}

export interface Hit {
  /** The word that was only found in the story, so the page can show where. */
  inStory: string | null;
}
export function matches(e: Entry, f: Filters, q = readQuery(f.text)): Hit | null {
  if (!inRange(e, f) || (q.range && !inRange(e, q.range))) return null;
  if (f.country && e.country !== f.country) return null;
  if (f.photos && !e.media.length) return null;
  const ix = indexOf(e);
  let inStory: string | null = null;
  for (const t of q.terms) {
    const where = hasTerm(ix, t);
    if (!where) return null;
    if (where === 'story') inStory ||= t;
  }
  return { inStory };
}

/** A little of the story around the first place a word appears. */
export function snippet(story: string, term: string, around = 110): [string, string, string] | null {
  const one = single(term);
  const m = new RegExp(
    `(?<![\\p{L}\\p{N}])(${[term, one].map((t) => t.replace(/[^\p{L}\p{N}]/gu, '')).join('|')})[\\p{L}\\p{N}]*`,
    'iu',
  ).exec(story.normalize('NFC'));
  if (!m) return null;
  const from = m.index > around ? story.indexOf(' ', m.index - around) + 1 : 0;
  const end = m.index + m[0].length;
  const to = end + around < story.length ? story.lastIndexOf(' ', end + around) : story.length;
  return [
    `${from ? '...' : ''}${story.slice(from, m.index)}`,
    m[0],
    `${story.slice(end, Math.max(end, to))}${to < story.length ? '...' : ''}`,
  ];
}
