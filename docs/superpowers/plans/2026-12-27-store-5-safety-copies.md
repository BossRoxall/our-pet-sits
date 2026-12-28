# Safety Copies and Restore (plan 5 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app makes a safety copy of its store by itself about once a day and keeps the last few. If she turns it on, each finished copy also goes to her iCloud Drive. She can restore any copy from Settings > Advanced, and the store as it was just before the restore is kept as a copy of its own.

**Architecture:**
- **A local copy** is a folder in `Safety copies/` beside the store. It holds:
  - `pets.db`, made with `VACUUM INTO`
  - hard links to every picture and kept file the database names
  - `copy.json`, which lists each file with its size and SHA-256

  It is made and checked in a marked temporary folder and then renamed into place, so a folder named like a copy is always a checked one.
- **An iCloud copy** is made from a finished local copy, never from the live store. It goes into `Our Pet Sits safety copies/` in iCloud Drive. Each file goes into `pool/` once, named by its sum. Each copy has its own folder under `copies/`, holding its `pets.db` and `copy.json`. It holds only what Photos can't give back.
- **A restore happens across a restart.**
  1. While the app runs, the chosen copy is put together in a marked staging folder beside the store, and checked there.
  2. The app writes the restore down in settings and restarts.
  3. At the next launch, before anything opens the store, a small state machine moves it on. It makes a copy of the store as it is now, swaps the folders, and opens the restored store.
  4. The old store is kept until the restored one opens, and goes back in place if it doesn't.

  Each step is written down before it is taken, so a stop at any point is finished or undone at the next launch.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), `node:sqlite`, TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`, the fake helper `test/fake-photos.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`. The parts that apply are:
- the sections "Backups" and "Restore"
- the "Would make it a failure" lines on the live database in iCloud and on restoring
- the last of "The builder's calls"

Plans 1 to 4 are merged (`03ed63f`). This is the last plan of to-do 18. The plan had two review rounds, from Claude and Codex, and the findings of both are answered here.

Builder's calls, which Ross can overrule:
- **Restore restarts the app.** Swapping the store while the app ran needed gates, a way to wait out background work, and care for the Undo timer and for edits that were in flight. Both reviews found deadlocks in that. A restart leaves nothing running at the swap. The spec's "The app reopens the store after a restore" still holds. Before the restart, the app refuses while something is being added to Photos, and finishes any delete waiting for Undo against the old store.
- **How often, and how many.** A copy is made when the newest daily copy is more than 20 hours old, or there is none. That is checked 2 minutes after the store opens, then every hour. The 7 newest daily copies are kept. Copies made before a restore are kept apart, and the 3 newest of them stay.
- **Hard links, not clones.** The store never writes a file in place: `putFile` renames a whole new file into place, and the Trash takes whole files. So a link costs no space, and a linked file can't change. A path can be used again for other bytes, because `freshIds` reuses the top id once its row and file have gone. That is why the database snapshot and the links are made in one turn of the write queue. Where a link fails (`EXDEV` or `EPERM`), the file is copied and flushed instead. This applies both when making a copy and when restoring one.
- **Sums are cached.** A file's sum is taken from the newest finished copy when that copy has the same path with the same size and inode. Otherwise it is read, outside the queue, from the copy's own link.
- **What is checked.** A copy is checked before it is renamed into place and before any older copy is let go. A restore checks again in staging. Both checks cover:
  - `integrity_check` is `ok`, and `foreign_key_check` is empty
  - a version this app knows, with its migration history
  - the counts in `copy.json`
  - the set of files the database names, worked out from the database, against `copy.json`
  - each file there, with its size

  An iCloud copy may leave out only the small pictures in the rule below. A restore also reads every file's sum and `pets.db`'s `dbSum`.
- **What iCloud leaves out.** A small picture is left out only when `missingSmalls` would fetch it again and Photos has given it before. That means all of:
  - `linked = 1`, a cloud id, and `is_out = 0`
  - no `own` and no `copy` file
  - no `link_misses` row
  - `small_for = cloud`

  A photo deleted from Photos since the last link check would lose its small picture in a restore from iCloud. Its caption and details stay, and the next check marks it "Not found in Photos". That is accepted: keeping every small picture would put about 3 GB in her iCloud Drive.
- **Whose copies iCloud prunes.** Migration 5 gives each store a random `store_id`, and every note carries it. iCloud copy folders are named `<stamp> <first 8 of store_id>`. Pruning counts only this store's copies. A pool file is let go only when no readable note names it and it is more than 7 days old, so another Mac's copy that hasn't synced its note yet keeps its files.
- **Every local copy goes to iCloud.** Each hourly run puts every retained local copy that iCloud doesn't have yet, oldest first. So an outage loses nothing, and copies made before a restore go too.
- **iCloud pool files are trusted by size once written.** A new pool file is checked against its sum under its temporary name, before it is renamed into place. After that, a file of the right size is used again without reading it, since reading would make iCloud fetch it. The local copies are the main ones, and iCloud is for losing the Mac.
- **What a restore keeps from now.** The store's `photo_adds` rows go with the restore and are merged into the restored store after it is migrated. A row with an outcome beats one without, and `'made'` beats `'unknown'`. So a photo added to Photos since the copy is never added again.
- **Upload isn't confirmed.** iCloud Drive's own upload state isn't read. Settings says when the last copy was put in iCloud Drive, not when it finished uploading. Left for later.
- **One plan, one PR,** as for plans 1 to 4. The Claude review suggested three PRs. The iCloud parts are in their own files, so they can be reviewed apart.

## Global Constraints

- Nothing in `src/main/store/` may import electron. Paths, the Trash, iCloud fetching and the app version come in as arguments.
- **The write queue.** Every write to the live store goes through `oneAtATime` (`src/main/safely.ts`). Its queue is shared with `settings.ts`'s writes, so no code may wait for a settings write while inside a turn.
- **The `pin` argument.** A function in `src/main/store/` that needs a turn takes `pin: Pin`, where `Pin = <T>(fn: () => Promise<T>) => Promise<T>`. In the running app, pass `(fn) => oneAtATime(fn)()`. Where nothing else can write (at startup, before the store opens), pass `(fn) => fn()`.
- **iCloud never gets the live database.** It isn't put in iCloud Drive or anywhere iCloud syncs. Only finished local copies go there (spec: "Would make it a failure").
- **Where copies go.**
  - Local copies live in `Safety copies` in userData, and `PETSITS_COPIES` overrides that. `makeCopy` refuses a copies folder that `checkPlace` refuses, one inside the store, and one that holds it.
  - iCloud Drive is `~/Library/Mobile Documents/com~apple~CloudDocs`, and `PETSITS_ICLOUD` overrides it.
  - Both overrides are read always, as `PETSITS_STORE` is.
- **The tests can't reach real data.** `test/e2e/app.ts` sets `PETSITS_STORE`, `PETSITS_COPIES` and `PETSITS_ICLOUD` last in the env, each to a folder of the test's own. No test, and nothing exported in the shell, can reach real copies or the real iCloud Drive.
- **Test-only env.** These are read only when the app isn't packaged:
  - `PETSITS_COPY_SOON_MS` (default `120000`)
  - `PETSITS_COPY_EVERY_MS` (default one hour)
  - `PETSITS_RESTART=exit`: the restart quits instead of relaunching, and the test launches again
  - `PETSITS_FAIL_OPEN=1`: the first store open after a swap throws once
  - `PETSITS_RESTORE_STOP=after-first-rename`: the app exits right after the swap's first rename
  - `PETSITS_NOW_STEP_MS`: each `dailyCopy` sees the clock this much later than the one before
- **Nothing is removed without a mark of ours.**
  - A working folder is removed only if it has our marker file, with a pid that isn't `process.pid`. The single-instance lock (`main.ts:1315`) makes any other pid an ended run.
  - Copies are removed only if they are named as a copy is (`YYYY-MM-DD HH.MM.SS`, with an optional ` (n)`) and have a readable `copy.json`.
  - The restore state machine renames or trashes only the folders its record names. It acts only when the record's `store` equals `realOf(storeDir(...))`.
- **Every path in a note is checked before any file is touched.** It must match `^(files|small|kept)/[^/]+$`, be in the database's set, appear once, and resolve with `inside()` (`files.ts`) for both its source and where it goes. Pool names must be `<64 hex><ext>`.
- **Durability.** Before a note or marker says a folder is whole, everything in it is flushed with `flush()` from `files.ts`:
  - `pets.db`
  - every copied file (a link needs no flush)
  - each folder, the copy folder last

  After a rename that publishes a folder or swaps the store, the folder it went into is flushed.
- **Names and words.**
  - Copy names are local time, as `stamp()` in `src/main/store/paths.ts` writes them. Export it; don't write another.
  - Words people see use curly apostrophes (`’`) and `...` for something in progress. Dates go through `longDay` (`src/ui/core/words.ts`).
- The migration runner's own `before-v<n>-<when>.db` copy inside the store stays as it is.
- Never run `test/e2e/keys.test.ts`, and never set `PETSITS_FOCUS_TESTS`, while Ross is at the Mac. Run e2e hidden: `launch` sets `PETSITS_HIDDEN=1`.

## Review Focus

1. **A save that reuses a path while a copy is made.** The new photo's bytes must never be paired with the old row (Task 1, `a path used again for another photo after the snapshot isn’t linked to the old row`).
2. **The Mac stops at any point of a restore.** The next launch finishes it or puts the old store back, and the store is never missing (Task 3, `applyRestore carries on from every state`, and Task 4, `a launch after a stop between the renames opens a store`).
3. **A copy from an older version of the app** is swapped in and migrated. If the restored store won't open, the old one goes back (Task 3, `an older copy is restored and migrated on open`, and Task 4, `a restored store that won’t open puts the old one back`).
4. **An iCloud copy whose files aren't on this Mac.** Each file is fetched, and is read only once the helper says `here: true` and it is a file. If any file isn't fetched, nothing changes (Task 3, `a file iCloud can’t fetch refuses the restore and changes nothing`).
5. **Adds to Photos since the copy** are never sent again (Task 3, `adds to Photos since the copy are kept, after migration`).

---

### Task 1: Local safety copies

**Files:**
- Create: `src/main/store/copies.ts`, `src/main/store/migrations/0005-store-id.ts`
- Modify: `src/main/store/paths.ts` (export `stamp`, add `copiesDir`), `src/main/store/migrations/index.ts`
- Test: `test/unit/store-copies.test.ts`, `test/unit/store-schema.test.ts`, `test/unit/copy-fixture.ts` (helpers for later tasks)

**Interfaces:**
- Consumes: `openReadOnly`, `Db` (`db.ts`), `checkCompatible` (`runner.ts`), `MIGRATIONS`, `LATEST`, `DB`, `checkPlace`, `realOf`, `stamp` (`paths.ts`), `sumOf`, `flush`, `inside` (`files.ts`).
- Produces:
  ```ts
  export const KEEP = { daily: 7, 'before restore': 3 } as const;
  export const EVERY_MS = 20 * 60 * 60 * 1000;
  export const NOTE = 'copy.json';
  export const MAKING = '.making';           // marker of a copy being made: { pid, time }
  export type CopyWhy = 'daily' | 'before restore';
  export type Pin = <T>(fn: () => Promise<T>) => Promise<T>;
  export interface CopyFile { path: string; size: number; sum: string; ino?: number }
  export interface CopyNote { v: 1; store: string /* meta store_id, '' before migration 5 */; made: string /* ISO */; app: string; db: number; dbSum: string; why: CopyWhy; sits: number; photos: number; files: CopyFile[] }
  export interface Copy { dir: string; name: string; note: CopyNote }
  export interface MakeOptions {
    app: string; why: CopyWhy; pin: Pin; now?: Date;
    sum?: (file: string) => Promise<string>; // tests only: counts the reads; sumOf by default
    beforeLinks?: () => Promise<void>;       // tests only: after VACUUM INTO, before the first link, inside the pin
    beforeNote?: () => Promise<void>;        // tests only: just before copy.json is written
  }
  export const copiesDir = (userData: string) => string                    // in paths.ts: PETSITS_COPIES, else <userData>/Safety copies
  export function storeFiles(db: Db): string[]                             // own, copy, small and kept.file paths, sorted, once each
  export function checkPaths(note: CopyNote, need: string[]): string | null // the path rule in Global Constraints; null passes
  export async function makeCopy(store: string, copies: string, o: MakeOptions): Promise<Copy>
  export async function checkCopy(
    dir: string, note: CopyNote,
    o?: { need?: (db: Db) => string[]; fileAt?: (f: CopyFile) => string; sums?: boolean },
  ): Promise<string | null> // null passes; need defaults to storeFiles, fileAt to <dir>/<path>
  export async function listCopies(copies: string): Promise<Copy[]>        // finished copies only, newest first
  export async function keepNewest(copies: string): Promise<void>          // KEEP of each why, and marked folders of ended runs
  export async function dailyCopy(store: string, copies: string, o: Omit<MakeOptions, 'why'>): Promise<Copy | null> // null when none was due
  ```
- Migration 5 (`0005-store-id`): `INSERT OR IGNORE INTO meta(key, value) VALUES('store_id', lower(hex(randomblob(16))));`
- `test/unit/copy-fixture.ts`: `export async function editCopy(c: Copy, edit: (db: Db) => void, note?: (n: CopyNote) => CopyNote): Promise<void>`. It changes a copy's `pets.db` and rewrites `dbSum` and the note to match. With it, a test can make a newer or older copy that is consistent apart from what the test is about.

- [ ] **Step 1: Write the failing tests.** In `test/unit/store-copies.test.ts`, build each store with `inStore(t, rich)` from `test/unit/backends.ts`, and its copies folder with `tempDir`. `pin` is `(fn) => oneAtATime(fn)()`, unless a test says otherwise.
  - `a copy holds the database and a link to every file it names`:
    - Every path of `storeFiles` is in `note.files`.
    - Each file has the same `ino` as the store's file.
    - The counts, `note.db === LATEST` and `note.store` match the store.
    - `readStore` on the copy's `pets.db` equals the store's.
    - No `.making` folder is left.
  - `a path used again for another photo after the snapshot isn’t linked to the old row`:
    1. In `beforeLinks`, which runs inside the pin, start a `b.trashPhotos` of the top photo that has no link, and then a `b.addPhotos`, without awaiting either. `freshIds` will give the new photo the same id.
    2. Record the order through hooks inside the queued callbacks.
    3. The copy's file at that path has the old file's bytes, and both changes ran after the pin was left.
  - `a file’s sum is read once and then taken from the copy before`: count calls through `o.sum`. The second copy makes none. After one small picture is replaced through the backend, the third copy makes exactly one.
  - `a copy that fails part way leaves the older copies and nothing else`: make two copies, then one whose `beforeNote` throws an error with code `ENOSPC`. `listCopies` gives the first two, and nothing else is in the folder.
  - `a copy is checked before it is put in place`: a `beforeNote` that truncates the copy's `pets.db` makes `makeCopy` throw. No folder named like a copy is left.
  - `checkCopy finds what is wrong`. It passes on a fresh copy, and fails on each of these:
    - a file removed
    - a file of another size
    - `pets.db` cut short
    - changed counts
    - a file the database names, left out of `note.files`
    - a note path `../x`
    - a note path `files/../../x`
    - a path listed twice
    - with `sums: true`, a file whose directory entry is replaced by a new file of the same size and other bytes (the store's own file is untouched, which the test checks)
  - `keepNewest keeps the newest of each kind and clears only our ended work`:
    - Make 9 daily and 4 before-restore copies, a day apart, and these folders too:
      - a `.making` folder with pid `999999`
      - a `.making` folder with `process.pid`
      - a folder with no marker
      - a folder named like a copy, with no note
    - Left: 7 daily, 3 before restore, the `process.pid` folder, the unmarked folder and the folder with no note.
  - `dailyCopy waits 20 hours`: a copy is due with none, isn't due at 19 hours, and is due again at 21. A before-restore copy doesn't count.
  - `the copies folder can’t be in iCloud’s places, in the store, or around it`: `makeCopy` throws for `~/Documents/x`, for `<store>/copies`, and for the store's parent's parent.
- [ ] **Step 2: Update the schema tests.** In `test/unit/store-schema.test.ts`:
  - Change `assert.equal(LATEST, 4)` at line 119 to `5`.
  - Add a test with `upgradeCheck` from `test/unit/upgrade.ts`: a store at 4 upgraded to 5 keeps every row and gains a 32-character hex `store_id`. Two new stores get different ids.
- [ ] **Step 3: Run them to see them fail.** Run `node --test test/unit/store-copies.test.ts test/unit/store-schema.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement it.**
  - `makeCopy` makes `<copies>/.<stamp>-<pid>-<n>` with `MAKING` `{ pid, time }`, flushed.
  - Inside one `pin` turn, it makes the snapshot and the links:
    1. `VACUUM INTO`, over a read-only connection, as `openStore` does.
    2. `storeFiles` of the copy's database.
    3. A link for each of those files.
  - Outside the pin, it checks and publishes the copy:
    1. Flush.
    2. Take the sums and `dbSum`.
    3. Write the note.
    4. Run `checkCopy`.
    5. Remove `MAKING`, flush, and rename to `<copies>/<stamp>`. A clash adds ` (2)`, as `backup()` in `safely.ts` does.
    6. Flush `copies`.
  - `dailyCopy` makes the copy, then runs `keepNewest`. It logs `copies: made <name>, <n> files` or `copies: none due` with `console.info`.
- [ ] **Step 5: Run them to see them pass.** Run `node --test test/unit/store-copies.test.ts test/unit/store-schema.test.ts`, then `npm test`. Expected: all pass.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/main/store/copies.ts src/main/store/paths.ts src/main/store/migrations test/unit/store-copies.test.ts test/unit/store-schema.test.ts test/unit/copy-fixture.ts
  git commit -m "feat(store): daily safety copies"
  ```

### Task 2: Copies in iCloud Drive

**Files:**
- Create: `src/main/store/cloud-copies.ts`
- Test: `test/unit/store-cloud-copies.test.ts`

**Interfaces:**
- Consumes: `Copy`, `CopyNote`, `CopyFile`, `NOTE`, `KEEP`, `checkCopy`, `checkPaths` (Task 1), `openReadOnly`, `flush`, `sumOf`.
- Produces:
  ```ts
  export const CLOUD_FOLDER = 'Our Pet Sits safety copies';
  export const POOL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
  export type Fetch = (file: string) => Promise<void>;            // resolves only once the file is on this Mac; throws if it can't be
  export const iCloudDrive = (home: string) => string              // PETSITS_ICLOUD, else ~/Library/Mobile Documents/com~apple~CloudDocs
  export function leftOut(db: Db): Set<string>                     // the small pictures an iCloud copy leaves out (the rule above)
  export const cloudNeed = (db: Db) => string[]                    // storeFiles minus leftOut
  export const cloudName = (c: Copy) => string                     // `${c.name} ${c.note.store.slice(0, 8)}`
  export async function putInCloud(c: Copy, drive: string): Promise<Copy>
  export async function listCloud(drive: string, fetch: Fetch): Promise<{ copies: Copy[]; unread: number }> // newest first
  export async function keepNewestInCloud(drive: string, store: string /* store_id */, fetch: Fetch, now?: number): Promise<void>
  export const poolFile = (drive: string, f: CopyFile) => string   // <drive>/<CLOUD_FOLDER>/pool/<sum><ext of f.path>
  ```

- [ ] **Step 1: Write the failing tests** in `test/unit/store-cloud-copies.test.ts`.
  - **Setup.** The drive is a temporary folder. The store comes from `inStore(t, rich)` and is set up so it has:
    - a photo with a `link_misses` row
    - a shared photo that is linked
    - a linked photo with `small_for` NULL
    - two plain linked photos with `small_for = cloud`

    `fetch` does nothing unless a test says otherwise.
  - `an iCloud copy leaves out only small pictures Photos can give again`:
    - `leftOut` is exactly the two plain photos' small pictures.
    - The note's paths are `cloudNeed`, and each file is at `poolFile`.
    - `checkCopy(dir, note, { need: cloudNeed, fileAt: (f) => poolFile(drive, f), sums: true })` passes. With one pool file removed, it fails.
  - `each file goes into iCloud once, and is checked before it is put in place`:
    - Two puts from two copies of an unchanged store write each pool file once, so its `mtimeMs` stays the same.
    - A pool file whose bytes are damaged under its temporary name (through a test hook, `o.beforeRename`) makes the put throw. No final pool file and no note are written. A second put then succeeds.
  - `it reads only the local copy`: rename the store's folder away first, and the put still succeeds.
  - `a note is written last`: a pool copy that throws `ENOSPC` leaves no `copy.json`, and `listCloud` doesn't list that copy.
  - `pruning keeps this store’s newest and never another store’s`:
    - Make 9 daily copies with one new shared file each, plus 2 copies with another `store`.
    - With `now` 8 days after the pool files were written: 7 daily copies of this store are left, both of the other store's are left, and the pool is exactly the union of their files.
    - With `now` 1 day after, no pool file goes.
  - `pruning waits when a note can’t be read`: a `fetch` that throws for one note, or a folder under `copies/` with no note, means no copy and no pool file is removed.
  - `listCloud fetches each note first`: each `copy.json` is fetched before it is read. One that can't be fetched is counted in `unread`.
- [ ] **Step 2: Run them to see them fail.** Run `node --test test/unit/store-cloud-copies.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `cloud-copies.ts`.**
  - Each file is written to `.<name>.<pid>.tmp`, flushed, checked against its sum (pool files only), renamed into place, and its folder is flushed.
  - A pool file already there with the right size is used as it is.
  - `copy.json` goes last. It is the local note with `files` cut down to `cloudNeed` and `ino` dropped.
  - `keepNewestInCloud` fetches and reads every note under `copies/` first, and stops if any can't be read.
- [ ] **Step 4: Run them to see them pass.** Run `node --test test/unit/store-cloud-copies.test.ts`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/main/store/cloud-copies.ts test/unit/store-cloud-copies.test.ts
  git commit -m "feat(store): safety copies in icloud drive"
  ```

### Task 3: Restoring a copy

**Files:**
- Create: `src/main/store/restore.ts`
- Modify: `src/main/store/backend.ts` (the constructor removes `RESTORING`, as it does `MOVING`, and merges `ADDS`)
- Test: `test/unit/store-restore.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2, `checkCompatible`, `NewerDatabaseError`, `openDb`, `openReadOnly`, `sumOf`, `flush`, `inside`, `realOf`, `Trash` (`data/backend.ts`).
- Produces:
  ```ts
  export const RESTORING = '.restoring';   // marker in staging: { id, pid, time, from, checked: boolean }
  export const ADDS = 'adds-kept.json';    // the store's photo_adds rows, carried into the restored store
  export const NEWER = 'This safety copy was made by a newer version of Our Pet Sits. Please update the app, then try again.';
  export const NOT_WHOLE = 'This safety copy didn’t pass its check, so nothing has changed.';
  export const NOT_FETCHED = 'Part of this safety copy is still in iCloud Drive and couldn’t be fetched, so nothing has changed. Please try again later.';
  export const NO_ROOM = 'There isn’t enough room on this Mac to restore this copy, so nothing has changed.';
  export const NOT_NOW = 'The app couldn’t make a safety copy of how things are now, so nothing has changed.';
  export const NOT_OPENED = 'The app couldn’t open the restored copy, so everything is as it was.';
  export type Source = { where: 'here'; copy: Copy } | { where: 'icloud'; copy: Copy; drive: string; fetch: Fetch };
  export type RestoreStep = { step: 'fetching' | 'copying' | 'checking'; done: number; of: number };
  export interface Pending {
    id: string; store: string /* realOf the store */; staging: string; aside: string; failed: string;
    from: string /* the copy's name */; made: string /* its ISO time */;
    phase: 'prepared' | 'copied' | 'swapping' | 'swapped' | 'undoing';
  }
  export type Outcome =
    | { did: 'none' }
    | { did: 'swapped' }                                   // open the store next; then endRestore, or undoRestore if it won't open
    | { did: 'refused' | 'put back'; why: string; from: string };
  export async function prepareRestore(store: string, from: Source, o?: { heard?: (p: RestoreStep) => void; signal?: AbortSignal }): Promise<{ pending: Pending } | { refused: string }>;
  export async function applyRestore(store: string, p: Pending, o: { copies: string; app: string; save: (p: Pending | undefined) => Promise<void>; trash: Trash }): Promise<Outcome>;
  export async function endRestore(p: Pending, o: { copies: string; save: (p: Pending | undefined) => Promise<void>; trash: Trash }): Promise<void>; // aside to the Trash, keepNewest, record cleared
  export async function undoRestore(store: string, p: Pending, o: { save: (p: Pending | undefined) => Promise<void>; trash: Trash }): Promise<Outcome>;
  export async function clearStaging(store: string, keep?: string): Promise<void>; // marked staging of ended runs, except `keep`
  export function mergeAdds(db: Db, rows: AddRow[]): void; // outcome over none, 'made' over 'unknown'
  ```
- `AddRow` is a `photo_adds` row: `{ sum, started, outcome, local, cloud }`.

`applyRestore` is a state machine. It acts only when `p.store === realOf(store)`, and on nothing but `p.staging`, `p.aside` and `p.failed`. It calls `save` before each step it takes. These are its cases:

| phase | on the disk | what it does |
|---|---|---|
| prepared | staging missing, or its `RESTORING` isn't `{ id: p.id, checked: true }` | `save(undefined)`. Refused, `NOT_WHOLE`. |
| prepared | store and checked staging there | Makes a `before restore` copy, with `pin: (fn) => fn()`. If that fails: removes staging, `save(undefined)`, refused, `NOT_NOW`. Then `phase: 'copied'`. |
| copied | as above | Writes the store's `photo_adds` rows, if it has the table, to `<staging>/ADDS`, flushed. Then `phase: 'swapping'`. |
| swapping | store there without `RESTORING` of `p.id`, staging there | Renames the store to the aside, then staging to the store, then flushes the parent. |
| swapping | no store, aside and staging there | Renames staging to the store, then flushes the parent. |
| swapping | the store has `RESTORING` of `p.id` | Already swapped. |
| (after a swap) | | `phase: 'swapped'`. Returns `swapped`. |
| swapped | | Returns `swapped`: the caller opens the store. |
| undoing | | Carries on `undoRestore`. |

`undoRestore` is used when the swapped store won't open, and to finish an undo a stop cut short:
1. `phase: 'undoing'`.
2. If the store is there and the aside is too, rename the store to `p.failed`.
3. Rename the aside to the store, and flush the parent.
4. Trash `p.failed`.
5. `save(undefined)`, and return `put back`, `NOT_OPENED`.

- [ ] **Step 1: Write the failing tests** in `test/unit/store-restore.test.ts`.
  - **Setup.** Make a store with `inStore(t, rich)`, then a copy with `makeCopy`, then change a story through `b.saveEntry`.
  - **The swap.** `save` records each `Pending` in memory. The backend is closed before `applyRestore`, and opened with `new StoreBackend(store)` afterwards.
  - The tests:
  - `a restored store is the copy, and the old one is kept until it opens`:
    1. `prepareRestore`, then `applyRestore`, gives `swapped`.
    2. `readStore` is the copy's, with the old story.
    3. A `before restore` copy holds the changed story.
    4. The aside holds the old store, until `endRestore` trashes it and clears the record.
  - `nothing changes until the check passes`. Each of these gives `{ refused: NOT_WHOLE }`, and the store is unchanged and no staging folder is left after it:
    - one byte changed at the same size, made as a new file, so the store's own file stays as it is
    - `pets.db` cut short
    - a file missing
    - changed counts
    - a database path missing from the note
    - a note path that leaves the folder, while a sentinel file outside staging stays as it was
  - `a newer copy is refused before anything is made`: `editCopy` sets `user_version` to `LATEST + 1`. The result is `{ refused: NEWER }`, and no staging folder was made.
  - `an older copy is restored and migrated on open`:
    1. Build a version 3 database by hand, as `upgradeCheck` does, and fill it.
    2. Make it into a copy with `editCopy`, with `store: ''`.
    3. Restore it. `new StoreBackend(store)` brings it to `LATEST`, with every row as filled.
  - `adds to Photos since the copy are kept, after migration`:
    - After the copy, give the store two `photo_adds` rows: one `'made'` with a cloud id, and one `'unknown'`. The copy has the first sum with no outcome.
    - After the restore and the open, both rows are there, and the first is `'made'` with its cloud id.
    - This is checked for the version 3 copy too.
  - `an iCloud copy gets back what it left out`: after `putInCloud` and a restore from iCloud, exactly the `leftOut` photos have `small` and `small_for` NULL. The check passes.
  - `a file iCloud can’t fetch refuses the restore and changes nothing`. Each of these gives `NOT_FETCHED`, and the store is unchanged and no staging folder is left after it:
    - a `fetch` that throws for one pool file
    - a pool `ENOENT`
    - a `fetch` that throws for `pets.db`
  - `a link that fails is copied`: with `link` made to throw `EXDEV` once, through a test hook, the restore still passes.
  - `applyRestore carries on from every state`. Stop it after each `save`: make `save` throw on its nth call, for every n. Then run `applyRestore` again with the last saved `Pending`. Each run ends with either:
    - the restored store in place, the aside there, and `swapped`, or
    - the store as it was, no staging, and refused.

    The store's folder is never missing between runs.
  - `a record for another store is left alone`: with `p.store` naming another folder, the result is `none`, and no folder is touched.
  - `undoRestore puts the old store back from every state`: after a swap, stop `undoRestore` after each of its steps, then run it again. Each time it ends with the old store in place and the record cleared.
  - `clearStaging removes only ended runs of ours`: it removes a marked staging folder with pid `999999`. It leaves one with `process.pid`, one named in `keep`, and one with no marker.
  - `a restore that is stopped leaves nothing`: aborting `signal` while copying gives an `AbortError`, and no staging folder is left.
- [ ] **Step 2: Run them to see them fail.** Run `node --test test/unit/store-restore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `restore.ts`.**
  - **The order in `prepareRestore`:**
    1. Fetch `copy.json` (for iCloud), and run `checkPaths` on it.
    2. Fetch `pets.db`, check `dbSum`, and run `checkCompatible` on it as immutable. `NewerDatabaseError` refuses with `NEWER`. Nothing has been made yet.
    3. Make the staging folder with `RESTORING` `{ checked: false }`.
    4. Copy `pets.db`.
    5. Bring each file across: a link from a local copy, or a copy from the pool after `fetch`. A link that fails is copied, and a copied file is flushed.
    6. For iCloud, NULL the `leftOut` small pictures, and close with no `-wal` left.
    7. Run `checkCopy` with `sums: true`.
    8. Flush, and rewrite `RESTORING` with `checked: true`.
  - **The `Pending` names.** `staging` is `<store>.restoring-<id>`, `aside` is `<store>.aside-<id>`, and `failed` is `<store>.failed-<id>`, where `id` is `crypto.randomUUID()`.
  - **Refusals.** `ENOSPC` or `SQLITE_FULL` gives `NO_ROOM`. A fetch failure or a pool `ENOENT` gives `NOT_FETCHED`. Anything else gives `NOT_WHOLE`. A refusal removes staging.
  - **In `backend.ts`,** after `openStore` and `unfinishedAdds`:
    1. If `<dir>/ADDS` is there, `mergeAdds` it in one transaction, delete it, and flush the folder.
    2. Remove `RESTORING`.
- [ ] **Step 4: Run them to see them pass.** Run `node --test test/unit/store-restore.test.ts`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/main/store/restore.ts src/main/store/backend.ts test/unit/store-restore.test.ts
  git commit -m "feat(store): restore a safety copy"
  ```

### Task 4: The app makes copies and restores them

**Files:**
- Modify:
  - `src/main/main.ts`
  - `src/main/settings.ts`
  - `src/main/photos.ts` (`fetchedSurely`)
  - `src/preload/preload.ts`
  - `src/shared/types.ts`
  - `test/e2e/app.ts`
  - `test/fake-photos.mjs` (`addDelay` ms holds an add)
- Test: `test/e2e/safety-copies.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3, and these from `main.ts`: `oneAtATime`, `openTheStore`, `useStore`, `finishDelete`, `decideFirst`.
- Produces, in `src/shared/types.ts`, for Task 5:
  ```ts
  export interface CopiesState { last: string | null /* ISO, newest daily */; cloudLast: string | null; keep: number; cloud: 'on' | 'off' | 'no-drive' }
  export interface CopyListed { name: string; where: 'here' | 'icloud'; made: string /* ISO */; why: 'daily' | 'before restore'; sits: number; photos: number }
  export type RestoreResult = { ok: true } | { ok: false; why: string };   // ok: the app restarts now
  export type Restored = { ok: true; made: string } | { ok: false; why: string; made: string };
  // on Api:
  copiesState(): Promise<CopiesState>;
  setCloudCopies(on: boolean): Promise<CopiesState>;
  listCopies(): Promise<{ copies: CopyListed[]; unread: number }>;
  restoreCopy(name: string, where: 'here' | 'icloud'): Promise<RestoreResult>;
  restored(): Promise<Restored | null>;   // what the last restart's restore did, asked once after load; then null
  onRestoreProgress(fn: (p: { step: 'fetching' | 'copying' | 'checking'; done: number; of: number }) => void): void;
  ```
- IPC channels: `copies-state`, `copies-cloud`, `copies-list`, `restore-copy`, `restored`, and from main to the window, `restore-progress`.
- `settings.ts` gains these in `Saved`, written with `lasting`:
  - `cloudCopies?: boolean`, with `cloudCopies()` and `setCloudCopies(on)`
  - `restore?: Pending`, with `pendingRestore()` and `setPendingRestore(p | undefined)`
  - `restored?: Restored`, with `takeRestored()`, which reads it and clears it
- `photos.ts` gains `fetchedSurely(path): Promise<boolean>`. It is true only for a reply with `here === true` for a path that is a regular file.

- [ ] **Step 1: Write the failing e2e tests** in `test/e2e/safety-copies.test.ts`. Each one runs `prepare`, `makeStore` and `launch` with `PETSITS_COPY_SOON_MS=0` and `PETSITS_RESTART=exit`.
  - `a copy is made soon after the store opens, and once a day`: the first launch says `copies: made`, and the copy is in `p.copies`. The second launch says `copies: none due`.
  - `iCloud Drive gets every copy, and an outage loses none`:
    1. `setCloudCopies(true)` gives `'on'`, and the copy appears in iCloud with `cloudLast` set.
    2. Make `p.icloud` read-only, then make two more copies, using `PETSITS_COPY_EVERY_MS=300` and a test clock, `PETSITS_NOW_STEP_MS`, read where `dailyCopy` gets `now`.
    3. Make it writable again. After the next run, all three are in iCloud.
    4. With `p.icloud` set to a path that doesn't exist, the state is `'no-drive'`, and `setCloudCopies(true)` throws.
  - `a restore restarts with the story back, and the store before is a copy of its own`:
    1. Change a story.
    2. `restoreCopy(<daily>, 'here')` gives `{ ok: true }`, and the app quits.
    3. Launch again. `load()` has the old story, and `restored()` gives `{ ok: true, made }`.
    4. `listCopies()` has a `before restore` copy. Restoring it brings back the changed story.
    5. `settings.json` has no `restore` left.
  - `a delete waiting for Undo is finished before the restart`: delete an entry, then restore the copy made before the delete, at once. After the relaunch, the entry is there, and the `before restore` copy doesn't have it.
  - `a launch after a stop between the renames opens a store`:
    1. Set the hook `PETSITS_RESTORE_STOP=after-first-rename`, tests only, read in `applyRestore`'s caller. It makes the app exit right after the first rename.
    2. Launch again. The globe page shows, the restored story is there, and `settings.json` has no `restore`.
  - `a restored store that won’t open puts the old one back`: with `PETSITS_FAIL_OPEN=1` on the launch after the restore, `load()` has the changed story, and `restored()` gives `{ ok: false, why: NOT_OPENED }`.
  - `a restore from iCloud Drive makes the small pictures again`:
    1. Set up linked photos with the fake helper, as `test/e2e/link-checks.test.ts` does.
    2. Restore the iCloud copy, and launch again.
    3. Wait for `said(/^small pictures: done/)`. Add that line at the end of each `fillSmalls` run. The relaunch is a new process, so `said` sees only its own lines.
    4. Quit. Each `leftOut` photo has `small` set to a file that is there.
  - `a copy from a newer app is refused, and nothing changes`: after `editCopy` gives a copy `user_version` 99, `restoreCopy` gives `{ ok: false, why: NEWER }`. The app doesn't quit, and `load()` is unchanged.
  - `a restore while Photos is being added to is refused`: hold an add with `addDelay`. `restoreCopy` gives `{ ok: false }`, with "Photos is still being added to".
  - `an unknown copy name is refused`: `restoreCopy('../x', 'here')` throws.
- [ ] **Step 2: Run them to see them fail.** Run `npm run build && PETSITS_HIDDEN=1 npm run test:e2e:files -- test/e2e/safety-copies.test.ts`, with the sandbox off. Expected: FAIL.
- [ ] **Step 3: Wire it in `main.ts`.**
  - **At the very top of the `deciding` promise,** before the early return every launch after the first takes:
    1. Run `clearStaging(storeAt(), p?.staging)`.
    2. With a `p = settings.pendingRestore()`, run `applyRestore` with `save: settings.setPendingRestore` and `trash: (f) => shell.trashItem(f)`.
    3. If it returns `refused` or `put back`, write that to `restored`.
    4. Keep a `swapped` result in a variable for step 4.
    5. Nothing in `deciding` waits inside a `oneAtATime` turn.
  - **In `openTheStore`,** when a swap is pending:
    - If `useStore` succeeds, run `endRestore` and write `restored: { ok: true, made: p.made }`.
    - If it gives a problem, close what opened, run `undoRestore`, write its outcome to `restored`, and open again.
    - `PETSITS_FAIL_OPEN` makes the first `openStoreBackend` after a swap throw.
  - **Copy work** runs one at a time on a chain of its own, `copyWork`: the hourly run, the put when the setting is turned on, and `prepareRestore`.
  - **The hourly run** (`PETSITS_COPY_SOON_MS`, then `PETSITS_COPY_EVERY_MS`, default one hour):
    1. `dailyCopy` with `pin: (fn) => oneAtATime(fn)()`.
    2. With `cloudCopies()` on, put every retained local copy that iCloud doesn't have yet, matched by `cloudName`, oldest first. Then run `keepNewestInCloud`.
    3. A failure logs `copies: <message>` and nothing else.
  - **`fetch`** asks `fetchedSurely` every 400 ms until it is true, and gives up after 2 minutes. A rejection, or no helper, throws. Without a helper, iCloud copies aren't listed.
  - **`restore-copy`:**
    1. Find the name in `listCopies()`. An unknown name throws.
    2. Refuse if `addsRunning` or a move is running.
    3. In `copyWork`, run `prepareRestore`, sending `restore-progress`. A refusal gives `{ ok: false, why }`.
    4. `await finishDelete()`.
    5. `setPendingRestore(pending)`.
    6. Answer `{ ok: true }`. After 300 ms, quit. Packaged, or without `PETSITS_RESTART=exit`, call `app.relaunch()` first, then `app.quit()`.
  - **Update the comments** "A store is never swapped once in use" (`main.ts:115-117`) and "A store, once chosen, is never swapped" (`main.ts:137`): a restore swaps it between two launches.
- [ ] **Step 4: In `test/e2e/app.ts`,** `prepare` makes `copies` and `icloud` folders of the test's own, and `launch` sets `PETSITS_COPIES` and `PETSITS_ICLOUD` last, beside `PETSITS_STORE`. A test that wants no drive sets `p.icloud` to a path that doesn't exist.
- [ ] **Step 5: Run them to see them pass.** Run `npm run build && PETSITS_HIDDEN=1 npm run test:e2e:files -- test/e2e/safety-copies.test.ts test/e2e/store.test.ts test/e2e/move.test.ts test/e2e/move-startup.test.ts test/e2e/uploads.test.ts`, with the sandbox off. Expected: all pass.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/main/main.ts src/main/settings.ts src/main/photos.ts src/preload/preload.ts src/shared/types.ts test/e2e/app.ts test/fake-photos.mjs test/e2e/safety-copies.test.ts
  git commit -m "feat(store): make and restore safety copies"
  ```

### Task 5: Safety copies in Settings

**Files:**
- Create: `src/ui/owner/restore.ts` (the dialog, and the notice after a restart)
- Modify:
  - `src/ui/owner/advanced.ts` (`storeNotes`)
  - `src/ui/owner/owner.ts` (asks `restored()` once after the first load)
  - `src/ui/owner/owner.css` if the list needs it
- Test: `test/e2e/safety-copies.test.ts`, `test/e2e/settings.test.ts`

**Interfaces:**
- Consumes: the Api from Task 4, `setting` (`src/ui/core/settings.ts`), `dialog` (`src/ui/core/overlay.ts`), `longDay`.
- Produces: `export function restoreDialog(): void` and `export async function sayRestored(): Promise<void>` in `restore.ts`.

The words, exactly. These settings go in Advanced, after "Moving to a new Mac", for a store only:
- **"Safety copies":**
  - The line "The app makes a safety copy of your sits each day and keeps the last 7 on this Mac."
  - Under it, "The last one was made <longDay> at <h:mm>." or "None has been made yet."
  - A checkbox, "Also keep them in iCloud Drive", with the hint "Copies your sits, stories and the photos that aren’t in your Photos library to iCloud Drive, so they are safe if anything happens to this Mac. Photos in your library are in iCloud Photos already."
  - When it's on, "The last one put in iCloud Drive is from <longDay> at <h:mm>." or "None is in iCloud Drive yet."
  - With `no-drive`, the checkbox is disabled, and the hint is "iCloud Drive isn’t turned on on this Mac."
- **"Restore from a safety copy":** a button of that name, with the hint "Puts your sits back to how they were on the day of a copy. What you have now is kept in a copy of its own first."

The dialog, titled "Restore from a safety copy":
- **The list:**
  - One radio row a copy, newest first. Each row shows "<longDay> at <h:mm>", then "<sits> sits, <photos> photos" with numbers grouped as the move page groups them, then "On this Mac" or "In iCloud Drive".
  - A `before restore` copy adds "Made before a restore".
  - An iCloud copy is left out when a local copy has the same name and store.
- **Other lines:**
  - With `unread > 0`: "Some copies in iCloud Drive aren’t on this Mac yet, so they aren’t listed."
  - With none: "There are no safety copies yet. The first is made a few minutes after the app opens."
- **Once one is chosen,** above the buttons: "Everything goes back to how it was on <longDay> at <h:mm>. The changes since then are put aside in a safety copy, so you can get them back by restoring that copy. The app checks the copy, then restarts to put it in place."
- **The buttons:** "Restore" (the default, disabled until a row is chosen) and "Cancel".
- **While it runs,** the rows and buttons are disabled, and it shows "Fetching the copy from iCloud Drive... <done> of <of>", "Putting the copy together... <done> of <of>" or "Checking it... <done> of <of>". On `{ ok: true }`, it shows "Restarting...".
- **On `{ ok: false }`,** the reason shows, with a "Close" button.
- **The notice after the restart:**
  - `sayRestored` shows a `dialog` with an "OK" button.
  - For `ok`, it says "Your sits are back to how they were on <longDay> at <h:mm>. What you had before is in a safety copy made just now."
  - Otherwise, it shows the reason.

- [ ] **Step 1: Write the failing e2e tests.** Add these to `test/e2e/safety-copies.test.ts`:
  - `Settings shows the last copy and the iCloud Drive setting`: Advanced says "The last one was made". Ticking the checkbox makes `cloud` `'on'`, and it stays ticked when Settings is opened again.
  - `restoring from Settings`:
    1. Change a story.
    2. Choose the daily row. The "Everything goes back" words show.
    3. Press Restore, and the app quits.
    4. Launch again. The "Your sits are back" notice shows, and the old story is there.
    5. Opening the dialog again lists "Made before a restore".
  - `a refused restore says why and changes nothing`: with the newer copy, the dialog shows `NEWER`'s words, and the app doesn't quit.

  Add this to `test/e2e/settings.test.ts`:
  - `a folder’s Advanced has no safety copies`: check it with `startFolder`.
- [ ] **Step 2: Run them to see them fail.** Run `npm run build && PETSITS_HIDDEN=1 npm run test:e2e:files -- test/e2e/safety-copies.test.ts test/e2e/settings.test.ts`, with the sandbox off. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `restoreDialog`, `sayRestored`, and the two settings.
- [ ] **Step 4: Run them to see them pass.** Run the same e2e command, then `npm run lint && npm run typecheck && npm test`. Expected: all pass, and the axe check in `settings.test.ts` stays clean.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/ui/owner/restore.ts src/ui/owner/advanced.ts src/ui/owner/owner.ts src/ui/owner/owner.css test/e2e/safety-copies.test.ts test/e2e/settings.test.ts
  git commit -m "feat(settings): safety copies and restore"
  ```

### Task 6: Docs and a dry run

**Files:**
- Modify: `docs/photos-library.md` (a short section, "Safety copies")
- Create: a dry-run script in the session scratchpad, not in the repo

- [ ] **Step 1: Write the docs section.** Read `~/.claude/tropes.md` first. Say:
  - where the copies are, and how many are kept
  - what an iCloud copy holds and leaves out
  - how a restore runs across a restart, and how a stop is finished or undone
  - the env overrides
- [ ] **Step 2: Run the whole suite.** Run `npm run lint && npm run typecheck && npm test`, then hidden e2e with the sandbox off. Expected: everything passes, apart from the skipped focus test.
- [ ] **Step 3: Commit.**
  ```bash
  git add docs/photos-library.md
  git commit -m "docs(store): safety copies and restore"
  ```
- [ ] **Step 4: Dry run on Ross's Mac.**
  - **Setup.** Run `npm run package`. The packaged app runs on `~/PetSits-dry` from a script in iTerm2, which Ross runs. `PETSITS_ICLOUD` is a folder in `~/PetSits-dry`, so his real iCloud Drive is never written to.
  - **The steps:**
    1. Wait for `copies: made`.
    2. Change a story.
    3. Restore from Settings. The app restarts, and the story is back.
    4. Restore the "Made before a restore" copy, and the change is back.
    5. Turn on iCloud Drive. Then launch a second userData with an empty store and the same `PETSITS_ICLOUD`, and restore the iCloud copy there, which is listed because that store has no local copy.
