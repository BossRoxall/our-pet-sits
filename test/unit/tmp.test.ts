// The way tests remove their temporary folders. Each test here makes a folder of its own to act as the root that
// removals must stay inside, and another beside it to stand for "outside". Nothing here is ever given the
// computer's real temporary folder, or any folder these tests did not make.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { checkAtEnd, removeAtEnd, removeTemp, stopAtEnd, tempDir } from '../tmp.ts';

/** A root, with a folder of its own inside, and a folder outside it that must never be touched. */
function places(t: TestContext) {
  const root = tempDir(t, 'pets-guard-root-');
  const outside = tempDir(t, 'pets-guard-outside-');
  const child = path.join(outside, 'child');
  fs.mkdirSync(child);
  fs.writeFileSync(path.join(child, 'keep.txt'), 'still here');
  const kept = () => fs.readFileSync(path.join(child, 'keep.txt'), 'utf8') === 'still here';
  return { root, outside, child, kept };
}

test('the root itself is never removed', (t) => {
  const { root } = places(t);
  assert.throws(() => removeTemp(root, root), /refusing/);
  assert.ok(fs.existsSync(root));
});

test('a folder outside the root is refused and kept', (t) => {
  const { root, outside, kept } = places(t);
  assert.throws(() => removeTemp(outside, root), /refusing/);
  assert.ok(kept());
});

test('a folder inside the root is removed, and the root stays', (t) => {
  const { root } = places(t);
  const inner = path.join(root, 'inner');
  fs.mkdirSync(path.join(inner, 'deeper'), { recursive: true });
  removeTemp(inner, root);
  assert.ok(!fs.existsSync(inner));
  assert.ok(fs.existsSync(root));
});

test('a link inside the root to a folder outside it is refused, and that folder is kept', (t) => {
  const { root, outside, kept } = places(t);
  const link = path.join(root, 'to-outside');
  fs.symlinkSync(outside, link, 'dir');
  assert.throws(() => removeTemp(link, root), /refusing/);
  assert.ok(kept());
});

test('a folder reached through a link out of the root is refused, and kept', (t) => {
  const { root, outside, child, kept } = places(t);
  const link = path.join(root, 'to-outside');
  fs.symlinkSync(outside, link, 'dir');
  assert.throws(() => removeTemp(path.join(link, 'child'), root), /refusing/);
  assert.ok(fs.existsSync(child));
  assert.ok(kept());
});

test('a folder is found by where it really is, so /private/var is the same as /var', (t) => {
  const { root } = places(t);
  const inner = path.join(root, 'inner');
  fs.mkdirSync(inner);
  const real = fs.realpathSync(inner);
  if (real === inner) return t.skip('this computer spells its temporary folder one way only');
  removeTemp(real, root);
  assert.ok(!fs.existsSync(inner));
});

test('a folder that is already gone is not a problem', (t) => {
  const { root } = places(t);
  const inner = path.join(root, 'inner');
  removeTemp(inner, root);
  fs.mkdirSync(inner);
  removeTemp(inner, root);
  removeTemp(inner, root);
});

test('a test’s folders are removed after what must stop first, even if a step fails, and the first failure is thrown', async (real) => {
  const log: string[] = [];
  const hooks: Array<() => unknown> = [];
  const t = { after: (fn: () => unknown) => void hooks.push(fn) };
  const dir = tempDir(t, 'pets-order-');
  removeAtEnd(real, dir); // in case an assertion fails before the stand-in's hook runs
  stopAtEnd(t, () => {
    log.push(`stop, folder still there: ${fs.existsSync(dir)}`);
    throw new Error('did not stop');
  });
  checkAtEnd(t, () => {
    log.push(`check, folder still there: ${fs.existsSync(dir)}`);
    throw new Error('did not check');
  });
  assert.equal(hooks.length, 1, 'one hook for the whole test');
  await assert.rejects(async () => hooks[0](), /did not stop/);
  assert.deepEqual(log, ['stop, folder still there: true', 'check, folder still there: false']);
  assert.ok(!fs.existsSync(dir));
});
