# Release pipeline

Status: design, for review. To-dos 60 and 62.

## Why

A release today is `npm run release` on Ross's Mac: a hand-raised version in `package.json`, a hand-written section in `CHANGELOG.md`, a commit on main, then a script that runs the tests, signs and notarizes on that Mac, asks for `yes`, uploads to Cloudflare and tags. It works, but it ties every release to one Mac, its keychain and a person watching a terminal for half an hour, and the version and notes are written by hand when the commits already say what changed.

Ross wants the timing to stay a person's decision and everything after it to be the pipeline's: one manual start in GitHub Actions, then checks that the release can succeed, the build, Apple's notarization, a GitHub Release with notes, and the upload to Cloudflare. He knows this shape from work (a GitLab `release:trigger` with preflight, prepare, build, publish, then deploy and rollback jobs) and wants the same here.

The app's side doesn't change. It still finds a new version on its own and offers "Restart and update" or "Later", and the person using it chooses when.

## Goals

- One manual start, on main, runs the whole release with no other step by a person.
- Preflight stops a release that can't succeed, or shouldn't, before anything is built: older code, a version that isn't newer than what is out, commits CI didn't pass, missing secrets.
- The version comes from the Conventional Commits since the last version tag, and so do the release notes.
- A failure before the upload leaves nothing behind that a person has to clean up. A failure during the upload can be finished by running the workflow again.
- A Rollback workflow stops a bad version from reaching Macs that haven't updated yet.
- Every commit that reaches main through a pull request has a conventional title, checked in CI.
- 0.11.0 is the pipeline's first release.

## Non-goals

- Changing how the app updates itself, or its update address, or what the address serves.
- Windows, Linux or the Mac App Store.
- Releasing on every merge. The start stays manual.
- Rewriting the hand-written `CHANGELOG.md` sections up to 0.10.0.
- The friends' site (`npm run site:*`), which has its own deploys.

## Anti-goals

- A release that tags or announces a version that was never uploaded, or uploads one that has no tag.
- Two runs building the same version, or two releases at once.
- Anything in the pipeline that pushes to main or needs the main ruleset loosened.
- Secrets that any workflow other than Release and Rollback can read, or that a pull request can reach.
- A Rollback that claims to move Macs back to the older version. The app reads the list itself and only hands it to Electron's updater when `newer(version, app.getVersion())` (`src/main/updates.ts`), so a Mac never goes down a version. Electron's updater on its own would, so that check is what Rollback relies on, and its tests stay.

## What there is now

- `scripts/release.mjs`: preflight (clean tree, on main, `CHANGELOG.md` has the version, the feed answers, the version is newer than the feed's `currentRelease`, a signing identity), `npm run check`, `scripts/package.mjs` for both arches with `--dmg`, the `strays()` check for anything private in the app, then the R2 uploads in a safe order with each read back and its SHA-256 compared, pruning, and `git tag`.
- `scripts/package.mjs`: signs with `MAC_SIGN_IDENTITY` and notarizes with either a keychain profile or an App Store Connect key (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). Only a signed build gets `PETSITS_BUILD_FEED`. It reads the version from `package.json`.
- `scripts/lib/release.ts`: `BUCKET`, `ARCHES` (`arm64`, `x64`), file names and keys, `manifest()` (the new version plus the one before, which stays for a download already under way), `old()` for pruning, `strays()`.
- `scripts/lib/cloudflare.mjs`: runs Wrangler. `signIn()` falls back to a browser login, which a runner can't do; with `CLOUDFLARE_API_TOKEN` set, `whoami` succeeds and no login is tried.
- The feed is `https://pet-sits-updates.boxall.workers.dev`, kept in `.release.json`, which git ignores. Each arch has `mac/<arch>/releases.json` and `mac/<arch>/<version>/` with a zip and a disk image.
- `.github/workflows/ci.yml`: `checks`, three `e2e` shards and `package` on `macos-latest`, and `check`, the one status the main ruleset requires. The ruleset also forbids deleting main and force pushes. Admins may bypass it. Tags aren't covered by any rule.
- Tags `v0.8.0` to `v0.10.0` exist and are annotated. None has a GitHub Release.
- PR #23 is merged: `package.json` says `0.11.0` and `CHANGELOG.md` has a hand-written `## 0.11.0` section, but 0.11.0 hasn't been released and has no tag.
- The feed's `currentRelease` is `0.10.0` for `arm64` and `0.8.0` for `x64`: 0.9.0 and 0.10.0 went out with `--apple-chip-only`.
- Commits follow Ross's house rules, checked only by a hook on his Mac (`~/commitlint.config.js`): `type(scope): description`, lower case, types `build`, `change`, `chore`, `ci`, `deprecate`, `docs`, `feat`, `fix`, `perf`, `refactor`, `remove`, `revert`, `security`, `style`, `test`. Pull requests are merged with merge commits. Renovate opens and auto-merges dependency PRs with `chore(deps)` and `fix(deps)` titles, and `ci(deps)` for GitHub Actions.
- The repository is public.

## The design

### The record of a release is its tag

Decided by Ross: nothing the pipeline does is pushed to main.

- A release is the annotated tag `vX.Y.Z` on the commit that was built, and the GitHub Release for that tag. The Releases page is the changelog from 0.11.0 on.
- `package.json` (and the lockfile) say `0.0.0-dev` on main from now on. The release job writes the real version into its own checkout before building, so the app, its file names and its About line all carry it. A build from a checkout shows `0.0.0-dev`, and `newer()` already treats that as never newer, so such a build never offers an update.
- `CHANGELOG.md` keeps everything up to 0.11.0 as written, with one line at the top saying that later versions are on the GitHub Releases page. My call: the hand-written 0.11.0 section is already on main and accurate, so it stays, and the 0.11.0 Release has the generated notes as every Release does.
- The next version is worked out from the newest `vX.Y.Z` tag that is an ancestor of the commit being released.

### Which commits make a release, and of what size

Decided by Ross, except where marked.

| Commit | Makes |
| --- | --- |
| any type with `!` before the colon, or `BREAKING CHANGE:` in its body | major |
| `feat`, `change`, `remove` | minor |
| `fix`, `perf`, `security`, `deprecate`, `chore`, `style` | patch |
| `build`, `ci`, `docs`, `refactor`, `revert`, `test` | nothing |

The largest bump among the commits since the last tag wins. If none of them makes anything, preflight stops: there is nothing to release. Merge commits, `chore(release)` commits (the hand-made `chore(release): 0.11.0` is one) and anything that isn't a conventional title are ignored for the bump and the notes, and preflight lists the ignored non-merge commits in the run's summary so a stray one is seen. `change`, `remove` and `deprecate` are Ross's own types; their sizes were my guess and he didn't object. `ci(deps)` from Renovate therefore never makes a release on its own. `revert` making nothing is my call: a revert's effect depends on what it reverts, and a release that only reverts will normally have a `fix` beside it. Before 1.0 a breaking change still makes a major, so the first one gives 1.0.0. Ross decided this, to stay consistent with the convention.

### The notes

Each release's notes, used for the GitHub Release body:

```markdown
## Breaking changes
- store: drop the folder mode (#31)

## Features
- photos: ask about uploads once (#14)

## Changes
## Fixes
## Performance
## Security
## Removed
## Deprecated
## Chores
## Style
```

Sections in that order, empty ones left out. Each line is `scope: description`, from the commit title, with the pull request number when the commit came in through one. `feat` goes under Features, `change` under Changes, `fix` under Fixes, `perf` under Performance, `security` under Security, `remove` under Removed, `deprecate` under Deprecated, `chore` under Chores and `style` under Style. A breaking commit is listed under Breaking changes only. Types that make nothing aren't listed. Commit bodies aren't included.

The first release's notes cover everything from `v0.10.0` to the released commit, which is a long list. That is fine.

### Starting a release

A new workflow, `.github/workflows/release.yml`, named "Release". It runs on `workflow_dispatch` only, with no inputs, and refuses to run from any ref but main. It releases the commit at the tip of main when it starts, and passes that SHA to every job, so a merge during the run isn't picked up.

One release or rollback at a time: Release and Rollback share a concurrency group that queues rather than cancels.

### The jobs

The job names follow Ross's GitLab ones.

`preflight`, on Ubuntu, with full history and tags:

1. It is main, and the SHA is main's tip.
2. CI's `check` passed on that SHA, read from the GitHub API. The pipeline doesn't run the test suite again.
3. The newest version tag is an ancestor of the SHA. A SHA that is behind or beside it stops the run.
4. The version from the commits (above) is newer than that tag, and newer than each arch's `currentRelease` on the feed. Its tag doesn't exist yet. The one exception is resuming (below).
5. The secrets and the feed variable are all set, the feed answers, and the Cloudflare token can see the bucket. The signing certificate and the Apple key are tried in the build job, where they're used.

It writes the version, the SHA and the notes as outputs and into the run's summary, and stops the run with a plain reason if any check fails.

`build`, on `macos-latest`, after preflight:

1. Checks out the SHA, `npm ci`, installs Electron, and writes the version into `package.json` and the lockfile in its checkout.
2. Imports the Developer ID certificate into a temporary keychain made for the run, and deletes that keychain at the end even on failure.
3. Runs `scripts/package.mjs` for both arches with `--dmg`, signed, with `PETSITS_BUILD_FEED` set to the feed, and notarized with the App Store Connect key.
4. Runs `strays()` on both apps. Anything found stops the run. On a runner its check for the build machine's user would match ordinary words such as "runner" in the bundle, so it checks for the home folder's path instead of the bare user name, which still catches a bundled absolute path from the machine that built it. My call; Ross's own Mac user name is not written into the repo.
5. Writes `SHA256SUMS` for the four files and uploads the files and it as a workflow artifact.

Both arches build in one job, one after the other, as `release.mjs` does now. Splitting them across a matrix is left to the builder.

`github`, after build:

1. Creates the annotated tag `vX.Y.Z` on the SHA and pushes it, with the workflow's own token. Tags aren't covered by the ruleset.
2. Creates the GitHub Release for that tag as a draft, with the notes, the four files and `SHA256SUMS`.

`deploy`, after github, in the `release` environment:

1. Downloads the files from the draft Release, and checks them against its `SHA256SUMS`.
2. Builds each arch's `releases.json` with `manifest()`, from that arch's zip and the feed's list as it is at that moment. So a resume days later, or after a Rollback, builds the list against what is really out.
3. Uploads to R2 in the existing order: each zip and disk image, read back from the feed and compared, then each arch's `releases.json`, read back and compared. Only then does any app hear about the new version.
4. Prunes the versions that `old()` says nobody needs.
5. Publishes the Release and marks it latest.

So a published Release always means the version is out, and a draft means it isn't yet.

### What a failure leaves

- Preflight or build fails: nothing exists. Run it again when it's fixed.
- github fails after the tag: a tag with no Release, or a draft Release. Running Release again resumes.
- deploy fails part way: a draft Release, and perhaps some files in R2. No app knows, because the lists go last. Running Release again resumes.

Resuming: when main's tip, or a commit after it with nothing release-worthy since, already has a version tag whose Release is a draft or missing, preflight says it is resuming that version. Then build is skipped if the draft already has all four files and `SHA256SUMS`, github fills in whatever is missing, and deploy runs. It never builds a version that has a published Release, and never makes a second version while one is unfinished.

Giving up an unfinished version is done by hand, and `docs/releasing.md` says how: delete the draft Release and the tag, and delete any files already under `mac/<arch>/<version>/` in R2. Because the lists go last, no app has seen that version, so its number may be used again. My call; a workflow for it can come later if it is ever needed.

### Rollback

A second workflow, `.github/workflows/rollback.yml`, named "Rollback", on `workflow_dispatch` with no inputs, main only, in the `release` environment and the shared concurrency group.

1. Reads each arch's `releases.json`. It needs the entry before the current one, which `manifest()` keeps. If any arch has none, or the two arches disagree about which version is current, it stops and changes nothing. After 0.11.0 both arches are on the same version, since the pipeline always builds both.
2. Checks that the earlier version's zip is still on the feed and matches the SHA-256 in its entry.
3. Writes each arch's list with the earlier version as `currentRelease`, keeping both entries, and reads it back.
4. Edits the rolled-back version's GitHub Release: prefixes its title with "Rolled back:", adds a line at the top of its notes, and marks it a pre-release so it isn't latest. If the earlier version has a published Release, that one is marked latest. Versions before 0.11.0 have tags but no Releases, so rolling back 0.11.0 leaves no Release marked latest. My call.
5. Says in the run's summary, and in the description of the workflow: "Cloudflare serves 0.10.0 again. Macs already on 0.11.0 stay on it until the next release. A Mac that downloaded 0.11.0 but hasn't restarted will still install it."

It deletes nothing. The next release's `manifest()` keeps the earlier version as the one before, and `old()` then prunes the rolled-back files. Preflight's check that the new version is newer than the feed's `currentRelease` still holds after a rollback, and the version is still worked out from the newest tag, so the fix after a rollback of 0.11.0 is 0.11.1 or higher, never 0.11.0 again.

A second Rollback straight after the first stops, because the version before the earlier one is gone.

### The commit check

A new `commits` job in `ci.yml`, for pull requests only. It reads every commit in the pull request that isn't a merge, and fails if a title isn't `type(scope): description` with one of the fifteen types above and a scope. It doesn't check length, case or bodies: those are Ross's house style, kept by his hook, and Renovate's titles can be longer.

`check`, the required status, waits for `commits` as well, and counts it as passed when it was skipped on a push to main.

Its rules live in a file that the commitlint hook on Ross's Mac won't pick up as the repo's own config (`commitlint.config.*` would replace his house rules there). Where and in what form is left to the builder.

### Secrets and settings

In a GitHub environment called `release`, which only main can deploy to, and which no other workflow names:

| Name | What |
| --- | --- |
| `MAC_CERT_P12` | the Developer ID Application certificate with its private key, as base64 |
| `MAC_CERT_PASSWORD` | its password |
| `APPLE_API_KEY` | an App Store Connect API key (`.p8`), for notarization |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | its ID and issuer |
| `CLOUDFLARE_API_TOKEN` | a token that can write to the `pet-sits-updates` R2 bucket, as narrow as Cloudflare allows |
| `CLOUDFLARE_ACCOUNT_ID` | the account |

And a repository variable `PETSITS_RELEASE_FEED` with the feed address.

`docs/releasing.md` says how to make each one, replacing its keychain and `notarytool store-credentials` steps.

Ross creates these by hand once. A wizard for that (mattpocock-skills:wizard) is a builder's option.

### What happens to `npm run release`

It goes. Its logic moves into scripts the jobs call (preflight, the manifest and upload, rollback), so each can be tried locally with a dry-run flag that sends nothing, as now. `updates:setup` and `updates:try` stay. `docs/releasing.md` and the README say how a release is made now.

## The first release

When the pipeline is merged, Ross starts Release. The commits since `v0.10.0` include `feat`, so the version is 0.11.0, which is newer than both arches' `currentRelease`. Its notes are generated. Macs with an Intel processor go from 0.8.0 to 0.11.0, since the pipeline builds both arches every time (my call, as minutes on a runner cost nobody time).

Before that first real run, the builder runs every script's dry run against the live feed, including a `wrangler whoami` and a bucket read with the real Cloudflare token (a narrow token may make `whoami` fail, and `signIn()` must then not fall through to a browser login on a runner), and the workflow's preflight on a branch with the deploy jobs stopped, so the first real run is not the first time any of it runs.

## Left to the builder

- The tool that works out the version and the notes. My call: git-cliff, pinned, with its configuration in the repo, since it handles custom types, sections and bumps from one file without a plugin lifecycle. A small script of our own is the fallback if git-cliff can't express the table above exactly. Either way, the rules are covered by unit tests on invented commit lists.
- How the certificate is imported (a maintained action or `security` commands), as long as the keychain is temporary and removed.
- Whether both arches build in one job or a matrix.
- The commit check's tool and where its config lives, within the constraint above.
- Wording of run summaries and errors, in the same plain voice as `release.mjs`.
- Any change to tests that assume `package.json` holds a real version.
