// Which pets were at which sit. The Pets column says who was there; a pet in it is taken to be
// a different one from every other sit's until someone says otherwise.
import { ANIMALS, parts, readPets, single } from './pets.ts';
import type { Entry, Here, MediaItem, PetRecord } from './types.ts';

type Seen = Omit<Here, 'id'>;
const NAME = /^\p{Lu}[\p{L}\p{M}'’.-]*( \p{Lu}[\p{L}\p{M}'’.-]*)?$/u;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Dogs (Tansy, poodle, and one other)" can't be split into rows to edit, but it does name Tansy. */
function loosely(text: string): Seen[] {
  const m = /^(?:(\d+|a|an) )?([\p{L} -]+?)(?: \((.*)\))?$/iu.exec(text.trim());
  if (!m) return [];
  const word = m[2].toLowerCase();
  const one = single(word);
  if (!ANIMALS.has(one.split(' ').at(-1)!)) return []; // "second visit"
  const type = cap(one);
  const many = one !== word;
  const inside = m[3] || '';
  const some = /^(\d+) (.+)$/.exec(inside);
  if (some) return [{ type, name: '', breed: some[2], count: Number(some[1]) }];
  const out: Seen[] = [];
  let rest = 0;
  for (const bit of inside.split(/, and |, | and /).map((s) => s.replace(/^(probably|perhaps|maybe) /i, '').trim())) {
    if (NAME.test(bit)) out.push({ type, name: bit, breed: '', count: 1 });
    else if (/\bothers?$/.test(bit)) rest = /^(one|1|an)\b/.test(bit) ? 1 : -1;
    else if (out.length && single(bit) !== bit) for (const p of out) p.breed ||= single(bit);
    else if (out.length) out.at(-1)!.breed ||= bit;
  }
  if (!out.length) out.push({ type, name: '', breed: '', count: many ? Number(m[1]) || 0 : 1 });
  else if (rest) out.push({ type, name: '', breed: '', count: Math.max(0, rest) });
  return out;
}

/** Everyone in a "Pets" cell. Pets without names are one line for each kind; a count of 0 means "some". */
export function petsIn(raw: string): Seen[] {
  const out: Seen[] = [];
  for (const r of readPets(raw).rows)
    for (const p of r.text == null ? [{ type: r.type, name: r.name, breed: r.breed, count: 1 }] : loosely(r.text)) {
      const same = !p.name && out.find((q) => !q.name && q.type === p.type && q.breed === p.breed);
      if (same) same.count = same.count && p.count ? same.count + p.count : 0;
      else out.push(p);
    }
  return out;
}
export const hasPets = (raw: string) => parts(raw).length > 0;

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
export const petKey = (p: Pick<Here, 'type' | 'name'>) => `${plain(p.type)}|${plain(p.name)}`;

export interface Link {
  id: string;
  type: string;
  name: string;
}
/** A pet nobody has said anything about yet has no record, so its id is only where it was. */
export const newId = (entry: string, p: Seen, n: number) => `new:${entry}|${petKey(p)}|${n}`;
export const isNew = (id: string) => id.startsWith('new:');

/** Gives each pet at a sit its own id, from the links kept in the entry's folder where there are any. */
export function identify(raw: string, links: Link[], entry: string): Here[] {
  const seen = petsIn(raw);
  const left = [...links];
  const ids: (string | undefined)[] = seen.map((p) => {
    const at = left.findIndex((l) => petKey(l) === petKey(p));
    return at < 0 ? undefined : left.splice(at, 1)[0].id;
  });
  // One of that kind lost its name and one appeared: the name was put right.
  for (const [i, p] of seen.entries()) {
    if (ids[i]) continue;
    const kind = left.filter((l) => plain(l.type) === plain(p.type));
    const lost = seen.filter((q, j) => !ids[j] && plain(q.type) === plain(p.type));
    if (kind.length === 1 && lost.length === 1) {
      ids[i] = kind[0].id;
      left.splice(left.indexOf(kind[0]), 1);
    }
  }
  return seen.map((p, i) => ({ ...p, id: ids[i] || newId(entry, p, i) }));
}

/** Follows "the same as" to the record that stands for all of them. */
export function follow(id: string, records: Map<string, PetRecord>): string {
  const seen = new Set<string>();
  while (records.get(id)?.sameAs && !seen.has(id)) {
    seen.add(id);
    id = records.get(id)!.sameAs!;
  }
  return id;
}

export interface Pet extends Here {
  /** "Biscuit", or "Tortoise in Little Marrow" where no name was given. */
  title: string;
  stays: Entry[];
  photos: { e: Entry; m: MediaItem }[];
  card: { e: Entry; m: MediaItem } | null;
}
const many = (type: string) =>
  /(ch|sh|x|ss)$/.test(type) ? `${type}es` : /(fish|sheep)$/.test(type) ? type : `${type}s`;
/** "Labradoodle dog" reads oddly, so it is the kind and then the breed. */
export const kindOf = (p: Pick<Here, 'type' | 'breed' | 'count'>) =>
  [p.count === 1 ? p.type : p.count ? `${p.count} ${many(p.type).toLowerCase()}` : many(p.type), p.breed]
    .filter(Boolean)
    .join(', ');

/** Every pet, with its sits and photos. Built from the entries, so it can never disagree with them. */
export function petList(entries: Entry[], records: PetRecord[]): Pet[] {
  const known = new Map(records.map((r) => [r.id, r]));
  const pets = new Map<string, Pet>();
  const get = (id: string, h?: Here) => {
    let p = pets.get(id);
    if (!p) {
      const r = h || known.get(id);
      if (!r) return null;
      const { type, name, breed } = r;
      p = {
        id,
        type,
        name,
        breed: breed || '',
        count: h ? h.count : 1,
        title: name,
        stays: [],
        photos: [],
        card: null,
      };
      pets.set(id, p);
    }
    return p;
  };
  for (const e of entries) {
    for (const h of e.who || []) {
      const p = get(h.id, h)!;
      p.stays.push(e);
      // The latest sit has the last word, except for what it leaves out.
      p.name = h.name || p.name;
      p.type = h.type;
      p.breed = h.breed || p.breed;
      p.count = h.count;
    }
    for (const m of e.media) {
      for (const id of m.pets || []) get(id)?.photos.push({ e, m });
      for (const id of m.cardFor || []) {
        const p = get(id);
        if (p) p.card = { e, m };
      }
    }
  }
  for (const p of pets.values()) {
    const first = p.stays[0]?.place.split(',')[0];
    p.title =
      p.name ||
      `${p.count === 1 ? p.type : p.count ? kindOf({ ...p, breed: '' }) : many(p.type)}${first ? ` in ${first}` : ''}`;
    p.card ||=
      p.photos.find((x) => x.m.selected && x.m.kind === 'photo') || p.photos.find((x) => x.m.kind === 'photo') || null;
  }
  return [...pets.values()].filter((p) => p.stays.length || p.photos.length);
}

/** A pet by its id, also after it was joined to another or was given its first record. */
export function findPet(pets: Pet[], id: string, records: PetRecord[]): Pet | null {
  const now = follow(id, new Map(records.map((r) => [r.id, r])));
  const exact = pets.find((p) => p.id === now);
  if (exact || !isNew(id)) return exact || null;
  const [entry, , , n] = id.slice(4).split('|');
  const here = pets.flatMap((p) => p.stays).find((e) => e.id === entry)?.who[Number(n)];
  return (here && newId(entry, here, Number(n)) === id && pets.find((p) => p.id === here.id)) || null;
}

/** Pets with one name in one place, that nobody has yet said are different. */
export function lookAlikes(pets: Pet[], records: PetRecord[]): Pet[][] {
  const apart = new Map(records.map((r) => [r.id, new Set(r.notSameAs || [])]));
  const groups: Pet[][] = [];
  const alike = (a: Pet, b: Pet) =>
    !!a.name &&
    petKey(a) === petKey(b) &&
    !apart.get(a.id)?.has(b.id) &&
    !apart.get(b.id)?.has(a.id) &&
    a.stays.some((x) =>
      b.stays.some((y) => plain(x.place) === plain(y.place) || (!!x.at && !!y.at && x.at.join() === y.at.join())),
    );
  for (const p of pets) {
    const g = groups.find((q) => q.every((o) => alike(o, p)));
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups.filter((g) => g.length > 1);
}
