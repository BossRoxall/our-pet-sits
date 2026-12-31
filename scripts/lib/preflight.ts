// Deciding, before anything is built, whether a release can go out: a new version, the finish of one that stopped
// part way, or a plain reason to stop.
import { newer } from '../../src/shared/updates.ts';
import { ARCHES, BUCKET, dmgName, KIND, zipName } from './release.ts';
import { bumpOf, type Commit, ignored, nextVersion, notes } from './versions.ts';

/** What preflight found. */
export interface Facts {
  /** The ref the run started from, such as refs/heads/main. */
  ref: string;
  /** The commit it releases. */
  sha: string;
  /** Main's tip as it is now. */
  tip: string;
  /** CI's `check` on `sha`. */
  ci: 'success' | 'other' | 'none';
  /** The version tags, newest first, each with whether it is behind `sha`. */
  tags: { version: string; sha: string; ancestor: boolean }[];
  /** The commits from tag `v` (or from the start, for null) to `sha`, oldest first. */
  commits: (v: string | null) => Commit[];
  /** Each tag's GitHub Release, by version. Undefined when there is none. */
  releases: Record<string, { draft: boolean; prerelease: boolean; assets: string[] } | undefined>;
  /** Each kind of Mac's `currentRelease`, or null when it has no list yet. */
  feed: { arm64: string | null; x64: string | null };
  /** The secrets that aren't set. */
  missing: string[];
  /** Whether the Cloudflare token can see the storage. */
  cloudflare: boolean;
}

export type Plan =
  | { stop: string }
  | {
      mode: 'new' | 'resume';
      version: string;
      sha: string;
      build: boolean;
      notes: string;
      ignored: Commit[];
      /** For a finish, how many commits merged since its tag would make a release. They go out in the next run. */
      waiting: number;
    };

/** The files a version's Release holds. */
export const ASSETS = (version: string) => [
  ...ARCHES.flatMap((arch) => [zipName(version, arch), dmgName(version, arch)]),
  'SHA256SUMS',
];

const short = (sha: string) => sha.slice(0, 7);
const atOrPast = (v: string | null, version: string) => !!v && (v === version || newer(v, version));

export function decide(f: Facts): Plan {
  if (f.ref !== 'refs/heads/main') return { stop: `Releases are made from main, and this is ${f.ref}.` };
  if (f.sha !== f.tip)
    return { stop: `${short(f.sha)} isn’t the tip of main any more: ${short(f.tip)} is. Start the release again.` };
  if (f.missing.length) return { stop: `These secrets aren’t set: ${f.missing.join(', ')}.` };
  if (!f.cloudflare) return { stop: `The Cloudflare token can’t see the ${BUCKET} storage.` };

  const [last, before] = f.tags;
  if (!last) return { stop: 'There is no version tag to start from.' };
  if (!last.ancestor)
    return { stop: `v${last.version} isn’t behind ${short(f.sha)}, so ${short(f.sha)} is older code.` };
  const since = f.commits(last.version);

  // A run that stopped part way left a tag whose Release isn't published. A draft is unfinished until a feed has
  // gone past it, since everything may have been sent with only the publishing left. A tag with no Release at all
  // is unfinished until a feed has it: tags from before this pipeline never had one.
  const feeds = ARCHES.map((arch) => f.feed[arch as keyof Facts['feed']]);
  const release = f.releases[last.version];
  const unfinished = release
    ? release.draft && !feeds.some((v) => !!v && newer(v, last.version))
    : !feeds.some((v) => atOrPast(v, last.version));
  // It is finished from its own tag, whatever has been merged since: those commits go out in the run after.
  if (unfinished) {
    const after = new Set(since.map((c) => c.sha));
    const commits = f.commits(before?.version ?? null).filter((c) => !after.has(c.sha));
    const done = ASSETS(last.version).every((name) => release?.assets.includes(name));
    return {
      mode: 'resume',
      version: last.version,
      sha: last.sha,
      build: !done,
      notes: notes(commits),
      ignored: ignored(commits),
      waiting: since.filter((c) => bumpOf(c)).length,
    };
  }

  const version = nextVersion(last.version, since);
  if (!version) return { stop: `Nothing since v${last.version} makes a release.` };
  if (f.ci !== 'success') return { stop: `CI hasn’t passed on ${short(f.sha)}, so ${version} can’t go out yet.` };
  for (const [i, arch] of ARCHES.entries()) {
    const now = feeds[i];
    if (now && !newer(version, now))
      return { stop: `${now} is already out for ${KIND[arch]}, and ${version} isn’t newer.` };
  }
  return { mode: 'new', version, sha: f.sha, build: true, notes: notes(since), ignored: ignored(since), waiting: 0 };
}
