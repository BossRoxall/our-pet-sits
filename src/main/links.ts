// Reads and writes "Photos library.json", one in each entry's folder: which of its photos are kept in
// the Photos library and not here. docs/photos-library.md describes it.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { MediaFolder } from '../shared/types.ts';
import * as D from './details.ts';
import { backup, oneAtATime, read, writeSafely } from './safely.ts';

export const LINKS = 'Photos library.json';
/** Where a photo is that has no file here. */
export const PHOTOS: MediaFolder = 'Photos';
/** A small JPEG of each, called what the photo is called with .jpg after it. */
export const SMALL = 'Small pictures';

export interface Linked {
  /** The same on every Mac that shares the library. Missing until the photo has been found there. */
  cloud?: string;
  size?: [number, number];
  at?: [number, number];
  /** Someone took it out of this entry. It is still in Photos. */
  out?: boolean;
}
const pair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** The photos an opened file lists, with only what makes sense. */
export function linkedIn(o: D.Opened): Map<string, Linked> {
  return new Map(
    Object.entries(D.photosIn(o)).flatMap(([name, r]): [string, Linked][] =>
      r && typeof r === 'object' && name === path.basename(name)
        ? [
            [
              name,
              {
                ...(typeof r.cloud === 'string' && r.cloud && { cloud: r.cloud }),
                ...(pair(r.size) && { size: r.size }),
                ...(pair(r.at) && { at: r.at }),
                ...(r.out === true && { out: true }),
              },
            ],
          ]
        : [],
    ),
  );
}
export const readLinks = async (dir: string) => linkedIn(await D.open(path.join(dir, LINKS)));
export const smallOf = (dir: string, name: string) => path.join(dir, SMALL, `${name}.jpg`);

/** Changes what is known about some photos and leaves everything else in the file as it was. */
export async function putLinksNow(root: string, dir: string, changes: Map<string, Linked>) {
  const o = await D.open(path.join(dir, LINKS));
  const photos = D.photosIn(o);
  for (const [name, link] of changes) photos[name] = { ...photos[name], ...link };
  const now = await read(o.file);
  if (o.before ? !now?.equals(o.before) : now)
    throw new Error('This was changed somewhere else just now. Please try again.');
  if (D.text(o) === o.before?.toString('utf8')) return;
  if (o.before) await backup(root, [[`${path.basename(dir)} - ${LINKS}`, o.before]]);
  await fsp.mkdir(dir, { recursive: true });
  await writeSafely(o.file, D.text(o));
}
/** The same, waiting for its turn. */
export const putLinks = oneAtATime(putLinksNow);
