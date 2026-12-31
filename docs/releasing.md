# Releasing

The app is handed out from a small public address on Cloudflare, `pet-sits-updates`. It has storage of its own and holds nothing but the app. It can't reach the family's site, its storage or anyone's photos.

An app that is signed asks that address for a list of versions 20 seconds after it opens, every six hours, and a minute after the Mac wakes up. When there is a newer version it is fetched in the background, and Electron's own updater puts it in place. macOS checks that the new version is signed by the same developer as the old one, and its size and fingerprint have to match the list.

An app built without a certificate never looks.

## Once, in GitHub

A release is made by GitHub Actions, not on a Mac here. It needs seven secrets and one variable, which are made by hand once.

First make the place for updates, on any Mac with the repository:

```bash
npm run updates:setup -- --dry-run
```

```bash
npm run updates:setup
```

The last one writes the address in `.release.json`, which git leaves out. The address is built into every app, so it has to stay the same once one is handed out.

Then in the repository settings, under Environments, make one called `release`, and limit its deployment branches to `main`. Add these as secrets of that environment. Only Release and Rollback use it.

- `MAC_CERT_P12` is the "Developer ID Application" certificate with its private key, as base64. Make the certificate if there isn't one: in Keychain Access choose Certificate Assistant, Request a Certificate From a Certificate Authority, and save the request to disk. Upload it at developer.apple.com under Certificates, with the G2 intermediary, and double-click what comes back. Then in Keychain Access export the certificate with its key as a `.p12`, giving it a password, and run `base64 -i certificate.p12 | pbcopy`. Paste that. Keep the `.p12` in a password manager, never in this folder. A new certificate for the same Apple team works for updates as well, so losing it isn't the end, but Apple limits how many there can be.
- `MAC_CERT_PASSWORD` is the password given when exporting it.
- `APPLE_API_KEY` is the text of a `.p8` file, from the first line `-----BEGIN PRIVATE KEY-----` to the last. At appstoreconnect.apple.com, under Users and Access, Integrations, make a key for the App Store Connect API with the Developer role, and download it. Apple lets it be downloaded once.
- `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` are the key's ID and the issuer ID, both shown on the page where the key was made.
- `CLOUDFLARE_API_TOKEN` is a token that can edit R2 in the account and do little else. At dash.cloudflare.com under My Profile, API Tokens, create a custom token limited to this account, with Account: Workers R2 Storage: Edit, User: User Details: Read and User: Memberships: Read. The two User ones are there because preflight runs `wrangler whoami` before it reads the bucket. The "Edit Cloudflare Workers" template works too, but it is broader: it can also change the account's Workers. A Rehearse run checks the token.
- `CLOUDFLARE_ACCOUNT_ID` is the account's ID, shown on the right of its overview page.

Under Variables of the repository, not the environment, add `PETSITS_RELEASE_FEED`. It is the address from `.release.json`, such as `https://pet-sits-updates.boxall.workers.dev`.

## For each version

Nothing is raised or written by hand. The version comes from the commit titles since the last version, and the notes come from them too. A `feat`, `change` or `remove` makes the second number higher, a `fix` or the like makes the third higher, and a `!` before the colon makes the first higher. A `build`, `ci`, `docs`, `refactor`, `revert` or `test` on its own makes nothing, and then there is nothing to release. `package.json` says `0.0.0-dev`, and the build writes the real version in. A copy run from a checkout shows `0.0.0-dev` and never offers an update.

1. Merge what should go out to `main`, and wait for its checks to pass.
2. In GitHub, open Actions, choose Release, press Run workflow, keep it on `main`, and run it.

It looks at the commit at the tip of main when it starts. A merge made later isn't in it.

Start one Release or Rollback at a time. They share a queue, and when a newer run joins it GitHub cancels the one already waiting, so wait for a queued run to start before starting another.

The first job, preflight, stops the run before anything is built if it can't succeed or shouldn't: the checks on that commit haven't passed, the commit is behind the last version, there is nothing to release, a secret is missing, the Cloudflare token can't see the storage, the version wouldn't be newer than what is out, or main has moved past the commit since the run started. For that last one, start the release again. Its summary says what it will make, the notes it wrote, and any commit it left out because its title isn't conventional. Then it builds both kinds of Mac, signs the apps, sends them to Apple, and waits. It looks through the apps for keys, names and photos. Then it tags the commit `vX.Y.Z` and makes a draft Release with the notes, the four files and `SHA256SUMS`. Last it sends the files to Cloudflare and reads each back. The lists of versions go after everything else, so until then everyone still has the version before. Then it publishes the Release, and a published Release means the version is out.

The version before stays available, and older ones are deleted.

There is no way to take a version back from people who have it. If something is wrong with one, release a higher number with the old code, or run Rollback.

### A rehearsal

Run workflow has a box, "Rehearse". With it ticked, the run does the preflight and a signed, notarized build, so it shows that the secrets, the certificate and Apple's check work. It tags nothing, makes no Release and sends nothing to Cloudflare. The apps it built are kept for a week under the run's Artifacts.

### Trying the scripts on a Mac

Each script the jobs run has a dry run, for trying it from a checkout. None of them sends anything. The preflight, deploy and rollback scripts read the feed that `PETSITS_RELEASE_FEED` names.

```bash
node scripts/release/preflight.mjs --dry-run
node scripts/release/build.mjs --version 0.11.1 --out out/release --dry-run
node scripts/release/deploy.mjs --version 0.11.1 --dir out/release --dry-run
node scripts/release/rollback.mjs --dry-run
```

Preflight's takes this checkout as main's tip, and asks gh about CI and the Release if gh is signed in. Without gh it takes CI as not run and the tag as having no Release. The build's makes ad-hoc apps that never update and never reach Apple. It still writes the version into `package.json` and `package-lock.json`, so put those back after with `git checkout package.json package-lock.json`. Deploy's says what it would send, and rollback's what it would change.

### When a run fails

The state it stopped in says what to do.

- Preflight or the build failed: nothing was made. Fix what it says and run Release again.
- There is a tag, with a draft Release or none: the build is done and the files are not out yet.
- There is a draft Release with some files sent to Cloudflare, and neither `mac/arm64/releases.json` nor `mac/x64/releases.json` names the version: no app knows yet.
- There is a draft Release and one or both of those lists name the version, or every file went out and only publishing the Release failed: Macs of that kind already see the version. The Apple chip list is sent first, so an Intel Mac may still have the version before.

In every case, run Release again. It sees the unfinished version, says in its summary that it is finishing it, builds again only if the draft doesn't have all four files and `SHA256SUMS`, and sends whatever is missing. It never builds a version whose Release is published, and never makes a second version while one is unfinished.

This works however much has been merged since. Running Release again always finishes the unfinished version from its own tag, with the notes up to that tag. Anything merged after the tag goes out in the run after that one, and the summary says how many changes are waiting. To drop the unfinished version instead, see the next paragraph.

To give up an unfinished version, first open the feed's `mac/arm64/releases.json` and `mac/x64/releases.json` in a browser. It is only safe if neither names the version, as `currentRelease` or in its list. Then do these by hand: delete the draft Release, delete the tag locally and on GitHub, and delete any files under `mac/<arch>/<version>/` in R2, for `arm64` and `x64`. No app has seen that version, so its number can be used again.

If a list does name it, don't delete anything under `mac/<arch>/<version>/`, because the apps that list points to would find nothing. Finish the release by running Release again, and if it is bad, run Rollback after.

### Rollback

If a version that has gone out is bad, Actions, Rollback, Run workflow has Cloudflare serve the version before again. Macs that haven't updated yet get the old one. It deletes nothing, and it stops without changing anything if either kind of Mac has no earlier version, or if the two kinds aren't on the same version now. Its summary says:

> Cloudflare serves 0.10.0 again. Macs already on 0.11.0 stay on it until the next release. A Mac that downloaded 0.11.0 but hasn't restarted will still install it.

If the two kinds of Mac had been on different earlier versions, it says which each goes back to, such as "Cloudflare serves 0.10.0 again to Macs with an Apple chip, and 0.8.0 to Macs with an Intel processor."

An app never goes down a version, which is why the Macs on the bad version stay there. The way out for them is a higher number: the fix after a rollback of 0.11.0 is 0.11.1 or higher, never 0.11.0 again. The rolled-back Release becomes a pre-release with "Rolled back" in its title, and the earlier version's Release, if it has one, is marked latest. A rolled-back Release that was still a draft is published as well, so the next Release run counts it as out and doesn't send it again. A second Rollback straight after the first stops, as the version before that is gone.

## The first copy on a new Mac

Open the address in a browser and download the disk image for that Mac: "Apple chip" or "Intel", which About This Mac in the Apple menu says. It needs macOS 13 or later. Open the disk image, drag the app onto Applications, and open it from there. An app that is opened from somewhere else offers to move itself.

Then it looks for the PetSits folder in Documents and in the home folder, and asks for it if it isn't in either. If the folder came on an external drive, copy it into the home folder first, beside Documents, and the app finds it there. In Documents it may end up in iCloud Drive, and be slow to open. A folder on a drive works too, as long as the drive is connected.

If whoever uses the Mac isn't an administrator on it, updates can't replace the app in Applications. Put it in an Applications folder inside their home folder instead.

## Trying updates without releasing

```bash
npm run updates:try
```

This makes two small versions under another name, serves the newer one from this computer, and checks three things: a damaged version is refused, "Later" puts it in place on closing, and "Restart and update" opens the new one. It keeps to a temporary folder.
