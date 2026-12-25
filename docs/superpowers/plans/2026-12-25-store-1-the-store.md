# The Store (plan 1 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app-owned `node:sqlite` store that the app reads and writes whenever one is ready, with the PetSits folder still working when there isn't one.

**Architecture:** The IPC handlers in `src/main/main.ts` stop calling the folder modules directly and call a `Backend` instead. `FolderBackend` wraps today's modules unchanged; `StoreBackend` implements the same interface over SQLite in `userData/store/`. Pages keep their types (`OwnedEntry`, `MediaItem`, `LoadResult`) and treat an entry's `folder` as an opaque key, which in the store is a stable `sits.key` that never changes on rename. A test-and-dev importer fills a store from a folder; plan 2 turns it into the move.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`. This plan covers its sections "The store", "What is in it", "Migrations" and "Development and tests", and the parts of "Photos" that are about storing links and files. Plans 2-5 cover the move, missing photos, uploads and backups. Writing that isn't about one sit (the "papers", `src/main/light.ts:35-54`) is carried across by plan 2's move, not by this plan's importer. `published.json` stays in userData: it holds content-hash names, not folder paths (`src/main/online.ts`), so nothing about it changes here.

## Global Constraints

- `node:sqlite` only. No new runtime dependency. better-sqlite3 is a fallback the code must not preclude: everything goes through the `Db` interface in Task 1.
- Every connection: `journal_mode=WAL`, `synchronous=FULL`, `fullfsync=ON`, `checkpoint_fullfsync=ON`, `foreign_keys=ON`, `busy_timeout=5000`.
- Writes in explicit `BEGIN IMMEDIATE` ... `COMMIT`; `node:sqlite` has no transaction helper.
- The store lives in `path.join(app.getPath('userData'), 'store')`, or `process.env.PETSITS_STORE` when set, read on every call as `PETSITS_DIR` is. Never in iCloud Drive or anywhere iCloud syncs.
- Store layout: `pets.db` (with its `-wal`/`-shm`), `files/` (full files: shared copies and app-only photos), `small/` (small pictures, 560 px JPEG). Files are named `<photo id><ext>` and `<photo id>.jpg`, never by the family's file names.
- Migrations: numbered, forward only, compiled into the bundle, applied by the app's own runner on `PRAGMA user_version`; per migration one `BEGIN IMMEDIATE` transaction, foreign keys off outside it, `foreign_key_check` empty before `COMMIT`; SHA-256 of each applied migration kept in `_migrations`; a changed one or a database newer than the app stops before any write.
- A shared original is copied byte for byte (clone with `COPYFILE_FICLONE` where the disk allows), because site names are content hashes (`src/main/publish.ts:37-48`).
- Folder mode keeps working exactly as today. Every existing unit and e2e test passes unchanged, except where a task says otherwise.
- `src/ui/core`, `ShareData` and the `Entry`/`MediaItem` shapes do not change. The friends' build check in `scripts/build.mjs:144-145` must still pass.
- An entry's `folder` crosses IPC as an opaque string. In the store it is `sits.key`, set once and never changed.
- Commits: `type(scope): description`, lower case, at most 52 characters; body only `- ` bullets, at most 5, lower case, at most 72 characters; no trailers. One `git commit` per Bash call.

## Review Focus

1. A store that is marked ready but can't be opened (locked, damaged, newer than the app): the app shows an error page and never quietly falls back to the folder, which would hide later edits. Test in Task 8.
2. A story with NFD letters, emoji, a U+2060 mark, `[[Just for us: ...]]` marks and CRLF line endings comes back from import and from a store save exactly as given (the store keeps decoded text with `\n`). Test in Tasks 3 and 4.
3. Changing an entry's dates or place in the store keeps its key, photos, captions, shares and status, and the form's follow-up calls (`changePhotos(r.folder, ...)`, `form.ts:651-704`) still find it. Test in Task 4.
4. Two calls in quick succession, such as forty caption saves or a status change during a share's fetch, all land, in order, with none lost. Store writes go through the same `oneAtATime` queue as folder writes. Test in Tasks 4 and 6.
5. Two photos with the same file name in different sits, and an added file whose name is already taken in its sit, stay separate (`UNIQUE(sit_id, name)`, " (2)" as `addAll` does today). Test in Task 5.

---

## File Structure

- `src/main/store/db.ts`: open a store database with the pragmas; the `Db` type; `inTransaction`.
- `src/main/store/runner.ts`: the migration runner (from the spike, `.superpowers/spike/migrations/src/tools/runner.ts`).
- `src/main/store/migrations/index.ts` and `0001-first.ts`: the migration list and the first schema, as TypeScript string exports (Node's test runner can't import `.sql`).
- `src/main/store/paths.ts`: where the store is, and paths of its files.
- `src/main/store/read.ts`: rows to `OwnedEntry[]` and `PetRecord[]`.
- `src/main/store/entries.ts`: save, status, remove.
- `src/main/store/photos.ts`: add, trash, share, sizes, compare, media file paths.
- `src/main/store/details.ts`: captions, tags, pets, cards.
- `src/main/store/links.ts`: the store's `LinkBook`.
- `src/main/store/import.ts`: fill a store from a folder (tests, dev; plan 2 builds the move on it).
- `src/main/store/backend.ts`: `StoreBackend`.
- `src/main/data/backend.ts`: the `Backend` and `LinkBook` interfaces.
- `src/main/data/folder.ts`: `FolderBackend` and the folder `LinkBook`.
- `src/main/data/choose.ts`: picks the store or the folder at startup.
- `src/main/main.ts`, `src/main/connect.ts`, `src/main/from-photos.ts`, `src/main/online.ts` call sites: routed through the backend.
- `test/unit/store-*.test.ts`, `test/unit/backends.ts`: tests, and a helper that runs one test against both backends.
- `test/e2e/app.ts`, `test/e2e/store.test.ts`: e2e in store mode.
- `scripts/seed.ts`, `README.md`: seed sits from Ross's own Photos library.

---

### Task 1: The database, the runner and the first schema

**Files:**
- Create: `src/main/store/db.ts`, `src/main/store/runner.ts`, `src/main/store/migrations/index.ts`, `src/main/store/migrations/0001-first.ts`
- Test: `test/unit/store-runner.test.ts`, `test/unit/store-schema.test.ts`

**Interfaces:**
- Produces:
  - `type Param = string | number | bigint | null | Uint8Array`
  - `interface Db { exec(sql: string): void; run(sql: string, p?: Param[]): { changes: number; lastInsertRowid: number }; get<T>(sql: string, p?: Param[]): T | undefined; all<T>(sql: string, p?: Param[]): T[]; close(): void; file: string }`
  - `openDb(file: string): Db` (creates the file; sets the pragmas; caches prepared statements)
  - `inTransaction<T>(db: Db, fn: () => T): T` (`BEGIN IMMEDIATE`, `COMMIT`, `ROLLBACK` on throw; refuses to nest)
  - `interface Migration { version: number; name: string; sql: string }`, `migrate(db: Db, list: Migration[], hooks?: { beforeCommit?(m: Migration): void }): { from: number; to: number; applied: number[] }`, `NewerDatabaseError`, `ChangedMigrationError`, `sha256(s: string): string`, `checkList(list: Migration[]): void`
  - `MIGRATIONS: Migration[]` from `migrations/index.ts`; `LATEST = MIGRATIONS.length`

- [ ] **Step 1: Write the runner tests** in `test/unit/store-runner.test.ts`, on a temp file per test (`tempDir` from `test/tmp.ts`), with tiny migrations defined in the test:
  - `a fresh database goes to the newest version`: `migrate` returns `{ from: 0, to: 2, applied: [1, 2] }`; `PRAGMA user_version` is 2; `_migrations` has 2 rows whose `sha256` values equal `sha256(m.sql)`.
  - `a failure inside a migration leaves the version before it`: `hooks.beforeCommit` throws on version 2; `user_version` is 1, migration 2's table doesn't exist, a second `migrate` applies 2.
  - `an applied migration that was edited stops before any write`: change migration 1's SQL; throws `ChangedMigrationError`; `user_version` and the file's bytes are unchanged.
  - `a database newer than the app stops before any write`: migrate with 3, then with the first 2; throws `NewerDatabaseError` with `dbVersion` 3, `appVersion` 2; nothing written.
  - `foreign keys are off during a migration and checked before commit`: a migration that rebuilds a parent table with `DROP TABLE` keeps child rows (no cascade); one that leaves an orphan throws and rolls back; `PRAGMA foreign_keys` is 1 afterwards.
  - `the list is checked`: versions out of order, a migration containing `PRAGMA foreign_keys`, `PRAGMA user_version`, or a line starting `BEGIN`/`COMMIT` each throw from `checkList`.
  - `openDb sets every pragma`: `journal_mode` is `wal`, `synchronous` 2, `fullfsync` 1, `checkpoint_fullfsync` 1, `foreign_keys` 1, `busy_timeout` 5000.
  - `inTransaction rolls back on a throw and refuses to nest`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-runner.test.ts`
Expected: FAIL, cannot find `src/main/store/runner.ts`.

- [ ] **Step 3: Implement `db.ts` and `runner.ts`.** Port the spike's runner (`.superpowers/spike/migrations/src/tools/runner.ts`) onto the `Db` interface. `openDb` uses `new DatabaseSync(file, { enableForeignKeyConstraints: true, timeout: 5000 })` from `node:sqlite` and then sets the remaining pragmas with `exec`.

- [ ] **Step 4: Write the schema tests** in `test/unit/store-schema.test.ts`:
  - `the first schema applies and passes its own checks`: `migrate(openDb(f), MIGRATIONS)` gives `to: LATEST`; `PRAGMA integrity_check` is `ok`; `PRAGMA foreign_key_check` is empty; the tables `meta`, `sits`, `stories`, `photos`, `photo_tags`, `pets`, `sit_pets`, `photo_pets` exist.
  - `deleting a sit takes its story, photos and their tags and pets with it`, and `deleting a pet that photos point at is refused`.
  - `no migration drops data without copying it`: for every migration, each `DROP TABLE x` is preceded in the same SQL by `INSERT INTO <new> ... SELECT ... FROM x`, and no migration has `DROP COLUMN`. (A plain regex check; the spec's "destructive statement" test.)

- [ ] **Step 5: Write `0001-first.ts`.** `export default` a template string with this schema (types and constraints as given; indexes may be added):

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sits(
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,            -- OwnedEntry.folder and Entry.id; never changes
  type TEXT NOT NULL CHECK (type IN ('Sit','Between','Home')),
  start_day TEXT NOT NULL, end_day TEXT NOT NULL,
  place TEXT NOT NULL, country TEXT NOT NULL DEFAULT '',
  pets_raw TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '', arrived TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL, ours INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','skipped')),
  status_on TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',    -- other list columns, as JSON, kept for export
  version INTEGER NOT NULL DEFAULT 1   -- RowKey.raw; goes up on every change to the row
);
CREATE TABLE stories(sit_id INTEGER PRIMARY KEY REFERENCES sits(id) ON DELETE CASCADE, body TEXT NOT NULL);
CREATE TABLE photos(
  id INTEGER PRIMARY KEY,
  sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                  -- MediaItem.name, as the folder had it
  kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
  cloud TEXT, local TEXT,              -- PHCloudIdentifier, and this Mac's id as a cache
  width INTEGER, height INTEGER, lat REAL, lng REAL,
  own TEXT,                            -- files/<id><ext>: a full file the app holds that isn't a shared copy
  copy TEXT,                           -- files/<id>-shared<ext>: the shared copy of a linked photo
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
  same_as TEXT REFERENCES pets(id), not_same_as TEXT NOT NULL DEFAULT '[]');
CREATE TABLE sit_pets(sit_id INTEGER NOT NULL REFERENCES sits(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL REFERENCES pets(id), type TEXT NOT NULL, name TEXT NOT NULL,
  PRIMARY KEY(sit_id, pos)) WITHOUT ROWID;
CREATE TABLE photo_pets(photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, pet_id TEXT NOT NULL REFERENCES pets(id), card INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(photo_id, pos, card)) WITHOUT ROWID;
```

`sit_pets` mirrors `Photo details.json`'s per-entry `pets` links (`Link` in `src/shared/who.ts:51`), `photo_pets` with `card = 0` is `PhotoDetails.pets` and with `card = 1` is `cardFor`, in order.

- [ ] **Step 6: Run both test files**

Run: `node --test test/unit/store-runner.test.ts test/unit/store-schema.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/main/store test/unit/store-runner.test.ts test/unit/store-schema.test.ts
git commit -m "feat(store): sqlite database, migration runner, schema"
```

---

### Task 2: One seam for the data, and links behind an interface

No behaviour changes in this task: it moves call sites, so the existing tests are its proof.

**Files:**
- Create: `src/main/data/backend.ts`, `src/main/data/folder.ts`
- Modify: `src/main/main.ts` (load :88, every handler listed in the code map's section 2 that touches the folder, the `petsits://` handler :262-294, `online` find :500, share-video :459), `src/main/connect.ts`, `src/main/from-photos.ts`
- Test: `test/unit/backends.ts`, existing tests

**Interfaces:**
- Produces, in `src/main/data/backend.ts`:

```ts
export type Trash = (file: string) => Promise<void>;
export type Loaded = { entries: OwnedEntry[]; pets: PetRecord[]; problems: string[] };
/** The links of one entry, by photo name. `Linked` is today's type from src/main/links.ts. */
export interface LinkBook {
  folders(): Promise<string[]>;
  links(folder: string): Promise<Map<string, Linked>>;
  put(changes: Map<string, Map<string, Linked>>): Promise<void>;   // keyed by folder, not by path
  smallFile(folder: string, name: string): Promise<string | null>; // a kept small picture, if any
  localIds?(folder: string): Promise<Map<string, string>>;          // the store's cache of this Mac's ids
  rememberLocal?(pairs: [cloud: string, local: string][]): Promise<void>;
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

- `FolderBackend` in `src/main/data/folder.ts`: `constructor(library: L.Library)`; each method calls today's function (`save.saveEntry(library, req)`, `L.mediaPath(...)` for `mediaFile` with `null` for `'Photos'`, and so on).
- `connect.ts`: `linkCounts(book: LinkBook)`, `matchAll(book, photos, opts)`, `decide(book, folder, name, cloud)`, `undecide(book, folder, name)`, `askAgain(book)`, `suggest(book, photos, want)`, `addFromPhotos(book, folder, some)`. They no longer call `readLibrary`: `book.folders()` lists the entries that have links.
- `FromPhotos`: `original(book: LinkBook, folder, name)`, `small(book, folder, name, edge, ready?)`; `idOf` uses `book.links(folder)` and, when present, `book.localIds` before asking the helper, then `book.rememberLocal` with what it learned.
- `test/unit/backends.ts`: `export function both(name: string, fn: (t: TestContext, b: Backend, f: Family) => Promise<void>): void` registers `test(`${name} (folder)`)` now; Task 3 adds the store half.

- [ ] **Step 1: Run the whole suite to record the baseline**

Run: `npm test && npm run test:e2e`
Expected: PASS (note the counts).

- [ ] **Step 2: Add `backend.ts` and `folder.ts`, and route `main.ts` through `let backend: Backend | null`**, set in `load()` from the library as today. Handlers that only make sense for a folder (`choose-folder`, `show-root`, `show-folder`, `in-cloud`, `let-cloud`, `on-other-drive`, `light-plan`, `light-make`) stay as they are for now; Task 8 deals with them in store mode. `save-thumb` keys its cache by `backend.mediaFile(...)` and does nothing for 'Photos', as today.

- [ ] **Step 3: Move `connect.ts` and `from-photos.ts` onto `LinkBook`.** The folder `LinkBook` wraps `readLinks`, `putLinks` (turning folder keys into entry paths with `L.entryDir`) and `smallOf`. `folders()` returns every entry folder from one `readdir` of the timeline that has a `Photos library.json`, which keeps today's results.

- [ ] **Step 4: Update the unit tests that call these functions with a `library`** (`light.test.ts`, `photos-helper.test.ts`, and any other caller of `connect.*` or `FromPhotos.original/small`) to pass `new FolderBackend(library).links` instead. Their assertions don't change.

- [ ] **Step 5: Run the whole suite again**

Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e`
Expected: PASS with the same counts as Step 1.

- [ ] **Step 6: Commit**

```bash
git add src/main test/unit
git commit -m "refactor(data): one backend seam for folder data"
```

---

### Task 3: Fill a store from a folder, and read it back

**Files:**
- Create: `src/main/store/paths.ts`, `src/main/store/read.ts`, `src/main/store/import.ts`, `src/main/store/backend.ts` (load only, other methods throw `not yet` until Tasks 4-7)
- Modify: `test/unit/backends.ts`
- Test: `test/unit/store-import.test.ts`

**Interfaces:**
- Consumes: `openDb`, `migrate`, `MIGRATIONS` (Task 1); `Backend`, `Loaded` (Task 2); `L.readLibrary`, `readLinks`, `D.open`, `D.photosIn`, `D.linksIn`, `D.recordsIn` (today's folder readers).
- Produces:
  - `storeDir(userData: string): string`: `PETSITS_STORE` or `path.join(userData, 'store')`, read on each call. It takes `userData` as an argument so nothing under `src/main/store` imports `electron` and tests can load it in plain Node. Also `dbFile(dir)`, `filesDir(dir)` and `smallDir(dir)`.
  - `isReady(dir: string): boolean`: the db file exists and `meta` has `ready = '1'`. Opens with `{ readOnly: true }` and never creates anything.
  - `openStore(dir: string, list = MIGRATIONS): Db`: opens and migrates. When the database is at a version above 0 and below `list.length`, it first makes a safety copy with `VACUUM INTO '<dir>/before-v<from>-<YYYY-MM-DD HH.MM.SS>.db'`, as the spec's Migrations section requires.
  - `importFolder(root: string, dir: string, opts?: { ready?: boolean }): Promise<{ sits: number; photos: number; files: number }>`: refuses a `dir` that already has a database. Writes every row in one transaction, then copies files. It sets `meta.ready` only when `opts.ready` is true; plan 2's move sets it after its checks.
  - `readStore(db: Db): Loaded`
  - `class StoreBackend implements Backend { constructor(dir: string); kind = 'store' }`
  - `both()` now also registers `${name} (store)`, which imports the same family into a fresh temp store with `{ ready: true }` and passes a `StoreBackend`.

Import rules, from the folder as `readLibrary` sees it:
- Every entry becomes a `sits` row. `key` is `entry.folder` when there is one, else `folderName(entry)` from `src/shared/names.ts`, with ` (2)`, ` (3)`... on a clash.
- `extra` holds the row's other list columns (everything not mapped to a column, including `Order`, `Sit number`, `Notes`, `Has text`), as `{ heading: value }`.
- The story is `entry.story`, the decoded text, with `\r\n` and lone `\r` turned into `\n`.
- Photos:
  - A `MediaItem` with `from` 'All images' gets `own` (the file cloned to `files/<id><ext>`).
  - A linked photo (in `Photos library.json`, not `out`, with no file) gets `cloud`, `width`/`height` from `size`, and `lat`/`lng` from `at`.
  - A shared photo (`selected`) gets `shared = 1`. Its file in `Selected images` goes to `own` if it has no link, else to `copy`.
  - `Small pictures/<name>.jpg`, if there, is cloned to `small/<id>.jpg`.
  - Links marked `out` become rows with `is_out = 1`, so a later match never brings them back. `none` maps to `is_none`.
- Details: caption, tags (in order), pets and cards from `Photo details.json` via `D.match`, so renamed files still match. The entry's `pets` links go to `sit_pets`. `Pets.json` records go to `pets`, with `not_same_as` as JSON.

Read rules, so `readStore` returns what `readLibrary` returns for the same family:
- `row` is `{ i: sits.id, raw: String(sits.version) }`; `storyHash` is `L.hash(Buffer.from(body))`, or null when there is no story row.
- `from`:
  - `'Selected images'` when `shared` and the photo has `copy`
  - `'All images'` when it has `own`
  - else `'Photos'`
  
  `selected` is `shared`. Rows with `is_out` are left out. Media are sorted by name in JS (`.sort()`, as `readMedia` does), then passed through `L.joinLive`. `day` and `time` come from the name as in `readMedia`.
- `who` comes from `identify(pets_raw, sitPetLinks, key)` then `follow`, and `pets` from `petsText`, exactly as `readLibrary` does. Factor those two helpers out of `library.ts` so both call the same code.
- Entries are sorted by `start_day`, then `end_day`.

- [ ] **Step 1: Write the tests** in `test/unit/store-import.test.ts`:
  - `a store read back equals the folder it came from`:
    - Build it with `makeFamily` plus the fixtures used by `makePictures` in `test/e2e/app.ts`: a HEIC, an mp4, a Live Photo pair, a shared photo, captions, tags, pets with a card, and a linked photo with a small picture.
    - Run `importFolder`, then compare `readStore(openStore(dir))` with `readLibrary(root)`. Deep-equal on every field except `row`, `storyHash` and `folder` for folderless rows.
  - `stories come back exactly, whatever they hold`: a story with NFD "é", an emoji, U+2060, `[[Just for us: x]]` and CRLF gives the same text with `\n` (Review Focus 2).
  - `shared and app-only files are byte-for-byte copies`: SHA-256 of each `files/*` equals its source.
  - `importing into a folder that already has a store is refused`, and the existing store is unchanged.
  - `isReady is false until import says ready`, and `isReady` on an empty directory creates nothing.
  - `a store at an older version is copied before it is upgraded`: open with `MIGRATIONS`, then with `[...MIGRATIONS, extra]`; a `before-v1-*.db` exists, opens, and is at version 1; a store already at the latest version makes no copy.
  - `columns the app doesn't use are kept`: an odd column `Notes` and the hand-typed cell from `family.ts` appear in `extra`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-import.test.ts`
Expected: FAIL, missing modules.

- [ ] **Step 3: Implement `paths.ts`, `import.ts`, `read.ts` and `StoreBackend.load`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-import.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store src/main/library.ts test/unit
git commit -m "feat(store): fill a store from a folder and read it"
```

---

### Task 4: Saving entries, statuses and deletions in the store

**Files:**
- Create: `src/main/store/entries.ts`
- Modify: `src/main/store/backend.ts`
- Test: `test/unit/store-entries.test.ts` (using `both()` from `test/unit/backends.ts`)

**Interfaces:**
- Consumes: `inTransaction`, `readStore`, `StoreBackend` (Tasks 1, 3); `oneAtATime` from `src/main/safely.ts`.
- Produces: `StoreBackend.saveEntry`, `setStatus`, `removeEntry`, each wrapped in the shared `oneAtATime` queue.

Rules:
- `saveEntry`:
  - `was` is matched by `folder` (the key). A row whose `version` isn't `was.row.raw` gives `conflict.details` with the row's current values, the same `Required<Fields>` as the folder backend.
  - A story whose current hash isn't `was.storyHash` gives `conflict.story`.
  - Otherwise it updates the changed fields, bumps `version`, writes the story, and returns `{ folder: key }`.
  - A new entry (`was: null`) gets `key = folderName(fields)` with ` (n)` on a clash, and returns it.
  - `needsFolder` changes nothing in the store: every entry can hold photos.
  - The checks in `src/shared/names.ts` `check()` apply as they do now.
- `setStatus` refuses an unknown status, bumps `version` and returns the new `RowKey`.
- `removeEntry`:
  - Moves the entry's `files/` and `small/` files to the Trash with `trash` first. If the Trash refuses, nothing is deleted.
  - Then deletes the `sits` row, which cascades.
  - It is still called after `UNDO_SECONDS` by `finishDelete` in `main.ts`, unchanged.

- [ ] **Step 1: Write the tests** with `both()`, asserting only through `b.load()`:
  - `saving with no edits changes nothing`
  - `a new story is saved and comes back exactly` (Review Focus 2)
  - `changing one value changes only that entry`
  - `new dates or places keep the entry's photos, captions, shares and status`: after a store save, `load()` still has every photo, caption and `selected`; `SaveResult.folder` equals the old key in the store and the new folder name in the folder backend; and `changePhotos(r.folder, ...)` straight after succeeds in both (Review Focus 3)
  - `a story edited since the form opened stops the save and offers both versions`, using a stale `storyHash`
  - `a row changed since the form opened stops the save`, using a stale `row`
  - `a new entry appears in date order with its story`
  - `forty saves and a status change in quick succession all land, in order` (Review Focus 4)
  - `a status comes back, and one that makes no sense is refused`
  - `deleting an entry removes it, and moves its files to the Trash`
  - `if the Trash refuses, nothing is deleted`

- [ ] **Step 2: Run them to see the store half fail**

Run: `node --test test/unit/store-entries.test.ts`
Expected: the `(folder)` tests PASS; the `(store)` tests FAIL with "not yet".

- [ ] **Step 3: Implement `entries.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-entries.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store test/unit/store-entries.test.ts
git commit -m "feat(store): save entries, statuses and deletions"
```

---

### Task 5: Photos and their files in the store

**Files:**
- Create: `src/main/store/photos.ts`
- Modify: `src/main/store/backend.ts`
- Test: `test/unit/store-photos.test.ts` (with `both()`)

**Interfaces:**
- Consumes: Tasks 1-4; `facts.takenAt`, `facts.headAndTail`, `N.fileName`, `L.mediaKind`, and `compareFiles`'s hashing and `photoSizes`'s pixel reading (factor them so both backends call the same code with a list of absolute paths).
- Produces:
  - `StoreBackend.addPhotos`
  - `trashPhotos`
  - `setSelected`
  - `photoSizes`
  - `compareFiles`
  - `mediaFile`: returns `copy` for 'Selected images' and `own` for 'All images', both resolved to absolute paths; `null` for 'Photos'. Throws for a name the entry doesn't have.

Rules:
- `addPhotos`:
  - Inserts a row and clones the file to `files/<id><ext>` as `own`. In this plan every added file is "in this app only"; plan 4 adds the lookup and the question.
  - It is named as `addAll` names files today: the EXIF time in front, then ` (n)` on a clash within the sit (Review Focus 5).
  - It refuses what `L.mediaKind` doesn't know.
- `setSelected`:
  - On:
    - an `own` photo just sets `shared`.
    - a linked one calls `fetch()` (outside the queue, as `save.setSelected` does now) and clones the result to `files/<id>-shared<ext>` as `copy`.
  - Off:
    - clears `shared`.
    - deletes `copy`, if any.
- `trashPhotos`:
  - An `own` file goes to the Trash and its row is deleted.
  - A linked photo gets `is_out = 1`, and its `copy` goes to the Trash.
  - `keeper` takes over `shared` and joins the details, using `join` from `src/shared/details.ts`.
  - `keepShared` leaves shared ones with `SHARED_NOW`.
  - An orphaned Live clip goes too, as now.

- [ ] **Step 1: Write the tests** with `both()`:
  - `added photos are copied, dated and never replace one another`: two files called `a.jpg` added to one sit come back as two photos, and the same name in another sit stays separate (Review Focus 5)
  - `sharing an app-only photo and unsharing it leaves the file`
  - `sharing a linked photo keeps a byte-for-byte copy; unsharing removes it`: in the store, using a fake `fetch`
  - `removing a duplicate hands its selection and details to the keeper`
  - `keepShared leaves a photo that is shared`
  - `a removal made while a share is fetching goes first, and the photo doesn't come back as shared`
  - `photo sizes and file comparisons agree between backends`
  - `mediaFile serves what load() says is there`: for every `MediaItem`, `mediaFile(folder, from, name)` exists on disk unless `from` is 'Photos'

- [ ] **Step 2: Run them to see the store half fail**

Run: `node --test test/unit/store-photos.test.ts`
Expected: store tests FAIL.

- [ ] **Step 3: Implement `photos.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-photos.test.ts`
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
- Modify: `src/main/store/backend.ts`, `src/main/change-details.ts` (only to export pure helpers if both need them)
- Test: `test/unit/store-details.test.ts` (with `both()`)

**Interfaces:**
- Consumes: Tasks 1-5; `change`, `join`, `cleanTag`, `tagKey` from `src/shared/details.ts`; `identify`, `follow`, `isNew`, `newId` from `src/shared/who.ts`.
- Produces: `StoreBackend.changePhotos`, `changeTag`, `samePets`, `splitPet`, with the folder backend's results (`DetailsResult` with `photos`, `ids` and `pets`).

Rules:
- The same as `change-details.ts`, on rows instead of files, in one transaction per call, through `oneAtATime`.
  - A new pet id (`new:...`) becomes a `pet-<8 hex>` record plus a `sit_pets` link on the entry that has it. Every entry in the store has a key, so the "save it once, so that it has a folder" error can't happen there.
  - A `captionWas` that doesn't match gives `{ conflict: { name, caption } }`.
  - Choosing a card lets go of the one before, wherever it was.
  - Tags are renamed, joined or removed everywhere by `tagKey`.

- [ ] **Step 1: Port the behaviour tests from `test/unit/details.test.ts` into `both()` form**, asserting through `load()` and the returned `DetailsResult`, not file contents. Port these, with the same names:
  - `captions and tags are written once saved`
  - `a caption changed somewhere else is shown rather than written over` (with a stale `captionWas`)
  - `when one of two copies goes, the one that stays has both their details`
  - `a tag is renamed, joined or removed everywhere at once`
  - `every pet starts apart; the app suggests, and only a person joins them`
  - `splitting the sit the record came from keeps the others together`
  - `a pet keeps its photos when its name is put right in the list`
  - `choosing a card photo lets go of the one before, wherever it was`
  - `forty captions in quick succession all land` (Review Focus 4)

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
- Modify: `src/main/store/backend.ts`
- Test: `test/unit/store-links.test.ts`

**Interfaces:**
- Consumes: `LinkBook` (Task 2); `connect.*` and `FromPhotos` as changed in Task 2; `test/fake-photos.mjs`.
- Produces: `StoreBackend.links: LinkBook` over `photos`.
  - `links(folder)` maps each row with a `cloud`, `is_none` or `is_out`, or with neither `own` nor `copy`, to `Linked { cloud, size, at, out, none }`.
  - `put` updates `cloud`, `is_none` and `is_out`, and inserts rows for new names (`addFromPhotos`).
  - `smallFile` returns `small` resolved, or null.
  - `localIds` and `rememberLocal` read and write `photos.local`.

- [ ] **Step 1: Write the tests** with the fake Photos library (`invented()`-style setup as in `test/e2e/photos-library.test.ts`, run in-process with `new Photos([process.execPath, FAKE, dir])`):
  - `matching finds linked photos in the store as it does in a folder`: the same `MatchResult` from `matchAll` over both backends' `links`
  - `decide, undecide and ask again change only what they say`
  - `photos added from suggestions become links with no file`
  - `a small picture in the store is used without asking Photos`: `asked.txt` has no `small` request
  - `this Mac's ids are remembered in the store, so a second launch doesn't ask for them again`: a new `FromPhotos` with the same store sends no `here` request for known clouds

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-links.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `links.ts`**

- [ ] **Step 4: Run them**

Run: `node --test test/unit/store-links.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/store test/unit/store-links.test.ts
git commit -m "feat(store): photos library links in the store"
```

---

### Task 8: The app uses the store when one is ready

**Files:**
- Modify:
  - `src/main/main.ts`: `load()`, and the folder-only handlers
  - `src/main/online.ts`: `find`
  - `src/shared/types.ts`: `LoadResult`
  - `src/ui/owner/owner.ts`: :152, the Show folder button
  - `src/ui/owner/advanced.ts`
  - `src/ui/owner/welcome.ts`
- Test: `test/unit/store-startup.test.ts`, `test/e2e/store.test.ts`

**Interfaces:**
- Consumes: `isReady`, `openStore`, `StoreBackend`, `NewerDatabaseError` (Tasks 1, 3).
- Produces:
  - `chooseBackend(): Backend | { problem: 'newer' | 'damaged' | 'locked'; message: string } | null` in `src/main/data/choose.ts`:
    - the store when `isReady(storeDir())`
    - else the folder from `settings.getRoot()`, as today
    - else null
  - `LoadResult` (ok) gains `where: 'folder' | 'store'`, and its not-ok `reason` gains `'store'` with a `message`.

Rules:
- A ready store that fails to open or migrate gives `{ ok: false, reason: 'store' }`, and never the folder (Review Focus 1).
  - A newer database's page says the app needs updating, with the "Check for updates" action that Settings has.
  - A damaged or locked one says the store couldn't be opened and offers Try again.
- In store mode:
  - `show-folder`, `choose-folder`, `light-plan`, `light-make`, `in-cloud`, `let-cloud` and `on-other-drive` are refused or answer false.
  - The page hides Show folder on an entry, and Advanced hides "Show the PetSits folder" and "Make a light folder".
  - Wording for "Moving to a new Mac" in store mode is plan 2's job; until then, Advanced shows no moving note in store mode.
  - `photosState()` reports `light: true`, so Connect to Photos behaves as it does for a light folder, and counts come from `backend.links`.
  - `main.ts` calls `storeDir(app.getPath('userData'))`.

- [ ] **Step 1: Write the unit tests** in `test/unit/store-startup.test.ts`:
  - `a ready store is chosen over a folder`
  - `a store that isn't marked ready is ignored`
  - `a newer store is a problem, never the folder`
  - `a damaged store file is a problem, never the folder`: write junk to `pets.db`

- [ ] **Step 2: Extend `test/e2e/app.ts`** with a `store?: boolean` option on `start()`. When set, it:
  - runs `importFolder(family.root, path.join(userData, 'store'), { ready: true })` before launch
  - sets `PETSITS_STORE` to that path
  - leaves `PETSITS_DIR` set, so a test can show the folder is not what's read

- [ ] **Step 3: Write `test/e2e/store.test.ts`**, each test in store mode:
  - `the timeline and a story show from the store`
  - `a story saved in the store is there after a restart, and the folder is unchanged`: the folder's bytes are compared before and after
  - `a status, a caption, a tag and a pet survive a restart`
  - `sharing and unsharing a photo works, and the offline copy has the shared photo`: using `offlineCopy(r)` from `app.ts`
  - `deleting an entry and pressing Undo brings it back`
  - `a newer store shows the update page`: set `user_version` to `LATEST + 1` before launch
  - `Show folder isn't offered`
  - `the book is made from the store`: using `PETSITS_BOOK_TO` as `book.test.ts` does

- [ ] **Step 4: Run them to see them fail**

Run: `node --test test/unit/store-startup.test.ts && npm run test:e2e:files -- test/e2e/store.test.ts`
Expected: FAIL.

- [ ] **Step 5: Implement `choose.ts` and the changes listed under Files**

- [ ] **Step 6: Run everything**

Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e`
Expected: PASS, including every folder-mode test.

- [ ] **Step 7: Commit**

```bash
git add src test
git commit -m "feat(store): open the store when one is ready"
```

---

### Task 9: Publishing from the store, and the packaged app

**Files:**
- Modify: `src/main/main.ts` (`online` tools `find` and `share-video` through `backend.mediaFile`, if Task 2 didn't already)
- Test: `test/e2e/store.test.ts`, `test/site/publish.test.ts` (unchanged), CI's `package` job

**Interfaces:**
- Consumes: `Backend.mediaFile` (Task 2), `connected(t)` and `siteFaults` from `test/e2e/app.ts`.

- [ ] **Step 1: Add the e2e tests** to `test/e2e/store.test.ts`:
  - `publishing from the store sends the same names as from the folder`:
    - Launch one family as a folder and publish to the stand-in site, collecting the photo names it received.
    - Launch the same family in store mode, publish again, and expect identical names, with the second publish sending no photos.
    - This proves `published.json` and content-hash names carry over.
  - `a shared video publishes from the store`

- [ ] **Step 2: Run them**

Run: `npm run test:e2e:files -- test/e2e/store.test.ts`
Expected: PASS (fix `find` / `share-video` routing if not).

- [ ] **Step 3: Check the packaged app loads `node:sqlite`.**
  1. Run `npm run package` for darwin-arm64.
  2. Run `codesign --verify --deep --strict` on the app.
  3. Launch it hidden with `PETSITS_STORE` pointing at a store made by `importFolder`, using `PETSITS_APP` with `test/e2e/store.test.ts`'s first test.

Run: `PETSITS_APP=<packaged app path> npm run test:e2e:files -- test/e2e/store.test.ts`
Expected: PASS, and `dist/main.mjs` has no `external` warnings from esbuild.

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
- Consumes:
  - `openStore` and `inTransaction` (Tasks 1 and 3)
  - `Photos` from `src/main/photos.ts`
  - `localName` from `src/main/connect.ts`
- Produces: `seed(dir: string, photos: Photos, opts: { sits: number; perSit: number; shared: number; from: string; until: string }): Promise<{ sits: number; photos: number }>`, and a CLI: `node scripts/seed.ts [--store <dir>] [--sits 4] [--per-sit 25] [--shared 3] [--from YYYY-MM-DD] [--until YYYY-MM-DD]`.

Rules:
- The CLI refuses an existing store unless `--replace` is given. With `--replace` it moves the old one to the Trash first, never deletes it outright.
- It asks the helper for photos taken in the date range (`photos.list`) and spreads them over invented sits. Places and stories are invented placeholders and need not make sense. Photos are linked by `cloud`, and the first `shared` of each sit are shared by fetching originals into `copy`.
- It marks the store ready. Its default target is the dev userData store, `~/Library/Application Support/Electron/store`, which is the path `npm start` uses; it prints the path it used.
- It never writes to the Photos library and never reads anything under `~/Documents/PetSits` or `~/PetSits-try`.

- [ ] **Step 1: Write the test** with the fake Photos library:
  - `seed makes linked sits from what Photos has`: 3 sits, 5 each, 1 shared; `load()` shows 15 photos, 3 of them shared with a `copy` on disk
  - `seed refuses an existing store`

- [ ] **Step 2: Run it to see it fail**

Run: `node --test test/unit/seed.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `scripts/seed.ts`.** In the README, add how to run it (outside the sandbox, at the Mac, because macOS asks for Photos permission the first time) and how to go back to folder mode by removing or renaming the dev store.

- [ ] **Step 4: Run the test**

Run: `node --test test/unit/seed.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/seed.ts test/unit/seed.test.ts README.md
git commit -m "feat(dev): seed sits from your own photos library"
```
