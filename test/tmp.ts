// Temporary folders that are removed when the test that made them finishes, passed or failed.
//
// Each test gets one `t.after` hook, made the first time anything here is used with it. It runs in three steps:
// whatever must stop first (a running app, a helper), then the folders, then the checks. A step that throws does not
// stop the others: the first error is thrown once everything has run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

type Context = Pick<TestContext, 'after'>;
interface Steps {
  stop: Array<() => unknown>;
  remove: string[];
  check: Array<() => unknown>;
}
const steps = new WeakMap<Context, Steps>();

function stepsOf(t: Context) {
  let mine = steps.get(t);
  if (!mine) {
    const own: Steps = { stop: [], remove: [], check: [] };
    mine = own;
    steps.set(t, own);
    t.after(async () => {
      const errors: unknown[] = [];
      const attempt = async (fn: () => unknown) => {
        try {
          await fn();
        } catch (e) {
          errors.push(e);
        }
      };
      for (const fn of own.stop) await attempt(fn);
      for (const dir of own.remove) await attempt(() => removeTemp(dir));
      for (const fn of own.check) await attempt(fn);
      if (errors.length) throw errors[0];
    });
  }
  return mine;
}

/** Runs when the test finishes, before its temporary folders are removed. For stopping what writes to them. */
export function stopAtEnd(t: Context, fn: () => unknown) {
  stepsOf(t).stop.push(fn);
}

/** Runs when the test finishes, after its temporary folders are removed, so a failing check cannot keep them. */
export function checkAtEnd(t: Context, fn: () => unknown) {
  stepsOf(t).check.push(fn);
}

/** Removes `dir` when the test finishes, after everything given to `stopAtEnd`. */
export function removeAtEnd(t: Context, dir: string) {
  stepsOf(t).remove.push(dir);
}

/** A new folder in the temporary folder, named `prefix` and some letters. */
export function makeTemp(prefix: string) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A new temporary folder that is removed when the test finishes. */
export function tempDir(t: Context, prefix: string) {
  const dir = makeTemp(prefix);
  removeAtEnd(t, dir);
  return dir;
}

/**
 * Removes a temporary folder, going by where it really is: a link, or `/private/var` for `/var`, makes no
 * difference. Refuses anything that is not strictly inside the computer's temporary folder. A folder that is
 * already gone is not an error. `root` is only ever given by a test of this guard, with a folder that test made.
 */
export function removeTemp(dir: string, root = os.tmpdir()) {
  const tmp = fs.realpathSync(root);
  let target: string;
  try {
    target = fs.realpathSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  const inside = path.relative(tmp, target);
  if (!inside || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside))
    throw new Error(`refusing to remove ${dir}: it is not inside ${tmp}`);
  fs.rmSync(target, { recursive: true, force: true });
}
