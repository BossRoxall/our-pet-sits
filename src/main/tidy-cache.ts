// Keeps the pictures the app makes for itself from filling the disk. They can all be made again.
import fsp from 'node:fs/promises';
import path from 'node:path';

const GB = 1e9;
export const LIMITS = { thumbs: 4 * GB, converted: 2 * GB, photos: 4 * GB };

/** Removes the pictures that were looked at longest ago, until what is left fits well inside `most` bytes. */
export async function tidy(dir: string, most: number): Promise<number> {
  const files: { file: string; size: number; at: number }[] = [];
  for (const name of await fsp.readdir(dir).catch((): string[] => [])) {
    const file = path.join(dir, name);
    const s = await fsp.stat(file).catch(() => null);
    if (s?.isFile()) files.push({ file, size: s.size, at: Math.max(s.atimeMs, s.mtimeMs) });
  }
  let total = files.reduce((n, f) => n + f.size, 0);
  if (total <= most) return 0;
  files.sort((a, b) => a.at - b.at);
  let gone = 0;
  for (const f of files) {
    if (total <= most * 0.8) break;
    await fsp.rm(f.file, { force: true });
    total -= f.size;
    gone++;
  }
  return gone;
}
