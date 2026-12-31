// Working out the next version and the release notes from Conventional Commit titles.

/** The commit types a title may use. */
export const TYPES: readonly string[] = [
  'build',
  'change',
  'chore',
  'ci',
  'deprecate',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'remove',
  'revert',
  'security',
  'style',
  'test',
];

export interface Commit {
  sha: string;
  subject: string;
  body: string;
  /** The pull request it came in with, when known. */
  pr?: number;
}

export interface Title {
  type: string;
  scope: string;
  breaking: boolean;
  description: string;
}

/** Reads `type(scope): description` or `type(scope)!: description`. Anything else is null. */
export function parseTitle(subject: string): Title | null {
  const m = /^([a-z]+)\(([^()\s]+)\)(!)?: (\S.*)$/.exec(subject);
  if (!m || !TYPES.includes(m[1])) return null;
  return { type: m[1], scope: m[2], breaking: m[3] === '!', description: m[4] };
}

export type Bump = 'major' | 'minor' | 'patch';

const BUMPS: Record<string, Bump | undefined> = {
  feat: 'minor',
  change: 'minor',
  remove: 'minor',
  fix: 'patch',
  perf: 'patch',
  security: 'patch',
  deprecate: 'patch',
  chore: 'patch',
  style: 'patch',
};

/** A release commit only records the version, so it makes nothing. */
const isRelease = (t: Title) => t.type === 'chore' && t.scope === 'release';

const breaks = (c: Commit, t: Title) => t.breaking || /^BREAKING[ -]CHANGE: /m.test(c.body);

/** How big a release this commit asks for, or null when it asks for none. */
export function bumpOf(c: Commit): Bump | null {
  const t = parseTitle(c.subject);
  if (!t || isRelease(t)) return null;
  if (breaks(c, t)) return 'major';
  return BUMPS[t.type] ?? null;
}

const RANK: Record<Bump, number> = { patch: 1, minor: 2, major: 3 };

/** The version after `last` (a plain X.Y.Z), or null when nothing here makes a release. */
export function nextVersion(last: string, commits: Commit[]): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(last);
  if (!m) return null;
  let biggest: Bump | null = null;
  for (const c of commits) {
    const b = bumpOf(c);
    if (b && (!biggest || RANK[b] > RANK[biggest])) biggest = b;
  }
  if (!biggest) return null;
  const [major, minor, patch] = m.slice(1).map(Number);
  if (biggest === 'major') return `${major + 1}.0.0`;
  if (biggest === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The commits whose titles aren't conventional, merges included. */
export function ignored(commits: Commit[]): Commit[] {
  return commits.filter((c) => !parseTitle(c.subject));
}

const SECTIONS: [string, string][] = [
  ['breaking', 'Breaking changes'],
  ['feat', 'Features'],
  ['change', 'Changes'],
  ['fix', 'Fixes'],
  ['perf', 'Performance'],
  ['security', 'Security'],
  ['remove', 'Removed'],
  ['deprecate', 'Deprecated'],
  ['chore', 'Chores'],
  ['style', 'Style'],
];

/** The release notes: one section per kind of change, oldest commit first. */
export function notes(commits: Commit[]): string {
  const lines = new Map<string, string[]>();
  for (const c of commits) {
    const t = parseTitle(c.subject);
    if (!t || isRelease(t)) continue;
    const key = breaks(c, t) ? 'breaking' : t.type;
    if (!SECTIONS.some(([k]) => k === key)) continue;
    const line = `- ${t.scope}: ${t.description}${c.pr ? ` (#${c.pr})` : ''}`;
    lines.set(key, [...(lines.get(key) ?? []), line]);
  }
  return SECTIONS.filter(([k]) => lines.has(k))
    .map(([k, heading]) => `## ${heading}\n\n${lines.get(k)?.join('\n')}\n`)
    .join('\n');
}
