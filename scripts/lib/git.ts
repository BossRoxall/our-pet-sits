// Reading commits and version tags from git.
import { spawnSync } from 'node:child_process';
import { newer } from '../../src/shared/updates.ts';
import type { Commit } from './versions.ts';

function run(args: string[], cwd?: string) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return r;
}

function git(args: string[], cwd?: string): string {
  const r = run(args, cwd);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Every vX.Y.Z tag (plain versions only), newest version first, with the commit each points at. */
export function versionTags(cwd?: string): { version: string; sha: string }[] {
  const tags = git(['tag', '--list', 'v*'], cwd)
    .split('\n')
    .map((name) => /^v(\d+\.\d+\.\d+)$/.exec(name.trim())?.[1])
    .filter((v): v is string => !!v);
  return tags
    .map((version) => ({ version, sha: git(['rev-list', '-n', '1', `v${version}`], cwd).trim() }))
    .sort((a, b) => (newer(a.version, b.version) ? -1 : newer(b.version, a.version) ? 1 : 0));
}

/** Whether `a` is `b` or one of its ancestors. */
export function isAncestor(a: string, b: string, cwd?: string): boolean {
  const r = run(['merge-base', '--is-ancestor', a, b], cwd);
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  throw new Error(`git merge-base failed: ${r.stderr.trim()}`);
}

/** The commits in `from..to` (all of `to` when `from` is null), merges left out, oldest first. */
export function commitsBetween(from: string | null, to: string, cwd?: string): Commit[] {
  const range = from ? `${from}..${to}` : to;
  // Each commit that came in with a "Merge pull request #N" merge on the main line gets that number.
  const pr = new Map<string, number>();
  for (const line of git(['log', '--merges', '--first-parent', '--format=%H%x1f%s', range], cwd).split('\n')) {
    const [merge, subject] = line.split('\x1f');
    const n = /^Merge pull request #(\d+) /.exec(subject ?? '')?.[1];
    if (!n) continue;
    for (const sha of git(['rev-list', `${merge}^1..${merge}^2`], cwd)
      .split('\n')
      .filter(Boolean)) {
      pr.set(sha, Number(n));
    }
  }
  const out = git(['log', '--reverse', '--topo-order', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', range], cwd);
  return out
    .split('\x1e')
    .map((rec) => rec.replace(/^\n/, ''))
    .filter((rec) => rec.trim())
    .map((rec) => {
      const [sha, subject, body] = rec.split('\x1f');
      const commit: Commit = { sha, subject, body: (body ?? '').trim() };
      const n = pr.get(sha);
      if (n !== undefined) commit.pr = n;
      return commit;
    });
}
