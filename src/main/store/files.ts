// The store's picture files. Each is written under .incoming/, flushed to the disk, renamed into place and its
// folder flushed, all before the row that names it is committed. On macOS Node's fsync is F_FULLFSYNC, so that is
// the full flush. A file is removed only after the commit that stops naming it, and then to the Trash.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Trash } from '../data/backend.ts';
import { INCOMING, SMALL } from './paths.ts';

/** A path inside the store, refusing anything that would leave it. */
export function inside(dir: string, rel: string): string {
  const to = path.resolve(dir, rel);
  const from = path.relative(path.resolve(dir), to);
  if (!from || from.startsWith('..') || path.isAbsolute(from) || from.split(path.sep)[0] === INCOMING)
    throw new Error(`Not a file of the store: ${rel}`);
  return to;
}

let watching: ((file: string) => void) | undefined;
/** For tests: `fn` hears of each file and folder flushed, until this is called again without one. */
export function watchFlush(fn?: (file: string) => void) {
  watching = fn;
}

/** Flushes a file, or a folder's list of names, to the disk. */
export async function flush(file: string, flags = 'r') {
  watching?.(file);
  const h = await fsp.open(file, flags);
  try {
    await h.sync();
  } finally {
    await h.close();
  }
}

/** Whether two files hold the same bytes. */
export async function sameBytes(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)]);
  if (x.size !== y.size) return false;
  const [ha, hb] = await Promise.all([fsp.open(a), fsp.open(b)]);
  try {
    const size = 1024 * 1024;
    const [ba, bb] = [Buffer.alloc(size), Buffer.alloc(size)];
    for (let at = 0; at < x.size; at += size) {
      const [ra, rb] = await Promise.all([ha.read(ba, 0, size, at), hb.read(bb, 0, size, at)]);
      if (ra.bytesRead !== rb.bytesRead || !ba.subarray(0, ra.bytesRead).equals(bb.subarray(0, rb.bytesRead)))
        return false;
    }
    return true;
  } finally {
    await Promise.all([ha.close(), hb.close()]);
  }
}

/** The SHA-256 of a file, in hex, read a piece at a time: a video can be gigabytes. */
export async function sumOf(file: string, signal?: AbortSignal): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const piece of fs.createReadStream(file, { signal })) hash.update(piece);
  return hash.digest('hex');
}

type Step = 'copy' | 'fsync' | 'rename';
let failing: Step | undefined;
/** For tests: the next putFile stops with an error just after `step`, as if the app had stopped there. */
export function failNextPut(step?: Step) {
  failing = step;
}
const after = (step: Step) => {
  if (failing !== step) return;
  failing = undefined;
  throw new Error(`stopped after the ${step}`);
};
let failAt: { n: number; code: string } | undefined;
/** For tests: the nth copy from now throws an error with that `code`, as a full disk would. Without one, none does. */
export function failPut(n?: number, code?: string) {
  failAt = n && code ? { n, code } : undefined;
}
const copying = () => {
  if (!failAt || --failAt.n > 0) return;
  const { code } = failAt;
  failAt = undefined;
  throw Object.assign(new Error(`${code}: the copy failed`), { code });
};

/**
 * Makes a folder and any above it that are missing. Each new one is flushed in the folder that names it, so a file
 * put in it later can't be lost with it.
 */
async function makeDir(dir: string) {
  const first = await fsp.mkdir(dir, { recursive: true });
  if (!first) return;
  const made: string[] = [];
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    made.unshift(at);
    if (at === path.resolve(first) || path.dirname(at) === at) break;
  }
  for (const d of made) await flush(path.dirname(d));
}

let count = 0;
/** Puts a copy of `from` at `as` (such as files/12.jpg), whole or not at all. A clone where the disk allows. */
export async function putFile(dir: string, from: string, as: string): Promise<void> {
  const to = inside(dir, as);
  const incoming = path.join(dir, INCOMING);
  await makeDir(incoming);
  await makeDir(path.dirname(to));
  const making = path.join(incoming, `${process.pid}-${Date.now()}-${++count}${path.extname(to)}`);
  try {
    copying();
    await fsp.copyFile(from, making, fs.constants.COPYFILE_FICLONE);
    after('copy');
    const [a, b] = await Promise.all([fsp.stat(from), fsp.stat(making)]);
    if (a.size !== b.size) throw new Error(`${path.basename(from)} changed while it was being copied`);
    // Read only: a copy keeps its source's mode, and a file she may only read is copied as one that can't be written.
    await flush(making);
    after('fsync');
    await fsp.rename(making, to);
    after('rename');
    await flush(path.dirname(to));
  } finally {
    await fsp.rm(making, { force: true });
  }
}

/**
 * A name for a new small picture of photo `id` that no file has. One let go of earlier may still be there,
 * unreferenced, and is never written over.
 */
export function newSmall(dir: string, id: number): string {
  let small: string;
  do small = `${SMALL}/${id}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  while (fs.existsSync(inside(dir, small)));
  return small;
}

/** Sends one of the store's files to the Trash. One that isn't there is already gone. */
export async function trashFile(dir: string, rel: string, trash: Trash): Promise<void> {
  const file = inside(dir, rel);
  if (fs.existsSync(file)) await trash(file);
}

/** Removes what was left half written. Nothing names a file in .incoming/, so nothing is lost. */
export function clearIncoming(dir: string): void {
  const incoming = path.join(dir, INCOMING);
  fs.rmSync(incoming, { recursive: true, force: true });
  fs.mkdirSync(incoming, { recursive: true });
}
