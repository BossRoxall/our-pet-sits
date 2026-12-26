# The Move (plan 2 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first time the updated app opens on her Mac, it shows one page, and one button moves her light folder into the app's store. The app checks the store against the folder and only then switches to it, leaving the folder exactly as it was.

**Architecture:**
- A move engine in `src/main/store/move.ts` makes a manifest of the folder first. It then builds the store in a staging folder beside `userData/store`, using plan 1's importer made tolerant.
- It checks the store against what the folder should give, and checks the folder hasn't changed since the manifest. Only then does it rename the staging folder into place. That rename is the handoff.
- Startup gains a `'move'` load result for a light folder with no active store. One move runs at a time, and the move page reports its progress.
- After the handoff the app opens the store in the same session and never goes back to the folder.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`, the sections "The move", "The builder's calls" and "Development and tests". Also the "Carry to plan 2" notes from plan 1's build in `/Users/rboxall/Code/personal/our-pet-sits/.superpowers/brainstorm/data/recon.md`. Plan 1 is merged (`cc15b08`); see `docs/superpowers/plans/2026-12-25-store-1-the-store.md`.

Deferred:
- The offer after the move to look for "in this app only" photos in Photos is in plan 4, as agreed when the plans were split.
- Making store mode the e2e default is a follow-up on the to-do list.
- `sums.json` keys files by path, but it is a cache: in store mode it misses once per shared file, re-hashes, and the content-hash site names come out the same, so nothing is sent again. `published.json` holds no paths. Neither moves.

## Global Constraints

- Everything in plan 1's Global Constraints still holds:
  - `node:sqlite` only at run time.
  - The pragmas.
  - Synchronous transaction bodies.
  - One `oneAtATime` queue, with no queued call nesting another.
  - Picture files go through `.incoming`, then fsync, then rename, and only then is the row committed.
  - Nothing under `src/main/store` or `src/main/data` imports `electron`.
  - `src/ui/core` doesn't change.
- **Nothing deleted for good**, with one exception: the move's own staging folders. These are removed outright, because they hold only copies of files still in her folder, and the Trash on the same disk would keep their space. A folder counts as staging only when all of these hold:
  - Its name matches `^store\.moving-\d+-\d+$`.
  - It sits beside the store.
  - It holds a `.moving` marker whose JSON names this folder's real path and this store's real path.
  - The marker's `pid` isn't alive.

  Nothing else is ever removed. A non-ready `store` that plan 1's code made (it has `meta` and `_migrations`) goes to the Trash. A `store` that is damaged or unrecognised is left where it is, and blocks the move with "Something is already where the app keeps its data. Please ask for help before moving."
- **Her folder is never touched.** The move never writes to, renames or deletes anything in her folder. A test compares every file's bytes and the folder's listing before and after.
- **Store and folder never overlap.** The store's location and the folder are compared by real path (`fs.realpathSync` on the nearest existing parent). A store inside the folder, or a folder inside the store, blocks the move.
- **Migrations are never edited once shipped.** `0001-first.ts` stays byte for byte (the golden checksum test). The new table comes in `0002-kept.ts`.
- **The handoff is the rename** of the staging folder to `store`.
  - Before it, any failure leaves `store` absent and the folder in charge.
  - The moment the rename succeeds, the move counts as handed off. That holds even if the parent's fsync then fails: it is logged, and the move still answers `{ ok: true }`.
  - After it, the app never uses the folder again in that session or any later one. `main.ts` sets `using = 'store'` before it constructs the `StoreBackend`. Any exception after the rename, whether from the constructor, `useStore` or `settings.markStoreActive()`, shows the store problem page with Try again, never the folder.
  - At the next launch, a ready store is chosen whether or not it was marked active (plan 1's `chooseBackend`).
  - The staging folder's `.moving` marker goes into `store` with the rename and is removed after it. The store's open ignores and removes a leftover `.moving`.
- **A move cut short starts again clean.** A move stopped part way, by a quit, a crash or the Mac sleeping, leaves `store` absent. The next launch shows the move page again, and the move starts again from a new staging folder. Running it twice ends the same as running it once.
- **One move at a time.** Only one move runs per launch. Loading while it runs reports its progress and never offers the button again.
- **Free space.** The space needed is every byte the move writes: each `own`, `copy`, `small` and `kept` file, plus a database allowance of twice the estimated row data and at least 64 MB, plus whichever is larger of 10% and 1 GB.
  - It is measured with `fs.statfs` (`bavail × bsize`) at the nearest existing parent of the store. To that it adds the size of any abandoned staging folders the move may remove (the rule above), so a crashed move's copy never blocks the retry. The cleanup runs before the copying starts.
  - It is checked when planning, and again in `moveFolder` before anything is copied.
  - Running out of space during copying (`ENOSPC`) removes the staging folder and says so.
- **The importer doesn't refuse her data.** It never refuses her real data over something the folder reader tolerates. It keeps a verbatim copy of every non-picture file, and lists what it noticed. Only a file whose bytes cannot be read at all, or a link to another folder inside it, blocks a move, and planning lists every such case in one pass.
- **Which folders get the move.**
  - A light folder (`Light folder.json` at the root, `src/main/light.ts:13`) gets the move page.
  - A light folder at a path `mayBeInCloud` accepts (`src/main/cloud.ts:11`) also gets the page, with a line saying it must be moved out of Documents, Desktop or iCloud Drive first, and how.
  - A full folder carries on in folder mode, with a note in Advanced.
- **An empty store only on a truly first launch.** The app makes an empty store itself only when all three hold: `settings.json` didn't exist when this launch started, no folder is found, and no store exists. That store is built in staging and renamed. Any earlier launch leads to today's folder pages, never an empty store.
  - Main decides on a fresh store before the window loads.
  - Its first write of `settings.json` records `fresh: true`, together with whatever the renderer writes later.
  - At a later launch, a `fresh: true` with no store resumes making the empty store, so a kill at that point can't strand her. Success clears `fresh` and sets `storeActive`.
  - Making it is single-flight within a launch.
- **Limit.** A file written in the folder by another program in the moment between the last manifest check and the rename can't be excluded. The move doesn't promise an atomic snapshot against writers outside the app.
- **Plain wording.** Page wording is plain, in short sentences, in the voice of `src/ui/owner/welcome.ts`, and never says "database", "SQLite" or "migration".
- **Commit messages and who commits.** Commits use `type(scope): description`, in lower case and at most 52 characters. The body is only `- ` bullets: at most 5, in lower case, each at most 72 characters, with no trailers. One `git commit` per Bash call. Implementers leave changes uncommitted; the controller commits.

## Review Focus

1. **The app dies mid-move.** It is killed while copying, while checking, or between the check and the rename. The next launch shows the move page again, the folder is byte-for-byte unchanged, `store` is absent, and a second move succeeds. A kill after the rename opens the store at the next launch. Tests are in Tasks 3 and 7.
2. **Not enough space.** There isn't room at the start, or the disk fills during the move. The page names how much is needed, and nothing is left using the space. Tests are in Tasks 3 and 7.
3. **The folder isn't found on the first launch of this version.** It might be renamed, or on a drive that isn't plugged in, whether it was chosen or found by the app. The app shows today's folder pages and never makes an empty store. Tests are in Task 4.
4. **The folder changes during the move.** A file is added, removed or changed between the plan and the handoff. The move doesn't switch, and says the folder changed. Tests are in Task 3.
5. **Her data has oddities the folder reader tolerates.** The move succeeds, the store opens, the originals are kept verbatim, and the page lists what was noticed. Tests are in Tasks 2, 3 and 7.

---

## File Structure

- `src/main/store/migrations/0002-kept.ts`: the `kept` table. `index.ts` lists it.
- `src/main/store/import.ts`: inventory, tolerant reading, kept files, notes and progress.
- `src/main/store/move.ts`: the manifest, `planMove`, `moveFolder` and `checkMove`.
- `src/shared/types.ts`: `Noticed`, `MovePlan`, `MoveProgress`, `MoveResult`, the `'move'` load result, and the Api additions.
- `src/main/data/choose.ts`, `src/main/main.ts`, `src/main/settings.ts`, `src/preload/preload.ts`: startup, the single in-flight move, the handoff and fresh installs.
- `src/ui/owner/move.ts`: the move page.
- `src/ui/owner/owner.ts`, `advanced.ts`, `photos-dialogs.ts`: routing, Advanced and the Photos card in store mode, and the full-folder note.
- `test/unit/store-kept.test.ts`, `store-move.test.ts`, `store-startup.test.ts`; `test/unit/backends.ts` (`light()`).
- `test/e2e/app.ts` (`prepareLight`, `startFolder`, the move hold), `test/e2e/move.test.ts`, and fixes to the existing e2e files it affects.

---

### Task 1: Migration 2, a table for the files kept verbatim

**Files:**
- Create: `src/main/store/migrations/0002-kept.ts`
- Modify: `src/main/store/migrations/index.ts`, `test/unit/store-schema.test.ts`, `test/unit/store-runner.test.ts`, `test/unit/store-import.test.ts`
- Test: those test files

**Interfaces:**
- Consumes: `MIGRATIONS`, `LATEST`, `upgradeCheck(from, to, fill, expect)` (`fill` is synchronous, given a version-1 `Db`), `sha256` (plan 1).
- Produces: `LATEST = 2`, and this table:

```sql
CREATE TABLE kept(
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,   -- relative to the folder's root, with '/' between parts
  file TEXT NOT NULL,          -- kept/<id><ext> in the store
  size INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('list', 'paper', 'other'))
);
```

The `kind` values:
- `list`: `timeline.csv`, `places.json`, `Pets.json`, `Light folder.json`, and every `Photo details.json` and `Photos library.json`.
- `paper`: what `papers()` in `light.ts:41-54` finds.
- `other`: everything else kept. That is a non-media file in the root or a dated folder, and a small picture that belongs to no photo.

- [ ] **Step 1: Write the tests**
  - In `store-schema.test.ts`:
    - Add `0002-kept` to the golden list, with its SHA-256.
    - `the second migration adds kept and nothing else`.
  - In `store-runner.test.ts`, `a populated version-1 store upgrades to 2 with every value`. Its `fill` inserts a fixed, representative set of version-1 rows written into the test as SQL, covering every version-1 table. Its `expect` compares every row after the upgrade.
  - In `store-import.test.ts`, update the assertions Task 1 makes stale. For example, the safety-copy test now upgrades from version 1 to 2 and expects a `before-v1-*.db`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-schema.test.ts test/unit/store-runner.test.ts`
Expected: FAIL, because there is no migration 0002.

- [ ] **Step 3: Write `0002-kept.ts` and list it in `index.ts`**

- [ ] **Step 4: Run them, and the suite**

Run: `node --test test/unit/store-schema.test.ts test/unit/store-runner.test.ts test/unit/store-import.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store/migrations test/unit
git commit -m "feat(store): migration 2 keeps the folder's own files"
```

---

### Task 2: A tolerant import that keeps every file and says what it noticed

**Files:**
- Modify: `src/main/store/import.ts`, `src/main/light.ts` (export `papers`), `src/shared/types.ts` (`Noticed`), `test/unit/backends.ts` (`light()`)
- Test: `test/unit/store-kept.test.ts` (new), `test/unit/store-import.test.ts`

**Interfaces:**
- Consumes: plan 1's `importFolder`, `readFolder` and `Plan` (`import.ts:68,205,361`); `putFile`; `papers`; `makeLight` (`light.ts:78`).
- Produces:
  - In `src/shared/types.ts`: `type Noticed = { file: string; what: string }`. `file` is relative to the folder's root, and `what` is a sentence for people.
  - `export interface FolderPlan` (renamed from `Plan` and exported). It gains these fields:
    - `kept: { from: string; path: string; kind: 'list' | 'paper' | 'other'; size: number }[]`
    - `noticed: Noticed[]`
    - `bytes: number`, every byte the import will write as files
    - `expected: Loaded`, what `readStore` should give for this folder, with the importer's substitutions applied
  - `readFolder(root: string): Promise<FolderPlan>`, exported.
  - `inventory(root: string, heard?: (done: number, of: number) => void): Promise<{ files: Manifest; unreadable: { file: string; why: string }[] }>`. It reads every file the import reads or keeps, from start to end, and collects every failure instead of stopping at the first.
    - `Manifest` is `{ path: string; size: number; mtimeMs: number; ino: number }[]`, recorded before each file is read. Export the type for Task 3.
    - The inventory runs before any parsing, so the plan is bound to this manifest.
    - The test seam `failRead?: (file: string, at: number) => Error | null` injects a read error part way through a file.
  - `importFolder(root, dir, opts?: { ready?: boolean; afterRows?: () => void; heard?: (done: number, of: number) => void; signal?: AbortSignal; plan?: FolderPlan }): Promise<{ sits; photos; files; kept: number; noticed: Noticed[] }>`.
    - `heard` is called after each file copy.
    - `signal` is checked between copies; when it fires, the import throws `AbortError`.
    - `plan` lets the move pass the plan it already made.
  - `light(f: Family): Promise<void>` in `test/unit/backends.ts` turns the family's folder into a light folder with `makeLight` and a stub `small`, as `test/unit/light.test.ts:106` does.

Rules. In every case below the original file is kept verbatim:
- **Pets.**
  - A pet whose `sameAs` names a pet not in the list is kept, with `same_as` null. Noticed: "The pet {name} was joined to one that isn't in the list, so they are kept apart."
  - When a pet id appears twice, the first record is kept. Noticed.
  - A pet with no name or no kind is kept, with `name` set to `''` and `type` set to `'Pet'`. Noticed.
  - A breed or `notSameAs` that isn't text is dropped. Noticed.
- **Places.**
  - A `places.json` point that isn't two finite numbers in range is left out. Noticed.
  - A `places.json` that can't be parsed at all is treated as empty, as the folder reader does (`library.ts:225`). Noticed, and its bytes are kept.
- **List rows.** Two list rows naming the same dated folder: the first gets the folder, as its key, with the folder's photos and story. The second becomes an entry with no folder: its row's values and `listed = 1`, its own key (`folderName` with ` (n)`), and no photos or story. Noticed: "Two lines of the list name the same folder, so the second is kept as an entry of its own without photos."
- **Link keys.**
  - Two link keys in one `Photos library.json` whose names differ only in Unicode form: the second gets ` (2)` before its ending, as `addAll` names a clash. Noticed. These come from link keys, which can differ, not from files, because APFS treats the two as one name.
  - A link key that isn't a photo this app can keep is left out of `photos`. Noticed.
- **Unparseable list files.** A `Photo details.json`, `Photos library.json` or `Pets.json` that can't be parsed is moved with a note: "{file} couldn't be read, so what it says isn't shown. It is kept as it was." Its bytes are kept, and its sit has no details or links from it. The folder reader already skips such a file (`library.ts:304-309`).
- **Kept files.** Every file under the root is copied into `kept/<id><ext>`, with a `kept` row, except:
  - a media file of a photo in `All images` or `Selected images`
  - a small picture of a photo in `Small pictures`
  - anything in `Backups/` or `Trash/`
  - a dotfile

  A small picture with no photo is kept as `other`. Kept files are copied with `putFile` before the rows commit.
- **`expected`.** It is `readLibrary(root)` with exactly these substitutions. Every other record must match the folder reading unchanged:
  - pets with the rules above applied
  - the renamed photos
  - the points left out
  - details and links from unparseable files left out
  - the second entry for a doubly named folder

  It is also given plan 1's store representation for the fields the store owns:
  - `row` is `{ i, raw: '1' }`, with the ids the import will give
  - `storyHash` is the SHA-1 of the stored body
  - for an entry with no folder, `id` and `folder` are its key, and its new pet ids are derived from that key (plan 1's read rules)
- **`expected.rows`.** It also holds the persisted values per sit key and photo name, as the import will write them: every `photos` column except the ids (including `print`, `linked`, `cloud`, size, place, the flags, and which source file each of `own`, `copy` and `small` comes from), plus `sits.extra` and the other non-display `sits` columns.

- [ ] **Step 1: Write the tests** in `test/unit/store-kept.test.ts`, on `rich(f)` then `light(f)`. After `light(f)`, the fixture adds two files that model what she added after the light folder was made:
  - an unlinked original in one sit's `All images`
  - a `Selected images` copy with the same name but different bytes

  The tests:
  - **`a clean light folder gives exactly what was expected`**: the unmodified family, with no oddities, `readStore` deep-equals `expected`, and the rows equal `expected.rows`. Both byte streams of the photo added after the light folder was made are in the store.
  - **`every non-picture file of the folder is kept byte for byte`.** The fixture adds a paper `Timeline/Introduction/Our first year.txt`, a stray `notes.rtf` in a sit folder, and a small picture `Small pictures/old.JPG.jpg` that has no photo. Each list file, the paper, the stray file and the orphan small picture has a `kept` row with the right `kind`. Each one's SHA-256 equals the original's. A file in `Backups/` isn't kept.
  - **`oddities are noticed, not refused, and the store gives what was expected`.** The fixture has all of these:
    - a dangling `sameAs`
    - a duplicate pet id
    - a pet with no name
    - a bad `places.json` point
    - two link keys `café.jpg` in its NFC and NFD forms
    - a link key `notes.txt`
    - an unparseable `Photo details.json` in one sit

    The import succeeds, `noticed` names each with its file, and `readStore` deep-equals `readFolder(root).expected`.
  - **`the inventory lists every unreadable file at once`.** Make two story files mode 000 in different sits, and inject a read error halfway through one video with `failRead`. `inventory` lists all three.
  - **`a broken places list and two rows for one folder are noticed`**: a truncated `places.json`, and two list rows naming one folder. The import succeeds with both notes, and the second entry is there with its row values.
  - **`progress is heard for every file, and a signal stops the copy`.** The count of `heard` calls equals the files copied. Aborting after the second call throws `AbortError` and copies nothing further.

  Leave plan 1's tests that refuse ("importing where a store already is is refused", and the iCloud refusal) as they are. Add the notes tests rather than renaming anything.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-kept.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the rules**

- [ ] **Step 4: Run them, and the suite**

Run: `node --test test/unit/store-kept.test.ts test/unit/store-import.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src test/unit
git commit -m "feat(store): import keeps every file, notes oddities"
```

---

### Task 3: The move engine

**Files:**
- Create: `src/main/store/move.ts`
- Modify: `src/shared/types.ts`
- Test: `test/unit/store-move.test.ts`

**Interfaces:**
- Consumes:
  - From Task 2: `readFolder`, `FolderPlan`, `inventory`, `importFolder`, `Noticed`.
  - From plan 1:
    - `storeState`, `openStore`, `checkPlace` and `INCOMING` (`paths.ts`)
    - `readStore`
    - `StoreBackend` and its `links` (a `LinkBook`), plus `FolderBackend(...).links`
    - `sameBytes`
    - `mayBeInCloud`
- Produces, in `src/shared/types.ts`:

```ts
export interface MovePlan {
  sits: number; stories: number; photos: number; shared: number; onlyHere: number; kept: number;
  need: number;             // bytes of free space the move needs, as the Global Constraints define
  free: number;             // bytes free where the store goes
  minutes: number;          // estimate, at least 1
  blocked: string[];        // reasons the move can't start, for people; empty means it can
  noticed: Noticed[];
}
export type MoveProgress = { step: 'looking' | 'copying' | 'checking'; done: number; of: number };
export type MoveResult = { ok: true } | { ok: false; why: string; handedOff: boolean };
```

  and in `move.ts`:
  - `type MoveOptions = { free?: (dir: string) => Promise<number>; home?: string; hold?: (p: MoveProgress) => Promise<void> }`. These are test seams.
    - `free` defaults to `statfs` at the nearest existing parent, and is called with the directory it measured.
    - `home` is for the iCloud test.
    - `hold` is awaited at each progress step and at the two barriers, `'before-rename'` and `'after-rename'`. It is test only, and the app passes it only from `PETSITS_MOVE_HOLD` when not packaged.
    - `MovePlan` (in `move.ts`, not sent to the page) carries its `manifest`.
  - `planMove(root: string, store: string, o?: MoveOptions & { heard?: (p: MoveProgress) => void }): Promise<MovePlan>`. It runs `inventory` first, reporting `looking` progress, and binds the plan to its manifest. It writes nothing and never throws on account of the folder. Each `blocked` line is one of these, all in the wording of the Global Constraints:
    - every `inventory` unreadable file, as "{file} can't be read."
    - not a light folder
    - in an iCloud-looking place: "The PetSits folder is in {Documents|Desktop|iCloud Drive}. Drag it into your home folder first, then open the app again."
    - store and folder overlap
    - not enough space: "There isn't enough room on this Mac. The move needs {need}, and {free} is free."
    - the store already there and not clearable: ready, newer, or damaged and active
  - `moveFolder(root: string, store: string, shown: MovePlan, o: MoveOptions & { heard?: (p: MoveProgress) => void; signal?: AbortSignal }): Promise<MoveResult>`. `shown` is the plan the page showed.
    1. **Clean up.** Remove abandoned staging folders, by the rule in the Global Constraints. Send a non-ready `store` that plan 1 made to the Trash. Stop at a damaged or unrecognised one.
    2. **Plan again, against the page.** Make the plan again with `planMove`, and give up with `blocked[0]` if anything blocks; this re-checks the space. If its manifest differs from `shown.manifest`, give up: "The PetSits folder changed since this page opened. Press Try again." A file added, removed or changed after the page appeared is never taken as the new starting point.
    3. **Import.** Create `store.moving-<pid>-<time>` holding its `.moving` marker, and run `importFolder(root, staging, { plan, heard, signal })`, reporting `copying` progress.
    4. **Check.** `checkMove(root, staging, plan, heard)`, reporting `checking` progress. `signal` is checked between files here too.
    5. **Hand off**, only if that finds nothing:
       - In one transaction, write `meta` `moved_from` (the folder's real path) and `moved_on` (`YYYY-MM-DD`), and set `ready`. Close the store.
       - `hold('before-rename')`.
       - Re-check the manifest once more, against the folder as it is now.
       - Rename the staging folder to `store`. From here the move has been handed off.
       - fsync the parent; a failure there is logged.
       - Remove `store/.moving`.
       - `hold('after-rename')`.
       - Return `{ ok: true }`.
       
       Any failure before the rename removes the staging folder and returns `{ ok: false, why, handedOff: false }`. An `ENOSPC` gives "The Mac ran out of room during the move. Nothing has changed." An `AbortError` gives "The move was stopped. Nothing has changed."
  - `checkMove(root, dir, plan, heard?): Promise<string[]>`. It returns problems for people; an empty list means the check passed. The checks:
    - `integrity_check` is `ok`, and `foreign_key_check` is empty.
    - `readStore(db)` deep-equals `plan.expected`.
    - The store's persisted rows, read by sit key and photo name, equal `plan.expected.rows`. That covers every `photos` column other than the id, including `print`, plus `sits.extra` and the other non-display `sits` columns.
    - Every sit's links, from the staging store's `LinkBook`, equal `plan`'s expected links for that sit (cloud, size, at, out and none).
    - Every `stories.body` equals the plan's exact text.
    - `odd_rows`, `odd_details`, `places` and `kept` rows equal the plan's.
    - For each row, the file its `own`, `copy`, `small` or `kept` pointer names equals, byte for byte, the source file the plan says that row's file comes from. A swapped pointer fails.
    - Every file in the manifest still has its `size`, `mtimeMs` and `ino`, and nothing has been added under the root. Otherwise: "The PetSits folder changed during the move, so the app didn't switch. Please try again."
  - The estimate: `minutes = max(1, ceil((files × 0.02 s + bytes ÷ 150 MB/s) ÷ 60))`.

- [ ] **Step 1: Write the tests** in `test/unit/store-move.test.ts`, on `rich(f)` then `light(f)`, with a temp store parent:
  - **`a light folder moves, checks out, and the folder is untouched`.** Take a snapshot of every file's bytes and the listing before the move. The move gives `{ ok: true }`, and the store is `'ready'` with `moved_from` and `moved_on` set. The snapshot is unchanged afterwards.
  - **`the plan counts what will move, what it needs, and estimates time`.** The fixture's exact counts. `need` equals the file bytes plus the allowance and the margin. `minutes >= 1`.
  - **`each check catches its own problem`.** Run one move per case, and in `hold` at `checking`, change the staging store:
    - swap two photos' cloud ids
    - swap two photos' `small` pointers, leaving both files whole
    - change a sit's `extra`
    - delete a photo row
    - truncate a small picture
    - delete a kept file
    - alter a story body by one character

    Each gives `{ ok: false }`, and `store` stays absent.
  - **`a folder with oddities moves`** (Review Focus 5). The Task 2 oddities family gives `{ ok: true }`.
  - **`there isn't room at the start: blocked, nothing made`** (Review Focus 2). `free` returns `need - 1`. `planMove` is blocked, with the amount in the line. `moveFolder` returns `{ ok: false }` with no `store.moving-*` made. `free` was called with the store's parent.
  - **`room at the plan but not at the start`.** `free` returns plenty for the first call and too little for the second. `moveFolder` is blocked before copying.
  - **`the disk fills during the copy`.** Extend the `files.ts` test seam to `failPut(n: number, code: string)`: the nth copy throws an error with that `code`. With `failPut(3, 'ENOSPC')`, the result is `{ ok: false }` with the out-of-room wording, and no staging folder is left.
  - **`a crashed move's copy is reclaimed for the retry`.** An abandoned staging folder (pid not alive) holds most of the space. `free` returns too little without it and enough with it. The move succeeds, and the abandoned folder is gone.
  - **`a handoff whose parent flush fails is still a handoff`.** An injected failure of the parent fsync after the rename gives `{ ok: true }`, with the store in place.
  - **`a kill leaves states the next move recovers from`** (Review Focus 1). Build each state by hand, then run `moveFolder`, which succeeds:
    - a part-filled staging folder
    - a staging folder whose store is marked ready but wasn't renamed
    - a non-ready `store`

    One more state: `store` renamed and ready but not marked active. There, `moveFolder` is blocked, and `chooseBackend` opens the store (asserted in Task 4).
  - **`the folder changing during the move stops the switch`** (Review Focus 4). Run one move per case:
    - remove a file after `planMove` and before `moveFolder`: refused as "changed since this page opened"
    - in `hold`, add a file at `copying`
    - in `hold`, rewrite one story at `checking`, after its bytes were compared
    - in `hold('before-rename')`, change a file

    Each gives the "changed" wording, and `store` stays absent.
  - **`store and folder can't overlap`.** A store path inside the folder is blocked, and so is the reverse. Nothing is written to the folder.
  - **`a folder in an iCloud-looking place is told how to move it`**, using a fake `home`.
  - **`only the move's own abandoned staging is removed`.** Each of these survives cleanup:
    - `store.moving-backup`, with a `.moving` marker naming this store
    - a `store.moving-1-2` whose marker names another folder
    - a `store.moving-<pid>-1` whose pid is alive (the test's own)
    - a `store` holding a foreign SQLite file at version 0, which also blocks the move with the "ask for help" line

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-move.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `move.ts` and the types**

- [ ] **Step 4: Run them, and the suite**

Run: `node --test test/unit/store-move.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src test/unit/store-move.test.ts
git commit -m "feat(store): move a light folder into the store"
```

---

### Task 4: Startup, the single move, the handoff and fresh installs

**Files:**
- Modify: `src/main/data/choose.ts`, `src/main/main.ts`, `src/main/settings.ts`, `src/shared/types.ts`, `src/preload/preload.ts`
- Test: `test/unit/store-startup.test.ts`, and the whole e2e suite (some existing tests are affected; see Step 4)

**Interfaces:**
- Consumes: `planMove` and `moveFolder` (Task 3); plan 1's `chooseBackend`, `startStore`, `useStore`, `openTheStore`, `folderOnly` and `using`; `settings.chosenRoot`, `settings.markStoreActive` and `settings.getRoot`.
- Produces:
  - `settings.firstLaunch(): boolean`. It reports whether `settings.json` didn't exist when the module loaded, and is read before anything writes it.
  - `Choosing` gains these fields, and `root` becomes lazy: it is called only when the store isn't ready, so a ready store never looks at the folder.
    - `light: (root: string) => boolean`, true when the folder exists and has `Light folder.json`
    - `first: boolean`
    - `found: (root: string) => boolean`, true when anything exists at `root`
  - `chooseBackend` can now also return:
    - `{ move: string }`, the folder's root: when the store is absent, or not ready and not active, and `light(root)` is true
    - `{ fresh: true }`: when `first` is true, `found(root)` is false for every candidate, and the store is absent
  - `LoadResult` gains `{ ok: false; reason: 'move'; plan: MovePlan; where: string; moving?: MoveProgress; result?: MoveResult }`.
  - `Api` gains:
    - `moveStart(): Promise<MoveResult>`, with `move-progress` events
    - `moveLater(): Promise<LoadResult>`
    - `movePlanAgain(): Promise<LoadResult>`

Rules in `main.ts`:
- **Planning.** The plan is made once per launch, at the first `'move'` answer, and kept. `movePlanAgain` remakes it.
- **The move in flight.** One `moving: Promise<MoveResult> | null` per launch.
  - `moveStart` returns the running promise if there is one.
  - While it runs, `load()` answers `'move'` with the latest `moving` progress.
  - Once it has finished, `load()` answers with `result` until the page moves on.
  - `moveLater`, `choose-folder` and `movePlanAgain` refuse while it runs.
- **The folder is looked at only when needed.** In the real `load()`, `settings.getRoot()` is called only inside the folder branch, after the store has been found not ready. A ready store never probes a folder path, including the `likely()` candidates.
- **`moveStart`.**
  1. `finishDelete()`.
  2. `moveFolder(root, storeDir, plan, { trash: shell.trashItem, heard, hold, signal })`.
     - `heard` sends `move-progress`.
     - `signal` comes from a main-owned `AbortController`, aborted on `before-quit` and when the window closes.
     - Before the rename, an abort ends the move as "stopped"; after it, the handoff completes.
  3. On `{ ok: true }`, in this order:
     1. Set `using = 'store'`.
     2. Construct the `StoreBackend` and call `useStore`.
     3. Set `cloud.is = false`.
     4. Start `fillSmalls()` for the new backend.

     Any exception or problem from steps 2 to 4 answers `{ ok: false, why, handedOff: true }`. `using` stays `'store'`, so `load()` goes to `loadStore()` and its store problem page with Try again. A focus reload or a retry can never reach the folder.
  4. On a failure before the rename, answer it. `using` stays null, and the folder stays in charge.
- **`moveLater`**: `using = 'folder'` for this launch, and the folder's normal load.
- **`{ fresh: true }`**: decided before the window loads, single-flight, with the `fresh` record described in the Global Constraints. Make an empty store in a staging folder (migrate, set `ready`), rename it to `store`, then `useStore`.
- **Activation outside the queue.** The settings write in `markStoreActive` uses the `oneAtATime` queue. Never call it from inside a queued function.
- **Progress in the page.** `preload.ts` exposes `onMoveProgress(cb: (p: MoveProgress) => void): () => void`, where the returned function unsubscribes, as the existing event bridges do.
- **Test traps.** `PETSITS_ROOT_TRAP=1` makes `settings.getRoot()` throw. It is read only when the app isn't packaged, and is used by Task 7's restart test.

- [ ] **Step 1: Write the unit tests** in `store-startup.test.ts`, each calling `chooseBackend` with stubs:
  - `a light folder with no store is offered the move`
  - `a full folder with no store carries on as a folder`
  - `a ready store never looks at the folder`: `root` throws if it is called. The real `load()` path is proven in Task 7 with `PETSITS_ROOT_TRAP`.
  - `a store renamed but not marked active is opened` (Review Focus 1)
  - `a fresh store only on a first launch with nothing found`
  - `a folder found before, now gone, gives today's page, never a fresh store` (Review Focus 3)
    - with `first` false and `chosen` unset (a `likely()` folder that was renamed)
    - with `first` false and `chosen` set
    - with `first` true but something at the root (`found` true)

    Each one returns the folder result (null, which leads to today's "missing" or "gone" page), never `{ fresh }`.
  - Plan 1's startup tests stay.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-startup.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `choose.ts`, `settings.ts`, `main.ts` and `preload.ts`**

- [ ] **Step 4: Fix the e2e tests this changes, and run the suite.** Light-folder e2e tests now meet the move page; one example is `photos-library.test.ts:193`. Give `test/e2e/app.ts` a `startFolder(t, env, flags)` and `prepareFolder(t, o)`. For a light folder they press "Not now" on the move page before returning, and otherwise they behave as `start` and `prepare` do today. Use them in each affected test. Don't change those tests' assertions.

Run: `node --test test/unit/store-startup.test.ts && npm run build && npm run typecheck && npm test && npm run test:e2e`
Expected: PASS. The known publish scroll test may fail as it does on main (to-do 35); name it if it does.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat(store): offer the move, one at a time"
```

---

### Task 5: The move page

**Files:**
- Create: `src/ui/owner/move.ts`
- Modify: `src/ui/owner/owner.ts` (`accept` routes a `'move'` result here), `src/ui/owner/owner.css` (only if needed; follow `.welcome`)
- Test: `test/e2e/move.test.ts`

**Interfaces:**
- Consumes: the `'move'` `LoadResult`, `MovePlan`, `MoveProgress` and `MoveResult`; `api.moveStart`, `api.moveLater`, `api.movePlanAgain` (Task 4).
- Produces: `movePage(r: Extract<LoadResult, { reason: 'move' }>): HTMLElement`.

The page uses the layout and classes of `welcome.ts`. Its copy, word for word:
- **Title:** "Moving your sits into the app".
- **Opening lines:**
  - "Our Pet Sits is moving your stories and photos into a safe place of its own on this Mac, so you won't need to look after the PetSits folder any more."
  - "Your PetSits folder won't be changed or deleted. It stays as it is, as a copy to fall back on."
  - "It will move {sits} sits, {stories} stories and {photos} photos. It should take about {minutes} minute(s)." Write "minute" when the estimate is 1.
- **When `noticed` isn't empty:** "A few things looked odd, and they'll be moved as they are:" followed by a list of each `what`. With more than 3, the list is collapsed under "Show them".
- **When `blocked` isn't empty:** "The move can't start yet:" followed by the list. The main button is disabled, and a "Try again" button calls `movePlanAgain`.
- **Buttons:** "Move my sits" (the main button) and "Not now". The hint under "Not now" is "The app opens the folder as before. It will ask again next time."
- **While the plan is made:** reading every file can take a minute on a big folder, so the first load shows "Looking at the PetSits folder: {done} of {of}" until the plan is ready. This uses `MoveProgress` with `step: 'looking'`; add `'looking'` to the type.
- **While moving:** the buttons go, and the progress line reads "Moving: {done} of {of}", then "Checking everything arrived: {done} of {of}". The page sets `aria-busy`. A reload during the move, such as on window focus, draws this same progress view from `moving`.
- **On `{ ok: true }`:** "Your sits have moved." followed by a "Carry on" button that reloads into the timeline.
- **On `{ ok: false, handedOff: false }`:** "The move didn't finish, so nothing has changed. The app carries on with the PetSits folder." Then `why`, then the buttons "Try again" (`movePlanAgain`) and "Not now".
- **On `{ ok: false, handedOff: true }`:** reload. The store problem page from plan 1 follows.

- [ ] **Step 1: Write the e2e tests** in `test/e2e/move.test.ts`, using a `prepareLight(t)` helper added to `app.ts`. It is `prepare` in folder mode, with `light()` (Task 2's helper) run on the family.
  - `the move page says what will happen, and Not now opens the folder`
  - `oddities are listed, and the button still works`: the Task 2 oddities family. Press "Move my sits" and reach "Your sits have moved." (Review Focus 5)
  - `the page has no accessibility faults` (`faults(page)`)

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && npm run test:e2e:files -- test/e2e/move.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the page and its route**

- [ ] **Step 4: Run them**

Run: `npm run build && npm run test:e2e:files -- test/e2e/move.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/owner test/e2e
git commit -m "feat(move): the page that moves her sits"
```

---

### Task 6: Settings and pages in store mode, and the full-folder note

**Files:**
- Modify: `src/ui/owner/advanced.ts`, `src/ui/owner/photos-dialogs.ts`, `src/main/main.ts`, `src/shared/types.ts`, `src/preload/preload.ts`
- Test: `test/e2e/store.test.ts` (replace the `:227` assertion that Advanced is absent), `test/e2e/settings.test.ts`

**Interfaces:**
- Consumes: `inStore()` (`owner.ts`); `meta` `moved_from` and `moved_on` (Task 3); `photosState().light`.
- Produces: `api.oldFolder(): Promise<{ where: string; on: string } | null>` and `api.showOldFolder(): Promise<void>`. The latter reveals `moved_from` in Finder and never opens it or writes to it.

Rules:
- **Advanced in store mode** shows again, with these sections:
  - "Moving to a new Mac": "If you use Apple's Migration Assistant, your stories and photos come across with everything else, and there is nothing to do here. Setting up a new Mac from scratch will be possible from here in a later version."
  - "Your old PetSits folder", when `oldFolder()` answers: "The app doesn't use it any more. It is kept as it was on {on}, in case you need it." With a "Show it in Finder" button.

  It has no "Make a light folder" and no "Show the PetSits folder".
- **Advanced in folder mode, for a full folder** (`light` false), adds: "This folder keeps every photo as a file, so it stays as it is. The app can move a light folder into its own store." Everything else is as today.
- **The Photos card, "Your Photos library"** (`photos-dialogs.ts:627-631`), in store mode:
  - "The app keeps a small picture of every photo. The full photos come from the Photos app on this Mac."
  - Without access: "The app keeps a small picture of every photo. Connect to Photos to see them in full."
- **The connect dialog** (`photos-dialogs.ts:203`), in store mode: "There is nothing to look for yet. Check for photos, beside the dates of an entry, finds ones to add."
- **`main.ts:89,93`** ("The PetSits folder isn't open."): in store mode, "The app's data isn't open yet."

- [ ] **Step 1: Write the tests**
  - In `store.test.ts`, replacing the `:227` assertion:
    - `Advanced in store mode explains moving and shows the old folder`: after a move, both headings are there. "Show it in Finder" calls the stubbed `shell.showItemInFolder` with the folder path.
    - `the Photos card speaks of the app, not a folder`
  - In `settings.test.ts`, add `a full folder is told why it stays a folder`. The folder-mode tests of the moving note and Make a light folder stay as they are.

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && npm run test:e2e:files -- test/e2e/store.test.ts test/e2e/settings.test.ts`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run them**

Run: `npm run build && npm run test:e2e:files -- test/e2e/store.test.ts test/e2e/settings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src test/e2e
git commit -m "feat(store): settings speak of the app, not a folder"
```

---

### Task 7: The move end to end

**Files:**
- Modify: `test/e2e/app.ts` (the hold, `connected` starting at the move page), `test/e2e/move.test.ts`
- Test: the whole suite

**Interfaces:**
- Consumes: everything above. From plan 1: `prepare`, `launch` (with `expect`), `connected(t, { prepared, site })`, `siteFaults`, and `r.app.process()`.
- Produces:
  - `launch` accepts `o.hold?: { step: 'copying' | 'checking' | 'before-rename' | 'after-rename'; at?: number }`. This sets `PETSITS_MOVE_HOLD` to `step:at`. At that point the app writes `held` to stdout and waits `PETSITS_MOVE_HOLD_MS` milliseconds (default: until killed) before carrying on. Both are read only when the app isn't packaged.
  - `connected` accepts `o.expect`, so it can start at the move page.
  - For `prepareLight` only, the e2e Trash stub's folder is outside the family folder, so a snapshot of the folder isn't changed by it. Every other preparation keeps `<family.root>/Trash`, which existing tests read.

Tests in `test/e2e/move.test.ts`. Each one takes a snapshot of the folder (bytes and listing) before it starts:
- **`pressing Move my sits moves them, and the timeline then comes from the store`.**
  - Press "Move my sits", wait for "Your sits have moved.", then press "Carry on". The globe page shows, and `window.petsits.load()` gives `where: 'store'`.
  - The folder snapshot is unchanged.
  - `launch` again on the same `Prepared`. It opens straight into the store, with no move page.
- **`killed while copying, while checking, or just before the handoff, the page comes back`** (Review Focus 1). For each of `copying:2`, `checking:2` and `before-rename`:
  - Wait for `held`, then `r.app.process().kill('SIGKILL')`, and wait for the process to exit.
  - Relaunch with `expect` set to the move page. The folder snapshot is unchanged, and no `store` folder exists.
  - Move again; it succeeds.
- **`killed just after the handoff, the next launch opens the store`.** Hold at `after-rename`, kill, and wait for exit. Relaunch with `PETSITS_ROOT_TRAP=1`. It opens straight into the store, so the folder was never probed, and `where` is `'store'`.
- **`a window focus during the move shows progress, and a second start does nothing more`.**
  - Hold at `copying:2`, then emit a focus on the window. The page still shows progress, and there is no "Move my sits" button.
  - Call `window.petsits.moveStart()` a second time. It resolves to the same result as the first.
  - Release by letting the hold time out; give it a short `PETSITS_MOVE_HOLD_MS` in tests. The move succeeds exactly once, and only one staging folder was ever made.
- **`after the move, the publish record carries across, and publishing sends nothing again`.**
  1. With a shared `Prepared` and site, publish from the light folder in folder mode. Use `connected` with `expect` set to the move page, then press "Not now". Then quit.
  2. Relaunch on the same `Prepared` and site, and move.
  3. With the site made unreachable by `siteFaults`, the main publish button's subtitle shows the earlier publication, "no changes since". That text comes from `siteInfo()` (`src/ui/owner/publish/since.ts`).
  4. Make the site reachable again and publish once more. The site's names are equal, and the stand-in's `uploads` count hasn't changed.
- **`a fresh install killed after its first settings write still opens an empty store`.** Hold the fresh store's creation with `before-rename`, kill, and relaunch. The empty store opens; the folder page doesn't show.
- **`a fresh install with no folder opens an empty store`.** Use `prepare` with no family folder, no settings.json, and `PETSITS_DIR` pointing at a path that doesn't exist. Assert before launch that neither exists. The globe page shows with no sits, and `where` is `'store'`.
- **`an earlier launch with the folder gone never makes an empty store`** (Review Focus 3). Write a settings.json with no root, point `PETSITS_DIR` at a missing path, and launch. Today's "Where is the PetSits folder?" page shows, and no `store` folder exists.

- [ ] **Step 1: Add the hold and the helpers, then write the tests**

- [ ] **Step 2: Run them**

Run: `npm run build && npm run test:e2e:files -- test/e2e/move.test.ts`
Expected: PASS.

- [ ] **Step 3: Run the whole suite**

Run: `npm run lint && npm run build && npm run typecheck && npm test && npm run test:site && npm run test:e2e`
Expected: PASS. The known publish scroll test may fail as it does on main (to-do 35); name it if it does.

- [ ] **Step 4: Commit**

```bash
git add src test
git commit -m "test(move): the move end to end"
```
