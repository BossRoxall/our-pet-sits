// Searching the timeline: words, months, country and photos.
import { tagKey } from './details.ts';
import { parts, single } from './pets.ts';
import { plainStory } from './story.ts';
import type { Entry, MediaItem } from './types.ts';

/** Months as "2022-05", either end optional. */
export interface Range {
  from: string;
  to: string;
}
/** One thing to look for. `text` is any words, wherever they are; `exact` is for a phrase in quotes. */
export interface Atom {
  kind: 'text' | 'tag' | 'pet' | 'type' | 'country';
  value: string;
  exact?: boolean;
}
/** What one chip says: this, or that, or the other; or, with `not`, none of them. */
export interface Clause {
  not: boolean;
  any: Atom[];
}
export interface Filters extends Range {
  /** What is in the search box. It is read into clauses too, so there is only one kind of filter. */
  text: string;
  clauses: Clause[];
  /** Any of the clauses will do, rather than all of them. What is left out is always left out. */
  any: boolean;
  photos: boolean;
}
export const NO_FILTERS: Filters = { text: '', clauses: [], any: false, from: '', to: '', photos: false };

export const inRange = (e: Pick<Entry, 'start' | 'end'>, { from, to }: Range) =>
  (!from || e.end.slice(0, 7) >= from) && (!to || e.start.slice(0, 7) <= to);

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase();
const words = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) || [];

/** What people call a country, whichever of its names the list uses. */
const SAME: Record<string, string> = {
  'united states': 'usa',
  'united states of america': 'usa',
  us: 'usa',
  america: 'usa',
  states: 'usa',
  'united kingdom': 'uk',
  britain: 'uk',
  'great britain': 'uk',
};
const NATIONS = ['england', 'wales', 'scotland', 'northern ireland'];
export const countryKey = (s: string) => {
  const c = words(s).join(' ').replace(/^the /, '');
  return SAME[c] || c;
};
/** England is in the UK, but the UK isn't in England. */
export const inCountry = (country: string, wanted: string) =>
  countryKey(country) === wanted || (wanted === 'uk' && NATIONS.includes(countryKey(country)));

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

export const kind = (w: string) => KINDS[single(w)] || single(w);
/** Every kind of animal in a "Pets" cell. "2 poodles" inside "Dogs (…)" is still a dog. */
export function petKinds(pets: string): Set<string> {
  const out = new Set<string>();
  for (const p of parts(pets)) for (const w of words(p.replace(/\(.*/, ''))) if (!/^\d/.test(w)) out.add(kind(w));
  return out;
}

// ---------- reading what was typed ----------
export interface Query {
  clauses: Clause[];
  range: Range | null;
}
/** What the family's list has in it, so that "dog", "England" and "tagged winter walk" are understood. */
export interface Known {
  countries: string[];
  kinds: Set<string>;
  tags: string[];
}
export function knownIn(entries: Entry[]): Known {
  return {
    countries: [...new Set(entries.map((e) => e.country).filter(Boolean))],
    kinds: new Set(entries.flatMap((e) => [...petKinds(e.pets)])),
    tags: [...new Set(entries.flatMap((e) => e.media.flatMap((m) => m.tags || [])))],
  };
}
const NOTHING: Known = { countries: [], kinds: new Set(), tags: [] };
/** Said, but not looked for: "not in the USA" leaves out the USA. */
const SMALL = ['in', 'the', 'a', 'an', 'with', 'and', 'of', 'at', 'from', 'to', 'until', 'photos', 'photo'];
const PERIOD =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{4})\b/gi;

/**
 * `tagged garden not in the USA`, `dog or cat`, `#garden -usa`, `"village green"`, `ludlow may 2022`.
 * Capitals don't matter. A word that isn't a kind of pet or a country is looked for everywhere.
 */
export function readQuery(text: string, known: Known = NOTHING): Query {
  let range: Range | null = null;
  const loose = text
    .normalize('NFC')
    .replace(/[“”]/g, '"')
    .split(/("[^"]*"?)/)
    .map((part) =>
      part.startsWith('"')
        ? part
        : part
            .replace(PERIOD, (_all, m, y) => {
              const ym = `${y}-${String(MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}`;
              range = range
                ? { from: range.from < ym ? range.from : ym, to: range.to > ym ? range.to : ym }
                : { from: ym, to: ym };
              return ' ';
            })
            .replace(/\b(20\d\d)\b/g, (all, y) => {
              if (range) return all;
              range = { from: `${y}-01`, to: `${y}-12` };
              return ' ';
            }),
    );
  // Words, quoted phrases, and the signs that can stand in front of either.
  const bits: { sign: string; text: string; quoted: boolean }[] = [];
  let sign = '';
  for (const part of loose) {
    if (part.startsWith('"')) {
      const inside = part.replaceAll('"', '').trim();
      if (inside) bits.push({ sign, text: inside, quoted: true });
      sign = '';
      continue;
    }
    for (const w of part.split(/\s+/).filter(Boolean)) {
      const m = /^([-#]*)(.*)$/su.exec(w)!;
      if (!m[2]) sign = m[1];
      else for (const [n, one] of words(m[2]).entries()) bits.push({ sign: n ? '' : m[1], text: one, quoted: false });
    }
  }
  const phrases = [
    ...known.countries.map((c) => words(c)),
    ...Object.keys(SAME).map((c) => c.split(' ')),
    ['northern', 'ireland'],
  ]
    .filter((p) => p.length > 1)
    .sort((a, b) => b.length - a.length);
  const tagWords = known.tags.map(words).sort((a, b) => b.length - a.length);
  const run = (i: number, list: string[][]) =>
    list.find(
      (p) => p.length && p.every((w, n) => bits[i + n] && !bits[i + n].quoted && plain(bits[i + n].text) === w),
    );
  const hasCountry = (key: string) => known.countries.some((c) => inCountry(c, key));

  const clauses: Clause[] = [];
  let not = false;
  let tag = false;
  let or = false;
  const wordy = bits.filter((b) => b.quoted || !SMALL.includes(b.text)).length > 0 || range !== null;
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    if (!b.quoted) {
      if (b.text === 'or' && clauses.length) {
        or = true;
        continue;
      }
      if (b.text === 'not' || b.text === 'without') {
        not = true;
        continue;
      }
      if (b.text === 'tagged' && bits[i + 1]) {
        tag = true;
        continue;
      }
      if (!b.sign && wordy && SMALL.includes(b.text) && !tag) continue;
    }
    if (b.sign.includes('-')) not = true;
    if (b.sign.includes('#')) tag = true;
    let atom: Atom;
    if (tag) {
      const whole = b.quoted ? null : run(i, tagWords);
      atom = { kind: 'tag', value: whole ? known.tags.find((t) => words(t).join() === whole.join())! : b.text };
      i += whole ? whole.length - 1 : 0;
    } else if (b.quoted) atom = { kind: 'text', value: b.text, exact: true };
    else {
      const long = run(i, phrases);
      const country = countryKey(long ? long.join(' ') : b.text);
      if (hasCountry(country)) {
        atom = { kind: 'country', value: country };
        i += long ? long.length - 1 : 0;
      } else if (known.kinds.has(kind(b.text))) atom = { kind: 'type', value: kind(b.text) };
      else atom = { kind: 'text', value: b.text };
    }
    // "dog or cat" is one thing to look for; so is what is left out by "not dog or cat".
    const last = clauses.at(-1);
    if (or && last && (!not || last.not)) last.any.push(atom);
    else clauses.push({ not, any: [atom] });
    not = tag = or = false;
  }
  return { clauses, range };
}

// ---------- looking ----------
interface Index {
  place: string[];
  country: string;
  kinds: Set<string>;
  pets: string[];
  ids: Set<string>;
  story: string;
}
interface Said {
  tags: Set<string>;
  pets: Set<string>;
  text: string;
}
const cache = new WeakMap<Entry, Index>();
function indexOf(e: Entry): Index {
  let ix = cache.get(e);
  if (!ix) {
    ix = {
      place: words(`${e.place} ${e.country}`),
      country: e.country,
      kinds: petKinds(e.pets),
      pets: words(e.pets),
      ids: new Set((e.who || []).map((w) => w.id)),
      story: ` ${words(plainStory(e.story)).join(' ')} `,
    };
    cache.set(e, ix);
  }
  return ix;
}
/** What was said about photos. Never kept, because it changes while the page is open. */
const saidOf = (list: MediaItem[]): Said => ({
  tags: new Set(list.flatMap((m) => (m.tags || []).map(tagKey))),
  pets: new Set(list.flatMap((m) => m.pets || [])),
  text: ` ${list.map((m) => words([m.caption, ...(m.tags || [])].join(' ')).join(' ')).join(' | ')} `,
});

/** `whole` is for what is left out: "-ash" shouldn't take Ashford with it. */
function textIn(ix: Index, said: Said, a: Atom, whole: boolean): 'list' | 'story' | null {
  const all = words(a.value);
  const term = all.join(' ');
  if (!term) return 'list';
  if (a.exact || all.length > 1) {
    if (` ${ix.place.join(' ')} | ${ix.pets.join(' ')} |${said.text}`.includes(` ${term} `)) return 'list';
    return ix.story.includes(` ${term} `) ? 'story' : null;
  }
  const one = single(term);
  const starts = (w: string) => (whole ? w === term || single(w) === one : w.startsWith(term));
  if (ix.place.some(starts) || inCountry(ix.country, countryKey(term))) return 'list';
  if (ix.kinds.has(kind(term))) return 'list';
  if (
    ix.pets.some(
      (w) => starts(w) || (!whole && w.startsWith(one)) || (SHORT[one] && SHORT[one].split(' ')[0] === single(w)),
    )
  )
    return 'list';
  // Whole words or their beginnings, so "ash" doesn’t find "washing".
  const end = whole ? ' ' : '';
  const within = (s: string) => s.includes(` ${term}${end}`) || (one.length > 2 && s.includes(` ${one}${end}`));
  return within(said.text) ? 'list' : within(ix.story) ? 'story' : null;
}
function holds(a: Atom, ix: Index, said: Said, photo: boolean, not: boolean): 'list' | 'story' | null {
  const yes =
    a.kind === 'tag'
      ? said.tags.has(tagKey(a.value))
      : a.kind === 'pet'
        ? said.pets.has(a.value) || (!photo && ix.ids.has(a.value))
        : a.kind === 'type'
          ? ix.kinds.has(a.value)
          : a.kind === 'country'
            ? inCountry(ix.country, countryKey(a.value))
            : null;
  return yes === null ? textIn(ix, said, a, not) : yes ? 'list' : null;
}

export interface Hit {
  /** The word that was only found in the story, so the page can show where. */
  inStory: string | null;
}
function test(e: Entry, said: Said, photo: boolean, f: Filters, q: Query): Hit | null {
  if (!inRange(e, f) || (q.range && !inRange(e, q.range))) return null;
  if (f.photos && !e.media.length) return null;
  const ix = indexOf(e);
  let inStory: string | null = null;
  let wanted = 0;
  let met = 0;
  for (const c of [...f.clauses, ...q.clauses]) {
    let where: 'list' | 'story' | null = null;
    for (const a of c.any) {
      const w = holds(a, ix, said, photo, c.not);
      if (w === 'story' && !where && !c.not) inStory ||= a.value;
      if (w && where !== 'list') where = w;
    }
    if (c.not) {
      if (where) return null;
      continue;
    }
    wanted++;
    if (where) met++;
    else if (!f.any) return null;
  }
  return wanted && !met ? null : { inStory };
}
/** An entry has what any of its photos has. */
export const matches = (e: Entry, f: Filters, q = readQuery(f.text)): Hit | null =>
  test(e, saidOf(e.media), false, f, q);
/** A photo has its own tags, caption and pets, and the place, story and kinds of pet of its entry. */
export const photoMatches = (e: Entry, m: MediaItem, f: Filters, q = readQuery(f.text)) =>
  !!test(e, saidOf([m]), true, f, q);

// ---------- saying it ----------
const NAMES: Record<string, string> = { usa: 'the USA', uk: 'the UK' };
export const countryName = (value: string, known: string[]) => {
  const key = countryKey(value);
  return NAMES[key] || known.find((c) => countryKey(c) === key) || value;
};
const an = (w: string) => `${/^[aeiou]/.test(w) ? 'an' : 'a'} ${w}`;
export interface Namer {
  pet: (id: string) => string;
  countries: string[];
}
type Manner = 'photos' | 'entries' | 'chip';
/** "With a dog or with a cat" needs its "with" only once. */
const or = (list: string[]) =>
  list
    .map((w, i) => {
      const lead = /^(with photos tagged|tagged|with|of|in) /.exec(w)?.[0];
      return i && lead && list[i - 1].startsWith(lead) ? w.slice(lead.length) : w;
    })
    .join(' or ');
/** "tagged garden", "not in the USA", "without a dog or a cat". On a chip it is shorter: "Not dog". */
export function sayClause(c: Clause, n: Namer, manner: Manner): string {
  const chip = manner === 'chip';
  const say = (a: Atom) => {
    if (a.kind === 'tag') return `${manner === 'entries' ? 'with photos ' : ''}tagged ${a.value}`;
    if (a.kind === 'pet') return `${chip ? '' : manner === 'photos' ? 'of ' : 'with '}${n.pet(a.value)}`;
    if (a.kind === 'type') return chip ? a.value : `with ${an(a.value)}`;
    if (a.kind === 'country') {
      const name = countryName(a.value, n.countries);
      return chip ? name.replace(/^the /, '') : `in ${name}`;
    }
    return `${chip ? '' : `with the word${/\s/.test(a.value) ? 's' : ''} `}“${a.value}”`;
  };
  const text = or(c.any.map(say));
  return !c.not ? text : text.startsWith('with ') ? `without ${text.slice(5)}` : `not ${text}`;
}
/** "tagged garden, not in the USA", to go after "3 photos". */
export function sayAll(f: Filters, q: Query, n: Namer, manner: Manner): string {
  const all = [...f.clauses, ...q.clauses];
  const say = (not: boolean) => all.filter((c) => c.not === not).map((c) => sayClause(c, n, manner));
  const yes = say(false);
  const joined = f.any || yes.length < 2 ? or(yes) : `${yes.slice(0, -1).join(', ')} and ${yes.at(-1)}`;
  return [joined, ...say(true)].filter(Boolean).join(', ');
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
