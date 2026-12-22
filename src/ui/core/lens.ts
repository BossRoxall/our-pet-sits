// The magnifying in the date rail, like the Dock's: what is under the pointer grows most and what
// is around it less. Everything is squeezed a little to make room, so the two ends stay where they
// are, nothing overlaps, and the point under the pointer is always the same one it was before.
const MOST = 3.2;
const wave = (x: number) => (Math.abs(x) >= 1 ? 0 : (1 + Math.cos(Math.PI * x)) / 2);
/** The area under the wave from 0 to x. */
const area = (x: number) => {
  const c = Math.max(-1, Math.min(1, x));
  return (c + Math.sin(Math.PI * c) / Math.PI) / 2;
};

/**
 * Where a point of a rail `height` tall is drawn while the lens is over `at`.
 * `reach` is how far the lens is felt, and `strength` goes from 0 (off) to 1.
 */
export function bend(y: number, at: number, height: number, reach: number, strength: number) {
  const side = y < at ? -1 : 1;
  const whole = side < 0 ? at : height - at;
  if (whole <= 0) return y;
  // Near an end there is less to squeeze, so the lens is narrower there rather than weaker.
  const r = Math.min(reach, whole * 0.6);
  const grown = (d: number) => d + (MOST - 1) * strength * r * area(d / r);
  return at + (side * whole * grown(Math.abs(y - at))) / grown(whole);
}
/** How much wider a mark at `y` is drawn. */
export const widen = (y: number, at: number, reach: number, strength: number) =>
  1 + 0.42 * strength * wave((y - at) / reach);
