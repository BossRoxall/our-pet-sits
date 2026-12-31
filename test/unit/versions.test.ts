// Working out the next version and the release notes from commit titles.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ignored, nextVersion, notes, parseTitle } from '../../scripts/lib/versions.ts';

test('a title is type, scope and description, with ! for a breaking one', () => {
  assert.deepEqual(parseTitle('feat(photos): ask about uploads once'), {
    type: 'feat',
    scope: 'photos',
    breaking: false,
    description: 'ask about uploads once',
  });
  assert.equal(parseTitle('fix(store)!: drop folder mode')?.breaking, true);
  assert.equal(parseTitle('fix(store): say "it: works"')?.description, 'say "it: works"');
  for (const bad of [
    'feat: no scope',
    'Feat(x): capital',
    'wip(x): unknown type',
    'Revert "feat(x): y"',
    'Merge pull request #3 from a/b',
    "Merge branch 'main' into x",
    'feat(x):no space',
    '',
  ])
    assert.equal(parseTitle(bad), null, bad);
});

test('the size of a release is the largest bump since the last tag', () => {
  const c = (subject: string, body = '') => ({ sha: subject, subject, body });
  assert.equal(nextVersion('0.10.0', [c('docs(a): b'), c('feat(a): b'), c('fix(a): b')]), '0.11.0');
  assert.equal(nextVersion('0.10.0', [c('chore(deps): b'), c('style(a): b')]), '0.10.1');
  assert.equal(nextVersion('0.10.0', [c('change(a): b')]), '0.11.0');
  assert.equal(nextVersion('0.10.0', [c('remove(a): b')]), '0.11.0');
  assert.equal(nextVersion('0.10.0', [c('deprecate(a): b')]), '0.10.1');
  assert.equal(nextVersion('0.10.0', [c('refactor(a)!: b')]), '1.0.0');
  assert.equal(nextVersion('1.2.3', [c('fix(a): b', '- x\n\nBREAKING CHANGE: y')]), '2.0.0');
  assert.equal(
    nextVersion('0.10.0', [
      c('docs(a): b'),
      c('test(a): b'),
      c('ci(deps): b'),
      c('build(a): b'),
      c('refactor(a): b'),
      c('revert(a): b'),
    ]),
    null,
  );
  assert.equal(nextVersion('0.10.0', [c('chore(release): 0.11.0')]), null);
  assert.equal(nextVersion('0.10.0', [c('Revert "feat(x): y"')]), null);
});

test('the notes group the releasing commits, oldest first, with their pull requests', () => {
  const c = (subject: string, pr?: number) => ({ sha: subject, subject, body: '', ...(pr && { pr }) });
  assert.equal(
    notes([
      c('fix(a): one', 3),
      c('feat(b): two'),
      c('docs(c): no'),
      c('fix(d)!: three', 4),
      c('chore(release): 0.11.0'),
      c('style(e): four', 5),
    ]),
    '## Breaking changes\n\n- d: three (#4)\n\n## Features\n\n- b: two\n\n## Fixes\n\n- a: one (#3)\n\n## Style\n\n- e: four (#5)\n',
  );
});

test('commits that are not conventional are listed, merges included', () => {
  const c = (subject: string) => ({ sha: subject, subject, body: '' });
  assert.deepEqual(
    ignored([c('feat(a): b'), c('oops'), c('Revert "x"')]).map((x) => x.subject),
    ['oops', 'Revert "x"'],
  );
});
