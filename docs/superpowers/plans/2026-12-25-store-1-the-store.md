# The Store (plan 1 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app-owned `node:sqlite` store that the app reads and writes whenever one is active, with the PetSits folder still working when there isn't one.

**Architecture:** The IPC handlers in `src/main/main.ts` stop calling the folder modules directly and call a `Backend`, chosen once per launch. `FolderBackend` wraps today's modules unchanged; `StoreBackend` implements the same interface over SQLite in `userData/store/`. Pages keep their types (`OwnedEntry`, `MediaItem`, `LoadResult`) and treat an entry's `folder` as an opaque key, which in the store is a stable `sits.key` that never changes on rename. A test-and-dev importer fills a store from a folder; plan 2 turns it into the move.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`. better-sqlite3 13.2.0 as a dev dependency, for the runner's tests only.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`. This plan covers its sections "The store", "What is in it", "Migrations" and "Development and tests", and the parts of "Photos" that are about storing links and files. Plans 2-5 cover the move, missing photos, uploads and backups.
- Writing that isn't about one sit (the "papers", `src/main/light.ts:35-54`) is carried across by plan 2's move.
- `published.json` stays in userData: it holds content-hash names, not folder paths (`src/main/online.ts`).
- Deviation from the spec, recorded: "Tests build stores, not folders" is met only in part. This plan adds store-mode tests beside the folder ones, which stay the default; plan 2, which makes the move real, switches the e2e default to store mode.

## Global Constraints

- `node:sqlite` only at run time. No new runtime dependency. better-sqlite3 is a dev dependency used by the runner's tests; everything else goes through the `Db` interface in Task 1.
- Every read-write connection: `journal_mode=WAL`, `synchronous=FULL`, `fullfsync=ON`, `checkpoint_fullfsync=ON`, `foreign_keys=ON`, `busy_timeout=5000`. These are set only after the read-only compatibility check in Task 1 passes.
- Writes in explicit `BEGIN IMMEDIATE` ... `COMMIT`, through `inTransaction`, whose body is synchronous: no `await` inside a transaction.
- The store lives in `path.join(app.getPath('userData'), 'store')`, or `process.env.PETSITS_STORE` when set, read on every call as `PETSITS_DIR` is. A location that `mayBeInCloud` (`src/main/cloud.ts:11`) accepts after `fs.realpathSync` of its nearest existing parent is refused.
- Store layout: `pets.db` (with its `-wal`/`-shm`), `files/` (full files), `small/` (small pictures, 560 px JPEG), `.incoming/` (files being written). Files are named by photo id (`<id><ext>`, `<id>-shared<ext>`, `<id>.jpg`), never by the family's file names.
- A picture file is written to `.incoming/`, fsynced, renamed into place and its folder fsynced before the row that names it is committed. On macOS Node's `fs.fsync` is `fcntl(F_FULLFSYNC)`, which flushes the drive's cache (`.superpowers/spike/data-store/REPORT.md` in the main checkout), so plain `fsync` of the file and of its folder is the full flush. Power loss itself is not tested. A file is removed only after the commit that stops naming it. An unreferenced file is harmless; a referenced file that is missing or short is never allowed.
- Nothing is deleted for good. A file the app removes goes to the Trash, as in folder mode (`src/main/save.ts:1-3`).
- Migrations: numbered, forward only, compiled into the bundle, applied by the app's own runner on `PRAGMA user_version`; per migration one `BEGIN IMMEDIATE` transaction, foreign keys off outside it, `foreign_key_check` empty before `COMMIT`; SHA-256 of each applied migration kept in `_migrations`; a changed one or a database newer than the app stops before any write, including the WAL switch and the safety copy.
- A shared original is copied byte for byte (clone with `COPYFILE_FICLONE` where the disk allows), because site names are content hashes (`src/main/publish.ts:37-48`).
- Store writes go through the same global `oneAtATime` queue (`src/main/safely.ts:11-19`) as folder writes. A queued function never calls another queued one; store modules call each other's unqueued helpers.
- Nothing under `src/main/store` or `src/main/data` imports `electron`, directly or through `settings.ts`, `heic.ts`, `book.ts`, `online.ts` or `updates.ts`, so tests can load them in plain Node.
- Folder mode keeps working exactly as today. Every existing unit and e2e test passes unchanged, except where a task says otherwise.
- `src/ui/core`, `ShareData` and the `Entry`/`MediaItem` shapes do not change. The friends' build check in `scripts/build.mjs:144-145` must still pass.
- An entry's `folder` crosses IPC as an opaque string. In the store it is `sits.key`, set once and never changed.
- Commits: `type(scope): description`, lower case, at most 52 characters; body only `- ` bullets, at most 5, lower case, at most 72 characters; no trailers. One `git commit` per Bash call. Implementers leave changes uncommitted; the controller commits.

## Review Focus

1. **An active store that can't be opened:** it is locked, damaged, missing or newer than the app. The app shows an error page and never falls back to the folder, which would hide later edits. Test in Task 8.
2. **Stories:** a story with NFD letters, emoji, U+2060, an interior U+FEFF, `[[Just for us: ...]]` marks, leading indentation and CRLF is kept by the import exactly as decoded. Pages see the same text the folder shows. Test in Tasks 3 and 4.
3. **Changing an entry's dates or place in the store:** it keeps its key, photos, captions, shares and status, and the form's follow-up `changePhotos(r.folder, ...)` (`form.ts:651-704`) still finds it. Test in Tasks 4 and 6.
4. **Many writes in quick succession:** forty new entries, forty captions, or a status change during a share's fetch all land, in order. Test in Tasks 4, 5 and 6.
5. **Photo names:** two photos with the same name in different sits stay separate. A file added under a name already taken in its sit gets " (2)", as `addAll` does. A link whose name differs from its file's only in Unicode normalisation is one photo. Test in Tasks 3 and 5.

---

## File Structure

- `src/main/store/db.ts`: the `Db` type, `openDb`, `inTransaction`, the read-only compatibility check.
- `src/main/store/runner.ts`: the migration runner.
- `src/main/store/migrations/index.ts` and `0001-first.ts`: the migration list and the first schema, as TypeScript string exports (Node's test runner can't import `.sql`).
- `src/main/store/paths.ts`: where the store is, its state, and its file paths.
- `src/main/store/files.ts`: writing, renaming and trashing the store's picture files safely.
- `src/main/store/rows.ts`: reading and writing one photo's rows (details, link) without the queue.
- `src/main/store/read.ts`: rows to `Loaded`.
- `src/main/store/import.ts`: fill a store from a folder (tests and dev; plan 2 builds the move on it).
- `src/main/store/entries.ts`, `photos.ts`, `details.ts`, `links.ts`: the store's halves of the `Backend` methods.
- `src/main/store/backend.ts`: `StoreBackend`.
- `src/main/data/backend.ts`: the `Backend` and `LinkBook` interfaces.
- `src/main/data/folder.ts`: `FolderBackend` and the folder `LinkBook`.
- `src/main/data/choose.ts`: picks the store or the folder at startup.
- `src/main/main.ts`, `src/main/online.ts`, `src/main/connect.ts`, `src/main/from-photos.ts`, `src/main/library.ts`, `src/main/save.ts`: call sites and helpers factored out for both backends.
- `test/unit/store-*.test.ts`, `test/unit/backends.ts`: tests, and a helper that runs one test against both backends.
- `test/e2e/app.ts`, `test/e2e/store.test.ts`: e2e in store mode.
- `scripts/seed.ts`, `README.md`: seed sits from Ross's own Photos library.

---

### Task 1: The database, the runner and the first schema

**Files:**
- Create: `src/main/store/db.ts`, `src/main/store/runner.ts`, `src/main/store/migrations/index.ts`, `src/main/store/migrations/0001-first.ts`
- Modify: `package.json` (devDependency `better-sqlite3` `13.2.0`)
- Test: `test/unit/store-runner.test.ts`, `test/unit/store-schema.test.ts`

**Interfaces:**
- Produces:
  - `type Param = string | number | bigint | null | Uint8Array`
  - `interface Db { exec(sql: string): void; run(sql: string, p?: Param[]): { changes: number; lastInsertRowid: number }; get<T>(sql: string, p?: Param[]): T | undefined; all<T>(sql: string, p?: Param[]): T[]; close(): void; readonly file: string }`
  - `openDb(file: string, driver: 'node' | 'better' = 'node'): Db`: read-write, sets the pragmas, caches prepared statements. `'better'` exists for tests and loads better-sqlite3 lazily.
  - `checkCompatible(file: string, list: Migration[], driver?): { version: number }`: opens the file read-only (`{ readOnly: true }`) and reads `user_version`.
    - When it is above 0, `_migrations` must hold exactly versions `1..user_version`, each with its migration's checksum. A missing table or row is a `ChangedMigrationError` too.
    - It throws `NewerDatabaseError` or `ChangedMigrationError` without changing the database's content or journal mode, and makes no safety copy.
    - A reader of a database that is already in WAL mode may create the usual `-shm`. A database in DELETE mode gains no `-wal`.
  - `inTransaction<T>(db: Db, fn: () => T extends Promise<unknown> ? never : T): T`: `BEGIN IMMEDIATE`, `COMMIT`, `ROLLBACK` on a throw. It also throws at run time if `fn` returns a thenable, and refuses to nest.
  - `interface Migration { version: number; name: string; sql: string }`, `migrate(db, list, hooks?: { beforeCommit?(m: Migration): void }): { from: number; to: number; applied: number[] }`, `NewerDatabaseError`, `ChangedMigrationError`, `sha256(s: string): string`, `checkList(list: Migration[]): void`
  - `MIGRATIONS: Migration[]` and `LATEST = MIGRATIONS.length` from `migrations/index.ts`.
  - `upgradeCheck(from: Migration[], to: Migration[], fill: (db: Db) => void, expect: (db: Db) => void)`: a test helper in `test/unit/store-runner.test.ts`'s module, exported for later migrations' tests. It fills a store at `from`, upgrades it to `to`, reopens it and runs `expect`.

- [ ] **Step 1: Write the runner tests** in `test/unit/store-runner.test.ts`. Each test runs for both drivers (`for (const driver of ['node', 'better'])`), on a temp file per test (`tempDir` from `test/tmp.ts`), with tiny migrations defined in the test:
  - `a fresh database goes to the newest version`: `{ from: 0, to: 2, applied: [1, 2] }`; `user_version` 2; `_migrations` has 2 rows whose `sha256` equals `sha256(m.sql)`.
  - `a failure at any step leaves the version before it, and the next run carries on`. It fails in three ways, one per case:
    - `beforeCommit` throws on migration 1
    - `beforeCommit` throws on migration 2
    - migration 2's SQL itself fails halfway, after a successful `CREATE TABLE`
    
    Each case ends at the version before, with nothing from the failed migration present, and a second `migrate` reaches 2.
  - `an applied migration that was edited stops before any write`: `checkCompatible` throws `ChangedMigrationError`. The database file's bytes, its directory listing (no new `-wal`, `-shm` or copies) and its `journal_mode` are all unchanged.
  - `a database newer than the app stops before any write`: the same checks with `NewerDatabaseError` (`dbVersion` 3, `appVersion` 2), once on a newer database in `journal_mode=DELETE` (no `-wal` appears, and the mode is still DELETE) and once on one in WAL mode with committed rows still in its `-wal` (those rows are still there afterwards, and the main file's bytes are unchanged).
  - `a database whose history is missing a migration is refused`: delete `_migrations` row 1 from a version-2 database; `checkCompatible` throws `ChangedMigrationError`.
  - `foreign keys are off during a migration and checked before commit`: a parent-table rebuild with `DROP TABLE` keeps child rows. One that leaves an orphan throws and rolls back. `foreign_keys` is 1 afterwards.
  - `a populated store survives an upgrade with every value`: `upgradeCheck` on a two-step pair where step 2 rebuilds a table, with `expect` comparing every row and column. A broken copy (`INSERT ... SELECT ... WHERE 0`) makes this test fail; show that by running it once with that version.
  - `the list is checked`: versions out of order, `PRAGMA foreign_keys`, `PRAGMA user_version`, or a line starting `BEGIN`/`COMMIT` each throw from `checkList`.
  - `openDb sets every pragma`: `journal_mode` `wal`, `synchronous` 2, `fullfsync` 1, `checkpoint_fullfsync` 1, `foreign_keys` 1, `busy_timeout` 5000.
  - `inTransaction rolls back on a throw, refuses to nest, and refuses an async body`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-runner.test.ts`
Expected: FAIL, cannot find `src/main/store/runner.ts`.

- [ ] **Step 3: Implement `db.ts` and `runner.ts`.** Port the spike's runner, `/Users/rboxall/Code/personal/our-pet-sits/.superpowers/spike/migrations/src/tools/runner.ts` (in the main checkout, not the worktree), onto `Db`. `openDb('node')` uses `new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 })` and sets the remaining pragmas with `exec`. Install better-sqlite3 with `npm install --save-dev better-sqlite3@13.2.0` run in the worktree, so the worktree's `package.json` and `package-lock.json` record it. The worktree's `node_modules` is a link to the main checkout's, which gains the package too. It ships Node-API prebuilds, so it needs no rebuild. CI's `npm ci` installs it from the committed manifests.

- [ ] **Step 4: Write the schema tests** in `test/unit/store-schema.test.ts`:
  - `the first schema applies and passes its own checks`: `to: LATEST`, `integrity_check` `ok`, `foreign_key_check` empty, and every table below exists.
  - `deleting a sit takes its story, photos and their tags and pets with it`.
  - `pets can point at a pet that comes later, and at none`: inserting pet A with `same_as = 'B'` before B exists commits, because the constraint is deferred. A `photo_pets` row may name an id with no `pets` row, as a Photo details.json can today (`library.ts:284-285`).
  - `no migration drops data without copying it`: in each migration, every `DROP TABLE x` comes after an `INSERT INTO ... SELECT ... FROM x` in the same SQL, and there is no `DROP COLUMN`. This is a guard beside `upgradeCheck`, not a substitute for it.

- [ ] **Step 5: Write `0001-first.ts`.** `export default` a template string with this schema (indexes may be added):

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sits(
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- RowKey.i; never reused, so a stale request can't reach a new entry
  key TEXT NOT NULL UNIQUE,            -- OwnedEntry.folder and Entry.id; never changes
  listed INTEGER NOT NULL DEFAULT 1,   -- 0 for a folder that had no list row: row is null, so it is never shared
  type TEXT NOT NULL CHECK (type IN ('Sit','Between','Home')),
  start_day TEXT NOT NULL, end_day TEXT NOT NULL,
  place TEXT NOT NULL, country TEXT NOT NULL DEFAULT '',
  pets_raw TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '', arrived TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL, ours INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped')),
  status_on TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',    -- other list columns, as JSON, kept for export
  version INTEGER NOT NULL DEFAULT 1   -- RowKey.raw; goes up on every change to the row's fields or status
);
CREATE TABLE stories(sit_id INTEGER PRIMARY KEY REFERENCES sits(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE photos(
  id INTEGER PRIMARY KEY,
  sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                  -- MediaItem.name, NFC
  kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
  linked INTEGER NOT NULL DEFAULT 0,   -- has a link record (Photos library.json), with or without a cloud id
  cloud TEXT,                          -- PHCloudIdentifier
  local TEXT, local_for TEXT,          -- this Mac's id, and the cloud id it was found for
  width INTEGER, height INTEGER, lat REAL, lng REAL,
  own TEXT,                            -- files/<id><ext>: the app's own full file of it
  copy TEXT,                           -- files/<id>-shared<ext>: a shared copy that isn't the own file
  small TEXT,                          -- small/<id>.jpg
  shared INTEGER NOT NULL DEFAULT 0,
  is_out INTEGER NOT NULL DEFAULT 0, is_none INTEGER NOT NULL DEFAULT 0,
  caption TEXT,
  print TEXT,                          -- Photo details.json `file`, kept for the move's checks
  UNIQUE(sit_id, name)
);
CREATE INDEX photos_by_cloud ON photos(cloud);
CREATE TABLE photo_tags(photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(photo_id, pos)) WITHOUT ROWID;
CREATE TABLE pets(id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, breed TEXT,
  same_as TEXT REFERENCES pets(id) DEFERRABLE INITIALLY DEFERRED, not_same_as TEXT NOT NULL DEFAULT '[]');
CREATE TABLE sit_pets(sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL,
  PRIMARY KEY(sit_id, pos)) WITHOUT ROWID;
CREATE TABLE photo_pets(photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL, card INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(photo_id, card, pos)) WITHOUT ROWID;
CREATE TABLE places(name TEXT PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL);  -- places.json
CREATE TABLE odd_rows(pos INTEGER PRIMARY KEY, raw TEXT NOT NULL);                  -- list lines that aren't entries, as typed
CREATE TABLE odd_details(sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  name TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(sit_id, name));            -- Photo details.json records with no photo, kept as JSON
```

`sit_pets` mirrors `Photo details.json`'s per-entry `pets` links (`Link`, `src/shared/who.ts:51`). `photo_pets` with `card = 0` is `PhotoDetails.pets` and with `card = 1` is `cardFor`, each in order. `pet_id` has no foreign key, because the folder allows ids with no record today.

- [ ] **Step 6: Run both test files**

Run: `node --test test/unit/store-runner.test.ts test/unit/store-schema.test.ts`
Expected: PASS for both drivers.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/main/store test/unit/store-runner.test.ts test/unit/store-schema.test.ts
git commit -m "feat(store): sqlite store, migration runner, schema"
```

---

### Task 2: One seam for the data, and links behind an interface

No behaviour changes in this task. It moves call sites, so the existing tests are its proof.

**Files:**
- Create: `src/main/data/backend.ts`, `src/main/data/folder.ts`, `test/unit/backends.ts`
- Modify:
  - `src/main/main.ts`
  - `src/main/online.ts`: `Tools.find` :88, and its callers :119, :178, :243
  - `src/main/connect.ts`
  - `src/main/from-photos.ts`
  - the unit tests that call `connect.*` or `FromPhotos.original/small` with a `library`
- Test: the existing suite

**Interfaces:**
- Produces, in `src/main/data/backend.ts`:

```ts
export type Trash = (file: string) => Promise<void>;
export type Loaded = { entries: OwnedEntry[]; pets: PetRecord[]; problems: string[] };
/** The links of each entry, by photo name. `Linked` is today's type from src/main/links.ts. */
export interface LinkBook {
  folders(): Promise<string[]>;                                     // every entry that has a folder or key
  links(folder: string): Promise<Map<string, Linked>>;
  names(folder: string): Promise<Set<string>>;                      // every media name the entry has: files and links
  put(changes: Map<string, Map<string, Linked>>): Promise<void>;    // queued; keyed by folder, not by path
  smallFile(folder: string, name: string): Promise<string | null>;  // a kept small picture, if any
  keepSmall?(folder: string, name: string, file: string): Promise<void>; // queued; store only (Task 7)
  localIds?(folder: string): Promise<Map<string, string>>;           // cloud -> local, store only
  rememberLocal?(pairs: [cloud: string, local: string][]): Promise<void>; // queued; store only
  forgetLocal?(cloud: string): Promise<void>;                        // queued; store only
}
export interface Backend {
  readonly kind: 'folder' | 'store';
  readonly links: LinkBook;
  load(): Promise<Loaded | null>;
  saveEntry(req: SaveRequest): Promise<SaveResult>;
  setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string): Promise<RowKey>;
  removeEntry(was: Was, trash: Trash): Promise<void>;
  addPhotos(folder: string, files: string[]): Promise<{ added: string[]; failed: Failure[]; names: (string | null)[] }>;
  trashPhotos(folder: string, names: string[], trash: Trash, keeper?: string, keepShared?: boolean): Promise<{ done: string[]; failed: Failure[] }>;
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<string>): Promise<void>;
  changePhotos(folder: string, names: string[], change: PhotoChange): Promise<DetailsResult>;
  changeTag(tag: string, to: string | null): Promise<number>;
  samePets(ids: string[], same: boolean): Promise<void>;
  splitPet(id: string, entry: string): Promise<void>;
  photoSizes(folder: string): Promise<Record<string, { w: number; h: number }>>;
  compareFiles(folder: string): Promise<Comparison>;
  /** The file to serve or read for a photo; null when only Photos has it. */
  mediaFile(folder: string, from: MediaFolder, name: string): Promise<string | null>;
}
```

- `FolderBackend` in `src/main/data/folder.ts`: `constructor(library: L.Library)`. Each method calls today's function. `mediaFile` returns `L.mediaPath(...)`, or `null` for `'Photos'`. Its `LinkBook` wraps `readLinks`, `putLinks` (turning folder keys into entry paths with `L.entryDir`) and `smallOf`. `names(folder)` is the entry's file names (All and Selected images) plus its link names, as `addFromPhotos` reserves them today (`connect.ts:216`). `folders()` lists every entry folder in the timeline, with or without links.
- `connect.ts`:
  - `linkCounts(book: LinkBook)`
  - `matchAll(book, photos, opts)`
  - `decide(book, folder, name, cloud)`
  - `undecide(book, folder, name)`
  - `askAgain(book)`
  - `suggest(book, entries: OwnedEntry[], photos, want)`: `entries` come from `backend.load()`, for dates, places, media and the `other` field.
  - `addFromPhotos(book, folder, some)`: reserves `book.names(folder)`.
- `FromPhotos`:
  - `original(book: LinkBook, folder, name)`
  - `small(book, folder, name, edge, ready?)`
  
  `idOf` reads `book.links(folder)`, then `book.localIds?.(folder)` before asking the helper, and calls `book.rememberLocal?.(...)` with what it learned.
- `online.ts`: `Tools.find` becomes `(s: Source) => Promise<string | null>`. Its three callers await it. A null for a preview photo is a 404. For `site-names` it is a null name. For a video upload it is an error that says the video isn't on this Mac.
- `test/unit/backends.ts`: `export function both(name: string, fn: (t: TestContext, b: Backend, f: Family) => Promise<void>, opts?: { family?: (f: Family) => void | Promise<void> }): void`. It registers `${name} (folder)`; Task 3 adds the store half. `opts.family` shapes the folder before the test (and, in the store half, before it is imported). `Family` is `ReturnType<typeof makeFamily>`.
- `main.ts` holds one `backend: Backend | null`, made in `load()` from the library as today. In this task `load()` still rebuilds it each time; Task 8 makes the choice once per launch.

The `main.ts` handlers that go through `backend` in this task are:
- set-selected, save-thumb, save-entry, set-status, add-photos, trash-photos
- change-photos, change-tag, same-pets, split-pet, compare-files, photo-sizes, share-video
- photos-state, photos-match, photos-decide, photos-undecide, photos-ask-again, photos-suggest, photos-add, photo-trouble
- `finishDelete`
- the `petsits://` `/media/` and `/thumb/` branches (`main.ts:262-294`)
- `online`'s `find` (`main.ts:500`)

`save-thumb` keys its cache by `backend.mediaFile(...)` and does nothing for 'Photos', as today. The folder-only handlers (`choose-folder`, `show-root`, `show-folder`, `in-cloud`, `let-cloud`, `on-other-drive`, `light-plan`, `light-make`) stay as they are; Task 8 deals with them in store mode.

- [ ] **Step 1: Record the baseline**

Run: `npm test && npm run test:e2e`
Expected: PASS (note the counts).

- [ ] **Step 2: Add `backend.ts`, `folder.ts` and `backends.ts`, and route the handlers above through `backend`.**

- [ ] **Step 3: Move `connect.ts`, `from-photos.ts` and `online.ts` onto the new signatures.** Update the unit tests that call them (`light.test.ts`, `photos-helper.test.ts`, `test/site/publish.test.ts` if it uses `Tools`) to pass `new FolderBackend(library).links`, the loaded entries, or an async `find`. Their assertions don't change.

- [ ] **Step 4: Run the whole suite again**

Run: `npm run lint && npm run typecheck && npm test && npm run test:site && npm run test:e2e`
Expected: PASS, with the same counts as Step 1.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit test/site
git commit -m "refactor(data): one backend seam for folder data"
```

---

### Task 3: Fill a store from a folder, and read it back

**Files:**
- Create: `src/main/store/paths.ts`, `src/main/store/files.ts`, `src/main/store/read.ts`, `src/main/store/import.ts`, `src/main/store/backend.ts` (load only; other methods throw `not yet` until Tasks 4-7)
- Modify:
  - `src/main/library.ts`: factor out the helpers named below; folder behaviour unchanged
  - `test/unit/backends.ts`
- Test: `test/unit/store-import.test.ts`

**Interfaces:**
- Consumes:
  - `openDb`, `checkCompatible`, `migrate`, `MIGRATIONS` (Task 1)
  - `Backend`, `Loaded` (Task 2)
  - the folder readers: `L.readLibrary`, `L.readList`, `L.readPlaces`, `L.decode`, `readLinks`, `D.open`, `D.match`, `D.photosIn`, `D.linksIn`, `D.recordsIn`
  - `mayBeInCloud` from `src/main/cloud.ts`
- Produces:
  - `storeDir(userData: string): string`: `PETSITS_STORE` or `path.join(userData, 'store')`, read each call. `checkPlace(dir)` throws a message for people when the location is in iCloud Drive (see Global Constraints).
  - `storeState(dir): 'absent' | 'not-ready' | 'ready' | 'newer' | 'damaged'`. It never creates anything:
    - `absent`: no `pets.db`
    - `not-ready`: it opens read-only and `meta.ready` isn't `'1'`
    - `ready`
    - `newer`: its `user_version` is above `LATEST`
    - `damaged`: opening or reading it throws
    
    It reads `user_version` before any table.
  - `openStore(dir, list = MIGRATIONS): Db`:
    1. `checkPlace(dir)`.
    2. `checkCompatible` (read-only).
    3. When the store is above version 0 and below `list.length`, a `VACUUM INTO '<dir>/before-v<from>-<YYYY-MM-DD HH.MM.SS>.db'` from a read-only connection.
    4. `openDb`, then `migrate`.
  - `files.ts`:
    - `putFile(dir, from: string, as: string): Promise<void>`: clone or copy into `.incoming/`, fsync, rename to `as`, fsync its folder.
    - `trashFile(dir, rel: string, trash: Trash)`
    - `clearIncoming(dir)`: run on open.
  - `importFolder(root: string, dir: string, opts?: { ready?: boolean }): Promise<{ sits: number; photos: number; files: number }>`:
    - Refuses a `dir` whose `storeState` isn't `'absent'`.
    - Reads strictly. An optional file that is absent (`places.json`, `Pets.json`, `Photo details.json`, `Photos library.json`) is fine. One that is there but can't be read or parsed stops the import with a message naming it, and the store is never marked ready. `readLibrary`'s forgiving readers aren't used for this.
    - Copies files first (with `putFile`), then writes every row in one transaction.
    - Sets `meta.ready = '1'` in a transaction of its own after that, only when `opts.ready` is true. Plan 2's move sets it after its checks.
  - `readStore(db: Db): Loaded`
  - `class StoreBackend implements Backend { constructor(dir: string, opts?: { thumb?: (file: string) => Promise<string | null> }); kind = 'store' }`. It opens with `openStore` and runs `clearIncoming`. `thumb` makes a 560 px small picture from a file; `main.ts` passes its own `thumb` (`main.ts:210`), and tests pass a fake.
  - `both()` now also registers `${name} (store)`. That half imports the same (shaped) family into a fresh temp store with `{ ready: true }` and passes a `StoreBackend`.
  - Factored out of `library.ts` so both backends call the same code:
    - `listPhysical(dir): Promise<MediaItem[]>`: `readMedia` before `joinLive`. `readMedia` becomes `joinLive(await listPhysical(dir))`.
    - `petsText`
    - the `who` and photo-pet `follow`-and-dedupe step from `readLibrary` (`library.ts:298-315`), as `withPets(entry, sitLinks, known)`

Import rules:
- **Rows.** Every entry `readLibrary` returns becomes a `sits` row.
  - `key` is `entry.folder` when there is one, else `folderName(entry)` from `src/shared/names.ts`, with ` (2)`, ` (3)`... on a clash. A key is only ever data: it is never used to build a path.
  - `listed` is 0 for an entry whose `row` is null (a folder with no list line), so it stays out of everything shared (`src/shared/sharing.ts:34`) until it is saved.
  - `extra` holds the row's list columns that aren't mapped to a column, including `Order`, `Sit number`, `Notes` and `Has text`, as `{ heading: value }`.
  - List lines that `readList` drops (no start or no place, such as `family.ts`'s `something odd,"left, by hand"`) go to `odd_rows` exactly as typed.
  - Every `places.json` point goes to `places`.
- **Stories.** The text is read again from the file's bytes with `L.decode`. Only a leading byte order mark is removed, and `\r\n` and lone `\r` become `\n`. It is not trimmed, and an interior U+FEFF stays.
- **Photos: one row per NFC name in an entry.** Each row merges three sources: the physical files from `listPhysical` (so both halves of a Live Photo are rows), the Selected copy, and the link record from `Photos library.json`.
  - `own`: the All images file, if there is one.
  - `copy`: the Selected images file, when there is no All file or when it differs in bytes from the All file, so both versions are kept. A Selected file identical to the All file is not stored twice.
  - `shared` is whether there is a Selected file.
  - Every link record's fields are imported whether or not there is a file:
    - `linked = 1`
    - `cloud`
    - `width`/`height` from `size`
    - `lat`/`lng` from `at`
    - `is_out` from `out`
    - `is_none` from `none`
  - `Small pictures/<name>.jpg`, if there, goes to `small/<id>.jpg`.
- **Details.**
  - From `Photo details.json` via `D.match`, so renamed files still match: the caption, the tags in order, and the pets and cards in order.
  - Also `print`.
  - A record that matches no photo goes to `odd_details` as its JSON, under its name, so nothing written about a missing file is lost.
  - The entry's `pets` links go to `sit_pets`.
- **Pets.** `Pets.json` records go to `pets`, with `not_same_as` as JSON. `same_as` is deferred, so file order doesn't matter.

Read rules, so `readStore` gives what `readLibrary` gives:
- **The row and the story hash.**
  - `row` is `{ i: sits.id, raw: String(sits.version) }`, or null when `listed = 0`.
  - `story` is the body after the same normalisation as `L.decodeText`: U+FEFF removed and trimmed. So pages see what the folder shows, and the stored text keeps everything.
  - `storyHash` is the SHA-1 hex of the stored body's UTF-8 bytes, or null with no story row.
- **`from`.**
  - `'All images'` when the row has `own`.
  - Otherwise `'Selected images'` when `shared` and it has `copy`.
  - Otherwise `'Photos'`.
  
  `selected` is `shared`.
- **Hidden rows.** A row is left out when `is_out = 1` and it has neither `own` nor `copy`. That matches `readMedia`, where a file always shows.
- **Order and Live Photos.** Media are sorted by name with JS `.sort()`, then `L.joinLive`. `day` and `time` come from the name as in `readMedia`.
- **Pets.** `who`, `pets` and photo `pets`/`cardFor` go through the shared helpers factored out above, with `follow` and dedupe.
- **Entry order.** Entries are sorted by `start_day`, then `end_day`, then the order rows were imported, as `readLibrary`'s stable sort does.

- [ ] **Step 1: Write the tests** in `test/unit/store-import.test.ts`.

  **`a store read back gives what the folder gives`.** The family is `makeFamily`, shaped by a `rich(f)` helper in `backends.ts` (used again by later tasks). It holds:
  - the `makePictures` fixtures from `test/e2e/app.ts`: a HEIC, an mp4, and an exact copy
  - a real Live Photo pair (a still and a `.MOV` with the same camera name)
  - an added photo that is shared, with files in both All and Selected images
  - a light-folder-style shared photo with a link record but no cloud id and no All file
  - a linked photo with a cloud id and a small picture
  - a link marked `out` whose file is still in All images
  - a link whose name is the NFD form of its file's NFC name
  - captions and tags
  - two pets joined with a forward `sameAs`, and a card

  Import it and compare `readStore(...)` with `readLibrary(root)` field by field: `entries` (without `row`, `storyHash`, and `id`/`folder` of folderless rows), `pets` and `problems`. For each folderless row, also assert that `id === folder === key === folderName(entry)`, and that its new pet ids are built from that key.
  - `every byte is kept`: the SHA-256 of every file in `files/` and `small/` equals its source, including the Live Photo's `.MOV`, both versions of a photo whose All and Selected files differ, and the cloudless shared photo, which is `copy`.
  - `a folder with no list line stays out of what is shared`: an unlisted folder with a story and a shared photo has `row: null` after import, and `outgoing()` from `src/shared/sharing.ts` leaves it out, as it does for the folder.
  - `a damaged list file stops the import`: a truncated `places.json`, and separately a `Pets.json` that isn't JSON, each throw with the file's name, and `storeState` stays `'not-ready'`.
  - `details of a missing photo are kept`: a `Photo details.json` record whose file is gone ends up in `odd_details` with its caption.
  - `stories are kept exactly`: for a story file holding NFD "é", an emoji, U+2060, an interior U+FEFF, `[[Just for us: x]]`, leading indentation, a trailing blank line and CRLF, the `stories.body` is an expected string built independently in the test. `readStore` gives `decodeText` of the same bytes (Review Focus 2).
  - `lines and places the entries don't use are kept`: `odd_rows` holds `something odd,"left, by hand"` as typed, and `places` holds a `places.json` point no row uses.
  - `importing where a store already is is refused`, and the existing store is unchanged.
  - `storeState tells absent, not ready, ready, newer and damaged apart`: junk bytes in `pets.db` give `damaged`, a store at `LATEST + 1` gives `newer`, and none of them creates a file.
  - `a store in iCloud Drive is refused`: both a path under a fake home's `Documents` and a symlink into it, with `checkPlace` given that home.
  - `a store at an older version is copied before it is upgraded`: open with `MIGRATIONS`, then with `[...MIGRATIONS, extra]`. A `before-v1-*.db` exists, opens, and is at version 1. A store already at the latest version makes no copy.
  - `a kill during import never leaves a ready store`: import with `ready: true` and a hook that throws after the row transaction. `storeState` is `'not-ready'`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-import.test.ts`
Expected: FAIL, missing modules.

- [ ] **Step 3: Implement `paths.ts`, `files.ts`, `import.ts`, `read.ts`, `StoreBackend.load` and the `library.ts` factoring**

- [ ] **Step 4: Run them, and the folder tests that cover `library.ts`**

Run: `node --test test/unit/store-import.test.ts test/unit/library.test.ts test/unit/phone.test.ts test/unit/details.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit
git commit -m "feat(store): fill a store from a folder and read it"
```

---

### Task 4: Saving entries, statuses and deletions in the store

**Files:**
- Create: `src/main/store/entries.ts`
- Modify: `src/main/store/backend.ts`
- Test: `test/unit/store-entries.test.ts` (with `both()`)

**Interfaces:**
- Consumes: Tasks 1-3; `oneAtATime`; `check()` and `folderName()` from `src/shared/names.ts`; `point()` from `library.ts`; the relink step in `change-details.ts:273-283` (factor its pure part so both backends use it).
- Produces: `StoreBackend.saveEntry`, `setStatus`, `removeEntry`, each queued.

Rules, matching `saveOne` (`src/main/save.ts:75`) where they overlap:
- `saveEntry` finds `was` by `folder` (the key) and checks that the row's `id` is `was.row.i`. A different id means the entry was deleted and another made since, and the save stops as a row conflict. `setStatus` and `removeEntry` make the same check.
- Saving an entry with `listed = 0` sets `listed = 1`, as saving adds its line to the list in the folder. `setStatus` on one refuses, as the folder does ("a folder without a row can't be given a status").
  - When `fields` is not empty and the row's `version` isn't `was.row.raw`, it returns `conflict.details` with the current values.
  - When `story` is given and the stored body's hash isn't `was.storyHash`, it returns `conflict.story`.
  - Each check applies only when its part is being saved, as in `save.ts:95,103`. A story-only save after a status change is not a conflict.
  - Fields:
    - `lat`/`lng` are checked and rounded with `point()`.
    - A place with no point takes it from `places` (`save.ts:169-176`).
    - The checks in `check()` apply.
    - `version` goes up only when a field changed.
  - A change to `fields.pets` re-links the entry's pets, as `relink` does.
  - A new entry (`was: null`) gets `key = folderName(fields)` with ` (n)` on a clash, and returns it.
  - `needsFolder` changes nothing.
  - The stored story is the text as sent, with `\r\n` turned into `\n`.
- `setStatus` refuses an unknown status, and throws as the folder does when `was.row.raw` isn't the row's `version`. It bumps `version` and returns the new `RowKey`.
- `removeEntry`:
  1. It throws as the folder does if `was.row.raw` is stale.
  2. It builds a folder under `.incoming/` with a generated name (`deleted-<random hex>`), never one made from the key. The folder is renamed to `folderName(entry)` passed through `N.fileName` just before it goes to the Trash, so the Trash shows a readable name. It holds:
     - `Our story.txt`
     - `entry.json`: the entry's key, and its `sits`, `photos`, tag, pet and `odd_details` rows
     - `All images/`, `Selected images/` and `Small pictures/`: the `own`, `copy` and `small` files under the photo's real name, as the folder had them
     
     Each file is cloned and checked byte for byte against the store's copy before the folder is trashed.
  3. It sends that folder to the Trash in one `trash` call. If the Trash refuses, it removes the folder, deletes nothing and throws as the folder does.
  4. Then it deletes the `sits` row (which cascades), and then the store's own copies of those files.
  
  A crash at any point leaves either the whole entry in the store or the whole entry in the Trash. The `finishDelete` timing in `main.ts` doesn't change.

- [ ] **Step 1: Write the tests** with `both()`, asserting through `b.load()` unless they say otherwise:
  - `saving with no edits changes nothing`
  - `a new story is saved and comes back as the folder shows it` (Review Focus 2)
  - `changing one value changes only that entry`
  - `a point is rounded, and a place with none takes it from the places list`
  - `changing the pets list keeps each pet's photos`: port `details.test.ts` "a pet keeps its photos when its name is put right in the list", through `saveEntry` only
  - `new dates or places keep the entry's photos, captions, shares and status`. After the save, `load()` still has every photo, caption and `selected`. `SaveResult.folder` is the old key in the store and the new folder name in the folder backend (Review Focus 3).
  - `a story edited since the form opened stops the save and offers both versions`
  - `a row changed since the form opened stops a save of fields, but not a save of the story`
  - `an old status or delete for a row that has changed since is refused`
  - `forty new entries saved in quick succession all appear, in date order` (forty `was: null` saves, not awaited one by one), and `forty saves of one entry, each with the result of the last, all land` (Review Focus 4)
  - `a status comes back, and one that makes no sense is refused`
  - `deleting an entry puts one folder in the Trash with its story and files under their own names`, store only. The Trash stub records one call. That folder holds `Our story.txt`, `entry.json` and the three subfolders, with bytes equal to the originals, including a photo whose own, shared and small files all exist.
  - `deleting an entry whose place has slashes in it touches no other entry`, store only: a folderless entry with the place `Town/../../files`, deleted, leaves every other entry's files and rows as they were
  - `a stale request can't reach an entry made after a delete`: delete an entry, make one with the same dates and place, and an old save, status or delete for the first is refused
  - `if the Trash refuses, nothing is deleted`: every row and file is still there afterwards

- [ ] **Step 2: Run them to see the store half fail**

Run: `node --test test/unit/store-entries.test.ts`
Expected: the `(folder)` tests PASS; the `(store)` tests FAIL with "not yet".

- [ ] **Step 3: Implement `entries.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-entries.test.ts test/unit/save.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit/store-entries.test.ts
git commit -m "feat(store): save entries, statuses and deletions"
```

---

### Task 5: Photos and their files in the store

**Files:**
- Create: `src/main/store/rows.ts`, `src/main/store/photos.ts`
- Modify: `src/main/store/backend.ts`, `src/main/save.ts` (factor the hashing in `compareFiles` and the pixel reading in `photoSizes` into functions over a list of absolute paths; folder behaviour unchanged)
- Test: `test/unit/store-photos.test.ts` (with `both()`)

**Interfaces:**
- Consumes: Tasks 1-4; `putFile`, `trashFile`; `facts.takenAt`, `facts.headAndTail`, `N.fileName`, `L.mediaKind`; `join` from `src/shared/details.ts`.
- Produces:
  - `rows.ts`, unqueued, for use inside other store methods:
    - `detailsOf(db, photoId): PhotoDetails`
    - `setDetails(db, photoId, d: PhotoDetails): void`
    - `photoRow(db, key, name)`
  - `StoreBackend.addPhotos`, `trashPhotos`, `setSelected`, `photoSizes`, `compareFiles`, all queued.
  - `StoreBackend.mediaFile`, not queued:
    - 'All images' gives `own`.
    - 'Selected images' gives `copy`, or `own` when the photo has no `copy`.
    - 'Photos' gives `null`.
    
    It throws for a name the entry doesn't have.

Rules:
- `addPhotos`:
  - It names each file as `addAll` does: the EXIF time in front, then ` (n)` on a clash with anything in `names(key)` (Review Focus 5).
  - It refuses what `L.mediaKind` doesn't know.
  - For each file it `putFile`s to `files/<id><ext>` and then commits the row with `own`.
  - In this plan every added file is "in this app only"; plan 4 adds the lookup and the question.
- `setSelected`:
  - On:
    - A photo with `own` or `copy` just sets `shared`.
    - A linked photo with neither:
      1. It notes the row's `id` and `cloud`, then calls `fetch()` outside the queue (as `save.setSelected` does, `save.ts:497`).
      2. It `putFile`s the result to `files/<id>-shared<ext>`.
      3. Back in the queue, it commits `copy` only if the row's `id` and `cloud` are still the ones noted. Otherwise it trashes the fetched file and throws that the photo changed while it was being fetched.
  - Off, never losing the only full copy, as the folder never does (`library.ts:378-383`, `test/unit/library.test.ts:44`):
    - A photo with both `own` and a `copy` that differs from it (an edited shared copy) is refused, with the folder's message.
    - A photo with `own` and no `copy` clears `shared`.
    - A photo with `copy` and no `own`:
      - If it has a `cloud` and the helper resolves that cloud now (`photos.here`), the photo can come back from Photos. It needs a `small` first, made from the copy with the `thumb` option of `StoreBackend` (see Task 3). Then it clears `shared` and `copy` and sends the copy to the Trash after the commit.
      - Otherwise (no cloud, Photos can't be reached, or the cloud doesn't resolve) the copy is the only full file. It stays where it is, and the commit only moves its path from `copy` to `own` and clears `shared`. No file is renamed, so a crash leaves the row naming a file that exists.
- `trashPhotos`:
  - An `own` photo's row is deleted, then its files go to the Trash.
  - A linked photo with no `own` gets `is_out = 1` and loses `shared` and `copy`. The copy goes to the Trash.
  - `keeper` takes over `shared` and joins the details with `rows.ts` and `join`. It never calls the queued `setSelected`.
  - `keepShared` leaves shared ones with `SHARED_NOW`.
  - An orphaned Live clip goes too, as now.
- Every file write follows the Global Constraint: `.incoming`, fsync, rename, then commit. Every removal commits first, then trashes.

- [ ] **Step 1: Write the tests** with `both()`, using `rich(f)` from Task 3:
  - `added photos are copied, dated and never replace one another`. Two files called `a.jpg` added to one sit come back as two photos. The same name in another sit stays separate. A name already used by a link gets ` (2)` (Review Focus 5).
  - `de-selecting never loses the only copy or an edited one`: port `test/unit/library.test.ts:44`. Store-only cases:
    - The cloudless shared photo, unshared, is `from: 'All images'`, with the same bytes, and no file moved.
    - A shared linked photo whose cloud resolves, unshared, keeps a small picture, and its copy is in the Trash.
    - A shared linked photo whose cloud no longer resolves, unshared, keeps its copy as `own`.
    - An edited shared copy is refused, and both versions are still there.
  - `a relink during a share's fetch never shares the wrong photo`, store only: hold `fetch` open, `put` the photo to another cloud, release it; the share is refused and no `copy` is recorded.
  - `sharing a linked photo keeps a byte-for-byte copy`, using a fake `fetch`
  - `removing a duplicate hands its selection and details to the keeper`
  - `keepShared leaves a photo that is shared`
  - `a removal made while a share is fetching goes first, and the photo doesn't come back as shared` (Review Focus 4)
  - `a failed write leaves no row pointing at a missing file`, store only. Hooks in `files.ts` throw after the copy, after the fsync and after the rename, for both `addPhotos` and `setSelected`. After each one, reopen the store: every `own`, `copy` and `small` in the rows exists with its full bytes, and nothing is left in `.incoming/` once the store reopens.
  - `photo sizes and file comparisons agree between backends`
  - `mediaFile serves what load() says is there`: for every `MediaItem` not from 'Photos', `mediaFile` is a file on disk

- [ ] **Step 2: Run them to see the store half fail**

Run: `node --test test/unit/store-photos.test.ts`
Expected: store tests FAIL.

- [ ] **Step 3: Implement `rows.ts` and `photos.ts`, and factor `save.ts`**

- [ ] **Step 4: Run them, and the folder tests that cover the factored code**

Run: `node --test test/unit/store-photos.test.ts test/unit/save.test.ts test/unit/phone.test.ts test/unit/library.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit/store-photos.test.ts
git commit -m "feat(store): add, share and remove photos"
```

---

### Task 6: Captions, tags and pets in the store

**Files:**
- Create: `src/main/store/details.ts`
- Modify: `src/main/store/backend.ts`, `src/main/change-details.ts` (only to export pure helpers both need)
- Test: `test/unit/store-details.test.ts` (with `both()`)

**Interfaces:**
- Consumes: Tasks 1-5, including `rows.ts`; `change`, `join`, `cleanTag`, `tagKey` from `src/shared/details.ts`; `identify`, `follow`, `isNew`, `newId` from `src/shared/who.ts`.
- Produces: `StoreBackend.changePhotos`, `changeTag`, `samePets`, `splitPet`, queued, with the folder backend's results (`DetailsResult` with `photos`, `ids` and `pets`).

Rules: the same as `change-details.ts`, on rows instead of files, in one transaction per call.
- A new pet id (`new:...`) becomes a `pet-<8 hex>` record and a `sit_pets` link on the entry that has it. Every entry in the store has a key, so the "save it once, so that it has a folder" error doesn't arise there.
- A `captionWas` that doesn't match gives `{ conflict: { name, caption } }`.
- Choosing a card lets go of the one before, wherever it was.
- Tags are renamed, joined or removed everywhere by `tagKey`.

- [ ] **Step 1: Port the behaviour tests from `test/unit/details.test.ts` into `both()` form**, asserting through `load()` and the returned `DetailsResult`, not file contents. Keep the same names:
  - `captions and tags are written once saved`
  - `a caption changed somewhere else is shown rather than written over` (with a stale `captionWas`)
  - `when one of two copies goes, the one that stays has both their details`
  - `a tag is renamed, joined or removed everywhere at once`
  - `every pet starts apart; the app suggests, and only a person joins them`
  - `splitting the sit the record came from keeps the others together`
  - `choosing a card photo lets go of the one before, wherever it was`

  Add:
  - `forty captions in quick succession all land` (Review Focus 4)
  - `after new dates or places, a caption saved with the returned folder lands on the right photo` (Review Focus 3; the follow-up half of Task 4's rename test)

- [ ] **Step 2: Run them to see the store half fail**

Run: `node --test test/unit/store-details.test.ts`
Expected: store tests FAIL.

- [ ] **Step 3: Implement `details.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-details.test.ts test/unit/details.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit/store-details.test.ts
git commit -m "feat(store): captions, tags and pets"
```

---

### Task 7: Photos library links in the store

**Files:**
- Create: `src/main/store/links.ts`
- Modify: `src/main/store/backend.ts`, `src/main/from-photos.ts`, `src/main/main.ts` (run `fillSmalls`)
- Test: `test/unit/store-links.test.ts`

**Interfaces:**
- Consumes: `LinkBook` (Task 2); `connect.*` and `FromPhotos` as changed in Task 2; `test/fake-photos.mjs`.
- Produces: `StoreBackend.links: LinkBook` over `photos`.
  - `links(folder)`: every row with `linked = 1`, as `Linked { cloud, size, at, out, none }`.
  - `names(folder)`: every row's name.
  - `put`, queued, with the same patch rules as `putLinksNow` (`src/main/links.ts:55-76`): a field present with a value sets it, a field present as `undefined` clears it, and a field left out is kept. That covers every `Linked` field: `cloud`, `size`, `at`, `out` and `none`. It also:
    - inserts `linked = 1` rows for new names
    - clears `local` and `local_for` whenever `cloud` changes, and sends the old `small` to the Trash after the commit, so a relinked photo never shows the old picture
  - `smallFile`: `small` resolved, or null.
  - `keepSmall(folder, name, cloud, file)`, queued: `putFile`s a small picture to `small/<id>.jpg`, but only if the row still has that `cloud` and no `small`.
  - `missingSmalls(): { folder: string; name: string; cloud: string }[]`: linked rows with a cloud and no `small`. This is the store's record of the work still to do.
  - `localIds(folder)`: `cloud -> local`, for rows where `local_for = cloud`.
  - `rememberLocal(pairs)`, queued: writes `local` and `local_for` only where the row's `cloud` still equals the pair's cloud.
  - `forgetLocal(cloud)`, queued.
- `FromPhotos`:
  - When it has a stored local id for a cloud, it uses it, and on a `'gone'` it calls `forgetLocal` and asks the helper once more before giving up.
  - When it fetches a small picture for a photo whose `smallFile` is null, it also calls `book.keepSmall` with the cloud it fetched for.
  - `fillSmalls(book, signal?)` fetches a small picture for each of `book.missingSmalls()`, a few at a time, and keeps each with `keepSmall`. `main.ts` runs it after a store opens and after every `put` that adds or changes a cloud, so new links get durable small pictures without being shown, and work cut short by a quit is picked up at the next launch.

- [ ] **Step 1: Write the tests** with the fake Photos library, in-process as `light.test.ts` does (`new Photos([process.execPath, FAKE, dir])`), on `rich(f)` imported into a store:
  - `the store's links and counts are the folder's`: `linkCounts` and `matchAll`'s `MatchResult` are equal over both backends, including the cloudless shared photo
  - `decide, undecide and ask again change only what they say`
  - `photos added from suggestions become links with no file, and never take a name a file has`
  - `a small picture in the store is used without asking Photos`: `asked.txt` has no `small` request
  - `newly linked photos get small pictures without being shown`:
    1. add five links from suggestions and run `fillSmalls`, never fetching a thumb
    2. empty the cache and set the fake library offline
    3. on a new `FromPhotos`, all five small pictures come back
  - `a suggestion's size and place survive decide and undecide`: add a suggested photo with `size` and `at`, restart, `decide` then `undecide` it, and `links()` still has both
  - `a relinked photo's old small picture is not shown, even if its fetch finishes late`: hold A's small fetch, relink to B, release it; `keepSmall` for A is refused and the small picture shown is B's
  - `this Mac's ids are remembered, and a relinked photo never shows the old one`:
    1. a second `FromPhotos` on the same store sends no `here` request for known clouds
    2. after `decide` moves a photo from cloud A to cloud B, `original` returns B's file
    3. after a restart, it still returns B's
  - `an id that stopped working is asked for again`: change the fake library's local ids, and `original` still succeeds after one `here` request

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-links.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `links.ts` and the `FromPhotos` changes**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-links.test.ts test/unit/light.test.ts test/unit/photos-helper.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main test/unit/store-links.test.ts
git commit -m "feat(store): photos library links in the store"
```

---

### Task 8: The app uses the store when one is active

**Files:**
- Create: `src/main/data/choose.ts`
- Modify:
  - `src/main/main.ts`: `load()`, the folder-only handlers, `photosState`
  - `src/main/settings.ts`: `storeActive`
  - `src/shared/types.ts`: `LoadResult`
  - `src/ui/owner/owner.ts`: :152, the Show folder button
  - `src/ui/owner/advanced.ts`
  - `src/ui/owner/welcome.ts`
  - `test/e2e/app.ts`
- Test: `test/unit/store-startup.test.ts`, `test/e2e/store.test.ts`

**Interfaces:**
- Consumes: `storeState`, `StoreBackend`, `NewerDatabaseError` (Tasks 1 and 3).
- Produces:
  - `chooseBackend(o: { store: string; active: boolean; root: () => string; open: (dir: string) => Backend; folder: (root: string) => Backend | null }): Backend | { problem: 'newer' | 'damaged' | 'missing' | 'busy'; message: string } | null`. It is pure and takes everything it needs, so it doesn't import `settings.ts`.
    - It returns the store when `storeState` is `'ready'` and `open` succeeds.
    - It returns a problem when the store is `'newer'` or `'damaged'`, when `open` throws (`'busy'` for SQLite's busy error, `'damaged'` otherwise), or when `active` is true and the store is `'absent'` or `'not-ready'` (`'missing'`).
    - Otherwise it returns `folder(root())`, or null.
  - `settings.storeActive(): boolean` and `settings.markStoreActive()`. `main.ts` calls `markStoreActive` the first time a ready store opens, so a store that later vanishes is a problem and not a reason to go back to the folder.
  - `LoadResult` (ok) gains `where: 'folder' | 'store'`. Its not-ok `reason` gains `'store'`, with a `message` and `problem`.
  - `test/e2e/app.ts`:
    - `prepare(t, { store?: boolean; family?: (f) => void }): Prepared`: makes the family, the userData and, with `store`, an imported ready store in `<userData>/store`.
    - `launch(t, p: Prepared, { env?, expect?: string } = {}): Promise<Running>`: launches on the same `p` as many times as asked, waits for `expect` (default `main.globe-page`) and keeps the Trash folder across launches.
    - `start(t, env, flags)` stays and is `launch(t, prepare(t), { env, flags })`, so every existing caller's environment (such as `PETSITS_BOOK_TO`, `PETSITS_PHOTOS`) and flags still arrive.
    - Every launch, in folder mode too, sets `PETSITS_STORE` to `<userData>/store` after the caller's `env`, so neither a developer's exported `PETSITS_STORE` nor a test's env can point at a real store.
    - The Trash stub keeps every file, adding ` (n)` instead of overwriting.
    - `connected(t, { prepared?, site? })` lets two launches share one stand-in site and one userData. The stand-in (`test/site/stand-in.ts`) gains an `uploads` count of the photo and video files it was sent. Offline is simulated with the existing `siteFaults` helper, not by stopping the stand-in.

Rules:
- `load()` chooses a backend once per launch and keeps it. Later calls only `backend.load()`. The one exception is folder mode's `choose-folder`: after a new folder is chosen, the folder backend is rebuilt for it. A store, once chosen, is never swapped. If that throws in store mode, the page gets `{ ok: false, reason: 'store' }` and the app never moves to the folder in that session (Review Focus 1).
  - A newer store's page says the app needs updating, with the "Check for updates" action Settings has.
  - A damaged or missing one says the store couldn't be opened, and offers Try again.
- In store mode:
  - `show-folder`, `choose-folder`, `light-plan`, `light-make`, `in-cloud`, `let-cloud` and `on-other-drive` refuse or answer false.
  - The page hides Show folder on an entry.
  - Advanced hides "Show the PetSits folder", "Make a light folder" and the "Moving to a new Mac" note; plan 2 rewords that note.
  - `photosState()` reports `light: true`, with counts from `backend.links`.
- `main.ts` calls `storeDir(app.getPath('userData'))`.

- [ ] **Step 1: Write the unit tests** in `test/unit/store-startup.test.ts`, with a valid fallback folder present in every case:
  - `a ready store is chosen over a folder`
  - `a store that isn't ready is ignored, unless one has been active`
  - `an active store that has gone missing is a problem, never the folder`
  - `a newer store is a problem, never the folder`
  - `a damaged store file is a problem, never the folder`: junk bytes in `pets.db`
  - `a store that is busy when it needs upgrading is a problem, never the folder`: a ready store one version behind, with another connection holding `BEGIN IMMEDIATE` past `busy_timeout`, gives `'busy'` (pass a migration list one longer than the store's version as `open`'s list)
  - `choosing another folder in folder mode reads and writes the new one`: save an edit after `choose-folder`, and it lands in the new folder

- [ ] **Step 2: Change `test/e2e/app.ts`** as listed under Interfaces. The existing e2e files keep calling `start()` and must pass unchanged.

- [ ] **Step 3: Write `test/e2e/store.test.ts`.** Each test is in store mode, using `prepare` and `launch`:
  - `the timeline and a story show from the store`
  - `a story saved in the store is there after a restart, and the folder is unchanged`: two launches on one `Prepared`, comparing the saved text and the folder's bytes before and after
  - `a status, a caption, a tag and a pet survive a restart`
  - `sharing and unsharing a photo works, and the offline copy has the shared photo` (`offlineCopy(r)`)
  - `deleting an entry and pressing Undo brings it back`
  - `a newer store shows the update page`: `user_version` set to `LATEST + 1` before launch, with `expect` set to that page
  - `Show folder isn't offered`
  - `the book is made from the store` (`PETSITS_BOOK_TO`, as `book.test.ts` does)
  - `folder tests never touch an exported store`, a folder-mode test: put a sentinel store at a temp path, export it as `PETSITS_STORE` in the test process, run a caption change through `start()`, and the sentinel's bytes are unchanged

- [ ] **Step 4: Run them to see them fail**

Run: `node --test test/unit/store-startup.test.ts && npm run build && npm run test:e2e:files -- test/e2e/store.test.ts`
Expected: FAIL.

- [ ] **Step 5: Implement `choose.ts` and the changes listed under Files**

- [ ] **Step 6: Run everything**

Run: `npm run lint && npm run typecheck && npm test && npm run test:site && npm run test:e2e`
Expected: PASS, including every folder-mode test.

- [ ] **Step 7: Commit**

```bash
git add src test
git commit -m "feat(store): open the store when one is active"
```

---

### Task 9: Publishing from the store, and the packaged app

**Files:**
- Test: `test/e2e/store.test.ts`
- Modify: nothing in `src` unless the tests show a gap in Task 2's routing

**Interfaces:**
- Consumes: `prepare`, `launch`, `connected(t, { prepared, site })` (Task 8); `Tools.find` as async (Task 2).

- [ ] **Step 1: Add the e2e tests** to `test/e2e/store.test.ts`.

  `publishing from the store keeps what the folder published`. It uses one `Prepared` and one stand-in site:
  1. Launch in folder mode and publish.
  2. Record the site's photo names and the stand-in's upload count.
  3. Import the same folder into `<userData>/store` as ready, and launch again in store mode.
  4. With the site made unreachable by `siteFaults`, check that the Publish window shows the earlier publication, which proves `published.json` came across and wasn't rebuilt from the site.
  5. Make the site reachable again and publish. The names are identical, and the stand-in's `uploads` count hasn't gone up.

  `a shared video publishes from the store`, and `the preview shows a shared photo from the store`.

- [ ] **Step 2: Run them**

Run: `npm run build && npm run test:e2e:files -- test/e2e/store.test.ts`
Expected: PASS. If not, fix the routing in `main.ts`/`online.ts`, and say so in the report.

- [ ] **Step 3: Check the packaged app.**
  1. Run `npm run package` for darwin-arm64.
  2. Run `codesign --verify --deep --strict` on the app.
  3. Run the first store test against the packaged app.

Run: `PETSITS_APP=<packaged app path> npm run test:e2e:files -- test/e2e/store.test.ts --test-name-pattern "timeline and a story"`
Expected: PASS. `dist/main.mjs` imports `node:sqlite`, and esbuild reports no externals or warnings for it.

- [ ] **Step 4: Commit**

```bash
git add src test
git commit -m "test(store): publish and the packaged app"
```

---

### Task 10: Seed sits from Ross's own Photos library

This is to-do 24. It's for development only and is never bundled.

**Files:**
- Create: `scripts/seed.ts`
- Modify: `README.md` (development section)
- Test: `test/unit/seed.test.ts`

**Interfaces:**
- Consumes: `openStore`, `inTransaction`, `putFile`, `checkPlace`, `storeState` (Tasks 1 and 3); `Photos` from `src/main/photos.ts`; `localName` from `src/main/connect.ts`.
- Produces: `seed(dir: string, photos: Photos, opts: { sits: number; perSit: number; shared: number; from: string; until: string }): Promise<{ sits: number; photos: number }>`. The CLI is `node scripts/seed.ts [--store <dir>] [--sits 4] [--per-sit 25] [--shared 3] [--from YYYY-MM-DD] [--until YYYY-MM-DD] [--replace]`.

Rules:
- The default store is `~/Library/Application Support/<productName>/store`, with `productName` read from `package.json`. That is `Our Pet Sits`, the userData `npm start` uses. The CLI prints the path it used, and runs `checkPlace` on it.
- It refuses a store whose `storeState` isn't `'absent'`, unless `--replace` is given.
- With `--replace`:
  1. It refuses while the app is running. That is the case if userData has a `SingletonLock` (Electron's single-instance lock), or if `BEGIN EXCLUSIVE` on the old database is busy.
  2. It builds the new store in a sibling folder.
  3. It moves the old store folder to the Trash, never deleting it outright.
  4. It renames the new folder into place.
- It asks the helper for photos taken in the date range (`photos.list`) and spreads them over invented sits, whose places and stories are placeholders. Photos are linked by `cloud`, each gets a durable small picture from `photos.small`, and the first `shared` of each sit are shared by fetching originals into `copy`. It then marks the store ready.
- It never writes to the Photos library, and never reads anything under `~/Documents/PetSits` or `~/PetSits-try`.

- [ ] **Step 1: Write the tests** with the fake Photos library:
  - `seed makes linked sits from what Photos has`: 3 sits of 5, 1 shared each. `load()` shows 15 photos, 3 of them shared, each with its `copy` and every one with its `small` on disk.
  - `seed refuses an existing store`.
  - `replacing refuses while the store is open`: with another connection holding the old database open in a transaction, `--replace` refuses, and the old store's bytes and location are unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/seed.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/seed.ts`.** In the README, say:
  - how to run it: outside the sandbox and at the Mac, because macOS asks for Photos permission the first time
  - how to go back to folder mode: move the dev store to the Trash, and clear `storeActive` in the dev `settings.json`

- [ ] **Step 4: Run the tests**

Run: `node --test test/unit/seed.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/seed.ts test/unit/seed.test.ts README.md
git commit -m "feat(dev): seed sits from your own photos library"
```
