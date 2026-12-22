// Finds near-identical pictures from small greyscale versions of them.
export const SIDE = 16;
export interface Look {
  name: string;
  /** SIDE x SIDE bits: is each spot brighter than the one to its right? */
  bits: Uint8Array;
  /** Average colour, 0 to 255. */
  colour: [number, number, number];
  sharp: number;
}

/** Reads a (SIDE + 1) x SIDE picture. */
export function fingerprint(rgba: Uint8ClampedArray): Pick<Look, 'bits' | 'colour'> {
  const n = SIDE * (SIDE + 1);
  const grey = Array.from({ length: n }, (_, i) => rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11);
  const bits = new Uint8Array(SIDE * SIDE);
  for (let y = 0; y < SIDE; y++)
    for (let x = 0; x < SIDE; x++) bits[y * SIDE + x] = grey[y * (SIDE + 1) + x] > grey[y * (SIDE + 1) + x + 1] ? 1 : 0;
  const mean = (c: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += rgba[i * 4 + c];
    return s / n;
  };
  return { bits, colour: [mean(0), mean(1), mean(2)] };
}

/** How much fine detail there is: the spread of differences between neighbours. */
export function sharpness(rgba: Uint8ClampedArray, w: number, h: number): number {
  const g = (x: number, y: number) => rgba[(y * w + x) * 4 + 1];
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const v = 4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1);
      sum += v;
      sq += v * v;
      n++;
    }
  return n ? sq / n - (sum / n) ** 2 : 0;
}

export function alike(a: Look, b: Look): boolean {
  let far = 0;
  for (let i = 0; i < a.bits.length; i++) if (a.bits[i] !== b.bits[i]) far++;
  const tint = Math.max(...a.colour.map((v, i) => Math.abs(v - b.colour[i])));
  return far <= 34 && tint <= 22;
}

/** Groups pictures that look alike. Everything in a group resembles its first member, so groups can't creep. */
export function groups(looks: Look[]): string[][] {
  const out: Look[][] = [];
  for (const l of looks) {
    const g = out.find((q) => alike(q[0], l));
    if (g) g.push(l);
    else out.push([l]);
  }
  return out.filter((g) => g.length > 1).map((g) => g.map((l) => l.name));
}
