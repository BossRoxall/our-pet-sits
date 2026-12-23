// Changing files without risk: one change at a time, whole files only, and a copy of what was there.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const exists = (p: string) =>
  fsp.access(p).then(
    () => true,
    () => false,
  );

let last: Promise<unknown> = Promise.resolve();
/** One change at a time, so two quick presses can't cross. */
export const oneAtATime =
  <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
  (...args: A): Promise<R> => {
    const run = last.then(() => fn(...args));
    last = run.catch(() => {});
    return run;
  };

let writes = 0;
export async function writeSafely(file: string, data: string | Uint8Array) {
  // The count keeps two writes of one file in the same instant apart.
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${Date.now()}-${++writes}.tmp`);
  try {
    const h = await fsp.open(tmp, 'wx');
    try {
      await h.writeFile(data);
      await h.sync();
    } finally {
      await h.close();
    }
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }); // only ever the temporary file made just above
    throw e;
  }
}

export const two = (n: number) => String(n).padStart(2, '0');
export async function backup(root: string, files: [string, Uint8Array][]) {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
  let dir = path.join(root, 'Backups', stamp);
  for (let n = 2; await exists(dir); n++) dir = path.join(root, 'Backups', `${stamp} (${n})`);
  await fsp.mkdir(dir, { recursive: true });
  for (const [name, data] of files) await fsp.writeFile(path.join(dir, name), data, { flag: 'wx' });
  return dir;
}

export const read = (p: string): Promise<Buffer | null> =>
  fsp.readFile(p).catch((e) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
