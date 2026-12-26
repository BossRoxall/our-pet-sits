# The app keeps its own data, and photos stay in Photos

## Why

Today the family's sits live in a folder anyone can open: `timeline.csv`, an `Our story.txt` per entry, JSON files for photo details, Photos links and pets, and folders of pictures. That was a requirement once, so the family could read and fix their data without the app. It isn't any more. Ross's mother is the app's only real user, and she won't open these files. Export and import, through the app, will come later for the times a file is wanted.

Keeping the data in open files makes her look after it. A folder can be moved, renamed, synced by iCloud Drive, or have a file deleted or edited by mistake, and the app has grown more than a thousand lines of code to cope: re-reading before every save, spotting rows that changed under it, fetching files iCloud took away, following a folder that moved, reading several text encodings. None of that protects her as well as not having the files there to break.

So the app moves her data into a store of its own, in the place macOS gives apps for that, and treats the Photos library as the home of her photos.

## Goals

- Her sits, stories, statuses, captions, tags, pets and Photos links live in one database the app owns, in `~/Library/Application Support/<app>`, which she never has to find, move or look after.
- A save is on the disk when the app says it's saved. A crash, a Force Quit or the Mac turning off never leaves half a change.
- Photos are links into her Photos library. The app keeps a full copy only of photos that are shared (and of uploads she chooses to keep in the app only), plus a small picture of every photo.
- Photos that come from outside (email, Messages, the web) are looked for in her library first, and she decides once per batch whether new ones go into Photos.
- Moving her light folder into the store is one button on one page, checks itself before it switches, can be run again safely, and leaves the folder as it was.
- The app makes safety copies of the store by itself, and can also put them in her iCloud Drive if she turns that on. She can restore one from Settings.
- Changes to the database's shape ship as migrations that run by themselves when an update first opens, and never leave the database half changed.
- Development and tests work from seed sits made with Ross's own Photos library, not from a copy of her folder.

## Not goals

- Full folders, where every photo is a file (Ross's `~/Documents/PetSits`). Only her light folder has to move.
- Export and import. They come later.
- Deleting or tidying the old PetSits folder. A later release does that, once she has had time to see that nothing is lost (to-do 27).
- Any change to the friends' web site, the offline copy for friends, or the book, beyond reading shared photos from the store instead of the folder.
- A server, sync between Macs, or more than one person editing.

## Would make it a failure

- Anything of hers is lost or changed by the move: a story, a status, a caption, a tag, a pet, a link, a shared photo or a small picture.
- The app switches to the store when the store doesn't match the folder.
- The move can only be done once, so a failure or a quit halfway leaves her stuck.
- A crash or power cut leaves a half-written change, or loses one the app said was saved.
- An upgrade that is interrupted leaves the database at neither the old version nor the new one.
- A photo disappears from a sit with no sign, or is marked as deleted when iCloud just hasn't brought it yet.
- A photo from outside goes into her Photos library without her saying so, or goes in twice.
- The first publish after the move uploads everything again.
- The live database is put in iCloud Drive, or anywhere iCloud syncs.
- Restoring a safety copy loses what she had before it with no way back, or leaves the store half restored.

## Decided

### The store

`node:sqlite`, the SQLite built into Electron's Node, chosen after a spike that measured five stores in the packaged app (`.superpowers/spike/data-store/REPORT.md` on Ross's machine). It adds nothing to the app, opens the timeline in about 3 ms, and passed 100 force-quits mid-write and 20 mid-upgrade with nothing lost. `better-sqlite3` is the fallback: the same SQLite and the same SQL behind one small driver file, used only if `node:sqlite` (still a release candidate in Node 24) gets in the way.

Settings for every connection:

- `journal_mode=WAL`, `synchronous=FULL`, `fullfsync=ON` and `checkpoint_fullfsync=ON`. Without `fullfsync`, SQLite on macOS calls plain `fsync`, which doesn't flush the drive's cache, so a power cut could lose a save. It costs about 5 ms a save.
- `foreign_keys=ON`.
- Writes in explicit transactions (`BEGIN IMMEDIATE` ... `COMMIT`); `node:sqlite` has no transaction helper.

The database and the files beside it live in the app's `userData` folder, `~/Library/Application Support/<app>`. Time Machine backs that up; iCloud Drive doesn't touch it. The app already holds the single-instance lock (`src/main/main.ts`), so only one process ever opens the database.

### What is in it

Everything the folder holds now except picture files: the list of entries and their details, stories, statuses, photo details (captions, tags, pets, cards), Photos links (the cloud identifier, plus this Mac's own identifier as a cache), pets, places, and which photos are shared. The spike's schema (`sits`, `stories`, `status`, `photos`, `tags`, `photo_tags`, `pets`, `sit_pets`, `photo_pets`) is the starting point, not a contract.

Picture files go in folders beside the database, named by the store's own ids, never by her file names (those are kept in the database for captions and the book):

- full copies of shared photos and videos
- full copies of uploads kept "in this app only"
- a small picture of every photo, 560 pixels as now

### Photos

A photo in a sit is a link to an item in her Photos library, by Apple's cloud identifier, as the light folder already has it. Opening it fetches the full photo from Photos, as now. Sharing a photo copies its original into the store, so publishing, the offline copy and the book never wait for Photos or the internet.

Every linked photo keeps its small picture in the store, durably, not in a cache: about 3 GB for her 26,000 photos. So every page looks complete without Photos, and a photo that leaves Photos still shows.

### A photo that isn't in Photos any more

When a link stops finding its item, the photo stays in the sit with its small picture, caption and tags, and gets a mark. Hovering over the mark explains what happened, and so does the photo viewer when it's opened, with a button to remove the photo from the sit too.

Ross's call, on my suggestion: the mark says "Not found in Photos", not "Deleted", because the app can't tell a deleted photo from one iCloud hasn't brought to this Mac yet. A photo is marked only after more than one check has missed it.

Photos the light folder could never match (fewer than 1 in 100) move as they are: small picture only, with the same kind of note that only a small copy exists.

My calls on how links are kept healthy, carried over from how the folder version works (`docs/photos-library.md`):

- The store keeps each photo's name, time taken, pixel size and place beside its link, so a link that stops working can be matched again.
- At launch, once Photos can be reached (permission given, library online), the app checks every link in the background, in batches, with the same call the helper uses now (`localIdentifierMappings`). A link that misses is matched again from its details before anything is marked.
- A photo is marked "Not found in Photos" only when it has missed on two launches at least a day apart. Finding it again clears the mark.
- The near-miss review under Connect to Photos carries over, with `src/shared/photo-match.ts`, so photos that were never matched can still be connected later.

### Photos from outside

Her photos come from her iPhone and are already in Photos. Uploads are the others: an email attachment, a picture from Messages, something saved from the web, added by dragging in or with Add photos. Videos are treated the same way.

For each batch she adds, the app looks for every file in her library first:

1. Its own record. The store keeps a checksum of every file the app has taken in, so the same file added twice is caught without asking Photos.
2. Photos, narrowed by what the file says. With a date taken, fetch only the items within a few hours of it, as `photos/helper.swift` already does by `creationDate`. Without one, narrow by pixel size if PhotoKit can filter on it; if it can't, look through the library for those few files only.
3. The pictures themselves, for the few candidates left. A small fingerprint of each image survives the resizing and re-saving that Mail and Messages do, where a checksum of the bytes doesn't. Photos supplies small pictures without downloading originals.
4. The same rules as `src/shared/photo-match.ts`: a clear match is linked and no copy is kept; a near one is shown side by side for her to choose; anything not found goes to the question below.

For whatever wasn't found, the app asks once for the whole batch: "Add to Photos" (marked as the recommended choice) or "Keep it in this app only". Added ones become links like any other photo. Kept ones are full copies in the store.

Ross asked for the lookup to be quick (searching by date and other details Photos can filter on, never reading the whole library when it doesn't have to) and sure (using checksums, names, dates and sizes to confirm a match).

Adding to Photos needs the helper to gain a request that adds an item, the first one that changes Photos. The full-access permission she already gave covers it. The test that reads the helper's source must change to allow exactly that one request and still forbid changing or deleting anything.

### The move

The first time the updated app opens on her Mac, it shows one page instead of the timeline. The page says the app is moving her sits into its own safe store, that her PetSits folder won't be changed or deleted, and roughly how long it will take. Before she presses anything, the app has already read the whole folder and counted what it found; anything it can't read is listed in plain words.

She presses the button, and the app:

1. Copies everything into a new store: the list, stories, statuses, details, pets, places, links, shared photos and small pictures. The links are already in the light folder, so nothing is matched again. Full-size files in an entry's `All images` that have no link (photos she added after the light folder was made, from email or Messages) are copied in full as "in this app only" photos, so none of her originals is lost. Picture files are cloned (APFS) where the disk allows and copied where it doesn't.
2. Carries across the record of what is on the web site, so the next publish only sends what has changed.
3. Checks the store against the folder: counts of entries, stories and photos, every shared file whole, the database's own `integrity_check` and `foreign_key_check`.
4. Only if all of that agrees, marks the store as the one to use. Until then the folder stays in charge.

If the check fails, the app goes on using the folder exactly as before and says the move didn't finish. If she quits or the Mac stops halfway, the page comes back next time; the move starts again from a clean store, and running it twice ends the same as running it once.

After the move the app never reads or writes the folder again. It stays as it was on the day, as a copy she can fall back on, until a later release tidies it up.

### Backups

The app makes a safety copy of the store by itself, about once a day, and keeps the last few. A copy is made with `VACUUM INTO` (or a backup in one step), because the spike showed SQLite's default step-by-step backup can fail to finish while the app is writing. A copy is checked before an older one is let go.

A safety copy is the database plus the picture files beside it. Picture files are written once and never changed, so each copy shares the files that haven't changed with the copy before (APFS clones or hard links) rather than holding them again.

These copies are on the same Mac, so they protect against a bug or a damaged file, not against losing the Mac. Ross doesn't know whether she uses Time Machine, and iCloud doesn't back up Application Support. So Settings gets an opt-in setting, off by default, that also puts each finished copy in a folder in her iCloud Drive. Only finished copies go there, never the live database.

My call on what the iCloud copy holds: the database and every file that can't be made again from Photos. That is shared originals, photos kept in the app only, and the small pictures of photos that have no working link. Small pictures of linked photos are left out, since the app can make them again. Each file goes into the iCloud folder once and is shared by all the copies there.

### Restore

Ross asked for a Restore option in Settings, so she can go back to a safety copy without help.

My calls on how it works:

- It's in Advanced: "Restore from a safety copy". It lists the copies newest first, each with its date and what it holds (how many sits and photos), from this Mac and, when that setting is on, from iCloud Drive.
- Choosing one says plainly what will happen: everything goes back to how it was on that date, and changes since then are put aside, not lost.
- Before anything is replaced, the app makes a safety copy of the store as it is now, so a restore can itself be undone by restoring that copy.
- The chosen copy is put together in a new folder (fetched from iCloud first if it has to be), checked the same way as after the move (`integrity_check`, `foreign_key_check`, counts, every picture file whole), and only then swapped in. If the check fails, nothing changes and the app says so.
- A copy made by a newer version of the app is refused with "please update the app". An older one is brought up to date by the usual migrations after it's swapped in.
- The app reopens the store after a restore, and photos whose small pictures were left out of an iCloud copy are made again from Photos in the background.

### Migrations

A small runner of the app's own, on SQLite's `PRAGMA user_version`, with no dependencies. This was chosen after a second spike (`.superpowers/spike/migrations/` on Ross's machine) that looked at Atlas, Goose, dbmate, sqldef, Drizzle, Kysely, Umzug, Knex, Postgrator, Prisma and TypeORM, and ran the strongest in the packaged app with 20 force-quits in the middle of an upgrade. The prototype runner (`src/tools/runner.ts` there, 116 lines) was the only one to pass every test:

- Every force-quit ended at a clean previous or next version, and the next launch carried on.
- A migration edited after it had run was refused before any write. Drizzle and Kysely didn't notice.
- A database newer than the app was refused before any write. Drizzle reported success, and the older app's queries then failed.
- It added 8 KB to the app.

The others failed in ways that matter here. Drizzle's migrator, used as its documentation says on `node:sqlite`, deleted every row of two tables during a table rebuild and reported success, because the `PRAGMA foreign_keys=OFF` it writes runs inside its transaction, where SQLite ignores it. Kysely runs migrations without a transaction on SQLite, and a force-quit left 12 of 20 databases half changed and stuck. Atlas, Goose, dbmate and sqldef are Go programs, so they would have to ship inside the app for both chips. Atlas's lint, which would have been the reason to use it at development time, is in its paid tier only.

How it works:

- Migrations are numbered `.sql` files in the source, compiled into the app by esbuild's `text` loader, so nothing is read from a folder at run time. They only go forward.
- The database records each applied migration's number, name and SHA-256 in a table of its own, beside `user_version`.
- When the app opens, before anything reads the store: if the database is newer than the app, it stops and asks her to update the app, without writing anything. If an applied migration's checksum doesn't match, it stops too; in a release that can only be a mistake of ours, and the tests exist to catch it first.
- Before the first pending migration it makes a safety copy with `VACUUM INTO`.
- Each migration runs in its own `BEGIN IMMEDIATE` transaction. Foreign keys are turned off before the transaction and on again after it, since SQLite ignores that inside one, and `foreign_key_check` must come back empty before `COMMIT`. The runner checks `user_version` again inside the transaction.
- Migration 1 is the first schema. The move from her light folder is not a migration: it fills a store that is already at the latest version.

Migrations are written by hand, following SQLite's 12-step table rebuild where a change needs one. Atlas Community (Apache-2.0) may be used on a developer's Mac to draft one from a schema change, never as a dependency. In the spike its drafts got the rebuild's shape right but dropped the data in both changes that carried data, so a draft is only a starting point.

The safety net is in the tests instead:

- Every migration has a test that upgrades a filled store from the version before and compares every row and value with what is expected.
- A test fails on a destructive statement (`DROP TABLE`, `DROP COLUMN`) that isn't in a rebuild that copies the data across.
- The runner's own tests cover a failure at each step, an edited migration and a newer database, on both `node:sqlite` and better-sqlite3.

### Development and tests

Ross's Mac is a development machine and nothing on it needs keeping. Development uses a few seed sits whose photos are links into Ross's own Photos library (to-do 24), so the app is used the way she uses it. The sits don't have to make sense.

Tests build stores, not folders. The e2e helper that makes a family's folder today (`makeFamily`) makes a store instead, plus a light folder for the tests of the move. The move is tested against synthetic light folders, including damaged ones, and with the app killed at random moments during it.

## The builder's calls

These are mine, made so the design can be built without going back to Ross. He can overrule any of them.

- After the move, if any photos came across as "in this app only" because they had no link, the app offers once to look for them in Photos, with the usual lookup and the once-per-batch question. That happens outside the move, so the move itself never asks anything, never needs Photos, and stays safe to run twice.
- A folder that isn't a light folder (a full folder, as on Ross's Mac) isn't offered the move. The app says it can't be moved and goes on using it as a folder for this release, so the folder code and its tests stay until the tidy-up release. A fresh install with no folder starts with an empty store, and the welcome page no longer asks for a folder.
- Things in the light folder that aren't about one sit, such as an introduction, are carried into the store and kept, though the app doesn't show them today, so the later tidy-up of the folder can't lose them.
- `settings.json` and `site.json` (with the key in the Keychain) stay as they are. `published.json` and `sums.json` move into the store if they name files by their folder paths; otherwise they stay.
- "Make a light folder" leaves Advanced, since there are no full folders to make one from. "Moving to a new Mac" is reworded: Migration Assistant brings the app's data across; setting up a new Mac from scratch waits for export and import.
- The folder-handling code (the iCloud Drive checks, the "folder has moved" page, re-reading before saves, the rows-changed checks) stays only as long as the move needs it to read her folder, and goes when the tidy-up release removes the move.
- The iCloud Drive backup setting goes in Advanced, beside "Moving to a new Mac", with one line saying what it copies and why.

## Left to the builder

- The schema in detail, and its indexes.
- How the database is split between the main process and the pages (today pages ask the main process for everything; that should stay).
- The fingerprint method for comparing pictures, and its threshold, as long as it is tested on real resized and re-saved photos from Ross's library.
- Exactly how often safety copies are made and how many are kept.
- How the move page estimates its time, and its wording, in the voice of the rest of the app.
- Whether a dev or test override for the store's location is an environment variable, as `PETSITS_DIR` is for the folder today.
