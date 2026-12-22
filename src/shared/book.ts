// Page sizes for the printed book, and how photos are laid out on its pages. All lengths are inches.

export interface PageSize {
  id: string;
  name: string;
  detail: string;
  w: number;
  h: number;
}
/** All three are sizes that Lulu prints. docs/book.md says what other services take. */
export const PAGE_SIZES: PageSize[] = [
  { id: 'letter', name: 'US Letter', detail: '8.5 × 11 in', w: 8.5, h: 11 },
  { id: 'a4', name: 'A4', detail: '210 × 297 mm', w: 8.27, h: 11.69 },
  { id: 'square', name: 'Square', detail: '8.5 × 8.5 in (21.6 cm)', w: 8.5, h: 8.5 },
];
/** What a print service trims off every side, so that colour can run to the very edge. */
export const BLEED = 0.125;
/** The side that is bound needs more room than the others. */
export const MARGIN = { top: 0.7, bottom: 0.85, inner: 1, outer: 0.6 };
export const GAP = 0.14;
export const DPI = 300;
/** Below this a photo starts to look soft on paper. */
export const SHARP = 150;

export interface Shape {
  /** Width divided by height. */
  ratio: number;
  /** Pixels across, where known. */
  px: number;
}
export interface Placed {
  /** Which photo. */
  i: number;
  w: number;
  h: number;
}
export interface Row {
  photos: Placed[];
  /** With the tallest caption. */
  h: number;
}
/** How tall photo `i`'s caption is at a width. */
export type CaptionHeight = (i: number, w: number) => number;

/** How wide a photo may be before it looks soft. Never so narrow that it can't be made out. */
export const widest = (s: Shape) => (s.px ? Math.max(1.6, s.px / SHARP) : Infinity);

/** Whole photos side by side, all of one height, no wider than `w` and no taller than `most`. */
export function row(shapes: Shape[], from: number, count: number, w: number, most: number, cap: CaptionHeight): Row {
  const some = shapes.slice(from, from + count);
  const h = Math.min(
    most,
    (w - GAP * (count - 1)) / some.reduce((n, s) => n + s.ratio, 0),
    ...some.map((s) => widest(s) / s.ratio),
  );
  const photos = some.map((s, n) => ({ i: from + n, w: h * s.ratio, h }));
  return { photos, h: h + Math.max(...photos.map((p) => cap(p.i, p.w))) };
}

/** Every way to put `n` photos in rows of up to three. */
function ways(n: number): number[][] {
  if (!n) return [[]];
  return [1, 2, 3].filter((k) => k <= n).flatMap((k) => ways(n - k).map((rest) => [k, ...rest]));
}
const WAYS = [1, 2, 3, 4, 5, 6].map(ways);
const height = (rows: Row[]) => rows.reduce((n, r) => n + r.h, GAP * (rows.length - 1));

/** The rows for one page, made smaller together where they would be too tall. */
function fit(shapes: Shape[], from: number, way: number[], w: number, h: number, cap: CaptionHeight): Row[] | null {
  let most = h;
  for (let tries = 0; tries < 12; tries++) {
    let at = from;
    const rows = way.map((n) => {
      const r = row(shapes, at, n, w, most, cap);
      at += n;
      return r;
    });
    const over = height(rows) - h;
    if (over <= 0.001) return rows;
    const tallest = Math.max(...rows.map((r) => r.photos[0].h));
    // Only the rows at the limit shrink, so the others keep the full width.
    const same = rows.filter((r) => r.photos[0].h > tallest - over / rows.length - 0.01).length;
    most = tallest - over / same - 0.005;
    if (most < 0.8) return null;
  }
  return null;
}
const area = (rows: Row[]) => rows.reduce((n, r) => n + r.photos.reduce((m, p) => m + p.w * p.h, 0), 0);

/**
 * Splits photos into pages. It looks at every way to break them up and takes the one that leaves
 * the least empty paper without making any photo small.
 */
export function gallery(shapes: Shape[], w: number, h: number, cap: CaptionHeight, first = h): Row[][] {
  const n = shapes.length;
  const best: { cost: number; rows: Row[]; next: number }[] = [];
  best[n] = { cost: 0, rows: [], next: n };
  for (let i = n - 1; i >= 0; i--) {
    const room = i ? h : first;
    for (let k = 1; k <= Math.min(6, n - i); k++)
      for (const way of WAYS[k - 1]) {
        const rows = fit(shapes, i, way, w, room, cap);
        if (!rows) continue;
        const small = rows.flatMap((r) => r.photos).filter((p) => p.w * p.h < 5 && p.w < widest(shapes[p.i]) - 0.01);
        const cost =
          (room / h) * (1 - area(rows) / (w * room)) +
          small.reduce((c, p) => c + 0.12 * (1 - (p.w * p.h) / 5), 0) +
          0.12 +
          best[i + k].cost;
        if (!best[i] || cost < best[i].cost) best[i] = { cost, rows, next: i + k };
      }
    // A caption longer than the page is tall leaves no way at all; the photo still goes in.
    best[i] ||= { cost: 1 + best[i + 1].cost, rows: [row(shapes, i, 1, w, room / 2, () => 0)], next: i + 1 };
  }
  const pages: Row[][] = [];
  for (let i = 0; i < n; i = best[i].next) pages.push(best[i].rows);
  return pages;
}

/** The longest side of a photo in pixels when it is printed at full quality. */
export const pixels = (p: { w: number; h: number }) => Math.ceil(Math.max(p.w, p.h) * DPI);
