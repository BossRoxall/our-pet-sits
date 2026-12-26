// Runs one test against each way the data can be kept. Only the folder so far; the store joins it later.
import { type TestContext, test } from 'node:test';
import type { Backend } from '../../src/main/data/backend.ts';
import { FolderBackend } from '../../src/main/data/folder.ts';
import { makeFamily } from './family.ts';

export type Family = ReturnType<typeof makeFamily>;

/** `opts.family` shapes the folder before the test (and, for the store, before it is imported). */
export function both(
  name: string,
  fn: (t: TestContext, b: Backend, f: Family) => Promise<void>,
  opts: { family?: (f: Family) => void | Promise<void> } = {},
): void {
  test(`${name} (folder)`, async (t) => {
    const f = makeFamily(t);
    await opts.family?.(f);
    await fn(t, new FolderBackend(f.library), f);
  });
}
