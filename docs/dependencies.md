# Dependencies

Renovate, a free GitHub app, opens pull requests when something the app is built with has a new version. Its settings are in `.github/renovate.json5`.

## Pull requests

Most come on Monday, before 4am London time:

- "dev dependencies (non-major)": every package except Electron with a new minor or patch version, in one pull request. A package still below version 1.0, such as esbuild, has a pull request of its own, because there a minor version may break things
- Electron, on its own
- Node, which is the version in `.nvmrc` that CI and development use
- GitHub Actions that aren't a major version, in one pull request
- "Lock file maintenance", on the first of the month, which brings everything in `package-lock.json` up to date within the ranges in `package.json`

For most minor and patch versions only `package-lock.json` changes, because the range in `package.json` already allows them.

A major version always has a pull request of its own. Those for Electron, TypeScript and Biome have the `major` label.

A security fix comes as soon as GitHub has an advisory for it, on any day, with the `security` label. It always waits for a person.

The issue called "Dependency Dashboard" lists everything that is waiting, including what is held until Monday. Ticking a box there makes Renovate open that one straight away.

## Merged without a person

The dev dependencies group, and the GitHub Actions group, are merged by GitHub once CI has passed and the newest version in them is at least three days old. Most releases that turn out to be broken or malicious are pulled from npm within that time. Everything else waits for a person.

Every package in `package.json` is a devDependency, because the build bundles what it needs. So that group includes libraries that end up in the app, such as MapLibre and ProseMirror, and CI is what checks them. A merged update reaches the family only with the next release, which is started from the Release workflow in GitHub Actions.

## Handling each kind

A security fix: read the advisory linked in the pull request and merge it once CI passes. These skip the three days, so they are never merged without you. If it is in Electron or in a library that ends up in the app, make a release soon so the family gets it. A fix in a tool such as wrangler or esbuild only needs merging.

Electron: Chromium's security fixes arrive this way too, so don't leave it waiting. Merge it once CI passes, and open the app with `npm start` before the next release.

Node: after merging, run `nvm install` so this computer matches CI. The app itself runs Electron's own Node, so this changes nothing for the family.

A major version: read the release notes linked in the pull request. TypeScript and Biome majors often need changes to the code or to `biome.json`; push them to the Renovate branch and Renovate leaves it alone from then on. For an Electron major, also run `npm run package` and `npm run updates:try`, which checks that updating itself still works. A major of `@types/node` belongs with the same major in `.nvmrc`, so close it until Node moves.

Closing a pull request without merging tells Renovate not to offer that version again. The Dependency Dashboard lists closed ones and can bring them back.

## Updated by hand

`engines` in `package.json` says `>=26`. Every newer Node already matches that, so Renovate never changes it. Raise it by hand when the code needs something newer.

`compatibility_date` in `site/wrangler.jsonc` and `updates/wrangler.jsonc` sets how Cloudflare runs the two web addresses. A new wrangler doesn't change it, and Renovate doesn't know about it. To move it on, change both dates, run `npm run test:site`, then `npm run site:setup` and `npm run updates:setup` to put them up.

`macos-latest` in CI follows whatever GitHub calls the latest.

## Setting up, once

These are done on GitHub, by the owner of the repository, in this order. The first two make sure nothing can be merged by Renovate until CI has passed.

1. In Settings, Rules, Rulesets, add a branch ruleset for the default branch. Turn on "Require status checks to pass" and add the check called `check`, from CI. It is only offered once CI has run at least once, which it already has. Add "Repository admin" to the bypass list with "Always allow", so that your own commits on `main` still go straight in. Leave "Require a pull request before merging" off for the same reason.
2. In Settings, General, under Pull Requests, tick "Allow auto-merge".
3. Merge `.github/renovate.json5` to `main`. With the settings already there, Renovate skips its "Configure Renovate" pull request.
4. In Settings, under Advanced Security, turn on "Dependency graph" and "Dependabot alerts". Leave "Dependabot security updates" and "Dependabot version updates" off, or there will be two pull requests for each fix.
5. Install the app from [github.com/apps/renovate](https://github.com/apps/renovate). Choose "Only select repositories" and pick `our-pet-sits`. Mend may ask you to sign in at developer.mend.io with GitHub; the free plan is enough.
6. At [github.com/settings/installations](https://github.com/settings/installations), choose Configure beside Renovate and check that its permissions include read access to Dependabot alerts. If GitHub asks you to accept new permissions, accept them.

Step 1 matters: without a required check, GitHub can merge a pull request that was set to merge itself before CI has finished, or after it has failed.
