# The Move (plan 2 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first time the updated app opens on her Mac, it shows one page, and one button moves her light folder into the app's store, checks it against the folder and only then switches to it, leaving the folder exactly as it was.

**Architecture:** A move engine in `src/main/store/move.ts` builds the store in a staging folder beside `userData/store`, using plan 1's importer made tolerant, checks it against the folder, marks it ready and renames it into place. Startup gains a `'move'` load result for a light folder with no active store. The page that answers it is new, in `src/ui/owner/move.ts`. After a successful move the app switches to the store in the same session. Settings, the welcome pages and the e2e default catch up with store mode.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`, sections "The move", "The builder's calls" and "Development and tests", plus the "Carry to plan 2" notes from plan 1's build in `.superpowers/brainstorm/data/recon.md` (main checkout). Plan 1 is merged (`cc15b08`); its store, runner, importer and startup are described in `docs/superpowers/plans/2026-12-25-store-1-the-store.md`.

## Global Constraints

- Everything in plan 1's Global Constraints still holds, in particular:
  - `node:sqlite` only at run time.
  - The pragmas.
  - Synchronous transaction bodies.
  - The one `oneAtATime` queue, with no queued call nesting another.
  - Picture files written via `.incoming`, then fsync, then rename, then the commit.
  - Nothing deleted for good.
  - Nothing under `src/main/store` or `src/main/data` imports `electron`.
  - `src/ui/core` unchanged.
- The move never writes to, renames or deletes anything in her folder. A test compares every file's bytes, and the folder's listing, before and after.
- A shipped migration is never edited; `0001-first.ts` stays byte for byte (the golden checksum test). New tables come in `0002-kept.ts`.
- The store becomes the one the app uses only after every check passes: `meta.ready` set, the staging folder renamed to `store`, then `settings.markStoreActive()`. Until then the folder stays in charge.
- A move that stops part way (a quit, a crash, the Mac sleeping) leaves `store` untouched. The next launch shows the move page again, and the move starts again from a clean staging folder. Running it twice ends the same as running it once.
- The importer never refuses her real data over something the folder reader tolerates. It keeps a verbatim copy of every non-picture file of the folder in the store, and lists what it noticed. Only a file it cannot read at all stops a move.
- The move is offered only for a light folder (`Light folder.json` at the root, `src/main/light.ts:13`) that is outside iCloud Drive (`mayBeInCloud`, `src/main/cloud.ts:11`). A full folder, or one in iCloud Drive, carries on in folder mode as today.
- The app creates an empty store by itself only when there is no folder at all and none was ever chosen (`settings.chosenRoot()` unset). A chosen folder that has gone missing shows today's "The PetSits folder has moved" page, never an empty store.
- Page wording is plain, in short sentences, in the voice of `src/ui/owner/welcome.ts`. The page never says "database", "SQLite" or "migration".
- Commits: `type(scope): description`, lower case, at most 52 characters; body only `- ` bullets, at most 5, lower case, at most 72 characters; no trailers. One `git commit` per Bash call. Implementers leave changes uncommitted; the controller commits.

## Review Focus

1. **The move is cut short.** She quits, the Mac sleeps, or the app crashes during the move. The next launch shows the move page again, the folder is byte-for-byte unchanged, nothing named `store` exists yet, and a second move succeeds. Test in Tasks 3 and 7.
2. **Too little disk space.** The page says so before anything is copied, naming how much is needed, and the button is disabled. Test in Task 3.
3. **The folder isn't there at the first launch of this version.** It might be on a drive that isn't plugged in, or renamed. The app shows today's folder pages and never makes an empty store. Test in Task 4.
4. **A file changes or vanishes in the folder during the move**, for example in Finder. The check catches it, nothing is switched, and the page says the move didn't finish. Test in Task 3.
5. **Her data has oddities the folder reader tolerates.** These include a pet "same as" one not in the list, a duplicate pet id, two names that differ only in Unicode form, a bad `places.json` point, and a stray file in a sit's folder. The move goes ahead, keeps the original files verbatim, and lists what it noticed. Test in Task 2.

---

## File Structure

- `src/main/store/migrations/0002-kept.ts`: the `kept` table. `index.ts` lists it.
- `src/main/store/import.ts`: tolerant reading, kept files and notes (modified).
- `src/main/store/move.ts`: `planMove`, `moveFolder`, `checkMove`. These look at the folder, build the store in staging, check it and put it in place.
- `src/main/data/choose.ts`, `src/main/main.ts`: startup offers the move, handles fresh installs, and switches to the store after a move.
- `src/shared/types.ts`: `MovePlan`, `MoveProgress`, the `'move'` load result, and the Api additions.
- `src/preload/preload.ts`: the new channels.
- `src/ui/owner/move.ts`: the move page.
- `src/ui/owner/welcome.ts`, `owner.ts`, `advanced.ts`, `photos-dialogs.ts`: store-mode wording and the Advanced card.
- `test/unit/store-kept.test.ts`, `store-move.test.ts`, and `store-startup.test.ts` (extended).
- `test/e2e/app.ts` (light-folder helper, and store mode as the default), `test/e2e/move.test.ts`.

---

### Task 1: Migration 2, a table for the files kept verbatim

**Files:**
- Create: `src/main/store/migrations/0002-kept.ts`
- Modify: `src/main/store/migrations/index.ts`, `test/unit/store-schema.test.ts`
- Test: `test/unit/store-schema.test.ts`, `test/unit/store-runner.test.ts` (the `upgradeCheck` helper)

**Interfaces:**
- Consumes: `MIGRATIONS`, `LATEST`, `upgradeCheck`, `sha256` (plan 1).
- Produces: `LATEST = 2`, and the table below. Every later task writes kept files into it.

```sql
CREATE TABLE kept(
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,   -- relative to the folder's root, as the folder had it, with '/' between parts
  file TEXT NOT NULL,          -- kept/<id><ext> in the store
  size INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('list', 'paper', 'other'))
);
```

`list` covers `timeline.csv`, `places.json`, `Pets.json`, `Light folder.json`, and every `Photo details.json` and `Photos library.json`. `paper` covers the papers (`light.ts:35-54`). `other` covers any other non-media file in the root or a dated folder.

- [ ] **Step 1: Write the tests.** In `store-schema.test.ts`:
  - The golden list gains `0002-kept` with its SHA-256.
  - `the second migration adds kept and nothing else`: the table list after migrating is plan 1's plus `kept`.

  With `upgradeCheck` in `store-runner.test.ts`:
  - `a populated store at version 1 upgrades to 2 with every value`: fill version 1 using `rich(f)` imported into a store, upgrade, and compare every row of every version-1 table.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-schema.test.ts test/unit/store-runner.test.ts`
Expected: FAIL. There is no 0002 yet.

- [ ] **Step 3: Write `0002-kept.ts` and add it to `index.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-schema.test.ts test/unit/store-runner.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store/migrations test/unit/store-schema.test.ts test/unit/store-runner.test.ts
git commit -m "feat(store): migration 2 keeps the folder's own files"
```

---

### Task 2: A tolerant import that keeps every file and says what it noticed

**Files:**
- Modify: `src/main/store/import.ts`, `src/main/light.ts` (export `papers`)
- Test: `test/unit/store-kept.test.ts`, `test/unit/store-import.test.ts` (existing refusal tests change to expect notes)

**Interfaces:**
- Consumes: `importFolder` and `readFolder` (`import.ts`), `putFile`, `papers` from `light.ts`.
- Produces:
  - `type Noticed = { file: string; what: string }`. `file` is relative to the folder's root, and `what` is a sentence for people.
  - `importFolder(root, dir, opts?: { ready?: boolean; afterRows?: () => void }): Promise<{ sits: number; photos: number; files: number; kept: number; noticed: Noticed[] }>`. The signature is otherwise unchanged.
  - `readFolder(root): Promise<FolderPlan>`, exported for Task 3. `FolderPlan` gains `kept: { from: string; path: string; kind: 'list' | 'paper' | 'other' }[]` and `noticed: Noticed[]`.
  - `class Unreadable extends Error { file: string }`. This is thrown for a file that exists but can't be read or parsed at all. It is the only refusal left besides plan 1's "already a store" and iCloud refusals.

Rules for what was a refusal and is now a note (the original file is kept verbatim either way):
- A pet whose `sameAs` names a pet not in the list is kept, with `same_as` null. Noticed: "The pet {name} was joined to one that isn't in the list, so they are kept apart."
- A pet id given twice: the first record is kept. Noticed.
- A pet record with no name, kind, or a breed that isn't text: kept with what can be read (`name` empty becomes `''`, a missing kind becomes `'Pet'`). Noticed.
- A bad `places.json` point is left out. Noticed.
- Two files, or two links, whose names differ only in Unicode form: the second gets ` (2)` before its ending, as `addAll` names clashes. Noticed. Its details stay with whichever photo `D.match` gives them.
- A link key that isn't a photo this app can keep is left out of `photos`. Noticed.
- A JSON file that can't be parsed throws `Unreadable`. So does a list or story that can't be read, and a picture file that can't be copied.

Kept files:
- Every file under the root that isn't one of these is copied into `kept/<id><ext>` with a `kept` row:
  - a media file in `All images`, `Selected images` or `Small pictures`
  - inside `Backups/` or `Trash/`
  - a dotfile
- Kinds are as listed in Task 1. Papers are found with the now-exported `papers()`.
- Kept files are copied with `putFile` before the rows commit, like the pictures.

- [ ] **Step 1: Write the tests.** In `test/unit/store-kept.test.ts`, on `rich(f)` plus a `light(f)` helper that turns the family into a light folder. The helper writes `Light folder.json`, moves selected photos' files into `Selected images` with no All file and adds link records. Put it in `test/unit/backends.ts`. Cases:
  - `every non-picture file of the folder is kept byte for byte`: `timeline.csv`, `places.json`, `Pets.json`, `Light folder.json`, each sit's `Photo details.json` and `Photos library.json`, a paper `Timeline/Introduction/Our first year.txt`, and a stray `notes.rtf` in a sit folder. Each has a `kept` row with the right `kind`, and its `kept/` file's SHA-256 equals the original's. A file in `Backups/` is not kept.
  - `oddities are noticed, not refused`: one family holding all of these:
    - a dangling `sameAs`
    - a duplicate pet id
    - a pet with no name
    - a bad `places.json` point
    - two All images files `café.jpg` (NFC) and `café.jpg` (NFD)
    - a link key `notes.txt`

    The import succeeds. `noticed` names each, with its `file`. The store loads, and the NFD photo is there as `café (2).jpg`.
  - `a file that can't be read stops the import, naming it`: `Pets.json` not JSON; separately, a story with mode 000. Each throws `Unreadable` with that file.

  In `store-import.test.ts`, change the existing tests that expected those refusals so they expect notes. Their names stay, with "is refused" becoming "is noticed".

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-kept.test.ts test/unit/store-import.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the rules in `import.ts`, and export `papers` from `light.ts`**

- [ ] **Step 4: Run them, and the rest**

Run: `node --test test/unit/store-kept.test.ts test/unit/store-import.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit
git commit -m "feat(store): import keeps every file, notes oddities"
```

---

### Task 3: The move engine

**Files:**
- Create: `src/main/store/move.ts`
- Test: `test/unit/store-move.test.ts`

**Interfaces:**
- Consumes: `readFolder`, `importFolder`, `Unreadable`, `Noticed` (Task 2); `storeState`, `openStore`, `checkPlace` (plan 1, `paths.ts`); `readStore`; `isLight` logic (`Light folder.json`); `mayBeInCloud`; `L.readLibrary`; `sameBytes`.
- Produces, in `src/shared/types.ts` so the page can use them:

```ts
export interface MovePlan {
  sits: number; stories: number; photos: number; shared: number; onlyHere: number; kept: number;
  bytes: number;            // to copy (clones count, since a clone may still need room on another disk)
  free: number;             // bytes free where the store goes
  minutes: number;          // estimate, at least 1
  blocked: string[];        // reasons the move can't start, for people; empty means it can
  noticed: Noticed[];
}
export type MoveProgress = { step: 'copying' | 'checking'; done: number; of: number };
export type MoveResult = { ok: true } | { ok: false; why: string };
```

  and in `move.ts`:
  - `planMove(root: string, store: string): Promise<MovePlan>`. It reads the folder with `readFolder`, writing nothing. It never throws for the folder's sake. `Unreadable` becomes a `blocked` line naming the file, and so do these:
    - not a light folder
    - in iCloud Drive
    - not enough free space (`fs.statfs` of the store's parent; needs `bytes` plus 10%)
    - a ready store already in place
  - `moveFolder(root: string, store: string, o: { trash: (file: string) => Promise<void>; heard?: (p: MoveProgress) => void; signal?: AbortSignal }): Promise<MoveResult>`:
    1. Plan again, and give up with `blocked[0]` if anything blocks.
    2. Clear any `store.moving-*` sibling folder and any non-ready `store` (leftovers from a stopped move or from development). Send each to the Trash with `o.trash`; never delete.
    3. `importFolder(root, staging)` into `store.moving-<pid>-<time>`, reporting `copying` progress.
    4. `checkMove(root, staging)`.
    5. Only if that finds nothing: in one transaction, write `meta` `moved_from` (the folder's path) and `moved_on` (`YYYY-MM-DD`) and set `ready`. Then close, rename the staging folder to `store`, and fsync the parent.
    
    It does not mark the store active; its caller does (Task 4). Any failure leaves `store` absent, trashes the staging folder, and returns `{ ok: false, why }`.
  - `checkMove(root: string, dir: string): Promise<string[]>`. It returns problems for people, and an empty list means all is well. The checks:
    - `integrity_check` is `ok`, and `foreign_key_check` is empty.
    - The counts of sits, stories, photos, shared photos, small pictures, `odd_rows`, `odd_details` and `kept` equal what `readFolder(root)` finds now.
    - Every `own`, `copy`, `small` and `kept` file equals its source byte for byte (`sameBytes`).
    - `readStore` gives the same entries as `readLibrary(root)`, field by field, by the same rules as plan 1's parity test.

    Read the folder again here, so a file that changed during the move is caught (Review Focus 4).
  - The estimate: `minutes = max(1, ceil((files × 0.02 s + bytes ÷ 150 MB/s) ÷ 60))`.

- [ ] **Step 1: Write the tests** in `test/unit/store-move.test.ts`, on `light(rich(f))` with a temp store parent:
  - `a light folder moves, checks out, and the folder is untouched`:
    - Snapshot every file's bytes and the folder listing before the move.
    - `moveFolder` gives `{ ok: true }`, and `storeState(store)` is `'ready'`.
    - The snapshot is equal after the move.
    - `readStore` matches `readLibrary`.
  - `the plan counts what will move and estimates time`: exact counts for the fixture, and `minutes >= 1`.
  - `a full folder is not offered the move`, and `a folder in iCloud Drive is not offered the move` (with a fake home): `blocked` names each.
  - `not enough space blocks the move before anything is copied` (Review Focus 2): stub the free-space reader as a `planMove` option `free?: () => Promise<number>`. The result is `blocked`, and no staging folder is made.
  - `a move cut short leaves no store, and the next one succeeds` (Review Focus 1): `heard` throws on the third `copying` report. `store` is absent, the staging folder is in the Trash stub, and the folder is unchanged. A second `moveFolder` succeeds.
  - `a file that changes during the move is caught` (Review Focus 4): in `heard` at `checking`, rewrite one story file. The result is `{ ok: false }`, and `store` is absent.
  - `a leftover not-ready store is put in the Trash before moving`.
  - `moving twice ends the same as once`: move, record a snapshot of every table, then `moveFolder` again. It is blocked as "already moved", and nothing changes.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-move.test.ts`
Expected: FAIL. There is no `move.ts` yet.

- [ ] **Step 3: Implement `move.ts`, and the types in `src/shared/types.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-move.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store/move.ts src/shared/types.ts test/unit/store-move.test.ts
git commit -m "feat(store): move a light folder into the store"
```

---

### Task 4: Startup offers the move, and a fresh install starts empty

**Files:**
- Modify: `src/main/data/choose.ts`, `src/main/main.ts`, `src/shared/types.ts`, `src/preload/preload.ts`
- Test: `test/unit/store-startup.test.ts`

**Interfaces:**
- Consumes: `planMove`, `moveFolder` (Task 3); `chooseBackend`, `startStore`, `useStore`, `openTheStore` (plan 1); `settings.chosenRoot`, `settings.markStoreActive`.
- Produces:
  - `LoadResult` gains `{ ok: false; reason: 'move'; plan: MovePlan; where: string }`.
  - `Api` gains:
    - `moveStart(): Promise<MoveResult>`, with `move-progress` events carrying `MoveProgress`
    - `moveLater(): Promise<LoadResult>`: the folder's timeline, for this launch only
  - `Choosing` gains `light: (root: string) => boolean` and `chosen: boolean`. `chooseBackend` returns `{ move: string }` (the root) when the store is absent or not ready, `active` is false and `light(root)` is true. It returns `{ fresh: true }` when no folder is found and `chosen` is false.

Rules:
- On the first load, a `{ move: root }` answer gives `reason: 'move'`, with `planMove(root, storeDir)`, and `using` stays null. That way `moveLater` can still choose the folder and a later `load()` can still choose the store.
- `{ fresh: true }`: create an empty store at `storeDir` (migrate, set `ready`), mark it active, and use it.
- `moveStart`, in this order:
  1. `finishDelete()`.
  2. `moveFolder(root, storeDir, { trash: shell.trashItem, heard })`, sending `move-progress`.
  3. On `{ ok: true }`: `useStore(new StoreBackend(...))`, which marks the store active. Set `using = 'store'`, set `cloud.is = false`, stop any `fillSmalls` run for the old backend, then answer `{ ok: true }`.
  4. On failure, answer the result and leave everything as it was.
- `moveLater`: `using = 'folder'` for this launch and the folder's normal load. The move page comes back at the next launch.
- A full folder, or a folder in iCloud Drive: as today. `light()` returns false for a folder in iCloud Drive.

- [ ] **Step 1: Write the tests** in `store-startup.test.ts` (pure `chooseBackend`):
  - `a light folder with no store is offered the move`
  - `a full folder with no store carries on as a folder`
  - `a light folder in iCloud Drive carries on as a folder`
  - `no folder and none ever chosen starts a fresh store`
  - `a chosen folder that has gone never starts a fresh store` (Review Focus 3): `chosen` is true and `root()` doesn't exist, so the folder path is taken and gives null, as today, never `{ fresh }`
  - `a ready store still wins, and an active store never falls back` (plan 1's tests stay)

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-startup.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `choose.ts` and the `main.ts` and `preload.ts` wiring**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-startup.test.ts && npm run build && npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src test/unit/store-startup.test.ts
git commit -m "feat(store): offer the move; a fresh install starts empty"
```

---

### Task 5: The move page

**Files:**
- Create: `src/ui/owner/move.ts`
- Modify: `src/ui/owner/owner.ts` (`accept`: a `'move'` result shows the move page), `src/ui/owner/owner.css` (only if needed; follow `.welcome`)
- Test: `test/e2e/move.test.ts` (Task 7 adds the rest of this file)

**Interfaces:**
- Consumes: `LoadResult` with `'move'`, `MovePlan`, `MoveProgress`, `api.moveStart`, `api.moveLater` (Task 4).
- Produces: `movePage(r: Extract<LoadResult, { reason: 'move' }>): HTMLElement`.

The page, laid out like `welcome.ts` (the same classes and heading level). This is the exact copy:
- Title: "Moving your sits into the app".
- "Our Pet Sits is moving your stories and photos into a safe place of its own on this Mac, so you won't need to look after the PetSits folder any more."
- "Your PetSits folder won't be changed or deleted. It stays as it is, as a copy to fall back on."
- "It will move {sits} sits, {stories} stories and {photos} photos. It should take about {minutes} minute(s)." Use "minute" when the estimate is 1.
- When `noticed` isn't empty: "A few things looked odd, and they'll be moved as they are:", then the list of `what`, collapsed under "Show them" when there are more than 3.
- When `blocked` isn't empty: "The move can't start yet:", then the list. The main button is disabled. "Try again" reloads.
- Buttons: "Move my sits" (main) and "Not now". The hint under "Not now" reads: "The app opens the folder as before. It will ask again next time."
- While moving: the buttons go, and a progress line reads "Moving: {done} of {of}", then "Checking everything arrived: {done} of {of}". The page sets `aria-busy`.
- On `{ ok: true }`: "Your sits have moved." with a "Carry on" button that reloads into the timeline.
- On `{ ok: false }`: "The move didn't finish, so nothing has changed. The app carries on with the PetSits folder." Then `why`, then "Try again" and "Not now".

- [ ] **Step 1: Write the e2e tests** in `test/e2e/move.test.ts`, using Task 7's `prepareLight(t)` (write that helper in this task: `prepare` plus `light()` on the family, in folder mode):
  - `the move page says what will happen, and Not now opens the folder`: the title, the counts line and both buttons are there; after "Not now", the timeline shows from the folder.
  - `oddities are listed but don't stop the move`: a family with a dangling `sameAs` shows the noticed line and an enabled "Move my sits".
  - `the page has no accessibility faults` (`faults(page)` from `app.ts`).

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && npm run test:e2e:files -- test/e2e/move.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `move.ts` and the `accept` route**

- [ ] **Step 4: Run them**

Run: `npm run build && npm run test:e2e:files -- test/e2e/move.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/owner test/e2e/move.test.ts test/e2e/app.ts
git commit -m "feat(move): the page that moves her sits"
```

---

### Task 6: Settings and pages in store mode

**Files:**
- Modify: `src/ui/owner/advanced.ts`, `src/ui/owner/photos-dialogs.ts`, `src/main/main.ts` (messages), and `src/shared/types.ts` plus `src/preload/preload.ts` if a channel is added
- Test: `test/e2e/store.test.ts`, `test/e2e/settings.test.ts`

**Interfaces:**
- Consumes: `inStore()` (`owner.ts`); `meta` `moved_from` and `moved_on`, written by Task 3's `moveFolder`.
- Produces: `api.oldFolder(): Promise<{ where: string; on: string } | null>` and `api.showOldFolder(): Promise<void>`, which shows `moved_from` in Finder and never opens or writes it.

Rules:
- **Advanced in store mode** shows again, with:
  - "Moving to a new Mac": "If you use Apple's Migration Assistant, your stories and photos come across with everything else, and there is nothing to do here. Setting up the new Mac from scratch will be possible from here in a later version."
  - When `oldFolder()` answers, "Your old PetSits folder": "The app doesn't use it any more. It is kept as it was on {on}, in case you need it." With a "Show it in Finder" button.
  - No "Make a light folder" and no "Show the PetSits folder".
- **Photos, "Your Photos library"** card (`photos-dialogs.ts:627-631`), in store mode: "The app keeps a small picture of every photo. The full photos come from the Photos app on this Mac." Without Photos access: "The app keeps a small picture of every photo. Connect to Photos to see them in full."
- **The connect dialog's line** at `photos-dialogs.ts:203`, in store mode: "There is nothing to look for yet. Check for photos, beside the dates of an entry, finds ones to add."
- **Messages that reach the page in store mode** say "the app's data", not "the PetSits folder". That covers `main.ts:89,93` "isn't open" and `save.ts:245,301` "couldn't be written to" when they come from a store.

- [ ] **Step 1: Write the tests**:
  - In `store.test.ts`:
    - `Advanced in store mode explains moving and shows the old folder`: after a move, both headings show, and "Show it in Finder" calls the shell stub with the folder path.
    - `the Photos card speaks of the app, not a folder`: no "folder" text in the card.
  - In `settings.test.ts`, keep the folder-mode tests of the moving note and Make a light folder as they are.

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && npm run test:e2e:files -- test/e2e/store.test.ts test/e2e/settings.test.ts`
Expected: the new store tests FAIL; the folder tests pass.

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

### Task 7: The move end to end, and store mode as the e2e default

**Files:**
- Modify: `test/e2e/app.ts`, `test/e2e/move.test.ts`, and the e2e files listed below
- Test: the whole e2e suite

**Interfaces:**
- Consumes: everything above; `prepare`, `launch`, `makeStore`, `connected`, `siteFaults` (plan 1).
- Produces:
  - `prepare(t, o)` defaults to `store: true`.
  - `prepareFolder(t, o)` and `startFolder(t, env, flags)` keep today's folder mode.
  - `prepareLight(t, o)` gives a light folder, with no store, for the move.

Switch these files to `startFolder`/`prepareFolder`. Each one checks the folder's own files, and in folder mode those checks stay as they are:
- book
- change
- look
- pets
- phone
- photos-library
- private
- publish (the tests that edit the folder on disk)
- remove
- settings (its folder-mode tests)
- share
- status
- tags
- update
- use

The rest (access, keys, memory, place-map, search, zoom) run in store mode through the new default and must pass there unchanged. Where one fails in store mode, fix the app, not the test, unless the failure is a folder-only expectation (then move that test to `startFolder` and say why in the report).

- [ ] **Step 1: Add the end-to-end move tests** to `test/e2e/move.test.ts`:
  - `pressing Move my sits moves them, and the timeline then comes from the store`:
    - Snapshot the folder.
    - Press the button, wait for "Your sits have moved.", then press "Carry on".
    - The globe page shows, and `window.petsits.load()` gives `where: 'store'`.
    - The folder is unchanged.
    - After a restart (`launch` on the same `Prepared`), it opens straight into the store with no move page.
  - `quitting during the move brings the page back, and the folder is untouched` (Review Focus 1):
    - Quit the app during the `copying` progress (`r.quit()` once the first `move-progress` is seen).
    - Relaunch with `expect` set to the move page.
    - The folder is unchanged, and no `store` folder exists.
    - Move again, and it succeeds.
  - `after the move, publishing sends nothing again`:
    - Publish from the light folder in folder mode first, using `connected` with a shared `Prepared` and site.
    - Move, then publish.
    - The names are equal, and the stand-in's `uploads` count hasn't changed.
  - `a fresh install with no folder opens an empty store` (`prepare` with no family folder and no chosen root): the globe page shows with no sits, and `where` is `'store'`.

- [ ] **Step 2: Switch the default and the files listed above**

- [ ] **Step 3: Run the whole suite**

Run: `npm run lint && npm run build && npm run typecheck && npm test && npm run test:site && npm run test:e2e`
Expected: PASS. The known publish scroll test may fail as it does on main (to-do 35); name it in the report if it does.

- [ ] **Step 4: Commit**

```bash
git add test
git commit -m "test(move): the move end to end; store mode by default"
```
