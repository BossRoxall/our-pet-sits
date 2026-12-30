# Our Pet Sits

A desktop app that shows years of pet sits on a globe and a timeline. It reads and saves an ordinary folder of stories, photos and one CSV file, so everything stays usable without the app. "Publish" puts a second, view-only version on a web site with a password, "Save an offline copy" writes the same thing to a folder that opens in any web browser, and "Make a book" writes a PDF to print.

It is built for a family. Large targets, plain words and never losing anything come before features.

## Setup

You need Node 26 (see `.nvmrc`).

```bash
npm ci
node node_modules/electron/install.js
npm start
```

npm does not run Electron's own download step, which is what the second line is for.

Until a folder is chosen, the app opens the first of `~/Documents/PetSits`, `~/OurPetSits` (a light folder) and `~/PetSits` that is there. Never develop against a folder you care about. Make a copy and point the app at it, with its own settings:

```bash
cp -Rc ~/Documents/PetSits /tmp/PetSits
npm run build
PETSITS_DIR=/tmp/PetSits npx electron . --user-data-dir=/tmp/petsits-settings
```

To try the store with your own pictures, `node scripts/seed.ts` makes a few invented sits whose photos are links into your Photos library. It only reads Photos. Run it at the Mac, outside the sandbox, because macOS asks for permission to look at Photos the first time. Run it in iTerm2. macOS holds the terminal responsible for the Photos helper, and stops the helper when the terminal gives no reason for looking at Photos, as Terminal and Zed don't; the seed then says the helper stopped before it answered. It needs the Photos helper: set `PETSITS_PHOTOS` to its command as JSON, or run `npm run package` once, which builds one into `dist-photos/`. It writes to `~/Library/Application Support/Our Pet Sits/store`, the folder `npm start` uses, and says so before it starts. Options are `--store <dir>`, `--sits`, `--per-sit`, `--shared`, `--from` and `--until` (as `2025-06-30`). If a store is already there it stops; `--replace` works only while the app is closed, and moves the old store to the Trash. To go back to folder mode, move the dev store to the Trash and remove `storeActive` from the dev `settings.json` beside it.

| Command | What it does |
| --- | --- |
| `npm start` | builds and opens the app |
| `npm test` | unit tests, on invented families in temporary folders |
| `npm run test:e2e` | builds, then drives the real app, also on invented data. Needs Google Chrome, to open a shared copy the way a friend would |
| `npm run test:site` | the web site and its setup command, against a stand-in on this computer. Sends nothing to the internet |
| `npm run site:setup` | puts the web site on Cloudflare, or brings it up to date. See `docs/publishing.md` |
| `npm run lint`, `npm run format` | Biome |
| `npm run typecheck` | TypeScript |
| `npm run check` | all of the above |
| `npm run package` | builds the Mac app for this computer into `out/` |

Set `PETSITS_APP` to a packaged app's program file to run the end-to-end tests against that. A packaged app ignores the test-only settings and always has the real Photos helper, so against one the tests that need those settings, or the stand-in for Photos, or have photos linked from Photos, are skipped. A test that would have it ask the computer's own Photos library fails before the app starts, until it is marked to skip. `PETSITS_PHOTOS_GUARD=1` guards an ordinary run the same way, to check the marks. `PETSITS_WAIT=60` gives each step longer, in seconds. An Intel app emulated on an Apple silicon Mac takes about 20 seconds to open and most of a minute to change page, which is too slow for these tests, so test that one on a real Intel Mac. `PETSITS_HIDDEN=1` never shows the app's windows and keeps it out of the Dock, `PETSITS_BACKGROUND=1` shows the window without taking focus, `PETSITS_SHARE_TO=<folder>` skips the save dialog when saving an offline copy, and `PETSITS_BOOK_TO=<file>` does the same for a book. Tests run hidden and skip both dialogs, so the computer can be used while they run. On a Mac they start a copy of Electron, cloned into the temporary folder once for each version and kind of chip and marked never to appear in the Dock, so its icon doesn't flicker there either. `keys.test.ts` needs the real keyboard: it comes to the front and fills the screen, so it runs only with `PETSITS_FOCUS_TESTS=1` (CI sets it). Leave the computer alone for the few seconds it takes. No test touches the keychain, the clipboard or the real web site.

## How it fits together

```text
src/main      Electron's main process: files, dialogs, the petsits:// protocol
src/preload   the short list of things the window may ask for
src/shared    rules with no browser or Electron in them; used by both sides
src/ui/core   everything for looking: globe, timeline, pets, stories, viewer, settings
src/ui/owner  everything for changing: form, captions, tags, duplicates, publishing, the book
site          the web site for friends: a Cloudflare Worker in front of private storage
```

`docs/design.md` has the rules for buttons, panels, dialogs, keys and wording. Read it before adding a screen. `docs/files.md` describes the two files that hold captions, tags and pets, `docs/book.md` the printed book and what print services accept, and `docs/publishing.md` the web site: setting it up, keys, costs and how it is protected. `docs/dependencies.md` says how new versions of dependencies arrive, and what to do with them.

There is no UI framework. `src/ui/core/dom.ts` has a small `h()` helper, and each page is a function that fills `<main>` and returns a function that tidies up.

`src/ui/app.ts` is the family's app and loads `core` and `owner`. `src/ui/shared.ts` is what friends get and loads only `core`. It is built twice: `dist/shared` for an offline copy, with the map inside one file, and `dist/site` for the web, with the map in pieces that load when they are needed. `scripts/build.mjs` fails if a file from `owner` ever reaches either, so friends get no editing code to switch on. The data that goes with it is listed field by field in `src/shared/share-data.ts`.

Publishing is in `src/main/publish.ts` (what is sent) and `src/main/site.ts` (how). Files are named by a hash of what is in them, so only new ones are sent. A version is a list of files, and the last step of publishing points the site at the new list. That makes the change happen all at once, and lets an interrupted one carry on.

The story editor is ProseMirror, and is only in the family's app. The globe, and the map at the top of each story, are MapLibre GL JS. Pins, routes, labels and the vehicle are drawn on a canvas above it. The simple map is drawn from Natural Earth shapes inside the app and works offline. Street tiles come from OpenFreeMap and satellite tiles from EOX; if either stops answering, the simple map takes over. MapLibre's worker is bundled as text and started from a Blob, because browsers refuse to load a worker file from `file://`.

iPhone HEIC photos are converted by libheif (WebAssembly) in a worker thread, and the JPEG is kept in the app's cache. The original is never changed.

## The folder

```text
PetSits/
  timeline.csv
  places.json                       optional, see below
  Pets.json                         made once someone says something about a pet
  Backups/2030-02-01 10.15.00/      made by the app before each save
  Timeline/
    2030-02-01 to 2030-02-06 - England - Little Marrow/
      Our story.txt
      Photo details.json            captions, tags and pets, once there are any
      All images/
      Selected images/              copies of the ones to share
    2030-03-01 to 2030-03-09 - Between sits - North Coast/
```

`timeline.csv` has one row per entry: `Order, Type, Start, End, Place, Country, Pets, Host, Sit number, Has text, Notes, Folder`, then `Latitude, Longitude, Arrived by`, which the app adds at the end the first time it needs them. `Type` is `Sit`, `Between` or `Home`. `Arrived by` is `Car`, `Plane`, `Train`, `Ferry` or empty, and empty means the app guesses from the distance. Points are rounded to two decimal places, about a kilometre.

Rules for saving, all in `src/main/save.ts` and `src/main/csv.ts`:

- The file is written to a temporary name and moved into place, after the previous version is copied to `Backups`.
- Only cells that changed are rewritten. The byte order mark, line endings, separators, column order and rows the app doesn't understand stay as they were.
- If the row or the story changed on disk since the form opened, nothing is written and the person is shown both versions.
- A new date or place renames the folder. If a later step fails, the rename is undone.
- Photos leave by way of the Trash (Recycle Bin on Windows), after a question that names them.
- A deleted entry is only hidden while Undo is on offer. After that, or when the window closes, its row is removed after a backup and its folder goes to the Trash. If the Trash refuses the folder, the row is put back.

`Our story.txt` stays a plain text file. If a story has formatting it starts with an invisible mark (U+2060) and holds a small part of Markdown: bold, italic, one level of heading, lists, quotes and links. A file without the mark is shown exactly as typed, even where it looks like Markdown. Nothing is converted until someone formats that story, and a save without changes leaves the file alone. Words that are just for the family are kept as `[[Just for us: like this]]`. `publicStory` in `src/shared/story.ts` takes them out before anything is shared, and refuses a story with a damaged mark. The rules are in the same file.

`places.json` maps place names to points: `{ "Little Marrow": [52.31, -0.62] }`. It exists for rows that have no Latitude and Longitude yet. Saving an entry copies its point into the row. To move all of them at once, close the app and run the first line below to see what would happen, then the second to do it:

```bash
node scripts/migrate-places.ts ~/Documents/PetSits
node scripts/migrate-places.ts ~/Documents/PetSits --write
```

Nothing from this folder belongs in the repository. That includes real names and places in tests and screenshots.

## Releasing

The next release, started from the Release workflow in GitHub Actions, makes a version and sends it to everyone who has the app, which then updates itself. [docs/releasing.md](docs/releasing.md) says what it needs first, and how to put the app on a new Mac.

`npm run package` only builds the app, into `out/`. With no certificate it gets an ad-hoc signature, which other Macs refuse, and it doesn't look for updates.

## Measuring

`scripts/perf.mjs` drives the app for about 15 minutes and prints CPU and memory across all its processes. Idle should be close to 0% CPU and memory should level off.

```bash
PETSITS_DIR=/tmp/PetSits PERF_PLACE="<a place with many photos>" node scripts/perf.mjs . /tmp/petsits-perf 10
```

## Credits

Place names come from GeoNames (CC BY 4.0), coastlines from Natural Earth, US states from the Census Bureau. libheif is LGPL 3.0 and stays a separate, unmodified file. `dist/licences.txt` holds the full texts.

This project has no licence of its own yet.
