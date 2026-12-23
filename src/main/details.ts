// Reads and writes "Photo details.json", one in each entry's folder, and "Pets.json" beside the
// list. Neither exists until someone saves something for it. docs/files.md describes both.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readDetails } from '../shared/details.ts';
import type { MediaItem, PetRecord } from '../shared/types.ts';
import type { Link } from '../shared/who.ts';

export const DETAILS = 'Photo details.json';
export const PETS = 'Pets.json';
type Loose = Record<string, unknown>;
const object = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);

/** A file as it was read, with everything in it that this version doesn't know. */
export interface Opened {
  file: string;
  before: Buffer | null;
  data: Loose;
}
export async function open(file: string): Promise<Opened> {
  let before: Buffer;
  try {
    before = await fsp.readFile(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { file, before: null, data: {} };
    throw e;
  }
  let data: unknown;
  try {
    data = JSON.parse(before.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    data = null;
  }
  if (!object(data))
    throw new Error(
      `“${path.basename(file)}” in “${path.basename(path.dirname(file))}” can’t be read, so it was left as it is. A copy from before may be in the Backups folder.`,
    );
  return { file, before, data };
}

const ABOUT: Record<string, string> = {
  [DETAILS]: 'Captions, tags and pets for the photos in this folder. Made by Our Pet Sits.',
  'Photos library.json': 'Photos of this entry that are in the Photos library. Made by Our Pet Sits.',
  [PETS]: 'The pets the app has been told about. Made by Our Pet Sits.',
};
export const text = ({ file, data }: Opened) =>
  `${JSON.stringify({ about: ABOUT[path.basename(file)], format: 1, ...data }, null, 2)}\n`;

/** The part of an opened file that holds the photos, added if it isn't there. */
export function photosIn(o: Opened): Record<string, Loose> {
  if (!object(o.data.photos)) o.data.photos = {};
  return o.data.photos as Record<string, Loose>;
}
export const linksIn = (o: Opened): Link[] =>
  (Array.isArray(o.data.pets) ? o.data.pets : []).filter(
    (l): l is Link => object(l) && typeof l.id === 'string' && typeof l.type === 'string' && typeof l.name === 'string',
  );
export const recordsIn = (o: Opened): PetRecord[] =>
  (Array.isArray(o.data.pets) ? o.data.pets : []).filter(
    (r): r is PetRecord => object(r) && typeof r.id === 'string' && typeof r.type === 'string',
  );

/** Enough of a file to know it again under another name: its size, and a fingerprint of its first megabyte. */
export async function print(file: string): Promise<string> {
  const h = await fsp.open(file);
  try {
    const { size } = await h.stat();
    const buf = Buffer.alloc(Math.min(size, 1024 * 1024));
    await h.read(buf, 0, buf.length, 0);
    return `${size}-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16)}`;
  } finally {
    await h.close();
  }
}

/**
 * Which record belongs to which photo. Usually the one with its name. A photo with none may have been
 * renamed outside the app, so it is looked for among the records whose own photo has gone.
 */
export async function match(o: Opened, media: MediaItem[], fileOf: (m: MediaItem) => string) {
  const photos = photosIn(o);
  const names = new Map(Object.keys(photos).map((k) => [k.normalize('NFC'), k]));
  const found = new Map<string, string>();
  for (const m of media) {
    const key = names.get(m.name.normalize('NFC'));
    if (key) found.set(m.name, key);
  }
  const used = new Set(found.values());
  const lost = new Map<string, string>();
  for (const [key, r] of Object.entries(photos))
    if (!used.has(key) && object(r) && typeof r.file === 'string') lost.set(r.file, key);
  if (!lost.size) return found;
  const sizes = new Set([...lost.keys()].map((k) => Number(k.split('-')[0])));
  for (const m of media) {
    if (found.has(m.name)) continue;
    try {
      const file = fileOf(m);
      if (!sizes.has((await fsp.stat(file)).size)) continue;
      const p = await print(file);
      const key = lost.get(p);
      if (!key) continue;
      found.set(m.name, key);
      lost.delete(p);
    } catch {
      // It went away while being looked at.
    }
  }
  return found;
}

/** Puts what is known about each photo on it. */
export async function apply(o: Opened, media: MediaItem[], fileOf: (m: MediaItem) => string) {
  if (!o.before) return;
  const photos = photosIn(o);
  for (const [name, key] of await match(o, media, fileOf))
    Object.assign(media.find((m) => m.name === name)!, readDetails(photos[key]));
}
