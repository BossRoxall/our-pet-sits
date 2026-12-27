# Link Checks (plan 3 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Once Photos can be reached, the app checks every Photos link in the background, matches a link that misses again from the photo's details, and marks a photo "Not found in Photos" only after it has missed on two launches at least a day apart. The mark explains itself, and the viewer offers to take the photo out of the entry.

**Architecture:**
- The store records misses in a new table, `link_misses`, and works out the marks from it when the window loads. The move's own reading of the store stays as it is.
- A check engine in `src/main/check-links.ts` asks Photos about every cloud id in batches. It counts a miss only when Photos says plainly that it has no such item, and proposes relinks for misses it can match again, one sit at a time.
- The store then applies the relinks and the misses in one transaction, and a relink only goes through where the photo still has the cloud id that missed. A check that is stopped or fails records nothing at all.
- `main.ts` runs one check per launch, once a store is open and Photos allows looking. When the marks change, it tells the window to reload.
- The window gets a mark on the tile, a note in the viewer as soon as the photo opens, and a button there that takes the photo out with the existing removal.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`, the fake Photos helper `test/fake-photos.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`, the section "A photo that isn't in Photos any more". Plans 1 and 2 are merged (`8a776fa`); see `docs/superpowers/plans/2026-12-25-store-1-the-store.md` and `docs/superpowers/plans/2026-12-26-store-2-the-move.md`. `docs/photos-library.md` describes the helper, the matching rules and the light folder.

Builder's calls, which Ross can overrule:
- Photos that were never matched (a link with no cloud id and no file here) get the same kind of mark, with words of their own, as the spec's "the same kind of note that only a small copy exists".
- Some checks don't count misses: when nothing at all was found, when Photos gave a clear answer for fewer than half the links, or when more than 10 links miss and they are more than 1 in 10 of the clear answers. That covers a library that isn't the one the links came from, a drive that isn't connected, or iCloud still filling a new Mac.
  - Such a check doesn't look for anything again, so a wrong library can never relink her photos to its copies.
  - Links it found still lose their misses.
  - If many cloud ids change in her own library at once, those photos wait for Connect to Photos.
- The check runs only with full access (`may` is `'yes'`), asked before it starts and again before it records. With access to some photos only, everything else would look missing.
- A photo is looked for again on each launch until it is marked, and not after. Marked photos stay for Connect to Photos, which now counts them as not found, so it offers to look. That way a photo deleted from Photos doesn't make every launch look through Photos again.
- The check looks again one sit at a time, each look awaited before the next, over a span of 15 hours either side of that sit's dated photos.
  - A name with no time in it can never be a sure match (`sameMoment(null, …)` is false, `photo-match.ts:64`), so such names are left out of the look.
  - A missed photo with no time in its name is marked without being looked for again. Connect to Photos can still find it.
- The viewer's button says "Take it out of this entry", using the app's word for a sit, as the existing removal does. It shows everywhere the owner opens the viewer except a slideshow.

Deferred:
- Uploads, fingerprints and Add to Photos are plan 4. Backups and Restore are plan 5.
- A check never asks about near ones. They come up the next time Connect to Photos is run, which already looks for links that stopped working.
- A long sit's `list` still runs on the helper's one queue, so opening a photo that needs `here` can wait behind it. One sit at a time keeps that short. Giving interactive lookups their own queue would be a helper change of its own, and is left until it is seen to matter.
- Before release, Ross runs one `here` with a made-up cloud id against his own library, by hand, to see `missing` come back. The tests can only use the fake helper.

## Global Constraints

- Everything in plan 1's and plan 2's Global Constraints still holds:
  - `node:sqlite` only at run time, and the pragmas.
  - Synchronous transaction bodies.
  - Every store write goes through the one `oneAtATime` queue (`src/main/safely.ts`), with no queued call nesting another.
  - Nothing under `src/main/store` or `src/main/data` imports `electron`, and nor does `src/main/check-links.ts`.
  - A shipped migration is never edited. Each one's checksum is pinned in `test/unit/store-schema.test.ts`.
- `readStore` (`src/main/store/read.ts`) does not change. The move compares its output with the folder's reading (`move.ts:421`), so marks are added only in `StoreBackend.load()`.
- `src/ui/core` changes only through the owner:
  - two new `Owner` hooks, `photoMark` and `notFoundNote`
  - one call on the story page's tile
  - one call when the viewer draws a photo
  - an optional `removed` in the viewer's `Options`, passed by the story, timeline, pets and globe pages' viewer calls
  - one icon

  The friends' site and the offline copy have no owner, so they show no marks. `shareData` picks fields one by one (`share-data.ts:40-51`), so a mark never reaches anything published.
- The helper changes in one place only: `here` also answers `missing`, the cloud ids Photos says it has no item for. That is an error whose domain is `PHPhotosErrorDomain` and whose code is `PHPhotosError.identifierNotFound`. The existing `several` check gains the same domain test. It still has no code that adds, changes or deletes anything, and `test/unit/photos-helper.test.ts` still passes.
- The words, exactly:
  - The mark's name: `Not found in Photos`.
  - Its explanation for a photo that missed (`MISSED_WORDS`): `Not found in Photos. It may have been deleted there, or iCloud may not have brought it to this Mac yet. The app keeps its small picture.`
  - For one never found (`NEVER_WORDS`): `Only a small picture of this is here. It hasn’t been found in Photos.`
  - The viewer's button: `Take it out of this entry`.
  - The question's line when every photo asked about is marked: `It wasn’t found in Photos, so only its small picture is here. Nothing changes in Photos.`
  - The log lines, which name no photos or places:
    - `links: <checked> checked, <missed> missed, <relinked> found again`, with `, no misses counted` added when the check recorded none
    - `links: not checked, Photos not allowed`
    - `links: not checked, <message>`
- Tests never touch the real Photos library. e2e runs hidden (`PETSITS_HIDDEN`), and nothing sets `PETSITS_FOCUS_TESTS`.

## Review Focus

1. **The library can't be seen whole:** another library, a disconnected drive, limited access, permission taken away part way, a new Mac still syncing, or a lookup that fails for one id. Nothing is marked. Tests in Task 2.
2. **The move after this plan:** a store with misses or never-matched photos must still pass `checkMove`, because `readStore` has no marks. Tests in Task 1, including the existing move and import tests, which now compare without marks.
3. **A choice made during a check:** someone connects a photo in Connect to Photos while a check is looking. Their choice and its small picture stand. Test in Task 1.
4. **A check cut short:** a quit, a new backend, or Photos failing part way leaves nothing recorded and no relink made. Tests in Tasks 1 and 2.
5. **Viewing while a check runs:** with about 27,000 links, a check must not make opening a photo wait for long. That is why lookups go one sit at a time, nothing marked is looked for again, and undated sits are left out. Test in Task 2 (`only the sits that need it are listed`).

---

### Task 1: Misses in the store, and marks on load

**Files:**
- Create: `src/main/store/migrations/0003-misses.ts`, `src/main/store/misses.ts`, `test/unit/store-misses.test.ts`
- Modify:
  - `src/main/store/migrations/index.ts`
  - `src/main/store/links.ts`: move `putNow`'s row update into a function that both `putNow` and `recordCheck` call
  - `src/main/store/backend.ts:72-73` (`load`)
  - `src/main/data/backend.ts:29-55` (`LinkBook`)
  - `src/shared/types.ts:33-45` (`MediaItem`)
- Test:
  - `test/unit/store-schema.test.ts`: `LATEST` is 3; the table-list test uses `MIGRATIONS.slice(0, 2)` for plan 2's tables; pin 0003's checksum.
  - `test/unit/store-move.test.ts:177` and `test/unit/store-import.test.ts:96-103`: compare the folder's reading with `readStore(db)`, or with `load()` once `notFound` is taken out. Then assert which items `load()` marks.
  - Tests that assert `user_version` 2 now expect `LATEST`.

**Interfaces:**
- Produces:
  - Migration 3, `0003-misses`:
    ```sql
    CREATE TABLE link_misses(
      photo_id INTEGER PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
      cloud TEXT NOT NULL,                              -- the cloud id that missed; a photo linked to another since has none
      since INTEGER NOT NULL, since_launch TEXT NOT NULL, -- ms, and the launch, of the first check that missed it
      last INTEGER NOT NULL, last_launch TEXT NOT NULL    -- the same for the latest
    );
    ```
  - `MediaItem.notFound?: 'missed' | 'never'`, set only by the store's `load()` and only on an item whose `from` is `'Photos'`.
    - `'missed'`: its row has a `link_misses` row with the same cloud, `last - since >= MARK_AFTER` and `last_launch <> since_launch`.
    - `'never'`: its row is linked and has no cloud.
  - In `src/main/store/misses.ts`: `MARK_AFTER = 86_400_000`, and `markNotFound(db: Db, loaded: Loaded): Loaded`, which sets `notFound` on the loaded entries' items by sit key and name.
  - `interface Relink { folder: string; name: string; from: string; to: string }` in `src/main/data/backend.ts`.
  - `LinkBook.markedPhotos?(): Promise<Set<string>>`: the photos marked `'missed'`, as `` `${folder}\n${name}` ``.
  - `LinkBook.recordCheck?(c: { found: string[]; missed: string[]; relinks: Relink[]; launch: string; record: boolean }, now: number, signal?: AbortSignal): Promise<boolean>`.
    - Queued, and one transaction. It answers whether the set of photos marked `'missed'` is different after it from before it.
    - Once its turn in the queue comes, it checks `signal` right before the transaction. If the signal is aborted, it throws and writes nothing.
    - Each relink is applied, with `putNow`'s rules for `local` and small pictures, only where all of these hold:
      - that photo's row is still linked and not out
      - it is not `is_none`
      - it still has cloud `from`
      - no other row in that sit has cloud `to`
  - `connect.linkCounts` counts a photo in `markedPhotos` as not found, so Connect to Photos offers to look for it.
    - A row whose cloud is in `found`, or isn't its photo's cloud any more, goes.
    - With `record`, each photo that is linked, not out and still has a `missed` cloud gets a row (`since = last = now`, `since_launch = last_launch = launch`). One that has a row gets `last = now, last_launch = launch` instead.
    - Small pictures let go by a relink go to the Trash after the commit, as in `putNow`.
  - `putNow` deletes a photo's `link_misses` row in the same transaction when its cloud changes.

- [ ] **Step 1: Write the failing tests** in `test/unit/store-misses.test.ts`, on `inStore(t, rich)`, with `T = Date.parse('2031-01-01T09:00:00Z')`. `check(c, now)` calls `recordCheck` with defaults `found: [], missed: [], relinks: [], record: true`.
  - `a photo missed once is not marked`: `check({ missed: ['cloud-1'], launch: 'a' }, T)` answers `false`. The item for cloud-1 in `backend.load()` has no `notFound`.
  - `a photo missed on two launches a day apart is marked`: launch `'b'` at `T + MARK_AFTER` answers `true`, and the item has `notFound: 'missed'`.
  - `two checks in one launch never mark it`: launch `'a'` at `T` and again at `T + 2 * MARK_AFTER` leave no mark.
  - `two launches less than a day apart don’t mark it`: `'a'` at `T` and `'b'` at `T + MARK_AFTER - 1` leave no mark.
  - `finding it again clears the mark`: after it is marked, `check({ found: ['cloud-1'], launch: 'c' }, T + 2 * MARK_AFTER)` answers `true`. There is no mark, and `link_misses` is empty.
  - `a check that doesn’t record keeps misses as they are but still clears found ones`: with `record: false`, a missed cloud gains no row, and a found one loses its row.
  - `a relink goes through only if the photo still has the cloud id that missed`:
    - `links.put` connects cloud-1's photo to `cloud-B`, and its small picture for `cloud-B` is kept.
    - A check with `relinks: [{ folder: F1, name, from: 'cloud-1', to: 'cloud-C' }]` leaves it on `cloud-B`, with its small picture.
  - `a relink isn’t made after someone said none of these, or onto a cloud id the sit has now`: `decide(book, F1, name, null)` runs before the check's `recordCheck`, and the relink is not made. Separately, a relink whose `to` another F1 photo has by then is not made either.
  - `a check stopped while waiting its turn writes nothing`: a queued write holds the queue, `recordCheck` is called, and its signal is aborted before the queue is let go. It throws, and `link_misses` and the links are unchanged.
  - `Connect to Photos counts a marked photo as not found`: `linkCounts` gives `found` one fewer once a photo is marked.
  - `a relinked photo loses its misses and its mark, and that counts as a change`: a marked photo relinked by `recordCheck` loses its row, and the call answers `true`.
  - `photos sharing a cloud id are counted one by one`:
    - Two sits share `cloud-1`, and a relink moves only F1's photo.
    - F2's photo still gets its row from `missed: ['cloud-1']`.
  - `a photo relinked by Connect to Photos loses its misses`: after it is marked, `links.put` gives it `{ cloud: 'cloud-x' }`. There is no mark and no row.
  - `a photo never found in Photos says so`: `links.add(F1, [['2030-02-03 10.00.00 IMG_0200.JPG', {}]])`, and that item has `notFound: 'never'`.
  - `a shared or taken-out photo is never marked`:
    - A photo with a cloud id is linked and then shared with `setSelected` (`rich` has none of these to begin with).
    - Missed on two launches a day apart, it loads with `from: 'Selected images'` and no `notFound`.
    - One taken out with `trashPhotos` isn't listed, and gets no row.
  - `the move’s reading has no marks`: with a photo marked and one never found, `readStore(db)` has no `notFound` on any item, while `backend.load()` has both.
  - `0003 keeps every row`: `upgradeCheck(MIGRATIONS.slice(0, 2), MIGRATIONS, fill, expect)`. Every `photos` row is unchanged, and `link_misses` exists and is empty.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-misses.test.ts`
Expected: FAIL, with `recordCheck` not a function and migration 3 missing.

- [ ] **Step 3: Implement**:
  - the migration and `misses.ts`
  - `StoreLinks.markedPhotos` and `StoreLinks.recordCheck`
  - the shared row update, and the delete in `putNow`
  - `load()` as `markNotFound(this.db, readStore(this.db))`

- [ ] **Step 4: Run the unit tests**

Run: `npm test`
Expected: PASS, including every `store-move` and `store-import` test as changed above, and the pinned checksums with 0003 added.

- [ ] **Step 5: Commit**

```bash
git add src/main/store src/main/data/backend.ts src/shared/types.ts test/unit
git commit -m "feat(store): link misses and not found marks"
```

---

### Task 2: The check

**Files:**
- Create: `src/main/check-links.ts`, `test/unit/check-links.test.ts`
- Modify:
  - `photos/helper.swift:117-129` (`here` also answers `missing`)
  - `src/main/photos.ts:135-145` (`here` answers `missing` too)
  - `test/fake-photos.mjs:41-49`: a cloud id with no item is `missing`, unless it is in the library's `unsure` list, which is neither found nor missing
  - `src/main/connect.ts`: `matchAll`'s look-up is shared with `lookAgain`; `linkCounts` uses `markedPhotos`
- Test: `test/unit/light.test.ts`, `test/unit/store-links.test.ts` and `test/unit/photos-helper.test.ts` keep passing unchanged

**Interfaces:**
- Consumes: `LinkBook.recordCheck`, `LinkBook.markedPhotos` and `Relink` (Task 1); `Photos.may()` and `Photos.list` from `src/main/photos.ts`.
- Produces:
  - `Photos.here(clouds)` answers `{ ids, several, missing }`. `matchAll` goes on using `ids` only.
  - `lookAgain(book: LinkBook, photos: Pick<Photos, 'list'>, c: { found: Set<string>; eligible: Set<string> }, o?: { signal?: AbortSignal }): Promise<Relink[]>`, in `connect.ts`. It writes nothing.
    - `eligible` holds the photos that may be relinked, as `` `${folder}\n${name}` ``: those whose cloud missed and that aren't marked.
    - It works only on sits with an eligible photo whose name has a time (`clock(name) !== null`).
    - For each such sit, `wanted` is every link that isn't out, isn't `none`, has a time in its name, and has no cloud or a cloud not in `found`. Marked photos, and photos Photos gave no clear answer for, compete too.
    - One sit at a time, each awaited, checking the signal between them, each sit gets its own `list` call. It runs from 15 hours before the sit's earliest wanted time to 15 hours after its latest. `match` then runs with the same rules and the same `used` exclusion as `matchAll`.
    - It answers a relink only for a sure match of an eligible photo.
  - In `src/main/check-links.ts`:
    ```ts
    export const BATCH = 500;
    export interface Checked { checked: number; missed: number; relinked: number; recorded: boolean; changed: boolean }
    export type Skipped = { skipped: 'not a store' | 'not allowed' | 'stopped' } | { skipped: 'failed'; why: string };
    export async function checkLinks(
      book: LinkBook,
      photos: Pick<Photos, 'may' | 'here' | 'list'>,
      launch: string,
      o?: { now?: number; signal?: AbortSignal; batch?: number },
    ): Promise<Checked | Skipped>;
    ```
    Steps, in order. A throw anywhere answers `failed`, and anything stopped answers `stopped`. Neither writes anything.
    1. `'not a store'` when the book has no `recordCheck`. Photos is asked nothing.
    2. `'not allowed'` unless `may()` is `'yes'`.
    3. Every distinct cloud id of every link that has one and isn't out goes to `here`, `batch` at a time, checking the signal between batches. `ids` and `several` are found, `missing` is missed, and anything else is left as it is.
    4. `record` is false in any of these cases, with clear meaning found plus missed:
       - nothing was found
       - the clear answers are fewer than half of those checked
       - more than 10 missed, and the misses are more than a tenth of the clear answers
    5. Only when `record` is true, `lookAgain` runs with the found cloud ids, and with the photos that missed and aren't in `markedPhotos()` as eligible. Otherwise there are no relinks.
    6. `'not allowed'` again unless `may()` is still `'yes'`.
    7. One `recordCheck({ found, missed, relinks, launch, record }, now, signal)`. Its answer is `changed`.

- [ ] **Step 1: Write the failing tests** in `test/unit/check-links.test.ts`. They run against the fake helper in-process, as `store-links.test.ts` does, on `inStore(t, rich)` with 7 more linked photos added to F1, and `T` as in Task 1. A `spy(photos)` wrapper counts calls.
  - `every link is checked once, in batches`: with `batch: 3`, `asked.txt` holds `Math.ceil(n / 3)` `here` lines, and every cloud id appears in exactly one of them.
  - `a link that misses is marked only after a second launch a day later`:
    - The library lacks cloud-1.
    - Launch `'a'` at `T` gives `{ missed: 1, changed: false }`.
    - Launch `'b'` at `T + MARK_AFTER` gives `changed: true`, and the item is `'missed'`.
  - `a link that misses but has a sure match is relinked, not marked`:
    - The library has cloud-1's photo under `cloud-1b`, with the same name, time and size.
    - After one check, `links(F1)` gives `cloud-1b`, `relinked` is 1, and `link_misses` is empty.
  - `a relink isn’t made when another unmatched photo of the sit fits the same item`: a cloudless link in F1 fits the same candidate as missed cloud-1, so no relink is made and cloud-1 gets its row.
  - `only the sits that need it are listed, each over its own days, one after another`:
    - With misses in F1 and F2, `list` is called twice, once per span, and the second call starts only after the first has answered.
    - A photo already marked, or a missed one with no time in its name, causes no `list` call.
    - An undated cloudless photo in F1 doesn't stop F1's dated miss from being looked for and relinked.
  - `one that Photos has twice is found`: two items with cloud-1 make `several`, and nothing is recorded for it.
  - `one Photos can’t answer for is neither found nor missed`: cloud-1 in `unsure` gets no row, and keeps any row it had.
  - `when most links miss, no misses are counted and nothing is looked for`:
    - 12 links are added with cloud ids the library hasn't got, one of them with a sure match under another cloud id.
    - Two launches a day apart both answer `recorded: false` and `relinked: 0`, the spy saw no `list`, and `link_misses` is empty.
    - A photo marked before those checks, and found by them, loses its mark.
  - `with nothing found at all, no misses are counted`: a library with none of the 10 links answers `recorded: false`.
  - `with few clear answers, no misses are counted`: of 20 links, 2 are found, 3 are missing, and 15 are in `unsure`, so the check answers `recorded: false`.
  - `11 misses among many clear answers are counted`: 11 missing among 130 links all clearly answered gives `recorded: true`, and each missing photo gets its row.
  - `with access to some photos only, nothing is asked`: `may: 'some'` answers `{ skipped: 'not allowed' }`, and the spy saw no `here`.
  - `access taken away part way records nothing`: `may` answers `'yes'` and then `'no'`, so the check answers `'not allowed'` and `link_misses` is unchanged.
  - `a check that is stopped records nothing`: the signal is aborted after the first batch. The check answers `{ skipped: 'stopped' }`, `link_misses` is empty, and no link changed.
  - `Photos failing part way records nothing`: a stub whose second `here` throws makes the check answer `failed`, and `link_misses` is empty.
  - `a folder is never checked`: on a `FolderBackend`'s links, it answers `{ skipped: 'not a store' }`, and the spy saw nothing.
  - In `test/unit/photos-helper.test.ts`: `here says which it has no item for` asks for one cloud id the fake has and one it hasn't, and answers both `ids` and `missing`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/check-links.test.ts test/unit/photos-helper.test.ts`
Expected: FAIL, with `check-links.ts` missing and no `missing` from `here`.

- [ ] **Step 3: Implement**:
  - the helper's `missing`: in `here`'s `.failure` case, an error whose `domain == PHPhotosErrorDomain` and whose `code == PHPhotosError.identifierNotFound.rawValue`. It sits beside the existing `multipleIdentifiersFound`, which gains the same domain test.
  - the client and the fake
  - `lookAgain`, by moving `matchAll`'s list-and-match code into one internal function that both call per busy group
  - `checkLinks`

  Check the Swift with `swiftc -typecheck photos/helper.swift`, run at the Mac by Ross if the sandbox can't.

- [ ] **Step 4: Run the link tests**

Run: `node --test test/unit/check-links.test.ts test/unit/light.test.ts test/unit/store-links.test.ts test/unit/photos-helper.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add photos/helper.swift src/main/photos.ts src/main/check-links.ts src/main/connect.ts test
git commit -m "feat(photos): check links and find misses again"
```

---

### Task 3: Running the check

**Files:**
- Modify:
  - `src/main/main.ts`: beside `fillSmalls`, in `useStore` at about line 236, and in the `photos-ask` handler at about line 865
  - `src/ui/owner/owner.ts:203-206`: the reload guard, and a reload kept for later
  - `test/e2e/app.ts`: `Running.said(pattern: RegExp): Promise<string>`, which settles with the first line of the app's stdout matching `pattern`. It also searches what was said before it was called, since a check can end before `launch()` returns (`app.ts:256`). It collects output from the moment the app starts, as `held` does.
- Create: `test/e2e/link-checks.test.ts`

**Interfaces:**
- Consumes: `checkLinks`, `Checked` and `Skipped` (Task 2).
- Produces: `checkSoon()` in `main.ts`, shaped like `fillSmalls`:
  - `LAUNCH = crypto.randomUUID()` is made once when the app starts.
  - It runs only for a store, and when `fromPhotos.photos` exists. It runs one at a time, and a new backend stops a run for the old one.
  - It runs when a store opens (from `useStore`, after `fillSmalls`), and whenever `photosState()` (for both `photos-state` and `photos-ask`) sees `may: 'yes'`. Access given in System Settings and then "Look again" starts a check without a restart.
  - Its run's `AbortController` signal goes to `checkLinks`, and through it to `recordCheck`.
  - Once one check of this launch has answered `Checked`, it doesn't run again in this launch. A `Skipped` check may run again on the next trigger.
  - After a `Checked`: if `relinked` is more than 0, it calls `fillSmalls()`; if `changed`, it sends `'focus'` to the window.
  - It logs one of the log lines in Global Constraints for every outcome except `stopped`.
- The window's reload on `'focus'`:
  - It is also held back while tiles are marked for tags (`.tile.marked`), not only for removing.
  - A reload held back is kept, not dropped. It happens when a dialog next closes (a `close` listener on `document`, in capture), or on the next `'focus'`, whichever comes first, if nothing holds it back then.
  - Before the reloaded library is drawn, the guard is checked again. If something now holds it back, the reload is kept for later again.

- [ ] **Step 1: Write the failing e2e tests** in `test/e2e/link-checks.test.ts`, in store mode, with the fake library as `store.test.ts:425` sets it up.
  - Each waits for the check with `r.said(/^links: /m)`.
  - A miss is seeded before launch, while the app is closed, by writing to the store's database with `DatabaseSync`: `link_misses` gets a row for c9, with `since = last = Date.now() - 25 * 3600_000` and `since_launch = last_launch = 'before'`.

  The tests:
  - `a photo missing from Photos on two launches a day apart is marked, and found again it isn’t`:
    - F1 links c1 to c3 are in the library, and c9 is not. The c9 miss is seeded.
    - After launch and the `links:` line, `window.petsits.load()` gives c9 `notFound: 'missed'`, and c1 none.
    - Close the app, add c9 to `library.json`, and launch again. After the `links:` line, c9 has no `notFound`.
  - `a photo given a new cloud id in Photos is found again by its name, time and size`: the library has c9's photo under `c9b`. After the `links:` line, `links: … 1 found again`, the store's row for it has cloud `c9b`, and there is no mark.
  - `with Photos not allowed, nothing is checked, until it is`:
    - With `may: 'no'`, the app logs `links: not checked, Photos not allowed`, and the seeded row for c9 is unchanged.
    - `library.json` is then set to `may: 'yes'`, and Settings, then Photos, then Look again is pressed. Without a restart, a `links: 4 checked` line follows.
  - `Connect to Photos in the store asks about near ones and connects one`: a linked photo with no cloud, and one near item. Settings, then Photos, then Connect shows them side by side. Connecting it gives its row that cloud.

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && PETSITS_HIDDEN=1 node --test --test-concurrency=1 test/e2e/link-checks.test.ts`
Expected: FAIL, with no `links:` line. The Connect test may pass already; it guards against regressions.

- [ ] **Step 3: Implement** `checkSoon`, its two triggers, its log lines, `said`, and the reload guard.

- [ ] **Step 4: Run the tests**

Run: `npm run build && PETSITS_HIDDEN=1 node --test --test-concurrency=1 test/e2e/link-checks.test.ts test/e2e/store.test.ts test/e2e/photos-library.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/main/main.ts src/ui/owner/owner.ts test/e2e
git commit -m "feat(photos): check links when the store opens"
```

---

### Task 4: The mark, the viewer, and taking it out

**Files:**
- Modify:
  - `src/ui/core/state.ts:80-87` (`Owner`)
  - `src/ui/core/story-page.ts:300-318` (`tileFor`) and the viewer calls on the story, timeline, pets and globe pages
  - `src/ui/core/viewer.ts` (`Options`, `draw`)
  - `src/ui/core/dom.ts:26-53` (`PATHS`)
  - `src/ui/owner/photos-library.ts`
  - `src/ui/owner/remove.ts:10-33`
  - `src/ui/owner/form.ts:510-537` (its viewer call)
  - `src/ui/owner/owner.ts:195-200`
  - `src/ui/owner/owner.css`
- Test: `test/e2e/link-checks.test.ts`

**Interfaces:**
- Consumes: `MediaItem.notFound` (Task 1), and the store being reloaded on `'focus'` (Task 3).
- Produces:
  - `Owner.photoMark(m: MediaItem): Node | ''`.
    - For an item with `notFound`, it gives `<span class="not-found" role="img" aria-label="Not found in Photos">` holding `icon('unfound')`.
    - The span's tip is `MISSED_WORDS` or `NEVER_WORDS`, given as `data-tip` and `aria-description`, as the app's other tips are (`owner.ts:131`).
    - Otherwise it gives `''`.
    - `tileFor` appends it after `badge(m)` in every mode.
  - `PATHS.unfound`: a circle with an exclamation mark, `'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v5M12 16v.1'`.
  - `whyAway(e, m)` answers `''` for an item with `notFound`, since the note already says why. The viewer then shows only Try again there.
  - `Owner.notFoundNote(e: Entry, m: MediaItem, gone: (() => void) | null): Node | ''`.
    - For an item with `notFound`, it gives a `p.not-found-note` with its words.
    - When `gone` is given, the note also has a `.btn` reading `Take it out of this entry`. The button calls the existing `trash(e, [m])`, then `gone()` if the name was taken out.
  - `viewer.ts`:
    - `draw` puts the note under the stage for every photo, as soon as it is shown, whether the picture loads or not.
    - It passes `gone` only when `Options.removed` is given and it isn't a slideshow.
    - `gone` closes the viewer and calls `Options.removed(m)`.
    - The story, timeline, pets and globe pages pass `removed: () => app.render()`.
    - The edit form (`form.ts:510-537`) passes a `removed` that takes the photo off the form's list and calls its own `drawOld()`, so captions typed on other photos stay.
  - `trashPhotos` uses the "wasn't found" line in place of the "only in Photos" line when every photo in the list has `notFound`.

- [ ] **Step 1: Write the failing e2e tests** in `test/e2e/link-checks.test.ts`:
  - The first test from Task 3 now also asserts that c9's tile shows `.not-found` once marked, and has none once c9 is found again.
  - `the mark explains itself, and the viewer offers to take the photo out`:
    - With c9 marked, as in Task 3, the mark's `data-tip` is `MISSED_WORDS`, and its accessible name is `Not found in Photos`.
    - Opening c9 shows `.not-found-note` with `Not found in Photos.` straight away, even when c9's original is in the app's cache and decodes. To set that up, a first launch has c9 in the library and opens it. The app is then closed, c9 is taken out of `library.json`, and the miss is seeded before the next launch.
    - The button `Take it out of this entry` opens the dialog `Take 1 photo out of this entry?`, which shows the "wasn't found" line.
    - After Take out, the viewer is closed and c9's tile is gone.
    - After a restart, c9 is still gone, its row has `is_out = 1`, and its small picture file is still in the store.
  - `a photo never found in Photos has the same kind of mark`: a linked photo with no cloud shows `.not-found` with `data-tip` `NEVER_WORDS`. Opening it shows the note and the button.
  - `a photo that is found shows no mark`: c1's tile has no `.not-found`, and its viewer has no note.
  - `when the fetch fails too, the words show once`: a marked photo whose original can't be had shows `MISSED_WORDS` once in the viewer, and a Try again button.
  - `taken out from the edit form, the tile goes and typed captions stay`: on the form, a caption is typed on c1 and not saved. c9 is taken out from the form's viewer, c9's tile is gone from the form, and c1's caption box still holds the typed text.
  - `a check that changes marks behind an open viewer shows them once it closes`:
    - The fake's `slow` holds the check while c1's viewer is open.
    - Once the `links:` line is logged, the viewer is closed, without the window losing focus.
    - c9's tile then shows `.not-found`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && PETSITS_HIDDEN=1 node --test --test-concurrency=1 test/e2e/link-checks.test.ts`
Expected: FAIL, with no `.not-found` and no note.

- [ ] **Step 3: Implement** the hooks, the icon, the words, the note, the button and the CSS. The mark sits in the tile's bottom-left corner, clear of the share tick, using the theme's colour tokens.

- [ ] **Step 4: Run everything**

Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e`
Expected: everything passes, except the known flake in `publish.test.ts` "a long group shows five sits and the rest when asked" (to-do 35).

- [ ] **Step 5: Commit**

```bash
git add src/ui test/e2e/link-checks.test.ts
git commit -m "feat(photos): not found in photos mark and take out"
```
