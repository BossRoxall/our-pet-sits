// "Make a light folder": a PetSits folder for a Mac that has the photos in its Photos library.
// It has everything except the originals nobody shared. The folder it's made from is only read.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseFolder } from '../shared/names.ts';
import type { LightDone } from '../shared/types.ts';
import * as D from './details.ts';
import { facts } from './facts.ts';
import * as L from './library.ts';
import { LINKS, type Linked, readLinks, SMALL, smallOf } from './links.ts';

export const MARK = 'Light folder.json';
const EACH = 110_000; // bytes for a small picture, with some to spare: 28,000 real ones came to 95 KB each
const SPARE = 200e6;

interface How {
  /** Where a small JPEG of a file is, or null if there can't be one. */
  small(file: string): Promise<string | null>;
  heard?(done: number, of: number): void;
  signal?: AbortSignal;
}
const round = (n: number) => Math.round(n * 100) / 100;
/** Whether the program with that number has ended. */
const gone = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ESRCH';
  }
};
const inside = (a: string, b: string) => !path.relative(b, a).startsWith('..') && !path.isAbsolute(path.relative(b, a));

const PAPERS = /\.(txt|rtf|md|docx?|pages|odt|pdf|html?)$/i;
const PAPER = 25e6;
/**
 * Writing that isn't about one sit, such as an introduction, in folders of its own beside the sits. The
 * app doesn't show it, but it would be missed. Photos in there stay behind.
 */
export async function papers({ timeline }: L.Library) {
  const out: { file: string; size: number }[] = [];
  for (const d of await fsp.readdir(timeline, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith('.') || parseFolder(d.name)) continue;
    const dir = path.join(timeline, d.name);
    for (const f of await fsp.readdir(dir, { withFileTypes: true })) {
      if (!f.isFile() || f.name.startsWith('.') || !PAPERS.test(f.name)) continue;
      const file = path.join(dir, f.name);
      const { size } = await fsp.stat(file);
      if (size <= PAPER) out.push({ file, size });
    }
  }
  return out;
}

/** What a light folder would have in it, and about how large it would be. */
export async function planLight(library: L.Library) {
  const { entries } = (await L.readLibrary(library.root))!;
  let photos = 0;
  let selected = 0;
  let bytes = 0;
  for (const e of entries) {
    if (!e.folder) continue;
    for (const m of e.media) {
      if (!m.selected) {
        photos++;
        bytes += EACH;
        continue;
      }
      selected++;
      bytes += (await fsp.stat(L.mediaPath(library, e.folder, L.SELECTED, m.name))).size;
    }
  }
  for (const p of await papers(library)) bytes += p.size;
  return { photos, selected, bytes };
}

export async function makeLight(library: L.Library, to: string, { small, heard, signal }: How): Promise<LightDone> {
  if (await L.exists(to)) throw new Error('There is already something with that name. Please choose a new name.');
  if (inside(to, library.root)) throw new Error('Please choose a place outside the PetSits folder.');
  const plan = await planLight(library);
  const room = await fsp.statfs(path.dirname(to));
  if (room.bavail * room.bsize < plan.bytes + SPARE)
    throw new Error(
      `There isn’t enough room there. It needs about ${Math.ceil((plan.bytes + SPARE) / 1e8) / 10} GB. Please choose another place.`,
    );
  const going = () => {
    if (signal?.aborted) throw new Error('stopped');
  };
  // Under another name until all of it is there, so that half a folder is never taken for a whole one.
  const making = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}-${Date.now()}.tmp`);
  const copy = async (from: string, name: string) => {
    const out = path.join(making, name);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    await fsp.copyFile(from, out, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
  };
  const of = plan.photos + plan.selected;
  const without: string[] = [];
  let done = 0;
  try {
    // What was left when the app or the Mac went off half way. The name says that it's from here.
    const left = `.${path.basename(to)}.`;
    for (const name of await fsp.readdir(path.dirname(to)))
      if (
        name.startsWith(left) &&
        /^\d+-\d{13}\.tmp$/.test(name.slice(left.length)) &&
        gone(Number.parseInt(name.slice(left.length), 10))
      )
        await fsp.rm(path.join(path.dirname(to), name), { recursive: true, force: true });
    await fsp.mkdir(making);
    const list = L.csvPath(library);
    // Only files that are known: other things may be kept in the folder that shouldn't travel.
    for (const file of [list, path.join(library.root, 'places.json'), path.join(library.root, D.PETS)])
      if (file && (await L.exists(file))) await copy(file, path.relative(library.root, file));

    for (const { file } of await papers(library)) await copy(file, path.relative(library.root, file));

    const { entries } = (await L.readLibrary(library.root))!;
    for (const { folder, media } of entries) {
      if (!folder) continue;
      going();
      const dir = L.entryDir(library, folder);
      const here = path.relative(library.root, dir);
      await fsp.mkdir(path.join(making, here), { recursive: true });
      for (const d of await fsp.readdir(dir, { withFileTypes: true }))
        if (d.isFile() && !d.name.startsWith('.') && d.name !== LINKS)
          await copy(path.join(dir, d.name), path.join(here, d.name));

      const before = await readLinks(dir);
      const links: Record<string, Linked> = Object.fromEntries(before);
      // A file named in the other Unicode form from its link's key is the same photo, so its link keeps that key.
      const keyOf = new Map(Object.keys(links).map((k) => [k.normalize('NFC'), k]));
      const left = [...media];
      const worker = async () => {
        for (let m = left.shift(); m; m = left.shift()) {
          going();
          if (m.from !== 'Photos') {
            const file = L.mediaPath(library, folder, m.from, m.name);
            const { size, at } = await facts(file);
            const key = keyOf.get(m.name.normalize('NFC')) ?? m.name;
            links[key] = {
              ...links[key],
              ...(size && { size }),
              ...(at && { at: [round(at[0]), round(at[1])] }),
            };
            if (m.selected)
              await copy(L.mediaPath(library, folder, L.SELECTED, m.name), path.join(here, L.SELECTED, m.name));
          }
          if (!m.selected) {
            const picture =
              m.from === 'Photos' ? smallOf(dir, m.name) : await small(L.mediaPath(library, folder, m.from, m.name));
            if (picture && (await L.exists(picture))) await copy(picture, path.join(here, SMALL, `${m.name}.jpg`));
            else without.push(`${folder}/${m.name}`);
          }
          heard?.(++done, of);
        }
      };
      // One that fails stops the others before anything is removed.
      const ends = await Promise.allSettled([worker(), worker(), worker()]);
      for (const end of ends) if (end.status === 'rejected') throw end.reason;
      if (Object.keys(links).length) {
        const o: D.Opened = {
          file: path.join(making, here, LINKS),
          before: null,
          data: { photos: Object.fromEntries(Object.entries(links).sort(([a], [b]) => (a < b ? -1 : 1))) },
        };
        await fsp.writeFile(o.file, D.text(o), { flag: 'wx' });
      }
    }
    await fsp.writeFile(
      path.join(making, MARK),
      `${JSON.stringify({ about: 'Our Pet Sits made this folder without the full photos. They are in Photos, and in the folder it was made from.', format: 1, made: new Date().toISOString() }, null, 2)}\n`,
    );
    going();
    if (await L.exists(to)) throw new Error('There is already something with that name. Please choose a new name.');
    await fsp.rename(making, to);
  } catch (e) {
    await fsp.rm(making, { recursive: true, force: true }); // only ever the folder made just above
    throw e;
  }
  return { photos: plan.photos, selected: plan.selected, without: without.length };
}
export const isLight = (library: L.Library) => L.exists(path.join(library.root, MARK));
