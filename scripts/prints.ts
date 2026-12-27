// Development only: measures how far apart the helper's prints of one photo are, and of different photos, in your
// own Photos library, so that SURE in src/shared/similar.ts can be set from real pictures. It only reads Photos.
// Everything it makes goes into one temporary folder, which it removes, and it shows only numbers: no names, ids,
// places or pictures.
//
//   node scripts/prints.ts [--count 200] [--days 365]
//
// Run it at the Mac, outside the sandbox: macOS asks for permission to look at Photos the first time.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { localName } from '../src/main/connect.ts';
import { type Item, Photos, PhotosError } from '../src/main/photos.ts';
import { clock, sameMoment } from '../src/shared/photo-match.ts';
import { apart, fingerprint, NEAR, type Print, SURE } from '../src/shared/similar.ts';
import { type Candidate, type Incoming, matchUploads } from '../src/shared/upload-match.ts';

type Gap = { bits: number; tint: number };
const DAY = 86_400;
/** Photos taken this close together are burst frames and near neighbours. */
const CLOSE = 600;
/** As far as a time zone can put the clock from the moment, as sameMoment allows. */
const ZONE = 14 * 3600 + 2;
const OTHERS = 200;

/** Each original is changed in these ways, as a file sent by email or in a message might be. */
const VARIANTS: { label: string; args: string[]; edge?: number; heic?: boolean; ext?: string }[] = [
  { label: 'as taken', args: [] },
  { label: 'longest side 1600', args: ['-Z', '1600'], edge: 1600 },
  { label: 'longest side 640', args: ['-Z', '640'], edge: 640 },
  { label: 'longest side 320', args: ['-Z', '320'], edge: 320 },
  { label: 'quality 40', args: ['-s', 'formatOptions', '40'] },
  { label: 'HEIC saved as JPEG', args: ['-s', 'format', 'jpeg'], heic: true, ext: '.jpg' },
];
const MODES = ['with its time', 'without its time'] as const;
type Mode = (typeof MODES)[number];

/** How far a pair is beyond SURE, as a share of it: 1 is just within. */
const rank = (d: Gap) => Math.max(d.bits / SURE.bits, d.tint / SURE.tint);
const within = (d: Gap, t: Gap) => d.bits <= t.bits && d.tint <= t.tint;
const nearestOf = (p: Print, prints: Print[]): Gap | undefined =>
  prints.map((q) => apart(p, q)).sort((a, b) => rank(a) - rank(b))[0];
const show = (d?: Gap) => (d ? `(${d.bits}, ${d.tint})` : '-');
/** The pair at that share of the way from the closest to the furthest. */
function at(list: Gap[], share: number) {
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}
/** The same name and second: a copy of it, which may be the same picture. */
const copyOf = (a: Item, b: Item) =>
  a.id === b.id || (a.name === b.name && a.taken !== null && Math.round(a.taken) === Math.round(b.taken ?? NaN));

function shuffled<T>(list: T[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

interface Pools {
  runs: number;
  /** How far each sure answer was from its upload. */
  right: Gap[];
  wrong: Gap[];
  nearOnly: number;
  unsure: number;
  none: number;
  /** Sure answers with the right item taken out of the pool, which are all wrong. */
  out: Gap[];
  /** Pools whose search by size stopped at OTHERS, and pools the right item was in. */
  full: number;
  held: number;
}
interface Tally {
  same: Gap[];
  now: Gap[];
  original: Gap[];
  other: { gap: Gap; from: 'neighbour' | 'same size' }[];
  pools: Record<Mode, Pools>;
}
const tally = (): Tally => ({
  same: [],
  now: [],
  original: [],
  other: [],
  pools: Object.fromEntries(
    MODES.map((m) => [
      m,
      { runs: 0, right: [], wrong: [], nearOnly: 0, unsure: 0, none: 0, out: [], full: 0, held: 0 },
    ]),
  ) as unknown as Record<Mode, Pools>,
});

export async function measure(photos: Photos, count: number, days: number, dir: string) {
  const now = Date.now() / 1000;
  const shown = (await photos.list(now - days * DAY, now)).filter(
    (i) => i.kind === 'photo' && i.taken !== null && !!i.cloud,
  );
  const all = (await photos.list(now - days * DAY - CLOSE, now + CLOSE, undefined, undefined, { all: true })).filter(
    (i) => i.kind === 'photo' && i.taken !== null,
  );
  all.sort((a, b) => a.taken! - b.taken!);
  const neighbours = (i: Item) => {
    let lo = 0;
    let hi = all.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid].taken! < i.taken! - CLOSE) lo = mid + 1;
      else hi = mid;
    }
    const out: Item[] = [];
    for (let k = lo; k < all.length && all[k].taken! <= i.taken! + CLOSE; k++) if (!copyOf(all[k], i)) out.push(all[k]);
    return out;
  };

  // Half of them taken within ten minutes of another, and some of each half edited.
  const crowded = shown.filter((i) => neighbours(i).length > 0);
  const alone = shown.filter((i) => neighbours(i).length === 0);
  const order = (list: Item[]) => {
    const s = shuffled(list);
    const edited = s.filter((i) => i.edited);
    const plain = s.filter((i) => !i.edited);
    // One in three edited, while there are edited ones.
    const out: Item[] = [];
    while (edited.length || plain.length) {
      if (edited.length) out.push(edited.shift()!);
      out.push(...plain.splice(0, 2));
    }
    return out;
  };

  const prints = new Map<string, Print[] | null>();
  /** How an item looks now, and as it was taken when it is edited. Null where Photos couldn't say. */
  async function printsOf(i: Item) {
    if (!prints.has(i.id)) {
      try {
        const got = [await photos.print({ id: i.id })];
        if (i.edited) got.push(await photos.print({ id: i.id, original: true }));
        prints.set(
          i.id,
          got.flatMap((p) => (p.rgba ? [fingerprint(p.rgba)] : [])),
        );
      } catch (e) {
        if (!(e instanceof PhotosError)) throw e;
        prints.set(i.id, null);
      }
    }
    return prints.get(i.id)!;
  }
  const candidate = async (i: Item): Promise<Candidate> => {
    const p = await printsOf(i);
    return {
      id: i.id,
      ...(i.cloud && { cloud: i.cloud }),
      ...(i.name && { name: i.name }),
      kind: i.kind,
      taken: i.taken,
      ...(i.size && { size: i.size }),
      ...(i.before && { before: i.before }),
      ...(i.at && { at: i.at }),
      prints: p ?? [],
      ...(!p?.length && { unread: true }),
    };
  };

  const moments = new Map<number, Item[]>();
  const sized = new Map<string, Item[]>();
  /**
   * What the app would look among: those of its moment in any time zone, or else those of its size. `find` gives the
   * oldest OTHERS of a size, which seldom holds the item or its neighbours, so they are added to that, as the app's
   * own search would have them. `full` is that the search stopped at OTHERS.
   */
  async function around(wall: number | null, size: [number, number], item: Item) {
    if (wall !== null) {
      if (!moments.has(wall))
        moments.set(
          wall,
          (await photos.list(wall - ZONE, wall + ZONE, undefined, undefined, { all: true })).filter((c) =>
            sameMoment(wall, c.taken),
          ),
        );
      return { found: moments.get(wall)!, full: false };
    }
    const key = `${Math.max(...size)} ${Math.min(...size)}`;
    if (!sized.has(key)) sized.set(key, await photos.find({ w: size[0], h: size[1] }, OTHERS));
    const some = sized.get(key)!;
    const found = [...some];
    for (const c of [item, ...neighbours(item)]) if (!found.some((f) => f.id === c.id)) found.push(c);
    return { found, full: some.length >= OTHERS };
  }

  const tallies = new Map(VARIANTS.map((v) => [v.label, tally()]));
  const chosen = { all: 0, edited: 0, crowded: 0 };
  let n = 0;
  for (const [half, list] of [
    [Math.ceil(count / 2), order(crowded)],
    [Math.floor(count / 2), order(alone)],
  ] as const) {
    let got = 0;
    for (const item of list) {
      if (got >= half) break;
      const mine = await printsOf(item);
      if (!mine?.length) continue;
      const ext = path.extname(item.name || '') || '.jpg';
      const file = path.join(dir, `${++n}${ext}`);
      try {
        // The camera's own file, only if this Mac has it.
        await photos.original(item.id, file, false, undefined, undefined, false);
      } catch (e) {
        if (!(e instanceof PhotosError)) throw e;
        fs.rmSync(file, { force: true });
        continue;
      }
      const taken = await photos.print({ path: file }).catch((e) => {
        if (e instanceof PhotosError) return null;
        throw e;
      });
      if (!taken?.rgba || !taken.size || taken.animated) {
        fs.rmSync(file, { force: true });
        continue;
      }
      got++;
      chosen.all++;
      if (item.edited) chosen.edited++;
      if (neighbours(item).length) chosen.crowded++;
      process.stderr.write(`\r${chosen.all} of ${count}`);

      const others: { c: Item; from: 'neighbour' | 'same size' }[] = neighbours(item).map((c) => ({
        c,
        from: 'neighbour',
      }));
      const [w, h] = item.before ?? item.size ?? taken.size;
      for (const c of await photos.find({ w, h }, OTHERS + 1))
        if (c.kind === 'photo' && !copyOf(c, item) && !others.some((o) => o.c.id === c.id))
          others.push({ c, from: 'same size' });
      const otherPrints = [];
      for (const o of others) {
        const p = await printsOf(o.c);
        if (p?.length) otherPrints.push({ prints: p, from: o.from });
      }

      const heic = /\.hei[cf]$/i.test(ext);
      for (const v of VARIANTS) {
        if (v.heic && !heic) continue;
        if (v.edge && Math.max(...taken.size) <= v.edge) continue;
        const out = path.join(dir, `${n}-${VARIANTS.indexOf(v)}${v.ext ?? ext}`);
        let print: Print;
        let size: [number, number];
        try {
          if (v.args.length) execFileSync('sips', [...v.args, file, '--out', out], { stdio: 'ignore' });
          else fs.copyFileSync(file, out);
          const p = await photos.print({ path: out });
          if (!p.rgba || !p.size) continue;
          print = fingerprint(p.rgba);
          size = p.size;
        } catch (e) {
          if (e instanceof PhotosError || (e as { status?: number }).status !== undefined) continue;
          throw e;
        } finally {
          fs.rmSync(out, { force: true });
        }
        const t = tallies.get(v.label)!;

        // The same photo.
        t.same.push(nearestOf(print, mine)!);
        if (item.edited && mine.length === 2) {
          t.now.push(apart(print, mine[0]));
          t.original.push(apart(print, mine[1]));
        }
        // Different photos.
        for (const o of otherPrints) t.other.push({ gap: nearestOf(print, o.prints)!, from: o.from });

        // Whole pools, as the app would have them.
        for (const mode of MODES) {
          const name = localName(item).replace(/\.\w+$/, v.ext ?? ext);
          const upload: Incoming = {
            key: 'u',
            group: 'g',
            name: mode === 'with its time' ? name : name.slice(20),
            kind: 'photo',
            still: true,
            size,
            ...(mode === 'with its time' && item.at && { at: item.at }),
            print,
          };
          const wall = clock(upload.name);
          const { found, full } = await around(wall, size, item);
          const pool: Candidate[] = [];
          for (const c of found) if (c.kind === 'photo') pool.push(await candidate(c));
          const isIt = (id: string) => found.some((c) => c.id === id && copyOf(c, item));
          const p = t.pools[mode];
          p.runs++;
          if (full) p.full++;
          const gapTo = (id: string) => nearestOf(print, pool.find((c) => c.id === id)!.prints)!;
          if (pool.some((c) => isIt(c.id))) p.held++;
          const a = matchUploads([upload], pool).get('u')!;
          if ('sure' in a) (isIt(a.sure) ? p.right : p.wrong).push(gapTo(a.sure));
          else if ('near' in a && a.near.some((x) => isIt(x.id))) p.nearOnly++;
          else if ('unsure' in a) p.unsure++;
          else p.none++;
          const b = matchUploads(
            [upload],
            pool.filter((c) => !isIt(c.id)),
          ).get('u')!;
          if ('sure' in b) p.out.push(gapTo(b.sure));
        }
      }
      fs.rmSync(file, { force: true });
    }
  }
  process.stderr.write('\n');
  return { chosen, tallies };
}

function report({ chosen, tallies }: Awaited<ReturnType<typeof measure>>, days: number) {
  const tighter: Gap[] = [
    SURE,
    { bits: SURE.bits - 2, tint: SURE.tint - 2 },
    { bits: Math.round(SURE.bits * 0.6), tint: Math.round(SURE.tint * 0.6) },
    { bits: Math.round(SURE.bits * 0.3), tint: Math.round(SURE.tint * 0.3) },
  ].filter((t) => t.bits >= 0 && t.tint >= 0);
  console.log(
    `${chosen.all} photos from the last ${days} days: ${chosen.edited} edited, ${chosen.crowded} taken within 10 minutes of another.`,
  );
  console.log(`Distances are (bits, tint). SURE is ${show(SURE)} and NEAR ${show(NEAR)}.`);
  for (const [label, t] of tallies) {
    if (!t.same.length) continue;
    console.log(`\n== ${label} ==`);
    const inSure = (l: Gap[]) => l.filter((d) => within(d, SURE)).length;
    console.log(
      `Same photo, ${t.same.length} pairs: 99th percentile ${show(at(t.same, 0.99))}, worst ${show(at(t.same, 1))}, ${inSure(t.same)} within SURE.`,
    );
    if (t.now.length)
      console.log(
        `  Edited, ${t.now.length} pairs. Against how it looks now: 99th percentile ${show(at(t.now, 0.99))}, worst ${show(at(t.now, 1))}. Against how it was taken: ${show(at(t.original, 0.99))}, worst ${show(at(t.original, 1))}.`,
      );
    const gaps = t.other.map((o) => o.gap);
    const closest = [...t.other].sort((a, b) => rank(a.gap) - rank(b.gap)).slice(0, 8);
    console.log(
      `Different photos, ${t.other.length} pairs (${t.other.filter((o) => o.from === 'neighbour').length} neighbours, the rest the oldest ${OTHERS} of its size): ${inSure(gaps)} within SURE, ${gaps.filter((d) => within(d, NEAR)).length} within NEAR.`,
    );
    console.log(`  Closest: ${closest.map((o) => `${show(o.gap)} ${o.from}`).join(', ') || '-'}.`);
    for (const mode of MODES) {
      const p = t.pools[mode];
      if (!p.runs) continue;
      console.log(
        `${mode[0].toUpperCase()}${mode.slice(1)}, ${p.runs} uploads: sure and right ${p.right.length}, sure and wrong ${p.wrong.length}, the right one only near ${p.nearOnly}, unsure ${p.unsure}, none ${p.none}. With the right one taken out, sure ${p.out.length}. The right one was in ${p.held} pools${mode === 'without its time' ? `, and ${p.full} searches by size stopped at ${OTHERS}` : ''}.`,
      );
      console.log(
        `  False links (wrong, and with it taken out) and right ones kept: ${tighter
          .map(
            (s) =>
              `at ${show(s)} ${p.wrong.filter((d) => within(d, s)).length} + ${p.out.filter((d) => within(d, s)).length}, ${p.right.filter((d) => within(d, s)).length} kept`,
          )
          .join('; ')}.`,
      );
    }
  }
}

const USAGE = 'Usage: node scripts/prints.ts [--count 200] [--days 365]';

export async function main(argv: string[], env = process.env) {
  let v: ReturnType<typeof parseArgs>['values'];
  try {
    v = parseArgs({
      args: argv,
      options: { count: { type: 'string' }, days: { type: 'string' } },
      strict: true,
    }).values;
  } catch (e) {
    throw new Error(`${(e as Error).message}\n${USAGE}`);
  }
  const int = (s: unknown, dflt: number) => {
    if (s === undefined) return dflt;
    const n = Number(s);
    if (!Number.isInteger(n) || n < 1) throw new Error(`“${s}” is not a whole number of 1 or more.\n${USAGE}`);
    return n;
  };
  const count = int(v.count, 200);
  const days = int(v.days, 365);

  const own = path.join(import.meta.dirname, '..', 'dist-photos', process.arch, 'photos-helper');
  const command: string[] | null = env.PETSITS_PHOTOS
    ? JSON.parse(env.PETSITS_PHOTOS)
    : fs.existsSync(own)
      ? [own]
      : null;
  if (!command)
    throw new Error(
      'No Photos helper. Set PETSITS_PHOTOS to its command as JSON, or run npm run package to build one.',
    );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prints-'));
  const gone = () => fs.rmSync(dir, { recursive: true, force: true });
  const stop = () => {
    gone();
    process.exit(130);
  };
  process.once('SIGINT', stop);
  const photos = new Photos(command);
  try {
    let may = await photos.may();
    if (may === 'ask') may = await photos.askToLook();
    if (may !== 'yes' && may !== 'some')
      throw new Error(`Photos can’t be looked at (${may}). Allow it in System Settings.`);
    report(await measure(photos, count, days, dir), days);
  } finally {
    photos.stop();
    gone();
    process.off('SIGINT', stop);
  }
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
