# Photos From Outside (plan 4 of 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When she adds photos or videos from outside (email, Messages, the web), the app looks for each one in her Photos library first. A sure match becomes a link and no copy is kept, a near one is shown side by side, and for whatever isn't found she answers once per batch: "Add to Photos" (recommended) or "Keep it in this app only". After the move, the app offers once to do the same for photos that came across as files.

**Architecture:**
- **The store** records three things:
  - a SHA-256 of every file it takes in (`photos.sum`)
  - a token that is never reused (`photos.token`)
  - whether she chose to keep a photo in the app only (`photos.app_only`)

  Each add to Photos gets one record per sum (`photo_adds`). A photo with a file of its own, no link, not out and not kept is *waiting*: not looked for yet.
- **The helper** gains these requests:
  - `print`: a fingerprint picture of a file or a Photos item
  - `find`: items by pixel size or by duration
  - `all`: hidden items and every burst frame, in the lookup's lists
  - `clouds`: cloud ids for local ids
  - `add`: the first request that changes Photos
- **Matching.** `src/shared/upload-match.ts` decides whether a Photos item is surely the upload, might be, or isn't, and says when it can't tell. It goes by the time in the name, size, place, camera name, duration and fingerprints (`src/shared/similar.ts`).
- **The lookup.** `src/main/uploads.ts` runs the lookup for a batch and writes what it decided in one queued transaction. Adding to Photos runs one at a time, and claims each sum in the store before the helper is asked.
- **The window** runs the lookup after the form adds files, reuses Connect to Photos' side-by-side chooser, asks the batch question, and offers the post-move lookup once.

**Tech Stack:** Electron 45.8.2 (Node 24.24, SQLite 3.54.1), TypeScript run directly by Node 26 in `node:test`, esbuild, Biome, Playwright `_electron`, Swift with PhotoKit, ImageIO and AVFoundation in `photos/helper.swift`, the fake helper `test/fake-photos.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-25-app-store-design.md`, the section "Photos from outside" and the first of "The builder's calls". Plans 1 to 3 are merged (`023a96a`). `docs/photos-library.md` describes the helper and the matching rules.

Builder's calls, which Ross can overrule:
- **Batches.** A batch is one Save of the entry form, or one "Look for them". Uploads stay waiting until they are linked, kept or taken out, so a batch that is stopped, or a window closed half way, loses nothing. Connect to Photos says how many are waiting and offers to look.
- **Full access.** Looking, adding and the batch question need full access (`may` is `'yes'`), asked again before anything is written. The helper refuses `add`, `find` and the lookup's lists with anything less.
- **Sure is rare on purpose.** A still photo is sure of an item only when all of this holds:
  - The time in its name agrees with the item, or, without a time, its size does.
  - Its fingerprint is within `SURE` of that item, and no other candidate is within `NEAR`.
  - Every candidate that fits was read and has a cloud id.
  - The item isn't already linked in any entry of the upload's group, and isn't claimed by another upload.
  - No camera name or place says otherwise.

  Anything else that fits is near, for her to choose.
- **Never sure:** videos and animated pictures (GIF, animated PNG or WebP). Videos are near on time (or size) and duration, since Photos' poster frame isn't the first frame and many clips share a size and length.
- **When the app can't tell, it doesn't ask about adding.** Such an upload is *unsure*. She can keep it in the app or have it looked for again; it is never offered Add. These make an upload unsure:
  - its own print, size, duration or place can't be read where the rules need them
  - a fitting candidate's print failed, or it has no cloud id
  - more than 400 items share an undated photo's size
  - an add of its sum may have happened
- **Files with the same sum go together.** One of them is looked for, and all of them get its answer. Before a group goes to Photos:
  - A twin that is linked is followed, but only if Photos finds that twin's cloud id. Missing goes on to the usual lookup, and no clear answer makes the group unsure.
  - A twin kept in the app makes the group kept.
  - An add record of the sum decides it: made with a cloud id is followed like a twin, made with only a local id waits for `clouds`, and unknown makes the group unsure.
- **Linking keeps what she sees.** Before the link is written:
  - The small picture is made from her file with the app's own `thumb`.
  - Size and place are kept beside the link, as the link checks need.
  - The file's Trash copy, under her photo's name, is made, as `removeAll` does.

  Only then is the link committed and the store's file let go. A shared photo keeps its full file.
- **An add is claimed by sum before it is sent,** in `photo_adds`, and never sent for a sum that has a record. The answer is written the moment it comes:
  - **Made:** with its local id and, if Photos gives it at once, its cloud id. Then the photos are linked.
  - **Failed:** Photos said for sure that nothing was made. The record goes, and the photos are waiting again.
  - **Unknown:** a timeout, a crash or the helper ending. That sum is never added again by the app. A lookup can still link it to what Photos has, and she can keep it in the app.

  A record left with no outcome by a quit becomes unknown when the store next opens.
- **Undated files** are narrowed by exact pixel size, either way up, read from the file's own header.
  - An undated photo whose size was changed, or an original of an item cropped since, can't be found that way and goes to the question.
  - One at a size that more than 400 items share is unsure.
- **The post-move offer** counts the waiting photos that have never been looked for (no `sum` yet: the move's files, and files added before this release). It is shown once, the first time the timeline opens with full access when there are any. It counts as shown once she has answered it.
- **The clip of a Live Photo** added from outside goes with its still. When the still is linked, the clip (by `joinLive`'s rule) is kept in the app instead of being asked about, since Photos already has the motion.

Deferred:
- Backups and Restore are plan 5.
- A checksum of a Photos item's original isn't compared. That would mean downloading originals; the fingerprint, with the time or size, confirms instead.
- Files taken in by the move get their sum when they are first looked for, not during the move, which stays as plan 2 left it apart from the expected columns (Task 1).

## Global Constraints

- Everything in the Global Constraints of plans 1 to 3 still holds:
  - `node:sqlite` only at run time, with the pragmas.
  - Synchronous transaction bodies.
  - Every store write goes through the one `oneAtATime` queue (`src/main/safely.ts`), with no queued call nesting another.
  - Calls to the helper happen outside the queue. What they found is committed only if each row is still as it was (compare and set).
  - Nothing under `src/main/store` or `src/main/data` imports `electron`, and nor do `src/main/uploads.ts` or `src/shared/upload-match.ts`.
  - A shipped migration is never edited. Each one's checksum is pinned in `test/unit/store-schema.test.ts`.
  - `readStore` (`src/main/store/read.ts`) does not change.
  - The move's check compares rows exactly (`move.ts:428-443`). That comparison is not loosened; the importer's expected columns gain the new ones instead.
- An upload is named by a **ref**, `{ id: number; token: string }`. Every write that a lookup or the window asks for takes refs, never folder and name, and refuses a ref whose row isn't that one any more.
- The helper changes in these places only:
  - `print`
  - `find`, `list`'s `all`, and `duration` on video items
  - `clouds`
  - `add`

  All of them are read-only except `add`, which creates one asset from one file. Its code is one function, `func addOne`, the only one holding `performChanges`, called only from the `"add"` case. `test/unit/photos-helper.test.ts` checks exactly that, and still forbids changing or deleting anything.
- Folder mode (a full folder, or a light folder before the move) behaves as before: no lookup, no question, no offer.
- The words, exactly:
  - The batch question's title: `Add to Photos?`
  - Its first line: `The app looked in Photos and didn’t find this one.` for one, or `The app looked in Photos and didn’t find these <n>.` for more.
  - Its second line: `Added to Photos, it’s kept with the rest of your photos and on your other devices. Kept in this app only, it stays here and nowhere else.` For more than one, `they’re` for `it’s` and `they stay` for `it stays`.
  - Its buttons: `Keep it in this app only` (or `Keep them in this app only`), and `Add to Photos`, the main button, with a `Recommended` tag beside its text.
  - After adding, when some failed: `<n> couldn’t be added to Photos. They’re kept in this app for now, and Connect to Photos can look for them again.` For one: `1 couldn’t be added to Photos. It’s kept in this app for now, and Connect to Photos can look for it again.`
  - When some were unsure: `The app couldn’t tell whether <things> <is|are> in Photos already, so <it isn’t|they aren’t> added.`, with the buttons `Look again later` and `Keep <it|them> in this app only`.
  - The status while looking: `Looking in Photos`.
  - The note when everything was found: `<things> found in Photos.`
  - The post-move offer's title: `Look for these in Photos?`
  - Its line: `<things> in your entries <is a file|are files> kept only in this app, not in Photos. The app can look for <it|them> in Photos now. Nothing is added to Photos unless you say so.`
  - Its buttons: `Not now`, and `Look for them`, the main one.
  - Connect to Photos' line: `<things> <is|are> only in this app, not in Photos.`, with a button `Look for them`.
  - The chooser's reason for an item already in the entry (`WHY.here`): `This entry has it already`.
  - Connect to Photos' line before macOS asks (`photos-dialogs.ts:157`): `Your Mac will ask whether Our Pet Sits may see your photos. Choose “Allow Full Access”. That is what Apple calls it. The app looks, and adds a photo to Photos only when you choose Add to Photos. It never changes or deletes anything there.`
  - The usage description (`WHY` in `scripts/lib/photos-helper.mjs`, and quoted in `docs/photos-library.md`): `Our Pet Sits shows your photos beside your stories. It adds a photo to Photos only when you ask, and never changes or deletes anything there.`
  - `<things>` is `things(n)` from `photos-dialogs.ts`.
  - The log lines, which name no photos or places:
    - `uploads: <looked> looked for, <found> in Photos, <near> maybe, <left> not found, <unsure> unsure`
    - `uploads: not looked for, Photos not allowed`
    - `uploads: not looked for, <message>`
    - `uploads: <added> added to Photos, <failed> not added, <unknown> not known`, with `, <n> without a cloud id yet` when there were any
    - `uploads: <n> kept in this app only`
- Tests never touch the real Photos library. e2e runs hidden (`PETSITS_HIDDEN`), and nothing sets `PETSITS_FOCUS_TESTS`. `scripts/prints.ts` is run by Ross by hand, and only reads.

## Review Focus

1. **The same picture twice:** the same file in one batch, in two entries, in two dialogs at once, or added again after it was linked; or a resized copy of a photo the entry already links. It is looked for once, never asked about twice, and never goes into Photos twice. Tests in Tasks 1 and 4.
2. **An add whose outcome isn't known:** the app quits after Photos made the asset; Photos gives no cloud id yet; the answer never comes. No second add is ever sent for that sum. Tests in Task 4.
3. **Photos that look alike, or can't be seen:** burst frames, an edited and an unedited copy, two clips of one length, an animated picture, a candidate whose picture can't be read. None of them is ever sure, and none is offered Add. Tests in Tasks 3 and 4.
4. **Something changes while Photos is asked or the chooser is open:**
   - She takes the photo out, removes it and adds the same file again, or shares it.
   - Another lookup links its item first.
   - The chosen item is deleted from Photos.

   The writes are refused for that photo, a shared one keeps its file, and nothing is let go without a Trash copy. Tests in Tasks 1 and 4.
5. **No full access, a stopped lookup, or access taken away half way:** nothing is linked, kept or added, and the uploads stay waiting for Connect to Photos. Tests in Tasks 4 and 5.

---

### Task 1: Sums, tokens, app-only photos and add records in the store

**Files:**
- Create: `src/main/store/migrations/0004-uploads.ts`, `src/main/store/uploads.ts`, `test/unit/store-uploads.test.ts`
- Modify:
  - `src/main/store/migrations/index.ts`
  - `src/main/store/photos.ts:118-163` (`addAll` records `sum` and `token`)
  - `src/main/store/rows.ts:7-22` (`PhotoRow` gains `sum`, `token` and `app_only`)
  - `src/main/store/import.ts:628-651` (`PhotoColumns` and `photoColumns` gain `sum: null`, `token: null`, `app_only: 0`)
  - `src/main/store/backend.ts` (exposes `uploads`; marks unfinished adds unknown on open)
  - `src/main/data/backend.ts` (`UploadBook`, `Backend.uploads?`)
  - `src/shared/types.ts` (`Spot`, `Ref`)
- Test:
  - `test/unit/store-schema.test.ts`: `LATEST` is 4; pin 0004's checksum; adjust the table and column tests as plan 3 did.
  - An upgrade test from a filled version 3 store with `upgradeCheck` (`test/unit/upgrade.ts`).
  - `test/unit/store-move.test.ts` passes unchanged with a moved light folder that has photos.

**Interfaces:**
- Produces:
  - Migration 4, `0004-uploads`:
    ```sql
    ALTER TABLE photos ADD COLUMN sum TEXT;                            -- SHA-256 of the file as the store holds it, hex; kept after the file goes
    ALTER TABLE photos ADD COLUMN token TEXT;                          -- random, never reused: what a ref compares
    ALTER TABLE photos ADD COLUMN app_only INTEGER NOT NULL DEFAULT 0; -- she chose "Keep it in this app only"
    CREATE INDEX photos_by_sum ON photos(sum);
    CREATE TABLE photo_adds(
      sum TEXT PRIMARY KEY,                  -- one add per file, ever
      started INTEGER NOT NULL,              -- ms
      outcome TEXT CHECK (outcome IN ('made', 'unknown')), -- null while it is being sent
      local TEXT, cloud TEXT                 -- what Photos said, once it said
    );
    ```
  - A photo is **waiting** when `(own IS NOT NULL OR copy IS NOT NULL) AND linked = 0 AND cloud IS NULL AND app_only = 0 AND is_out = 0`. Its file is `own`, or `copy` when it has no `own` (a photo that was only in `Selected images`).
  - In `src/shared/types.ts`:
    - `export interface Spot { folder: string; name: string }`
    - `export interface Ref { id: number; token: string }`
  - In `src/main/data/backend.ts`:
    ```ts
    export interface Waiting extends Spot { ref: Ref; sum: string; kind: 'photo' | 'video'; file: string; shared: boolean; hasSmall: boolean; fresh: boolean }
    export interface Twin extends Spot { ref: Ref; cloud: string | null; appOnly: boolean; waiting: boolean; size?: [number, number]; at?: [number, number] }
    export interface AddRecord { sum: string; outcome: 'made' | 'unknown' | null; local: string | null; cloud: string | null }
    export type Why = 'sure' | 'twin' | 'chosen' | 'added';
    export interface Settle {
      links: { ref: Ref; cloud: string; why: Why; local?: string; size?: [number, number]; at?: [number, number]; small?: string; twin?: { id: number; cloud: string } }[];
      keep: Ref[];
    }
    export interface UploadBook {
      /** The waiting photos. `fresh` are those never looked for (no sum yet). */
      waiting(): Promise<(Spot & { fresh: boolean })[]>;
      /** Queued. Those still waiting, by spot or all of them, each with its file. A missing sum or token is made and saved. */
      uploads(which: Spot[] | 'waiting'): Promise<Waiting[]>;
      /** Every photo that isn't out, by sum, for the sums asked about. */
      twins(sums: string[]): Promise<Map<string, Twin[]>>;
      /** Add records, by sum. */
      adds(sums: string[]): Promise<Map<string, AddRecord>>;
      /** Queued, one transaction after the Trash copies: everything a lookup decided. Throws, writing nothing, if `signal` is aborted when its turn comes. Says the refs written. */
      settle(s: Settle, trash: Trash, signal?: AbortSignal): Promise<Ref[]>;
      /** Queued. Makes an add record for the sum, unless one exists or a photo with that sum is linked or kept. Says the photos still waiting with that sum, or null. */
      claim(sum: string, now: number): Promise<Waiting[] | null>;
      /** Queued. Writes what an add came to. `failed` removes the record. */
      added(sum: string, r: { local: string; cloud?: string } | { failed: true } | { unknown: true }): Promise<void>;
    }
    ```
  - `Backend.uploads?: UploadBook`, set by `StoreBackend` only.

Rules:
- `addAll` works out the SHA-256 of the store's own copy once `putFile` has written it, streaming it (a video can be gigabytes). It writes the sum and a fresh token (`crypto.randomUUID()`) into the row it inserts. Names, refusals and the rest of `addAll` stay as they are, and the same file can still be added twice.
- `uploads()` makes a missing sum from the photo's file, and a missing token, and saves them in the same turn.
- Opening the store sets `outcome = 'unknown'` on any `photo_adds` row whose `outcome` is null, since nothing can still be sending after a restart.
- `settle()`:
  1. Once its turn in the queue comes, it checks `signal`.
  2. For each link it will accept, it makes the Trash copy of the file to be let go, as `removeAll` does, before the transaction. A Trash copy that fails refuses that link.
  3. In one transaction, a link is refused when any of these holds:
     - its row isn't that ref still waiting
     - the row has no small picture, and none is given in `small`
     - with `twin`, that row no longer has that cloud
     - `why` is `'sure'` and another row of that entry already has that cloud
     - `why` isn't `'added'` and its sum has an add record whose outcome is null
  4. An accepted link sets `cloud`, `linked = 1`, `width` and `height` from `size`, `lat` and `lng` from `at`, and `local` and `local_for = cloud` when `local` is given. With `twin` and no `size` or `at`, those come from the twin's row.
  5. `small` is put into the store as the photo's small picture, with `small_for` null, by the store's usual `.incoming`, flush, rename, then commit.
  6. **Files:**
     - A photo with a `copy` keeps it, and loses `own`.
     - A shared photo with only `own` keeps that file, its path moved from `own` to `copy` with no file renamed.
     - Any other photo's `own` is cleared.
     - After the commit, each file let go is removed with `letGo`. A Trash copy whose link was refused is the photo's own file still, and is left in the Trash, as `removeAll` leaves one.
  7. `keep` sets `app_only = 1` on each ref still waiting whose sum has no add record with a null outcome.
- `claim()` makes the record with `started = now` and `outcome` null, in the same transaction as its checks.
- `added()` sets `outcome`, `local` and `cloud` from its answer, or deletes the record on `failed`.

- [ ] **Step 1: Write the failing tests** in `test/unit/store-uploads.test.ts`, with the store helpers the other `store-*.test.ts` files use:
  - `an added file's sum is that of the store's copy`: after `addPhotos`, the row's `sum` is the SHA-256 hex of the bytes in `files/<id><ext>`, and it has a token.
  - `waiting is files that aren't linked, kept or out`:
    - A store with one of each lists only the waiting ones.
    - An imported photo from `All images` with no link is waiting and `fresh`. So is one only in `Selected images` (`copy`, no `own`).
  - `uploads makes a missing sum and token, and keeps them`. A row that isn't waiting is left out.
  - `a ref names one row only`: delete a waiting row, then add the same bytes again; the new row gets the old id back from `freshIds`. A `settle()` with the old ref writes nothing.
  - `twins finds every photo with the sum, out ones aside`.
  - `settle links a waiting photo and lets its file go`:
    - The row has `cloud`, `linked = 1`, no `own`, the same `sum`, `width`, `height`, `lat`, `lng`, `local` and `local_for`, and the small picture given.
    - `trash` got a copy named as the photo before the commit.
    - The store's file is gone.
    - Captions and tags are unchanged.
  - `settle keeps a shared photo's file`:
    - One with only `own` ends with that path as `copy`.
    - One with both keeps its `copy` (different bytes) and loses `own`.
    - One with only `copy` keeps it.
    - `load()` shows each from `Selected images`, with the copy's bytes.
  - `settle refuses what changed`, one case each, with nothing written for that one and the others in the same call written:
    - out
    - deleted and re-added
    - kept
    - linked
    - no small picture
    - a twin whose cloud changed
    - `'sure'` onto a cloud the entry has
    - a sum with an add being sent
    - a Trash that throws
  - `settle writes nothing once stopped`.
  - `claim takes each sum once`:
    - Two `claim()`s of one sum from two different refs; the second answers null.
    - A sum with a linked or kept photo answers null.
    - `added(sum, {failed: true})` lets it be claimed again.
  - `an add left unfinished is unknown when the store opens again`.
  - `the move still checks`: `moveFolder` on a light folder with photos ends with the store in use (the existing move tests cover this; they must pass).
  - The upgrade test: a filled version 3 store upgrades to 4 with every row unchanged, `sum` and `token` null, `app_only` 0, and an empty `photo_adds`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/store-uploads.test.ts test/unit/store-schema.test.ts test/unit/store-move.test.ts`
Expected: FAIL, with no migration 4 and no `uploads`.

- [ ] **Step 3: Implement** the migration, the expected columns, `addAll`'s sum and token, `src/main/store/uploads.ts` with the queued methods (`oneAtATime`, as `photos.ts` does), and the wiring.

- [ ] **Step 4: Run the unit tests**

Run: `npm run lint && npm run typecheck && npm test`
Expected: all pass, the move and import tests included.

- [ ] **Step 5: Commit**

```bash
git add src/main/store src/main/data/backend.ts src/shared/types.ts test/unit
git commit -m "feat(store): upload sums, tokens and add records"
```

---

### Task 2: The helper: prints, finds, clouds and add

**Files:**
- Modify:
  - `photos/helper.swift`
  - `src/main/photos.ts`
  - `test/fake-photos.mjs`
  - `scripts/lib/photos-helper.mjs` (`WHY`, and `makePhotosHelper(arch, id, dir = 'dist-photos/<arch>')`)
  - `docs/photos-library.md` ("Seeing without touching", the Permission quote, and a new section "Photos from outside" in the voice of the rest)
  - `package.json` (`test:helper`)
- Create:
  - `test/helper/photos-prints.test.ts`, run by `npm run test:helper` only
  - `test/prints.ts`, for the unit and e2e tests:
    - `rgbaFor(bits: Uint8Array, colour?: [number, number, number]): Uint8ClampedArray` gives a 17 × 16 picture whose `fingerprint()` has exactly those bits, each spot one brighter or darker than the one before it.
    - `flip(bits: Uint8Array, n: number): Uint8Array` flips the first `n`.
- Test: `test/unit/photos-helper.test.ts`

**Interfaces:**
- Produces, in `src/main/photos.ts`:
  - `Item` gains `duration?: number` (seconds, videos only).
  - `list(from, until, heard?, signal?, how?: { all: true })`.
  - `find(only: { w: number; h: number } | { dmin: number; dmax: number }, limit: number, signal?)`: sends no `from` or `until`, with `all` and `limit`.
  - `print(of: { path: string } | { id: string; original?: boolean }, signal?): Promise<{ rgba?: Uint8ClampedArray; size?: [number, number]; duration?: number; animated?: boolean }>`. `rgba` is 17 × 16 RGBA (1,088 bytes), the input of `fingerprint()`.
  - `clouds(local: string[]): Promise<Record<string, string>>`.
  - `add(path: string, kind: 'photo' | 'video', name: string, within = 600_000): Promise<{ local: string; cloudId?: string }>`.
    - It is never retried.
    - Its `PhotosError` carries `sure: true` when Photos said that nothing was made: the `performChanges` completion's error, or `'denied'` before it.
  - `original(id, to, net, heard?, signal?, edited = true)`: the existing method, now sending `edited`.
- The helper's requests:
  - `{do: 'print', path}`, answered before the permission check, as `cloud` and `fetched` are:
    - **A picture:**
      - The size is `kCGImagePropertyPixelWidth` and `kCGImagePropertyPixelHeight` from `CGImageSourceCopyPropertiesAtIndex`, swapped for orientations 5 to 8.
      - `animated` is `CGImageSourceGetCount(src) > 1`.
      - The picture is `CGImageSourceCreateThumbnailAtIndex` with `kCGImageSourceThumbnailMaxPixelSize` 256, `kCGImageSourceCreateThumbnailFromImageAlways` and `kCGImageSourceCreateThumbnailWithTransform`. It is drawn into a 17 × 16 sRGB RGBA bitmap with high-quality interpolation (`func print17(_ image: CGImage) -> Data`).
    - **A video:** `AVURLAsset`'s duration, in seconds, and its size from the video track's `naturalSize` with `preferredTransform`.
    - The answer is `{n, done, rgba: <base64>, size, animated}`, or `{n, done, duration, size}`. A file it can't read is `{n, error: 'failed'}`.
  - `{do: 'print', id, original}`: `requestImage` at 256 × 256, `.aspectFit`, `.highQualityFormat`, `isNetworkAccessAllowed = false`, `version = original ? .unadjusted : .current`, then `print17`.
  - `list`:
    - Without `from` and `until` in the request, there is no `creationDate` clause.
    - `w` and `h` add `(pixelWidth == w AND pixelHeight == h) OR (pixelWidth == h AND pixelHeight == w)`.
    - `dmin` and `dmax` add `mediaType == video AND duration >= dmin AND duration <= dmax`.
    - `limit` sets `fetchLimit`.
    - `all` sets `includeHiddenAssets` and `includeAllBurstAssets`, and needs `.authorized`, or the answer is `{error: 'denied'}`.
    - Each video item gains `"duration"`.
  - `{do: 'clouds', local}`: `cloudIdentifierMappings(forLocalIdentifiers:)`, answering the ones that succeed.
  - `{do: 'add', path, kind, name}` needs `.authorized`, or the answer is `{error: 'denied', sure: true}`. It calls `addOne`:
    1. One `PHPhotoLibrary.shared().performChanges`, holding `PHAssetCreationRequest.forAsset()`, one `addResource(with: kind == "video" ? .video : .photo, fileURL:, options:)` with `originalFilename = name` and `shouldMoveFile = false`, and the placeholder's `localIdentifier`.
    2. Then `cloudIdentifierMappings(forLocalIdentifiers:)` for it.
    3. The answer is `{n, done, local, cloudId?}`. When the completion has an error, it is `{n, error: problem(e), sure: true}`.
- The fake, with `library.json` gaining these:
  - `prints`, `sizes` and `durations`, keyed by the SHA-256 of a file's bytes.
  - `item.print`, `item.duration`, `item.hidden` and `item.unreadable`.
  - `addFails`, `addLost`, `addNoCloud` and `addTaken`.

  Its behaviour:
  - **`print` by path** answers `prints[sha]`. Otherwise it gives the bytes of SHA-256(sha + counter) for counter 0, 1, 2 and so on, to 1,088 bytes, so the same bytes always give the same print and different ones are far apart.
    - `size` is `sizes[sha]`, or `[40, 30]`.
    - A video path gives `durations[sha]` or 3, and `size`.
    - A `.gif` path gives `animated: true`.
  - **`print` by id** does the same from the item's `print`, or its `file`'s bytes. One that is `unreadable` answers `{error: 'failed'}`.
  - **`list` and `find`** apply `w`, `h`, `dmin`, `dmax`, `limit` and the time clause as the helper does, and leave out `hidden` items unless `all` is given.
  - **`clouds`** answers from the items' `cloud`.
  - **`add`** writes the request to `asked.txt` first, as for every request.
    - With `addFails`, it answers `{error: 'failed', sure: true}`.
    - Otherwise it copies the file in and appends `{id: 'added-<k>', cloud: 'added-cloud-<k>', name, kind, size, taken: addTaken ?? 0, file}` to `library.json`, with `size` as `print` by path would give it.
    - It answers `{local, cloudId}`, without `cloudId` when `addNoCloud` is set, or not at all when `addLost` is set.
  - **Permission:** for `add`, `find` and `list` with `all`, `may` other than `'yes'` answers `{error: 'denied'}`, with `sure: true` for `add`.

- [ ] **Step 1: Write the failing tests**
  - In `test/unit/photos-helper.test.ts`:
    - `prints come from files and from items`: with the fake, one file gives the same print by path as an item made from the same bytes, and a different file's is more than `NEAR.bits` away. A video file gives `duration` and `size`.
    - `find narrows by size and by duration, sees hidden ones, and stops at its limit`:
      - With sizes `[40, 30]`, `[30, 40]` and `[50, 30]`, `find({w: 40, h: 30}, 10)` gives the first two.
      - `asked.txt` holds no `from`.
      - A hidden item is found by `find`, and isn't in a plain `list`.
      - `limit` 1 gives one.
    - `add puts one item in and says its ids`. With `addNoCloud` there is no `cloudId`. With `addFails` it rejects with `why: 'failed'` and `sure: true`.
    - `add, find and the lookup's list need full access`: with `may: 'some'`, each rejects with `why: 'denied'`.
    - `clouds answers local ids that have one`.
    - `the real helper adds and does nothing else to a library`, replacing `the real helper has nothing in it that could change a library`. With comments stripped:
      - `performChanges`, `PHAssetCreationRequest.forAsset()` and `addResource(` are each in the source exactly once, all inside the body of `func addOne`.
      - `addOne(` is called exactly once, inside `case "add"`.
      - None of `ChangeRequest`, `PHContentEditing`, `canHandleAdjustmentData`, `creationRequestForAsset`, `deleteAssets`, `addOnly`, `Process(` or `URLSession` is there.
  - `test/helper/photos-prints.test.ts`, run with `npm run test:helper`, at the Mac with the sandbox off. It builds the real helper with `makePhotosHelper(process.arch, 'test', <a temp folder>)`, and asks only `print` by path, so it never reaches Photos and needs no permission:
    - `test/fixtures/picture-1.jpg` and `picture-1-smaller.jpg` are within `NEAR`. Task 3 tightens this to `SURE`.
    - `picture-5.heic` and `picture-5.jpg` are within `NEAR`, and `picture-1.jpg` and `picture-2.jpg` are not.
    - `phone-on-its-side.heic` gives its size the way up it is shown.
    - A two-frame GIF made in the test gives `animated: true`.
    - `clip.mp4` gives a `duration` above 0 and a size.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/photos-helper.test.ts` and `npm run test:helper` (sandbox off)
Expected: FAIL, with none of the new requests.

- [ ] **Step 3: Implement** the helper requests, the `Photos` methods, the fake, `WHY`, the output folder argument, and the doc's changes. The header comment of `helper.swift` says that `add` is the one request that changes Photos, and that it only adds.

- [ ] **Step 4: Run the tests and the build**

Run: `npm run lint && npm run typecheck && npm test`, then `npm run test:helper && npm run package` (sandbox off)
Expected: all pass, and the package compiles the helper.

- [ ] **Step 5: Commit**

```bash
git add photos/helper.swift src/main/photos.ts test/fake-photos.mjs test/prints.ts test/helper scripts/lib/photos-helper.mjs docs/photos-library.md package.json test/unit
git commit -m "feat(photos): prints, finds and add in the helper"
```

---

### Task 3: Deciding which item an upload is

**Files:**
- Create: `src/shared/upload-match.ts`, `test/unit/upload-match.test.ts`, `scripts/prints.ts`
- Modify:
  - `src/shared/similar.ts`
  - `src/shared/photo-match.ts` (export `CAMERA` and `farApart`; `Why` gains `'here'`)
  - `src/shared/types.ts` (`NearPhoto.like[].why` becomes `Why`)
  - `test/helper/photos-prints.test.ts` (its first case becomes `close(x, SURE)`)

**Interfaces:**
- Consumes: `sameMoment`, `clock`, `cameraStem`, `CAMERA`, `farApart` and `Why` from `src/shared/photo-match.ts`, and `fingerprint` from `similar.ts`.
- Produces:
  - In `similar.ts`:
    - `export type Print = Pick<Look, 'bits' | 'colour'>`
    - `export const SURE = { bits: 10, tint: 12 }`, provisional, and `export const NEAR = { bits: 34, tint: 22 }`, provisional
    - `export function apart(a: Print, b: Print): { bits: number; tint: number }`
    - `export function close(a: Print, b: Print, t: { bits: number; tint: number }): boolean`
    - `alike(a, b)` stays as it is, with its own 34 and 22, for the duplicates dialog.
  - In `upload-match.ts`:
    ```ts
    export interface Incoming { key: string; group: string; name: string; kind: 'photo' | 'video'; still: boolean; size?: [number, number]; at?: [number, number]; print?: Print; duration?: number }
    export interface Candidate { id: string; cloud?: string; name?: string; kind: 'photo' | 'video'; taken: number | null; size?: [number, number]; before?: [number, number]; at?: [number, number]; duration?: number; prints: Print[]; unread?: boolean; here?: Set<string> }
    export type Verdict = { sure: string } | { near: { id: string; why: Why }[] } | { unsure: true } | { none: true };
    export function matchUploads(batch: Incoming[], pool: Candidate[]): Map<string, Verdict>;
    ```
    - `key` is the upload's own key, and `group` its sum.
    - `still` is false for an animated picture.
    - `prints` holds an item's current print, and its original print too when it is edited. A video candidate has none.
    - `unread` means its print was asked for and failed.
    - `here` holds the groups in any of whose entries the item is already linked.

Rules for `matchUploads`. `wall` is `clock(u.name)`, the time in the name that `addAll` gave it from the file.
- **What fits:**
  - Only candidates of the same kind can fit, and none whose `at` is far from the upload's (`farApart`).
  - With a `wall`, a candidate fits only when `sameMoment(wall, taken)`.
  - Without one, it fits only with the same size either way up, as now (`size`) or before cropping (`before`).
  - **A video** fits only with both durations known and within 0.5 seconds.
- **Unsure:** an upload is `unsure` when any of these holds:
  - It is a photo with no `print`.
  - It is undated with no `size`.
  - It is a video with no `duration`, or undated with no `size`.
  - A candidate that fits is `unread`, or has no `cloud`.
- **Near:** a photo is near a candidate that fits when one of the candidate's `prints` is `close(x, NEAR)` to its own. The distance is the smaller of the two.
- **Sure:** a still photo is sure of a candidate when all of these hold:
  - Exactly one fitting candidate is `close(x, SURE)`, and it is the only one that is near.
  - Its `here` doesn't hold the upload's group.
  - No other upload in the batch is sure of it.
  - If both names are camera names (`CAMERA.test(cameraStem(name))`), their stems are the same.

  When two uploads would be sure of one candidate, each has it as near, with `why` `'two'`.
- **The near list** is nearest first, at most 6. `why` is:
  - `'here'` for one already in the entry
  - `'two'` when there is more than one
  - `'size'` when the sizes disagree
  - otherwise `'name'`
- **A video**, or an animated picture, is never sure. Any that fit are near, with `why` `'two'` when there is more than one, otherwise `'name'`, or `'here'`.
- **None:** what isn't sure, near or unsure.

- [ ] **Step 1: Write the failing tests** in `test/unit/upload-match.test.ts`. Prints are made with `flip` from `test/prints.ts`, by numbers of bits taken from `SURE.bits` and `NEAR.bits` (`Math.floor(SURE.bits / 2)`, `NEAR.bits + 20` and so on), so a change to either never needs the tests changed.
  - `a resized photo with its time is sure`: within `SURE`, at the same moment, with another candidate within the hour far beyond `NEAR`. `sure` is the first.
  - `a burst is never sure`: two candidates of the same second, both within `SURE`. Both are near, with `why` `'two'`, nearest first.
  - `the time decides which can fit`: the same print 9 hours 30 minutes away, a time zone, is sure. At 9 hours 7 minutes it doesn't fit, so the answer is `none`.
  - `an undated photo needs the same size`: the size the other way up fits; another size is `none`. The size before cropping fits too.
  - `between SURE and NEAR is near`, with `why` `'size'` when the sizes differ.
  - `colours apart are not alike`: the same bits with `tint` above `NEAR.tint` is `none`.
  - `an edited item matches by its original too`: its current print is far, its original one within `SURE`. It is sure.
  - `one already in the entry is near, never sure`, with `why` `'here'`. The same through a twin in another entry of the group.
  - `two uploads of one item are both near`.
  - `camera names that disagree are never sure`: `IMG_0041.JPG` against an item named `IMG_0042.HEIC`, close and at the same moment, is near.
  - `far places don't fit`.
  - `what can't be read is unsure`, one case each:
    - an upload with no print
    - an undated one with no size
    - a fitting candidate that is `unread`
    - a fitting candidate with no `cloud`
    - an `unread` one that doesn't fit, which changes nothing
  - `a video is never sure`:
    - 12.0 against 12.3 seconds is near, and 12.0 against 13.0 doesn't fit.
    - A video with no duration is unsure.
    - Two undated clips of one size and length are near.
  - `an animated picture is never sure`.
  - In `test/helper/photos-prints.test.ts`: `picture-1.jpg` and `picture-1-smaller.jpg` are `close(x, SURE)`. If they aren't, that is for the calibration to settle with Ross, never a reason to move `SURE`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/upload-match.test.ts`
Expected: FAIL, with no `upload-match.ts`.

- [ ] **Step 3: Implement** `upload-match.ts` and the `similar.ts` and type changes.

- [ ] **Step 4: Write `scripts/prints.ts`**, for Ross to run at the Mac as he runs `scripts/seed.ts`, with its helper (`dist-photos/<arch>/photos-helper`, or `PETSITS_PHOTOS`). Everything it writes goes in one folder made with `fs.mkdtempSync(path.join(os.tmpdir(), 'prints-'))` and removed in a `finally`. It writes no names, ids, places or pictures anywhere else, and only reads Photos.
  1. **The photos it uses:** up to `--count` photos (default 200), from those of the last `--days` (default 365), half of them taken within 10 minutes of another.
     - Each needs an original that `original(id, to, false, undefined, undefined, false)` can give without the network: the camera's file, not the edited one.
     - Some are edited.
  2. **Pairs of the same photo**, labelled by kind of variant:
     - each original, through `sips` (`-Z 1600`, `-Z 640`, `-Z 320`, `-s formatOptions 40`, a HEIC saved as JPEG), printed by path, against the item's prints by id
     - for an edited item, against both its current and its original prints
  3. **Pairs of different photos:**
     - each variant against the prints of the items taken within 10 minutes of its own, which are burst frames and near neighbours
     - each against up to 200 other items of its size from `find`, screenshots included

     Items with the same name and second as it are left out, since those may be copies of it.
  4. **Whole pools:** it runs `matchUploads` with each variant as an upload and its real candidates as the pool.
     - It counts sure answers that are wrong (false links), sure answers that are right, and right items that were only near.
     - It runs each pool again with the true item taken out. Any sure answer then is a false link.
  5. **The report,** for each kind of variant:
     - the joint `(bits, tint)` of the pairs at the 99th percentile and the worst
     - the closest pairs of different photos
     - the false-link count at `SURE` and at a few tighter settings

- [ ] **Step 5: Run the tests**

Run: `npm run lint && npm run typecheck && npm test`, and `npm run test:helper` (sandbox off)
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/shared scripts/prints.ts test/unit test/helper
git commit -m "feat(photos): decide which item an upload is"
```

---

### Task 4: Looking up a batch, adding to Photos, keeping in the app

**Files:**
- Create: `src/main/uploads.ts`, `test/unit/uploads.test.ts`
- Modify:
  - `src/main/main.ts` (IPC, logs, `photosState`)
  - `src/main/settings.ts` (`lookOffered`)
  - `src/shared/types.ts` (`PhotosState.waiting` and `fresh`, `UploadsLook`, `NearUpload`, the API)
  - `src/preload/` (the API)

**Interfaces:**
- Consumes: `UploadBook` (Task 1), the `Photos` methods (Task 2), `matchUploads` (Task 3), `facts` (`src/main/facts.ts`) and `joinLive` (`src/main/library.ts`).
- Produces:
  - In `src/shared/types.ts`:
    ```ts
    /** One picture, and every waiting photo with its sum: they share one answer. */
    export interface Group extends Spot { refs: Ref[] }
    export interface NearUpload extends Group { like: NearPhoto['like'] }
    export interface UploadsFound { looked: number; found: number; near: NearUpload[]; left: Group[]; unsure: Group[] }
    export type UploadsLook = UploadsFound | { skipped: 'not a store' | 'not allowed' | 'stopped' | 'failed'; why?: string };
    ```
    `PhotosState` gains `waiting: number` and `fresh: number`, both 0 in folder mode.
  - In `src/main/uploads.ts`:
    ```ts
    export type Which = Spot[] | 'waiting';
    export type Thumb = (file: string) => Promise<string | null>;
    type Ph = Pick<Photos, 'may' | 'list' | 'find' | 'print' | 'here' | 'clouds'>;
    export const MAX_SAME_SIZE = 400;
    export async function lookUp(book: UploadBook, links: LinkBook, photos: Ph, which: Which, o: { trash: Trash; thumb: Thumb; signal?: AbortSignal; heard?: (have: number, of: number) => void }): Promise<UploadsLook>;
    export async function linkChosen(book: UploadBook, photos: Pick<Photos, 'may' | 'here'>, chosen: { refs: Ref[]; cloud: string; size?: [number, number] }[], o: { trash: Trash; thumb: Thumb }): Promise<number>;
    export async function addToPhotos(book: UploadBook, photos: Pick<Photos, 'may' | 'add'>, groups: Group[], o: { trash: Trash; thumb: Thumb; within?: number }): Promise<{ added: number; failed: number; unknown: number; noCloud: number }>;
    export async function keepInApp(book: UploadBook, refs: Ref[]): Promise<number>;
    ```
    `thumb` is main's `thumb` (`main.ts:640`), the one the store already gets as `storeOptions.thumb`.
  - IPC, and the same names on the window's `api`:
    - `uploads-look` (`which`) -> `UploadsLook`, run with `stoppable` as `photos-match` is. A `null` from `stoppable` becomes `{skipped: 'stopped'}`. No helper gives `{skipped: 'not allowed'}`.
    - `uploads-link` (`chosen`) -> number
    - `uploads-add` (`groups`) -> `{ added, failed, unknown, noCloud }`. Main runs these one at a time, on a promise chain of its own (not the store queue).
    - `uploads-keep` (`refs`) -> number
    - `uploads-offer` () -> number: `fresh` when `settings.lookOffered()` is false, otherwise 0. It changes nothing.
    - `uploads-offered` () -> void: sets `lookOffered`.

`lookUp`, in order:
1. With no `UploadBook`, it answers `{skipped: 'not a store'}`. If `may()` isn't `'yes'`, it answers `{skipped: 'not allowed'}`. Either way it writes nothing.
2. `uploads(which)`, grouped by `sum`. A group's representative is its first upload by entry and name.
3. **Records and twins**, for each group, from `adds(sums)` and `twins(sums)`:
   - **An add record:**
     - `'made'` with a `cloud`: the group follows it, as a twin's link.
     - `'made'` with only a `local`: it asks `clouds` once for all such, and follows those that answer. The rest are unsure.
     - `'unknown'`, or a null outcome: the group is looked for like any other, but it can't be `left`. `none` and `near` count as unsure for it.
   - **Linked twins:** it asks `here` for their clouds.
     - In `ids`: the group follows it. All its waiting refs are linked to that cloud with `why` `'twin'`, even where the cloud is already in the same entry.
     - In `missing`: the group is looked for as usual.
     - Neither: the group is unsure.
   - **A kept twin:** the group is kept.
4. **Facts,** for each representative still to look for, one request at a time:
   - A photo gets `print({path: file})`, which gives its print, size and `animated`.
   - A video gets `print({path: file})` for its duration and size.
   - Both get `at` from `facts(file)`.
5. **Candidates,** one entry at a time, each request awaited before the next:
   - The dated uploads of an entry take one `list(from, until, …, { all: true })` over 15 hours either side of the earliest and latest `clock(name)`, as `span` does in `connect.ts`.
   - Undated photos take one `find({w, h}, MAX_SAME_SIZE + 1)` per distinct size. If that gives more than `MAX_SAME_SIZE`, those uploads are unsure, and nothing is printed for them.
   - Undated videos take one `find({dmin, dmax}, MAX_SAME_SIZE + 1)` per distinct duration, ±0.5 seconds.
   - Every item listed is a candidate. Its `here` is the set of groups with an entry in which its cloud is already linked, out links included.
6. **Prints:**
   - A photo candidate gets `print({id})` only when it fits by kind and time or size, and only once per lookup. An edited one also gets `print({id, original: true})`.
   - Video candidates aren't printed.
   - Prints are asked for 4 at a time, with `signal`, and `heard` counts them. A print that fails marks the candidate `unread`.
7. `matchUploads` over the representatives.
8. **Settling:**
   - For each sure one and each group that follows, it makes a small picture of each photo that has none with `thumb(file)`. A failure makes that group unsure.
   - A Live Photo clip (by `joinLive`'s rule, among this batch's uploads) whose still is linked here goes into `keep`.
   - Then it asks `may()` once more. Anything but `'yes'` answers `{skipped: 'not allowed'}`.
   - Then one `settle()`, with `signal`, holds the links (with the item's size and place, and `why` `'sure'` or `'twin'`) and the keeps.
   - A stopped lookup answers `{skipped: 'stopped'}`, with nothing written.
9. **The answer:**
   - Near ones become `NearUpload`s, in the shape Connect to Photos uses, with the items' `cloud`, `name`, `taken`, `size` and `why`.
   - `none` ones are `left`, as groups, and unsure ones are `unsure`.

`linkChosen`:
1. It asks `may()`, then `here` for every chosen cloud.
2. It links, with `why` `'chosen'`, only those in `ids`. The rest stay waiting.
3. It makes the small pictures, then one `settle()`.

`addToPhotos`:
1. It asks `may()` once. If that isn't `'yes'`, it adds nothing and fails them all.
2. For each group in turn:
   - It calls `claim(sum, now)`. A null answer is skipped: that sum is linked, kept, or being added.
   - It calls `photos.add(file, kind, name, within)`, where `name` is the name without the stamp in front.
   - **With a `local`:** it writes `added(sum, {local, cloud})` at once.
     - With a `cloudId`, it then makes the small pictures and `settle()`s the links of every claimed ref with `why` `'added'` and `local`. A link that fails here is linked by the next lookup, through step 3.
     - Without one, it counts the group in `noCloud`.
   - **Rejected with `sure: true`:** it writes `added(sum, {failed: true})`, and counts the group in `failed`.
   - **Any other rejection** (a timeout, the helper ending): it writes `added(sum, {unknown: true})`, counts the group in `unknown`, and stops the rest of the batch, which stays waiting.

`main.ts`:
- It logs the lines in the Global Constraints.
- It calls `fillSmalls()` after any link, and sends nothing to the window.
- `photosState` sets `waiting` and `fresh` from `waiting()`.

- [ ] **Step 1: Write the failing tests** in `test/unit/uploads.test.ts`, with a store, the fake helper, and a `thumb` that copies the file:
  - **Finding:**
    - `an upload that is in Photos is linked`: the library has an item made from the same bytes, taken at the time in the upload's name. One `lookUp` links it, with a small picture and a Trash copy, and answers `found: 1`.
    - `a near one is offered and nothing is linked`: the item's print is between `SURE` and `NEAR`. The answer has one `near` with the item's cloud, and the row is still waiting.
    - `one not in Photos is left`.
    - `an undated photo is found by its size`: `asked.txt` has a `find` with `w`, `h` and `limit`, and no `from`.
    - `too many of one size is unsure`: 401 items of the upload's size. No `print` by id is in `asked.txt`.
    - `a video is never linked by itself`: one at the same moment and length is near.
    - `places that disagree keep it from being sure`: the upload's file has GPS far from the item's (a fixture with a location, such as the phone fixtures).
  - **The same picture twice:**
    - `files with the same sum go together`: two copies in one entry and one in another, all waiting. `asked.txt` holds one `print` by path, and all three are linked to the one cloud.
    - `one already linked elsewhere follows its link`: an earlier upload of the same bytes is linked in another entry, and its cloud resolves. The new one is linked to that cloud, with no `list`, `find` or `print` in `asked.txt`.
    - `a twin whose link is gone is looked for`: the twin's cloud is `missing` in the library, and the upload is `left`. With the twin's cloud `unsure` in the fake, the group is unsure.
    - `one whose twin was kept is kept`.
    - `a resized copy of a photo the entry already has is near, not left`, with `why` `'here'`.
    - `two dialogs, one file, one add`: the same bytes are added to two entries, each looked up, then `addToPhotos` for each group. `asked.txt` holds one `add`, and both rows are linked.
  - **What can't be seen:**
    - `an unreadable candidate makes it unsure`: the true item is `unreadable`, and a lookalike is readable. The upload is in `unsure`, with nothing linked and nothing left.
    - `an item with no cloud id makes it unsure`.
    - `without full access nothing happens`: for `'some'`, `'no'` and `'ask'`, `{skipped: 'not allowed'}`, with every row unchanged.
    - `access taken away before the settle writes nothing`: `may` becomes `'some'` while prints are being made.
    - `a stopped lookup writes nothing`: abort during the fake's `slow` list. `{skipped: 'stopped'}`, with no link and no keep, twins included.
    - `a stop while the settle waits for the queue writes nothing`: hold the queue with another write, abort, then let it go.
  - **Changes during a lookup:**
    - `a photo taken out while it is looked for isn't linked`: `trashPhotos` runs while the fake's `list` is slow. The row is gone and nothing is linked.
    - `a replacement of the same bytes is untouched`: the row is removed, and the same file is added again, while the lookup is slow. The new row is still waiting, with its file.
    - `a chosen item deleted from Photos isn't linked`: remove the item from `library.json` before `linkChosen`. The row keeps its file and is waiting.
  - **Adding:**
    - `adding puts it in Photos once and links it`: `addToPhotos` for two groups. `library.json` has two new items, every ref is linked to them, and `asked.txt` holds two `add`s.
    - `two adds at once send one`: two `addToPhotos` calls for one group, started together. `asked.txt` holds one `add`.
    - `an add whose answer was lost is never sent again`:
      - With `addLost` and a short `within`, the record is `unknown`, and a second `addToPhotos` sends nothing.
      - A `lookUp` that finds it (with `addTaken` at the name's time) links it.
      - With no `addTaken`, the item doesn't fit, and the upload is unsure, never left.
      - Count the `add`s in `asked.txt`: one.
    - `an add with only a local id is linked by the next lookup`: with `addNoCloud`, `lookUp` asks `clouds` and links it.
    - `a link that failed after a successful add is made by the next lookup`: make `thumb` throw once. The record is `made` with a cloud, and the next `lookUp` links it with no `add`.
    - `a sure failure lets it be added later`: with `addFails`, the record is gone and the photo is waiting.
    - `losing access half way stops adding`: `may` becomes `'some'` after the first `add`. One is added. The rest stay waiting, with no records.
    - `an add left unfinished by a quit is unknown`: a record with a null outcome; reopen the store; `lookUp` treats it as unknown.
  - **Keeping and Live Photos:**
    - `keepInApp keeps them, and they aren't waiting any more`.
    - `a Live Photo's clip goes with its still`: a still and its clip (by `joinLive`'s rule) are added together, and the still is in Photos. The still is linked and the clip is kept.
  - **Choosing:**
    - `linkChosen links a whole group`.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/unit/uploads.test.ts`
Expected: FAIL, with no `uploads.ts`.

- [ ] **Step 3: Implement** `uploads.ts`, then the IPC, the API, `lookOffered`, `photosState`'s counts and the log lines.

- [ ] **Step 4: Run everything that is quick**

Run: `npm run lint && npm run typecheck && npm test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/main src/shared/types.ts src/preload test/unit/uploads.test.ts
git commit -m "feat(photos): look up uploads, add, keep"
```

---

### Task 5: The window: lookup after adding, the question, and the offer

**Files:**
- Create: `src/ui/owner/same-photo.ts`, `src/ui/owner/uploads.ts`, `test/e2e/uploads.test.ts`
- Modify:
  - `src/ui/owner/photos-dialogs.ts`:
    - The chooser moves out.
    - `working`, `progress` and `things` are exported.
    - Connect gains its line, and its words before macOS asks.
  - `src/ui/owner/form.ts:660-725` (after adding)
  - `src/ui/owner/owner.ts` (the offer after the first load)
  - `src/ui/owner/owner.css`
  - `test/e2e/app.ts` (stores whose photos aren't waiting)

**Interfaces:**
- Consumes: the API from Task 4.
- Produces:
  - **The chooser,** in `same-photo.ts`:
    ```ts
    chooseSame<T extends { folder: string; name: string; like: NearPhoto['like'] }>(d, all: T[], how: {
      decide(p: T, cloud: string | null): Promise<void>;
      undecide(p: T): Promise<void>;
      leave(): void;
      done(): void;
    })
    ```
    - It holds `many`, `one`, `WHY` (with `here`), `placeOf`, `inPhotos` and `small`, moved from `connectDialog` unchanged except for the callbacks.
    - `connectDialog` calls it with `api.photosDecide`, `api.photosUndecide`, its own `leave`, and `last` as `done`. Connect to Photos looks and acts as before, and its e2e tests pass unchanged.
    - This move is its own commit, `refactor(photos): share the same-photo chooser`.
  - **The lookup,** `lookDialog(which: Spot[] | 'waiting'): Promise<void>` in `uploads.ts`. It resolves when the flow is over, however it ends.
    1. A `working()` dialog with the status `Looking in Photos`, and Stop.
    2. `api.uploadsLook(which)`.
       - `skipped` closes it with nothing said, except `failed`, which uses `problem()`.
       - `found` alone closes it, after `note()` with the found line.
    3. With `near`, it calls `reload()`, so the photos here have their pictures, then `chooseSame`.
       - `decide` only remembers the answer, and `undecide` forgets it.
       - The chosen ones go to `api.uploadsLink` in one call when the chooser is done or left, or when the dialog closes in any other way (its `closed` callback).
       - "None of these" goes to the question with `left`.
       - Skipped ones stay waiting.
    4. With anything for the question, the batch question in the Global Constraints. It shows up to 12 of their small pictures, one per group, then `and <n> more`.
       - `Add to Photos` calls `api.uploadsAdd` with the groups, then shows the failure line if any failed or weren't known.
       - The other button calls `api.uploadsKeep` with every ref.
       - Closing the dialog leaves them waiting.
    5. With `unsure`, its line and buttons. Keep calls `api.uploadsKeep`. `Look again later` leaves them waiting.
    6. It calls `reload()` when anything changed.
  - **The form:**
    - It gathers the names from `a.names` across every chunk of five, leaving out the nulls, as one `Spot` each.
    - In store mode, when any were added, it runs the existing `duplicatesDialog` first, while the files are still here. Then it awaits `lookDialog(spots)`, leaving out any that `duplicatesDialog` took away.
    - Both run after `accept(loaded)`.
  - **Connect to Photos** shows its line and button when `s.may === 'yes'` and `s.waiting > 0`. The button closes the dialog and awaits `lookDialog('waiting')`.
  - **The offer:** `owner.ts`, after the first successful load in store mode, calls `api.photosState()`.
    - With `may === 'yes'`, it asks `api.uploadsOffer()`.
    - With `n > 0`, it shows the post-move offer. Once she answers it, `api.uploadsOffered()` is called, and `Look for them` awaits `lookDialog('waiting')`.
    - With `n` 0, `api.uploadsOffered()` is called straight away.
    - Closing the window while the offer shows leaves it for the next launch.
  - The `Recommended` tag is a `span.tag` beside the button text, styled with the theme's tokens, light and dark.
  - The e2e helpers mark every photo of a test store as `app_only` once it is made, so a test starts with nothing waiting. A test that wants waiting photos makes them itself.

- [ ] **Step 1: Write the failing e2e tests** in `test/e2e/uploads.test.ts`, in store mode with the fake helper.
  - Files go in through the form's file input (`setInputFiles`).
  - The dated fixture is `test/fixtures/phone-on-its-side.heic`. First assert its time with `takenAt`, as `test/unit/phone.test.ts` does, then seed the fake with an item at that moment.
  - Every fake item that a chooser or tile shows has a JPEG `small:`, since `/asset/` serves it as it is.

  The tests:
  - `an upload that is in Photos becomes a link and keeps no copy`:
    - After Save there is no question.
    - The tile shows from Photos, and the store row has a `cloud`, no `own` and a small picture.
    - A restart with `may: 'no'` still shows its small picture.
  - `one not in Photos is asked about once, and Add to Photos adds it`:
    - Two new files lead to one question, with the title, both lines in their plural form, both buttons and the `Recommended` tag.
    - Add to Photos puts two items in `library.json` and links both rows. Connect to Photos shows no waiting line.
  - `Keep it in this app only keeps the file and doesn't ask again`:
    - The singular words.
    - After Keep, the row is `app_only`, with its file.
    - A restart asks nothing, and Connect shows no waiting line.
  - `a near one is shown side by side`: the item's print is set between `SURE` and `NEAR` in `library.json`.
    - "Which one is it?" shows both pictures loaded (`naturalWidth > 0`).
    - "It's this one" links it.
    - In a second run, "None of these" leads to the question.
    - In a third run, "It's this one" and then Escape still links it.
  - `adding in chunks with one that fails looks up the rest`: seven files, one of them not a photo. The question counts six.
  - `closing the question leaves them waiting`: Escape on the question. Connect to Photos then shows `1 photo or video is only in this app, not in Photos.`, and Look for them asks the question again.
  - `one the app can't tell about can be kept`: its item is `unreadable`. The unsure line shows. Keep makes it `app_only`.
  - `without full access nothing is asked`: with `may: 'some'`, Save adds the file and asks nothing. The row is waiting, and Connect shows no waiting line.
  - `after the move, the app offers once to look`:
    - A light folder with one file in `All images` that has no link is moved with the move page.
    - Going on to the timeline shows `Look for these in Photos?`.
    - Not now. A restart shows no offer, and Connect to Photos shows the waiting line.
    - In a second test, the app is closed while the offer shows. The next launch shows it again.
    - In a third, a move with no such file shows no offer, and a later upload left waiting never brings one.
  - `Connect to Photos asks with the new words`: the line before macOS asks is the one in the Global Constraints.
  - `test/e2e/photos-library.test.ts` must pass unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build && PETSITS_HIDDEN=1 node --test --test-concurrency=1 test/e2e/uploads.test.ts` (sandbox off)
Expected: FAIL, with no question and no offer.

- [ ] **Step 3: Implement** `same-photo.ts`, and commit the move once Connect's tests are green. Then do `uploads.ts`, the form, Connect's line and words, the offer, the e2e helper and the CSS.

- [ ] **Step 4: Run everything**

Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e` (sandbox off)
Expected: all pass, except the known `publish.test.ts` "a long group shows five sits and the rest when asked" (to-do 35).

- [ ] **Step 5: Commit**

```bash
git add src/ui test/e2e
git commit -m "feat(photos): ask about uploads once"
```

---

## Before merge

1. **Calibration.** Ross runs `node scripts/prints.ts` at his Mac and pastes its report.
   - `SURE` is set where no pair of different photos falls within it, with room to spare, and where the false-link count over whole pools, with and without the true item, is 0.
   - `NEAR` stays above nearly every pair of the same photo.
   - If the two overlap, no setting can be sure. Then those cases stay near, and the choice is made with Ross.
   - The values go into `similar.ts`. The unit tests follow them by themselves; the fixture test is checked again, and never decides the value.
2. **A dry run** on Ross's Mac, with a build of this branch and the dry store from plan 3, checks each of these:
   - An emailed copy of a photo in his library is found and linked.
   - An undated PNG screenshot is found by its size, and a video by its length (near).
   - A new picture from the web is asked about, and Add to Photos puts it in Photos once and links it. This shows whether the cloud id comes back at once.
   - An added JPEG whose time came from EXIF `DateTime` is found again by a second lookup.
   - The added item's cloud id still resolves the next day.
   - A print by id of an item that is only in iCloud, with Optimize Mac Storage on, works or makes the upload unsure.
   - Keep keeps one.
   - The offer for files that came across in the move is shown once.
