// Invented prints, for tests that need pictures which look alike, or don't, by a known amount.
import { SIDE } from '../src/shared/similar.ts';

/**
 * A (SIDE + 1) x SIDE picture whose `fingerprint()` has exactly these bits. Each spot is one brighter or darker than
 * the one before it, so a row strays at most SIDE from `colour`, whose parts should be between 16 and 239.
 */
export function rgbaFor(bits: Uint8Array, colour: [number, number, number] = [128, 128, 128]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray((SIDE + 1) * SIDE * 4);
  for (let y = 0; y < SIDE; y++) {
    let step = 0;
    for (let x = 0; x <= SIDE; x++) {
      if (x > 0) step += bits[y * SIDE + x - 1] ? -1 : 1;
      const at = (y * (SIDE + 1) + x) * 4;
      for (let c = 0; c < 3; c++) rgba[at + c] = colour[c] + step;
      rgba[at + 3] = 255;
    }
  }
  return rgba;
}

/** The same bits with the first `n` the other way. */
export function flip(bits: Uint8Array, n: number): Uint8Array {
  return bits.map((b, i) => (i < n ? 1 - b : b));
}
