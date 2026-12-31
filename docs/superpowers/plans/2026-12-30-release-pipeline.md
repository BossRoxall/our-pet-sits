# Release Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One manual "Release" run in GitHub Actions takes main from preflight to the update address, with the version and notes worked out from Conventional Commits, plus a "Rollback" run and a commit-title check on pull requests.

**Architecture:** The logic lives in small Node modules under `scripts/lib/` (pure, unit-tested) and thin command scripts under `scripts/release/` that the workflow jobs call, each with a `--dry-run` that sends nothing. The existing send logic of `scripts/release.mjs` moves into `scripts/release/deploy.mjs`, and `release.mjs` goes. Two workflows, `release.yml` and `rollback.yml`, and one new job in `ci.yml`.

**Tech Stack:** Node 24 with type stripping (`.ts` and `.mjs` as now), `node:test`, `gh` and `git` on the runners, Wrangler (already a devDependency), GitHub Actions on `macos-latest` and `ubuntu-latest`.

**Spec:** `docs/superpowers/specs/2026-12-30-release-pipeline-design.md`

## Global Constraints

- Nothing in either workflow pushes to main or needs the main ruleset changed. A release is the annotated tag `vX.Y.Z` plus its GitHub Release.
- `package.json` and `package-lock.json` say `0.0.0-dev` on main. Only the build job's own checkout gets the real version.
- Types, exactly: `build`, `change`, `chore`, `ci`, `deprecate`, `docs`, `feat`, `fix`, `perf`, `refactor`, `remove`, `revert`, `security`, `style`, `test`. A title is `type(scope): description` or `type(scope)!: description`; the scope is required.
- Bumps: `!` or a body line starting `BREAKING CHANGE:` makes major (also before 1.0: Ross's decision); `feat`, `change`, `remove` minor; `fix`, `perf`, `security`, `deprecate`, `chore`, `style` patch; `build`, `ci`, `docs`, `refactor`, `revert`, `test` nothing. Merge commits, `chore(release)` commits and non-conventional titles are ignored.
- Notes sections, in order, empty ones left out: `Breaking changes`, `Features`, `Changes`, `Fixes`, `Performance`, `Security`, `Removed`, `Deprecated`, `Chores`, `Style`. Lines are `- scope: description (#N)`, the PR number only when known, oldest commit first. No bodies.
- Environment `release` holds `MAC_CERT_P12`, `MAC_CERT_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Repository variable `PETSITS_RELEASE_FEED`. No other workflow names the environment.
- Release and Rollback share the concurrency group `release`, with `cancel-in-progress: false`. Both refuse any ref but `refs/heads/main`.
- Upload order stays: every zip and disk image, each read back and its SHA-256 compared, then each arch's `releases.json`, then pruning. Arches `arm64` and `x64`, both every time.
- No new npm dependencies. Ruling against git-cliff, which the spec allowed a fallback from: it bumps a patch for any commit, so it can't say "nothing to release" for a run of `docs` and `test` commits, and the commit check needs the same title parser anyway. One module of our own serves both.
- Copy in scripts and summaries is in the plain voice of `scripts/release.mjs`.
- Never print or upload anything from `~/Documents/PetSits`, `~/PetSits-*` or the real Photos library. Never run `keys.test.ts` locally.

## Review Focus

1. Tags from before the pipeline (`v0.8.0` to `v0.10.0`) have no GitHub Release. Preflight must treat a tag whose version the feed already serves (or has gone past) as out, never as an unfinished release to resume. Test in Task 6.
2. After a Rollback, the feed's `currentRelease` is older than the newest tag, whose Release is a published pre-release. The next run must compute a version above that tag, not resume it. Test in Task 6.
3. Titles GitHub or people make by hand: `Revert "feat(x): y"`, `Merge branch 'main' into x`, a title with quotes or a colon in its description, `feat(scope)!: x`. Each is parsed or ignored as the constraints say, and ignored ones are listed. Test in Task 1.
4. A commit that reached main without a merge commit (a direct push by Ross, a squash) has no PR number, and its line has no `(#N)`. Test in Task 2.
5. The feeds disagree: `x64` is on `0.8.0` while `arm64` is on `0.10.0`, and one arch's list may be missing (404). Preflight compares against each; Rollback stops. Tests in Tasks 5 and 6.

---

### Task 1: Titles, bumps and notes

**Files:**
- Create: `scripts/lib/versions.ts`
- Test: `test/unit/versions.test.ts`

**Interfaces:**
- Produces:
  - `TYPES: readonly string[]` (the fifteen, in the order above)
  - `interface Commit { sha: string; subject: string; body: string; pr?: number }`
  - `interface Title { type: string; scope: string; breaking: boolean; description: string }`
  - `parseTitle(subject: string): Title | null`
  - `type Bump = 'major' | 'minor' | 'patch'`
  - `bumpOf(c: Commit): Bump | null`
  - `nextVersion(last: string, commits: Commit[]): string | null` (null when nothing makes a release)
  - `ignored(commits: Commit[]): Commit[]` (those `parseTitle` rejects, merge-style titles included)
  - `notes(commits: Commit[]): string`

- [ ] **Step 1: Write the failing tests**

```ts
test('a title is type, scope and description, with ! for a breaking one', () => {
  assert.deepEqual(parseTitle('feat(photos): ask about uploads once'),
    { type: 'feat', scope: 'photos', breaking: false, description: 'ask about uploads once' });
  assert.equal(parseTitle('fix(store)!: drop folder mode')?.breaking, true);
  assert.equal(parseTitle('fix(store): say "it: works"')?.description, 'say "it: works"');
  for (const bad of ['feat: no scope', 'Feat(x): capital', 'wip(x): unknown type', 'Revert "feat(x): y"',
    'Merge pull request #3 from a/b', "Merge branch 'main' into x", 'feat(x):no space', ''])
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
  assert.equal(nextVersion('0.10.0', [c('docs(a): b'), c('test(a): b'), c('ci(deps): b'), c('build(a): b'),
    c('refactor(a): b'), c('revert(a): b')]), null);
  assert.equal(nextVersion('0.10.0', [c('chore(release): 0.11.0')]), null);
  assert.equal(nextVersion('0.10.0', [c('Revert "feat(x): y"')]), null);
});
test('the notes group the releasing commits, oldest first, with their pull requests', () => {
  const c = (subject: string, pr?: number) => ({ sha: subject, subject, body: '', ...(pr && { pr }) });
  assert.equal(notes([c('fix(a): one', 3), c('feat(b): two'), c('docs(c): no'), c('fix(d)!: three', 4),
    c('chore(release): 0.11.0'), c('style(e): four', 5)]),
    '## Breaking changes\n\n- d: three (#4)\n\n## Features\n\n- b: two\n\n## Fixes\n\n- a: one (#3)\n\n## Style\n\n- e: four (#5)\n');
});
test('commits that are not conventional are listed, merges included', () => {
  const c = (subject: string) => ({ sha: subject, subject, body: '' });
  assert.deepEqual(ignored([c('feat(a): b'), c('oops'), c('Revert "x"')]).map((x) => x.subject), ['oops', 'Revert "x"']);
});
```

- [ ] **Step 2:** `node --test test/unit/versions.test.ts`. Expected: FAIL, the module doesn't exist.
- [ ] **Step 3:** Implement in `scripts/lib/versions.ts`. Breaking from the body is a line matching `/^BREAKING[ -]CHANGE: /m`. A `chore` with scope `release` makes nothing and isn't listed. `nextVersion` uses the plain `X.Y.Z` of `last` and resets lower parts. Section headings map: feat Features, change Changes, fix Fixes, perf Performance, security Security, remove Removed, deprecate Deprecated, chore Chores, style Style; a breaking commit goes only under Breaking changes. Headings and lists separated by blank lines, one trailing newline.
- [ ] **Step 4:** `node --test test/unit/versions.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(release): versions and notes from commit titles`.

### Task 2: Commits and tags from git

**Files:**
- Create: `scripts/lib/git.ts`
- Test: `test/unit/release-git.test.ts`

**Interfaces:**
- Consumes: `Commit` from Task 1; `newer` from `src/shared/updates.ts`.
- Produces:
  - `versionTags(cwd?: string): { version: string; sha: string }[]` (every `vX.Y.Z` tag, plain versions only, newest version first; `sha` is the commit it points at)
  - `isAncestor(a: string, b: string, cwd?: string): boolean`
  - `commitsBetween(from: string | null, to: string, cwd?: string): Commit[]` (non-merge commits in `from..to`, or all of `to`'s history when `from` is null, oldest first, each with `pr` when a merge on `to`'s first-parent line titled `Merge pull request #N from ...` brought it in)

- [ ] **Step 1: Write the failing tests**, on a repo made in a temp folder (`tempDir` from `test/tmp.ts`, `git init -b main`, commits with `--allow-empty`, `git -c user.name=t -c user.email=t@t`):

```ts
test('the commits since a tag, with the pull request that brought each in', (t) => {
  // main: a (tag v0.1.0) - direct "fix(x): straight" - merge of branch with "feat(y): one", "fix(y): two"
  //   titled "Merge pull request #7 from me/y"
  const got = commitsBetween('v0.1.0', 'main', dir).map((c) => [c.subject, c.pr]);
  assert.deepEqual(got, [['fix(x): straight', undefined], ['feat(y): one', 7], ['fix(y): two', 7]]);
});
test('version tags are plain versions, newest first, and only those', (t) => {
  // tags v0.1.0, v0.2.0, v0.10.0, v1.0.0-rc.1, other
  assert.deepEqual(versionTags(dir).map((x) => x.version), ['0.10.0', '0.2.0', '0.1.0']);
  assert.equal(isAncestor(tagSha('v0.1.0'), 'main', dir), true);
  assert.equal(isAncestor(sideBranchSha, 'main', dir), false);
});
```

- [ ] **Step 2:** `node --test test/unit/release-git.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `spawnSync('git', ...)`. Body and subject come from `git log --reverse --no-merges --format=%H%x1f%s%x1f%b%x1e`. PR numbers: for each merge in `git log --merges --first-parent --format=%H%x1f%s from..to` whose subject matches `/^Merge pull request #(\d+) /`, the commits of `git rev-list <merge>^1..<merge>^2` get that number. A tag's commit is `git rev-list -n 1 <tag>`.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(release): read commits and version tags`.

### Task 3: The commit check on pull requests

**Files:**
- Create: `scripts/commits.mjs`
- Modify: `.github/workflows/ci.yml`
- Test: `test/unit/release-git.test.ts` (add to it)

**Interfaces:**
- Consumes: `parseTitle`, `TYPES` (Task 1), `commitsBetween` (Task 2).
- Produces: `node scripts/commits.mjs <base> <head>`, exit 0 when every non-merge commit's title parses, else exit 1 after printing each bad title with its short SHA and the line `A title is type(scope): description, with one of: <TYPES joined by ", ">.`

- [ ] **Step 1: Write the failing test**: in the temp repo, `spawnSync(process.execPath, ['scripts/commits.mjs', base, head], { cwd: repoRoot, env: { ...process.env, GIT_DIR: path.join(dir, '.git') } })` (or a `--repo <dir>` option, the builder's choice) gives status 0 for a range of good titles and a merge, and status 1 with the bad title in stderr when one commit is `oops`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the script. It doesn't look at length, case or bodies (spec: house style stays in Ross's hook). Then in `ci.yml` add a job:

```yaml
  commits:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@<the same pinned version as the other jobs>
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@<same>
        with: { node-version-file: .nvmrc }
      - run: node scripts/commits.mjs ${{ github.event.pull_request.base.sha }} ${{ github.event.pull_request.head.sha }}
```

  Add `commits` to `check`'s `needs`, and let its loop accept `skipped` as well as `success`, with the echo line naming `commits` too. Its comment says why: `commits` is skipped on a push to main.
- [ ] **Step 4:** Run the test. Expected: PASS. Run `node scripts/commits.mjs origin/main~20 origin/main` in this repo. Expected: exit 0.
- [ ] **Step 5:** Commit: `ci(checks): check commit titles on pull requests`.

### Task 4: The privacy check works on a runner

**Files:**
- Modify: `scripts/lib/release.ts` (`strays`)
- Test: `test/unit/updates.test.ts` (add to it)

**Interfaces:**
- Produces: `strays(app: string, home?: string): string[]`. `home` defaults to `os.homedir()`. It no longer looks for the bare user name; it looks for the home folder's path.

- [ ] **Step 1: Write the failing test**: build an `.app` folder holding `Contents/Resources/app.asar` made with `createPackage` from `@electron/asar`, from a temp folder with `package.json` and `dist/main.js`. With `dist/main.js` holding `a pragma the runner owns` and `home = '/Users/runner'`, `strays(app, '/Users/runner')` is `[]`. With it holding `/Users/runner/work/x`, the result has one entry ending `names this computer or its user`.
- [ ] **Step 2:** Run it. Expected: FAIL on the first case.
- [ ] **Step 3:** Implement: `const me = [home]`.
- [ ] **Step 4:** `node --test test/unit/updates.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit: `fix(release): look for the home path, not the user`.

### Task 5: Deploy and Rollback scripts

**Files:**
- Create: `scripts/release/deploy.mjs`, `scripts/release/rollback.mjs`
- Modify: `scripts/lib/release.ts` (add `sums`, `checkSums`, `rollback`)
- Delete: `scripts/release.mjs`, and the `release` script in `package.json`
- Test: `test/site/updates.test.ts` (rewrite its release test, add a rollback test), `test/unit/updates.test.ts`

**Interfaces:**
- Consumes: `manifest`, `old`, `keysOf`, `zipName`, `dmgName`, `ARCHES`, `BUCKET` (existing); `run`, `signIn`, `step`, `stop` from `scripts/lib/cloudflare.mjs`.
- Produces:
  - `sums(dir: string, names: string[]): string` (`<sha256 hex>  <name>\n` per file, `shasum -a 256` format)
  - `checkSums(dir: string, text: string): string[]` (the names that are missing or don't match; empty when all match)
  - `rollback(feed: Feed): { list: Feed; from: string; to: string } | { stop: string }`. `to` is the highest entry lower than `currentRelease`; the list has `currentRelease: to` and keeps every entry. With no lower entry, `{ stop }`.
  - `node scripts/release/deploy.mjs --version <v> --dir <folder> [--dry-run] [--keep-old]`. Needs `PETSITS_RELEASE_FEED`. Checks `<dir>/SHA256SUMS`, reads each arch's live `releases.json` (404 is no list yet), makes each list with `manifest()`, sends in the existing order with read-back, prunes with `old()`. `--dry-run` prints what it would send and sends nothing.
  - `node scripts/release/rollback.mjs [--dry-run]`. Needs `PETSITS_RELEASE_FEED`. Reads both arches' lists; stops if either is missing, they disagree on `currentRelease`, or `rollback()` stops; checks the earlier zip on the feed matches its entry's `sha256`; puts both lists and reads them back. Prints, and appends to `$GITHUB_STEP_SUMMARY` when set: `Cloudflare serves <to> again. Macs already on <from> stay on it until the next release. A Mac that downloaded <from> but hasn't restarted will still install it.` Writes `from` and `to` to `$GITHUB_OUTPUT` when set.
- `signIn()` must not try a browser login when `CI` is set: it stops with `Cloudflare didn’t accept CLOUDFLARE_API_TOKEN.`

- [ ] **Step 1: Write the failing tests.**
  - Unit: `sums` then `checkSums` on the same folder is `[]`; after changing one file, `checkSums` gives that name; a name in the text with no file is given too. `rollback({ currentRelease: '0.11.0', releases: [e('0.11.0'), e('0.10.0')] })` gives `to: '0.10.0'`, `from: '0.11.0'`, `list.currentRelease === '0.10.0'`, both entries kept; `rollback` of that list gives `{ stop }`.
  - Site (rewrite of `a release sends the list of versions last...`, same fake Wrangler and local server): files for version `0.0.3` with a `SHA256SUMS` from `sums`, `deploy.mjs --version 0.0.3 --dir <dir>`; with `failOn: '.dmg'` it exits 1, says `Everyone still has the version before`, and no list exists; with lists at `0.0.2` (entries `0.0.2`, `0.0.1`) it exits 0, makes six puts with the two lists last, deletes four files all under `/0.0.1/`, and both lists say `0.0.3`; with one file changed after `SHA256SUMS` was written it exits 1 before any put.
  - Site, new: `rollback.mjs` with both lists at `0.0.3` over `0.0.2`, where `0.0.2`'s zip is in the store with a matching `sha256`, exits 0, puts only the two lists, and both say `currentRelease: '0.0.2'`; with `arm64` at `0.0.3` and `x64` at `0.0.2` it exits 1 with no put; when the earlier zip is missing it exits 1 with no put.
- [ ] **Step 2:** `node --test test/unit/updates.test.ts test/site/updates.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `deploy.mjs` takes over the send half of `release.mjs` as it is (its messages included), with the tag step removed. Delete `release.mjs` and the `release` npm script.
- [ ] **Step 4:** Run the tests again. Expected: PASS. Then `PETSITS_RELEASE_FEED=https://pet-sits-updates.boxall.workers.dev node scripts/release/rollback.mjs --dry-run` (sandbox off). Expected: it reads the live lists and stops, saying the arches disagree (`arm64` is on 0.10.0, `x64` on 0.8.0), and sends nothing.
- [ ] **Step 5:** Commit: `feat(release): deploy and rollback scripts`.

### Task 6: Preflight

**Files:**
- Create: `scripts/lib/preflight.ts`, `scripts/release/preflight.mjs`
- Test: `test/unit/preflight.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2; `newer` from `src/shared/updates.ts`.
- Produces:
  - `interface Facts { ref: string; sha: string; tip: string; ci: 'success' | 'other' | 'none'; tags: { version: string; sha: string; ancestor: boolean }[]; commits: (v: string | null) => Commit[]; releases: Record<string, { draft: boolean; prerelease: boolean; assets: string[] } | undefined>; feed: { arm64: string | null; x64: string | null }; missing: string[]; cloudflare: boolean }`. `tags` newest first; `commits(v)` gives the commits from tag `v` (or the start, for null) to `sha`; `releases` is keyed by version.
  - `type Plan = { stop: string } | { mode: 'new' | 'resume'; version: string; sha: string; build: boolean; notes: string; ignored: Commit[] }`
  - `decide(f: Facts): Plan`
  - `ASSETS(version: string): string[]` (the four file names plus `SHA256SUMS`)
  - `node scripts/release/preflight.mjs [--dry-run]`. Gathers `Facts` with `git`, `gh api` (`repos/{repo}/commits/{sha}/check-runs`, the run named `check`), `gh release view`, the feed and `wrangler whoami` plus `r2 bucket info pet-sits-updates`; prints the plan; with `$GITHUB_OUTPUT` set writes `mode`, `version`, `sha`, `build` and `notes` (multi-line, with a random delimiter); appends the plan, the notes and the ignored commits to `$GITHUB_STEP_SUMMARY`; exits 1 on `{ stop }`. `--dry-run` is for a run on Ross's Mac: it passes `ref` and `tip` as main and `sha`, and an empty `missing` with `cloudflare: true`, so rules 1 and 2 don't apply, and it never writes outputs.

`decide` rules, in this order (each `stop` message is plain and names the value that failed):

1. `ref` isn't `refs/heads/main`, or `sha !== tip`: stop.
2. `missing` isn't empty, or `cloudflare` is false: stop.
3. The newest tag isn't an ancestor of `sha`: stop.
4. Unfinished: the newest tag's Release is missing or a draft, and neither feed is at or past its version. Then, if `commits(newest)` has anything releasing, stop (`vX is unfinished. Finish it with another Release run before anything newer, or give it up as docs/releasing.md says.`), else `resume` that version at the tag's SHA, `build` false when the draft has every name in `ASSETS`, notes from `commits(the tag before it)` up to the tag's SHA.
5. Otherwise `nextVersion(newest, commits(newest))`; null stops (`Nothing since vX makes a release.`).
6. CI on `sha` isn't `success`: stop.
7. The version isn't newer than each feed's `currentRelease` that exists: stop.
8. `new`, `build: true`.

- [ ] **Step 1: Write the failing tests**, one per rule, from a `facts(part)` helper whose defaults are a clean `new` 0.11.0 over `v0.10.0`. Among them, from the Review Focus:
  - `v0.10.0` with no Release, feed `{ arm64: '0.10.0', x64: '0.8.0' }`, a `feat` since: `{ mode: 'new', version: '0.11.0' }`.
  - after a Rollback: tags `v0.11.0` (published, `prerelease: true`), feed both `0.10.0`, a `fix` since: `{ mode: 'new', version: '0.11.1' }`.
  - `v0.11.0` with a draft holding all five assets, feed `0.10.0`, nothing since: `{ mode: 'resume', version: '0.11.0', build: false }`; with a draft holding two: `build: true`; with no Release at all: `build: true`.
  - `v0.11.0` draft and a `feat` since: stop, matching `/unfinished/`.
  - only `docs` since `v0.10.0`: stop, matching `/Nothing since v0.10.0/`.
  - feed `arm64: '0.12.0'`: stop.
  - `ref: 'refs/heads/x'`; `tip` not `sha`; `ci: 'other'`; `missing: ['MAC_CERT_P12']`; the newest tag not an ancestor: each stops.
- [ ] **Step 2:** `node --test test/unit/preflight.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `decide`, then the command around it.
- [ ] **Step 4:** Run the test. Expected: PASS. Then, sandbox off, in this worktree after `git fetch --tags`: `PETSITS_RELEASE_FEED=https://pet-sits-updates.boxall.workers.dev node scripts/release/preflight.mjs --dry-run`. Expected: on this branch's commit, CI hasn't run, so it stops on rule 6 after printing `0.11.0` as the version it would make. Count the notes' lines rather than pasting them anywhere.
- [ ] **Step 5:** Commit: `feat(release): preflight`.

### Task 7: Build script

**Files:**
- Create: `scripts/release/build.mjs`

**Interfaces:**
- Consumes: `strays` (Task 4), `sums` (Task 5), `zipName`, `dmgName`, `ARCHES`.
- Produces: `node scripts/release/build.mjs --version <v> --out <folder> [--dry-run]`. Writes `<v>` into `package.json` and `package-lock.json` (`npm version <v> --no-git-tag-version --allow-same-version`), runs `scripts/package.mjs darwin-arm64 darwin-x64 --dmg --out <folder>` with the environment it was given, runs `strays` on both apps and stops if anything is found, then writes `<folder>/SHA256SUMS` for the four files. Without `--dry-run` it stops unless `MAC_SIGN_IDENTITY`, `APPLE_API_KEY` and `PETSITS_BUILD_FEED` are set. `--dry-run` unsets the signing and notarizing variables and the feed, so it makes an ad-hoc build that never updates.

- [ ] **Step 1:** Implement it.
- [ ] **Step 2:** Sandbox off: `node scripts/release/build.mjs --version 0.0.1 --out "$TMPDIR/rb" --dry-run`. Expected: both arches build, `Nothing.` from the stray check, and a `SHA256SUMS` with four lines that `shasum -a 256 -c` accepts in that folder. Then `git checkout package.json package-lock.json`.
- [ ] **Step 3:** Commit: `feat(release): build script for the pipeline`.

### Task 8: The workflows

**Files:**
- Create: `.github/workflows/release.yml`, `.github/workflows/rollback.yml`

**Interfaces:**
- Consumes: the scripts from Tasks 5 to 7 and their outputs.

`release.yml`: `name: Release`, `on: workflow_dispatch` with one input `rehearse` (boolean, default false; ruling below), `concurrency: { group: release, cancel-in-progress: false }`, `permissions: contents: read` at the top.

- `preflight` (ubuntu, `environment: release`, `permissions: { contents: read, checks: read }`, `fetch-depth: 0`): `node scripts/release/preflight.mjs` with `GH_TOKEN`, the feed variable and the Cloudflare secrets in its env, and `MISSING` worked out from which secrets are empty. Outputs `mode`, `version`, `sha`, `build`, `notes`.
- `build` (`macos-latest`, `environment: release`, `needs: preflight`, `if: needs.preflight.outputs.build == 'true'`): checkout `sha`; setup-node, `npm ci`, `node node_modules/electron/install.js`; import `MAC_CERT_P12` into a temporary keychain (`security create-keychain`, `set-keychain-settings`, `unlock-keychain`, `import ... -T /usr/bin/codesign`, `set-key-partition-list`, added to the search list) and find the identity with `security find-identity -v -p codesigning`; write `APPLE_API_KEY` to a file under `$RUNNER_TEMP` and pass its path as `APPLE_API_KEY`; run `build.mjs --version <v> --out out/release`; upload `out/release/*.zip`, `*.dmg` and `SHA256SUMS` as the artifact `release`. A last step with `if: always()` deletes the keychain and the key file.
- `github` (ubuntu, `needs: [preflight, build]`, `if: always() && needs.preflight.result == 'success' && needs.build.result != 'failure' && !inputs.rehearse`, `permissions: contents: write`): when the tag doesn't exist, `git tag -a v<v> -m <v> <sha>` and push it; when no Release exists, `gh release create v<v> --draft --verify-tag --title <v> --notes-file -` with the notes; when the artifact exists, upload its five files with `gh release upload --clobber`.
- `deploy` (ubuntu, `environment: release`, `needs: [preflight, github]`, `if: ... && !inputs.rehearse`, `permissions: contents: write`): `gh release download v<v> --dir out/release`, `deploy.mjs --version <v> --dir out/release`, then `gh release edit v<v> --draft=false --latest`.

`rollback.yml`: `name: Rollback`, `on: workflow_dispatch` with no inputs, the same concurrency group, `environment: release`, main only, ubuntu. A comment at the top and the step name say what it does in the spec's words. Steps: `rollback.mjs`; then `gh release edit v<from> --prerelease --title "Rolled back: <from>"` and its notes prefixed with `Rolled back on <date>: Cloudflare serves <to> again.`; then, if `gh release view v<to>` succeeds, `gh release edit v<to> --latest`.

Both refuse a ref other than main in their first step.

Ruling: the spec wants the first real run not to be the first time the workflow runs, and suggests a branch with deploy stopped. `workflow_dispatch` only works once the file is on main, so instead Release gets one input, `rehearse`, default false: preflight and a signed, notarized build run, and nothing is tagged, made or sent. This is the spec's only input, and it costs nothing if it is never used again.

- [ ] **Step 1:** Write both files, with every action pinned to the same full commit SHA the CI workflow uses for checkout and setup-node, and `actions/upload-artifact` and `download-artifact` pinned by SHA too (Renovate's `helpers:pinGitHubActionDigests` keeps them current).
- [ ] **Step 2:** If `actionlint` is on the machine, run it on both files. Expected: no findings. Otherwise read both files against this task once more; the rehearse run in Task 10 is the real check.
- [ ] **Step 3:** Commit: `ci(release): release and rollback workflows`.

### Task 9: Version placeholder and docs

**Files:**
- Modify: `package.json`, `package-lock.json` (`0.0.0-dev`), `CHANGELOG.md`, `docs/releasing.md`, `README.md`, `docs/dependencies.md`, `scripts/updates-setup.mjs` (its last message)

- [ ] **Step 1:** `npm version 0.0.0-dev --no-git-tag-version`. Add under the title of `CHANGELOG.md`: `From 0.11.0 on, what changed in each version is on the [Releases page](https://github.com/BossRoxall/our-pet-sits/releases).` (0.11.0 keeps its hand-written section below.)
- [ ] **Step 2:** Rewrite `docs/releasing.md`: how the app gets updates (kept); once, the secrets and the variable with how to make each (export the Developer ID certificate as `.p12` and base64 it; an App Store Connect API key with the Developer role; a Cloudflare API token that can edit R2 in the account; the feed from `.release.json`), and the `release` environment limited to main; for each version, Actions, Release, Run workflow, and what the summary shows; a rehearse run; when a run fails, what each state means and that running Release again finishes it; giving up an unfinished version by hand (delete the draft Release, the tag locally and on GitHub, and any files under `mac/<arch>/<version>/` in R2), and that its number can be used again; Rollback, in the spec's words; the first copy on a new Mac (kept); trying updates without releasing (kept). The README line and `docs/dependencies.md` say "the next release" for `npm run release`. `updates-setup.mjs` ends with `It is empty until the first release, from the Release workflow in GitHub Actions.`
- [ ] **Step 3:** `npm run lint && npm run build && npm run typecheck && npm test && npm run test:site`, sandbox off. Expected: all pass. Then the hidden e2e suite without `keys.test.ts` (as in earlier to-dos). Expected: all pass, since nothing there reads the version.
- [ ] **Step 4:** Commit: `chore(release): version comes from the tag`.

### Task 10: First rehearsal and the first release (with Ross)

Not done by a subagent. After the branch is merged:

- [ ] **Step 1:** Ross makes the environment, the secrets and the variable as `docs/releasing.md` says. Offer a mattpocock-skills:wizard script for it.
- [ ] **Step 2:** Ross runs Release with `rehearse` ticked. Expected: preflight plans `new 0.11.0`, the build is signed and notarized, and the run stops there with nothing tagged or sent. Read the summary together.
- [ ] **Step 3:** Ross runs Release. Expected: tag `v0.11.0`, a published Release with five files, and both feeds at `0.11.0` (check with `curl` of each `releases.json`).
- [ ] **Step 4:** Tick to-dos 60 and 62.
