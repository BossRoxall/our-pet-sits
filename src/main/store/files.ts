// The store's picture files. Each is written under .incoming/, flushed to the disk, renamed into place and its
// folder flushed, all before the row that names it is committed. On macOS Node's fsync is F_FULLFSYNC, so that is
// the full flush. A file is removed only after the commit that stops naming it, and then to the Trash.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Trash } from '../data/backend.ts';
import { INCOMING } from './paths.ts';

/** A path inside the store, refusing anything that would leave it. */
export function inside(dir: string, rel: string): string {
  const to = path.resolve(dir, rel);
  const from = path.relative(path.resolve(dir), to);
  if (!from || from.startsWith('..') || path.isAbsolute(from) || from.split(path.sep)[0] === INCOMING)
    throw new Error(`Not a file of the store: ${rel}`);
  return to;
}

/** Flushes a file, or a folder's list of names, to the disk. */
export async function flush(file: string, flags = 'r') {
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

let count = 0;
/** Puts a copy of `from` at `as` (such as files/12.jpg), whole or not at all. A clone where the disk allows. */
export async function putFile(dir: string, from: string, as: string): Promise<void> {
  const to = inside(dir, as);
  const incoming = path.join(dir, INCOMING);
  await fsp.mkdir(incoming, { recursive: true });
  await fsp.mkdir(path.dirname(to), { recursive: true });
  const making = path.join(incoming, `${process.pid}-${Date.now()}-${++count}${path.extname(to)}`);
  try {
    await fsp.copyFile(from, making, fs.constants.COPYFILE_FICLONE);
    after('copy');
    const [a, b] = await Promise.all([fsp.stat(from), fsp.stat(making)]);
    if (a.size !== b.size) throw new Error(`${path.basename(from)} changed while it was being copied`);
    await flush(making, 'r+');
    after('fsync');
    await fsp.rename(making, to);
    after('rename');
    await flush(path.dirname(to));
  } finally {
    await fsp.rm(making, { force: true });
  }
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
