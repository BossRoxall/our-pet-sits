// Finds a town by name in dist/towns.tsv, made from GeoNames by scripts/build.mjs.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Place } from '../shared/types.ts';

interface Town {
  key: string;
  line: string;
}
let towns: Promise<Town[]> | null = null;
let forget: NodeJS.Timeout;
export const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export async function findPlaces(text: string): Promise<Place[]> {
  // "Aspen, Colorado": the first part is the town, the rest narrows it down.
  const [first, ...rest] = text.split(',').map(plain);
  if (!first || first.length < 2) return [];
  towns ||= fsp
    .readFile(path.join(import.meta.dirname, 'towns.tsv'), 'utf8')
    .then((t) => t.split('\n').map((line) => ({ line, key: plain(line.slice(0, line.indexOf('\t'))) })));
  // It is a long list, so let go of it once nobody is searching.
  clearTimeout(forget);
  forget = setTimeout(() => {
    towns = null;
  }, 60_000).unref();
  const exact: Place[] = [];
  const starts: Place[] = [];
  for (const { key, line } of await towns) {
    if (!key.startsWith(first)) continue;
    const [name, region, country, lat, lng] = line.split('\t');
    const where = plain(`${region} ${country}`);
    if (!rest.every((r) => where.includes(r))) continue;
    (key === first ? exact : starts).push({ name, region, country, at: [Number(lat), Number(lng)] });
    if (exact.length >= 8) break;
  }
  return [...exact, ...starts].slice(0, 8);
}
