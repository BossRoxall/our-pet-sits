// Reads "Dogs (Pip and Moss, dachshunds), cat (Fig)" into rows and back.
// A part is only split into rows if writing the rows again gives the same
// words; anything else is kept whole, in `text`.
export interface PetRow {
  type: string;
  name: string;
  breed: string;
  /** Wording kept exactly as it was, because it couldn't be split up. */
  text?: string;
}
export interface Pets {
  none: boolean;
  noneText?: string;
  rows: PetRow[];
}

const NONE = /^(none|house only|no pets)\b/i;
const IRREGULAR: Record<string, string> = {
  fish: 'fish',
  sheep: 'sheep',
  ponies: 'pony',
  puppies: 'puppy',
  kittens: 'kitten',
  geese: 'goose',
  budgies: 'budgie',
  canaries: 'canary',
};
export const ANIMALS = new Set(
  'dog cat puppy kitten fish goldfish rabbit bunny chicken hen duck goose horse pony donkey sheep goat pig cow alpaca llama tortoise turtle bird parrot budgie canary hamster gerbil mouse rat ferret chinchilla guinea-pig snake lizard gecko frog bee hedgehog peacock turkey'.split(
    ' ',
  ),
);
const isAnimal = (w: string) => ANIMALS.has(w.split(' ').at(-1)!) || / ?guinea pig$/.test(w);
export const single = (w: string) =>
  IRREGULAR[w] ||
  (/ies$/.test(w)
    ? w.replace(/ies$/, 'y')
    : /(ch|sh|x|ss)es$/.test(w)
      ? w.slice(0, -2)
      : /[^s]s$/.test(w)
        ? w.slice(0, -1)
        : w);
const plural = (w: string) =>
  Object.entries(IRREGULAR).find(([, s]) => s === w)?.[0] ||
  (/[^aeiou]y$/.test(w) ? w.replace(/y$/, 'ies') : /(ch|sh|x|ss)$/.test(w) ? `${w}es` : `${w}s`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const and = (list: string[]) =>
  list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

/** Split on commas that aren't inside brackets. */
export function parts(text: string) {
  const out: string[] = [];
  let depth = 0,
    from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (i === text.length || (text[i] === ',' && depth <= 0)) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return out.filter(Boolean);
}

/** One kind of animal: "dogs (Pip, cavapoo, and Moss, labradoodle)". */
function write(rows: PetRow[]) {
  const type = low(rows[0].type.trim());
  const named = rows.filter((r) => r.name);
  const unnamed = rows.length - named.length;
  if (!named.length) {
    const breeds = new Set(rows.map((r) => r.breed || ''));
    const what =
      breeds.size === 1 && [...breeds][0] ? ` (${rows.length > 1 ? plural([...breeds][0]) : [...breeds][0]})` : '';
    return (rows.length > 1 ? `${rows.length} ${plural(type)}` : type) + what;
  }
  const breeds = new Set(rows.map((r) => r.breed || ''));
  let inside: string;
  if (rows.length === 1) inside = [named[0].name, named[0].breed].filter(Boolean).join(', ');
  else if (breeds.size === 1 && !unnamed)
    inside = [and(named.map((r) => r.name)), [...breeds][0] && plural([...breeds][0])].filter(Boolean).join(', ');
  else
    inside = [
      ...named.map((r) => (r.breed ? `${r.name}, ${r.breed}` : r.name)),
      ...(unnamed ? [`${unnamed} other${unnamed > 1 ? 's' : ''}`] : []),
    ].reduce((a, s, i, all) => a + (i ? (i === all.length - 1 ? ', and ' : ', ') : '') + s, '');
  return `${rows.length > 1 ? plural(type) : type} (${inside})`;
}

const NAME = /^\p{Lu}[\p{L}\p{M}'’.-]*( \p{Lu}[\p{L}\p{M}'’.-]*)?$/u;
function readPart(part: string): PetRow[] {
  const keep = [{ type: '', name: '', breed: '', text: part }];
  const m = /^(?:(\d+|a|an) )?([\p{L} -]+?)(?: \((.*)\))?$/iu.exec(part);
  if (!m) return keep;
  const word = m[2].toLowerCase();
  const n = /^\d+$/.test(m[1] || '') ? Number(m[1]) : 0;
  if (!isAnimal(single(word))) return keep; // "second visit"
  const type = cap(single(word));
  const many = n > 1 || single(word) !== word;
  let rows: PetRow[];
  if (!m[3]) {
    if (many && !n) return keep; // "chickens": how many isn't known
    rows = Array.from({ length: n || 1 }, () => ({ type, name: '', breed: '' }));
  } else if (!many) {
    const [name, ...rest] = m[3].split(', ');
    if (!NAME.test(name)) return keep;
    rows = [{ type, name, breed: rest.join(', ') }];
  } else {
    const pairs = m[3].split(', and ').map((s) => s.split(', '));
    if (pairs.length > 1 && pairs.every((p) => p.length <= 2))
      rows = pairs.map(([name, breed = '']) => ({ type, name, breed }));
    else {
      const k = /^(.* and [^,]+)(?:, (.+))?$/.exec(m[3]);
      if (!k) return keep;
      const breed = k[2] ? single(k[2]) : '';
      rows = k[1].split(/, | and /).map((name) => ({ type, name, breed }));
    }
    if (!rows.every((r) => NAME.test(r.name))) return keep;
  }
  const plain = (s: string) => low(s).replace(/^\d+ /, '').replace(/^an? /, '');
  return plain(write(rows)) === plain(part) && (!n || n === rows.length) ? rows : keep;
}

export function readPets(raw: string): Pets {
  const text = raw.trim();
  if (!text) return { none: false, rows: [] };
  if (NONE.test(text)) return { none: true, noneText: text, rows: [] };
  return { none: false, rows: parts(text).flatMap(readPart) };
}

export function writePets({ none, noneText, rows }: Pets) {
  if (none) return noneText || 'House only';
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.text != null) {
      if (r.text.trim()) out.push(r.text.trim());
      continue;
    }
    const type = (r.type || '').trim().toLowerCase();
    if (!type || seen.has(type)) continue;
    seen.add(type);
    out.push(
      write(
        rows
          .filter((q) => q.text == null && (q.type || '').trim().toLowerCase() === type)
          .map((q) => ({ type: q.type.trim(), name: (q.name || '').trim(), breed: (q.breed || '').trim() })),
      ),
    );
  }
  return cap(out.join(', '));
}
