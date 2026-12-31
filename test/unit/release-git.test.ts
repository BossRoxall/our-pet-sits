import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { commitsBetween, isAncestor, versionTags } from '../../scripts/lib/git.ts';
import { tempDir } from '../tmp.ts';

// A throwaway repo that never touches the real git identity or signing.
function repo(t: Parameters<typeof tempDir>[0]) {
  const dir = tempDir(t, 'release-git-');
  const git = (...args: string[]) => {
    const r = spawnSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-b', 'main');
  const commit = (subject: string, ...body: string[]) =>
    git('commit', '--allow-empty', '-m', subject, ...body.flatMap((b) => ['-m', b]));
  return { dir, git, commit };
}

test('the commits since a tag, with the pull request that brought each in', (t) => {
  const { dir, git, commit } = repo(t);
  commit('chore(x): a');
  git('tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
  commit('fix(x): straight', 'some detail');
  git('switch', '-c', 'y');
  commit('feat(y): one');
  commit('fix(y): two');
  git('switch', 'main');
  git('merge', '--no-ff', 'y', '-m', 'Merge pull request #7 from me/y');
  const got = commitsBetween('v0.1.0', 'main', dir).map((c) => [c.subject, c.pr]);
  assert.deepEqual(got, [
    ['fix(x): straight', undefined],
    ['feat(y): one', 7],
    ['fix(y): two', 7],
  ]);
  const first = commitsBetween('v0.1.0', 'main', dir)[0];
  assert.equal(first.body, 'some detail');
  assert.equal(first.sha, git('rev-parse', 'main^1'));
  assert.equal(commitsBetween(null, 'main', dir).length, 4);
});

test('version tags are plain versions, newest first, and only those', (t) => {
  const { dir, git, commit } = repo(t);
  commit('chore(x): a');
  const tagged = git('rev-parse', 'HEAD');
  for (const tag of ['v0.1.0', 'v0.2.0', 'v0.10.0', 'v1.0.0-rc.1', 'other']) git('tag', '-a', tag, '-m', tag);
  git('switch', '-c', 'side');
  commit('chore(x): side');
  const sideSha = git('rev-parse', 'HEAD');
  git('switch', 'main');
  commit('chore(x): b');
  const tags = versionTags(dir);
  assert.deepEqual(
    tags.map((x) => x.version),
    ['0.10.0', '0.2.0', '0.1.0'],
  );
  assert.ok(tags.every((x) => x.sha === tagged));
  assert.equal(isAncestor(tagged, 'main', dir), true);
  assert.equal(isAncestor(sideSha, 'main', dir), false);
});

// Runs the pull request check against the temp repo, from inside it.
function check(dir: string, base: string, head: string) {
  const script = path.resolve('scripts/commits.mjs');
  return spawnSync(process.execPath, [script, base, head], { cwd: dir, encoding: 'utf8' });
}

test('the commit check passes good titles and merges', (t) => {
  const { dir, git, commit } = repo(t);
  commit('chore(x): a');
  git('switch', '-c', 'y');
  commit('feat(y): one');
  git('switch', 'main');
  git('merge', '--no-ff', 'y', '-m', 'Merge pull request #7 from me/y');
  const r = check(dir, 'main~1', 'main');
  assert.equal(r.status, 0, r.stderr);
});

test('the commit check names each bad title and says what a good one is', (t) => {
  const { dir, git, commit } = repo(t);
  commit('chore(x): a');
  const base = git('rev-parse', 'HEAD');
  commit('feat(y): fine');
  commit('oops');
  const r = check(dir, base, 'main');
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`${git('rev-parse', '--short', 'HEAD')} oops`));
  assert.doesNotMatch(r.stderr, /fine/);
  assert.match(r.stderr, /A title is type\(scope\): description, with one of: build, change,/);
});
