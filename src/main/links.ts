// Reads and writes "Photos library.json", one in each entry's folder: which of its photos are kept in
// the Photos library and not here. docs/photos-library.md describes it.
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
  /** Someone looked at the likely ones and it was none of them. */
  none?: boolean;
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
                ...(r.none === true && { none: true }),
              },
            ],
          ]
        : [],
    ),
  );
}
export const readLinks = async (dir: string) => linkedIn(await D.open(path.join(dir, LINKS)));
export const smallOf = (dir: string, name: string) => path.join(dir, SMALL, `${name}.jpg`);

/**
 * Names for new photos: each the one asked for, or "name (2)" and so on where that is taken. Two names that differ
 * only in how their letters are written are one name, as they are one file on the disk.
 */
export function freeNames(taken: Iterable<string>, wanted: string[]): string[] {
  const used = new Set([...taken].map((n) => n.normalize('NFC')));
  return wanted.map((want) => {
    const dot = want.lastIndexOf('.');
    let name = want;
    for (let n = 2; used.has(name.normalize('NFC')); n++) name = `${want.slice(0, dot)} (${n})${want.slice(dot)}`;
    used.add(name.normalize('NFC'));
    return name;
  });
}

/**
 * Changes what is known about some photos, by the folder of their entry, and leaves everything else in
 * the files as it was. One backup holds all of them.
 */
export async function putLinksNow(root: string, all: Map<string, Map<string, Linked>>) {
  const files: D.Opened[] = [];
  for (const [dir, changes] of all) {
    const o = await D.open(path.join(dir, LINKS));
    const photos = D.photosIn(o);
    for (const [name, link] of changes) photos[name] = { ...photos[name], ...link };
    if (D.text(o) !== o.before?.toString('utf8')) files.push(o);
  }
  const old = files.filter((o) => o.before);
  if (old.length)
    await backup(
      root,
      old.map((o) => [`${path.basename(path.dirname(o.file))} - ${LINKS}`, o.before!]),
    );
  for (const o of files) {
    const now = await read(o.file);
    if (o.before ? !now?.equals(o.before) : now)
      throw new Error('This was changed somewhere else just now. Please try again.');
    await writeSafely(o.file, D.text(o));
  }
}
/** The same, waiting for its turn. */
export const putLinks = oneAtATime(putLinksNow);
