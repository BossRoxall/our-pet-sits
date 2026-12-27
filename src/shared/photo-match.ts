// Finds which item in a Photos library is which file of the family's. It only says "this one" when the
// name, the time and the size agree and nothing else fits as well. Anything less is for a person to
// look at. docs/photos-library.md describes the rules and why they are these.

/** A photo or video of the family's, as its file told us. */
export interface Wanted {
  name: string;
  kind: 'photo' | 'video';
  /** Pixels, either way up. Left out where the file didn't say. */
  size?: [number, number];
  /** Where it was taken, if it said. */
  at?: [number, number];
}
/** An item in the Photos library. */
export interface Asset {
  id: string;
  /** The name it had when it came in, such as IMG_0041.HEIC. Now and then Photos has none. */
  name?: string;
  kind: 'photo' | 'video';
  /** Seconds since 1970, in universal time. */
  taken: number | null;
  /** As it looks now, and as the camera made it if that was another size. */
  size?: [number, number];
  before?: [number, number];
  at?: [number, number];
  edited?: boolean;
}
/** `here` is that the entry has it already. */
export type Why = 'two' | 'size' | 'name' | 'time' | 'here';
export interface Near {
  id: string;
  /** What doesn't agree. "two" is that more than one fits. */
  why: Why;
}
export interface Matches {
  sure: Map<string, string>;
  /** Best first, and never more than six. */
  near: Map<string, Near[]>;
  none: string[];
}

const STAMP = /^(\d{4}-\d\d-\d\d) (\d\d)\.(\d\d)\.(\d\d) (.+)$/;
/** What Photos calls it, as a file's name could have it. */
const plain = (name: string) =>
  name
    .replace(/^IMG_E(?=\d)/i, 'IMG_')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, '-');
/** The camera's own name: without the date in front, the ending, or the marks of a second copy or an edited one. */
export function cameraStem(name = '') {
  const own = STAMP.exec(name)?.[5] ?? name;
  return plain(own.replace(/\.\w+$/, '').replace(/(?: \(\d+\)|_\d)+$/, ''));
}
const stemAsIs = (name = '') => plain((STAMP.exec(name)?.[5] ?? name).replace(/\.\w+$/, ''));
const ending = (name = '') => (/\.(\w+)$/.exec(name)?.[1] || '').toLowerCase().replace('jpeg', 'jpg');
/** The time in the file's name, which is the time on the clock where it was taken. */
export const clock = (name: string) => {
  const t = STAMP.exec(name);
  return t && Date.parse(`${t[1]}T${t[2]}:${t[3]}:${t[4]}Z`) / 1000;
};
const QUARTER = 900;
/** Photos knows the moment and the file knows the clock, so they may differ by a time zone: whole quarter hours. */
export function sameMoment(wall: number | null, taken: number | null) {
  if (wall === null || taken === null) return false;
  const apart = Math.abs(wall - taken);
  const over = apart % QUARTER;
  return apart <= 14 * 3600 + 2 && Math.min(over, QUARTER - over) <= 2;
}
/** true or false, or null where one of them didn't say. */
function sameSize(a?: [number, number], b?: [number, number]) {
  if (!a || !b) return null;
  return Math.max(...a) === Math.max(...b) && Math.min(...a) === Math.min(...b);
}
/** Further apart than a town. */
export const farApart = (a?: [number, number], b?: [number, number]) =>
  !!a && !!b && Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180)) > 0.05;

/** A name a camera gave, with a number that goes up by one each time. Two with the same second are the same photo. */
export const CAMERA = /^(?:img|imgp|mvimg|pxl|dscn?|dscf|gopr|cimg|sam|mov|vid)-?\d{4,}(?:-\d+)*$/;
/** Whether these are all one photo: the camera's own name, the same second and size, and no edits in Photos. */
function alike(files: Wanted[], items: Asset[]) {
  const [w] = files;
  const [a] = items;
  return (
    CAMERA.test(cameraStem(w.name)) &&
    files.every((x) => clock(x.name) === clock(w.name) && sameSize(x.size, w.size)) &&
    items.every(
      (x) =>
        !x.edited &&
        stemAsIs(x.name) === stemAsIs(a.name) &&
        ending(x.name) === ending(a.name) &&
        Math.abs(x.taken! - a.taken!) <= 2 &&
        sameSize(x.size, a.size),
    )
  );
}

function group<T, K>(list: T[], key: (x: T) => K) {
  const out = new Map<K, T[]>();
  for (const x of list) {
    const k = key(x);
    const some = out.get(k);
    if (some) some.push(x);
    else out.set(k, [x]);
  }
  return out;
}

export function match(wanted: Wanted[], assets: Asset[]): Matches {
  const byStem = group(assets, (a) => cameraStem(a.name));
  // By the second within a quarter of an hour, which a time zone leaves alone.
  const beat = (t: number) => ((Math.round(t) % QUARTER) + QUARTER) % QUARTER;
  const byBeat = group(
    assets.filter((a) => a.taken !== null),
    (a) => beat(a.taken!),
  );
  const fits = new Map<string, Asset[]>();
  /** Those of its name and time, for a file that fits none exactly. */
  const alone = new Map<string, Asset[]>();
  const near = new Map<string, Near[]>();
  const none: string[] = [];
  for (const w of wanted) {
    const wall = clock(w.name);
    const named = (byStem.get(cameraStem(w.name)) || []).filter((a) => a.kind === w.kind);
    const then = named.filter((a) => sameMoment(wall, a.taken));
    const could = then.filter((a) => !farApart(w.at, a.at));
    // The family's files are the edited ones, so how it looks now comes before how it was.
    let whole = could.filter((a) => sameSize(w.size, a.size));
    if (!whole.length) whole = could.filter((a) => sameSize(w.size, a.before));
    if (!whole.length && then.length === 1) alone.set(w.name, could);
    // Two copies, or one picture saved as HEIC and as JPG: each file goes with the one like it.
    let best = whole;
    for (const like of [
      (a: Asset) => stemAsIs(a.name) === stemAsIs(w.name),
      (a: Asset) => ending(a.name) === ending(w.name),
    ])
      if (best.length > 1 && best.some(like)) best = best.filter(like);
    fits.set(w.name, best);

    const maybe: Near[] = [];
    const add = (some: Asset[], why: Why) => {
      for (const a of some) if (!maybe.some((m) => m.id === a.id)) maybe.push({ id: a.id, why });
    };
    add(whole, 'two');
    add(then, 'size');
    if (wall !== null) {
      const timed = [-2, -1, 0, 1, 2]
        .flatMap((d) => byBeat.get(beat(wall + d)) || [])
        .filter(
          (a) =>
            a.kind === w.kind &&
            sameMoment(wall, a.taken) &&
            (!w.size || sameSize(w.size, a.size) || sameSize(w.size, a.before)),
        );
      // Among hundreds of photos some have the same second by chance, so the size has to agree.
      add(timed, 'name');
    }
    add(
      named.filter(
        (a) => (sameSize(w.size, a.size) || sameSize(w.size, a.before)) && (wall === null || a.taken === null),
      ),
      'time',
    );
    near.set(w.name, maybe.slice(0, 6));
  }

  // One item for one file. If two files fit the same item, neither gets it, except as below.
  const claims = new Map<string, number>();
  for (const some of fits.values()) for (const a of some) claims.set(a.id, (claims.get(a.id) || 0) + 1);
  const sure = new Map<string, string>();
  const taken = new Set<string>();
  const give = (w: Wanted, a: Asset) => {
    sure.set(w.name, a.id);
    taken.add(a.id);
    near.delete(w.name);
  };
  const same = group(
    wanted.filter((w) => fits.get(w.name)!.length),
    (w) =>
      fits
        .get(w.name)!
        .map((a) => a.id)
        .sort()
        .join('\n'),
  );
  for (const files of same.values()) {
    const items = fits.get(files[0].name)!;
    if (items.some((a) => claims.get(a.id) !== files.length)) continue;
    if (files.length === 1 && items.length === 1) give(files[0], items[0]);
    // The same photo more than once, in Photos or here. They look alike, so it doesn't matter which goes with which.
    else if (alike(files, items)) {
      const like = ending(items[0].name);
      const order = (w: Wanted) => [ending(w.name) === like ? 0 : 1, w.name.length, w.name] as const;
      const first = [...files].sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : 1);
      });
      const each = [...items].sort((a, b) => a.taken! - b.taken! || (a.id < b.id ? -1 : 1));
      each.slice(0, first.length).forEach((a, i) => {
        give(first[i], a);
      });
    }
  }
  // The size is another one: edited again since the file was made, or its edits undone. With nothing else of
  // that name and time it can only be this one, if the name is one that a camera counts up.
  const left = group(
    wanted.filter((w) => {
      const [a] = alone.get(w.name) || [];
      return a && !taken.has(a.id) && ((a.edited && w.size) || CAMERA.test(cameraStem(w.name)));
    }),
    (w) => alone.get(w.name)![0].id,
  );
  for (const files of left.values()) if (files.length === 1) give(files[0], alone.get(files[0].name)![0]);
  // What is spoken for isn't offered to others, unless it fits them just as well.
  for (const [name, some] of near) {
    const free = some.filter((n) => n.why === 'two' || !taken.has(n.id));
    if (free.length) near.set(name, free);
    else {
      near.delete(name);
      none.push(name);
    }
  }
  return { sure, near, none };
}
