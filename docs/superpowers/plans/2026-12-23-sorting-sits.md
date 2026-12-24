# Sorting the sits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A red Remove photos mode, Share wording and buttons everywhere, a Write captions shortcut, and a family-only done / skipped / pending status for each sit with timeline marks, a filter and "next pending".

**Architecture:** Status is a `Status` column in `timeline.csv`, read into `OwnedEntry` by `src/main/library.ts`, written by a new `setStatus` in `src/main/save.ts`, with the pure rules in a new `src/shared/status.ts`. The friends' build never sees it: everything that shows status or removes photos is reached through new hooks on `Owner` (`src/ui/core/state.ts`), implemented in new owner modules `src/ui/owner/status.ts` and `src/ui/owner/remove.ts`, with their styles in `src/ui/owner/owner.css`. The removal mode lives in the sit page's existing marking code (`src/ui/core/story-page.ts`), which becomes a mode with two kinds: tags and remove.

**Tech Stack:** TypeScript, Electron 45, no UI framework (`h()` from `src/ui/core/dom.ts`), `node:test` unit tests, Playwright end-to-end tests.

**Spec:** `docs/superpowers/specs/2026-12-23-sorting-sits-design.md`

## Branches

Four branches, each merged to `main` before the next starts, each a feature that works alone:

| Branch | Tasks | What it delivers |
| --- | --- | --- |
| `feat/share-wording` | 1, 2 | Share colours, wording and the Edit page's Share button |
| `feat/remove-photos` | 3 | The Remove photos mode; the Edit page's bin tick boxes go |
| `feat/write-captions` | 4 | Write captions |
| `feat/sit-status` | 5, 6, 7 | Status in the folder, the status bar, timeline marks, next pending, the filter |

## Global Constraints

- Nothing from `src/ui/owner` may reach the friends' build; `scripts/build.mjs` fails the build if it does. Code in `src/ui/core` reaches owner features only through `app.owner`. Owner-only styles go in `src/ui/owner/owner.css`, which friends' copies don't load.
- `src/shared/share-data.ts` must not gain status, and nothing about status may appear in a shared copy, the web site, an offline copy or a printed book.
- Colours come from `src/shared/themes.ts` only. Text at least 4.5:1, control edges at least 3:1, in all five themes. Colour is never the only sign of anything.
- Wording: plain words. "Select", "selected" and "selecting" never describe photos in anything the family reads. Selecting words in a story ("select them and press Just for us") stays. The folder `Selected images` and code names (`selected`, `setSelected`, `selectButton`) keep their names.
- Captions are never asked for. Nothing says a photo lacks one.
- Everything works without a mouse. Key bindings the `?` list should show are registered with `useKeys`; a key that a focused button already handles natively is registered with `elsewhere: true` (`src/ui/core/keys.ts:12`) so it is listed without being intercepted.
- The end-to-end tests run the built app from `dist/`. Every targeted e2e run starts with `npm run build &&`.
- Branch `test/hidden-app` (the e2e suite running the app hidden) is merged to `main` before the first branch here starts.
- Before each merge run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:site` and `npm run test:e2e`.
- Commits follow `~/.claude/rules/commit-messages.md`: `type(scope): brief description`, lower case, at most 52 characters, optional lower-case `- ` bullets, no trailers.

## Review Focus

- **Several status changes in a row, then an edit or a delete of another sit, all without a reload.** No false clash, no refusal. Tests: Task 5 `two sits in a row from one read`; Task 6 `mark two, then edit a third and delete one`.
- **An entry with no row in `timeline.csv` (a folder added by hand).** No status bar, no mark, not counted; `setStatus` refuses it without adding a row. Test: Task 5 `a folder without a row can't be given a status`.
- **Marks in the removal mode, then anything that redraws the page**: arrow keys, the app bar, the view switcher, Settings' story view, the window regaining focus, Done, Escape. It asks first; Cancel keeps the marks. Test: Task 3 `leaving with marks asks first`.
- **A photo that becomes shared after being marked for removal**, before the Trash is confirmed. It is left alone and reported, never trashed with its shared copy. Test: Task 3 `a photo shared meanwhile is kept`.
- **Write captions while unsharing**, down to none shared. The button goes; nothing opens an empty viewer. Test: Task 4 `the button follows the shared count`.

---

### Task 1: Colours for sharing and removing (branch `feat/share-wording`)

**Files:**
- Modify: `src/shared/themes.ts` (`Tokens` and all five themes), `src/ui/owner/owner.css` (`.viewer .tick` to tokens)
- Test: `test/unit/themes.test.ts`

**Interfaces:**
- Produces tokens `shared`, `onShared`, `remove`, `onRemove`, `removeWash`, which become `--shared`, `--on-shared`, `--remove`, `--on-remove`, `--remove-wash` through `kebab` (`src/ui/core/state.ts:96`). `shared` is a shared tile's border and its button; `remove` the removal bar's edge and its Trash button; `removeWash` the bar's background.

- [ ] **Step 1: Add the pairs to the contrast test.** `TEXT`: `['onShared', 'shared']`, `['onRemove', 'remove']`, `['ink', 'removeWash']`. `SHAPES`: `['shared', 'sheet']`, `['shared', 'paper']`, `['remove', 'removeWash']`, `['remove', 'paper']`. Also a check of `shared` against the viewer's fixed background `#0c1110` (`src/ui/core/style.css:1651-1655`) at 3:1, since the viewer's Shared button sits on it.
- [ ] **Step 2: Run and see it fail.** `node --test test/unit/themes.test.ts`: FAIL, tokens undefined.
- [ ] **Step 3: Add the five tokens to `Tokens` and every theme** so every pair passes. Dark themes need a deep red for `remove`, not `warn`'s pale peach. Move `.viewer .tick` to `var(--shared)` / `var(--on-shared)`.
- [ ] **Step 4: Run and see it pass.** `node --test test/unit/themes.test.ts`: PASS for all five themes.
- [ ] **Step 5: Commit.** `feat(themes): colours for shared and removing`

### Task 2: Share, everywhere (branch `feat/share-wording`)

**Files:**
- Modify: `src/ui/owner/owner.ts:62-83` (`selectButton`), `src/ui/core/story-page.ts` (the Selected count, hints, empty text; tile class), `src/ui/owner/book/dialog.ts:147`, `src/ui/owner/duplicates.ts:161`, `src/ui/owner/publish/dialog.ts`, `src/ui/owner/publish/copy.ts`, `src/ui/owner/photos-dialogs.ts`, `src/main/library.ts` (the "selected copy was edited" problem), `src/ui/owner/form.ts` (`drawOld` tiles), `src/ui/owner/owner.css`
- Test: e2e tests that press Select today (`publish`, `share`, `phone`, `look`, `book`, `photos-library` in `test/e2e/`); a new case in `test/e2e/use.test.ts`

**Interfaces:**
- Consumes: `shared`, `onShared` (Task 1).
- Produces: `selectButton(e, m, changed)` keeps its name and signature; text `Share` when off, `Shared` with `icon('check')` when on, `aria-pressed` as now. A shared photo's tile has class `shared` (replacing `on`) on both pages; `.tile.shared` is styled in `owner.css` only.

- [ ] **Step 1: Write the failing e2e case** `share wording and the Edit page's Share button`: on Little Marrow the segment reads `Shared (0)`; a tile's button reads `Share`; pressing it gives `Shared` and class `shared`; in Edit the same tile has a `Shared` button and class `shared`; pressing `Share` on another tile in Edit, then leaving without saving, leaves that photo shared on the sit's page; no text matching `/select/i` in `.photos-head`, `.tile` or the photo section's `.hint` on either page.
- [ ] **Step 2: Run and see it fail.** `npm run build && node --test test/e2e/use.test.ts`: FAIL on `Shared (0)`.
- [ ] **Step 3: Implement.** Change the wording at every file listed, and search for the rest (`grep -rniE "selected|select " src/ui src/main`), leaving story-text selecting alone. On the Edit page add `selectButton(e, m, drawOld)` and the `shared` class to each tile in `drawOld`. **Leave the bin tick boxes and `removeMarked` in place**: Task 3 moves them.
- [ ] **Step 4: Update the e2e tests that pressed `Select`**, then run everything. `npm run test:e2e`: all pass.
- [ ] **Step 5: Commit.** `change(photos): say share, and share from edit`

### Task 3: The Remove photos mode (branch `feat/remove-photos`)

**Files:**
- Create: `src/ui/owner/remove.ts`
- Modify: `src/ui/core/state.ts` (`Owner`), `src/ui/owner/owner.ts` (hook; skip the focus reload while marks exist, `owner.ts:182-184`), `src/ui/owner/form.ts` (remove `label.bin`, `marked`, `trash`, `removeMarked`, and the "Tick any you want to remove" hint), `src/ui/core/story-page.ts:150-360`, `src/main/save.ts` (`trashAll` option), `src/main/main.ts`, `src/preload/preload.ts`, `src/shared/types.ts` (`Api.trashPhotos`), `src/ui/owner/owner.css`, `docs/design.md`
- Test: `test/e2e/remove.test.ts` (new), `test/e2e/photos-library.test.ts:103-111` (ported), `test/e2e/search.test.ts:21` (scoped), `test/unit/save.test.ts`

**Interfaces:**
- Consumes: `remove`, `onRemove`, `removeWash` (Task 1); `trashWord` from `owner.ts`.
- Produces:
  - `Owner.trash(e: Entry, list: MediaItem[]): Promise<string[]>`, implemented as `trashPhotos(e: OwnedEntry, list: MediaItem[]): Promise<string[]>` in `remove.ts`: `form.ts`'s `removeMarked` moved here (the question listing names, Trash versus "taken out" for photos only in Photos, the note afterwards, `problem()` on failure), minus "This happens now, before you press Save." Returns the names that went. No Undo.
  - `Api.trashPhotos(folder, names, keeper?, keepShared?: boolean)`. With `keepShared`, `trashAll` (`save.ts:318-356`) fails any name that has a copy in `Selected images` with the reason `It is shared now, so it was left.` instead of trashing both. The duplicates dialog's call (with `keeper`) is unchanged.
  - In `story-page.ts`, `let marking = false` becomes `let mode: null | 'tags' | 'remove' = null`; `videos` becomes a function of `e.media` so lists stay right after a removal.

Behaviour with `mode === 'remove'`, from the spec's "Removing photos" section:
- The list switches to All. The head has class `photos-head removing`: `Removing photos: N marked` (role status), **All or none**, the Trash button (hidden at 0), **Done**.
- The Trash button reads `Move N to the Trash`, or `Take N out` when every marked photo is only in Photos (the rule at `form.ts:508-510`).
- Shared tiles have `aria-disabled="true"` and say `Shared, can't remove`. Clicks, Shift-runs and All or none skip them; All or none compares marks against the markable photos.
- A click only marks (class `marked-remove`, bin badge, greyed); it never opens the viewer.
- Marking uses the tile button's own click, with `k.shiftKey` for runs, so Space, Enter, Shift+Space and Shift+Enter work natively. They are registered with `useKeys('Removing photos', …, { elsewhere: true })` so `?` lists them, and the layer is released on Done and in the page's cleanup.
- While N > 0: `app.mayLeave` asks `Leave without removing the N marked photos?` (keeping them is the filled button); Done and Escape ask the same; the view switcher (`story-page.ts:53-61`) is disabled; the Story page's ArrowLeft/ArrowRight do nothing; the focus reload is skipped.
- Hint: `Click photos to mark them. Hold Shift for a whole run. Click again to unmark.` With every photo shared: `Every photo here is shared. Stop sharing one to remove it.`

- [ ] **Step 1: Write the failing tests.**
  - Unit, `save.test.ts`: `keepShared leaves a photo that is shared`: share a photo, `trashPhotos(lib, F1, [name], undefined, true)` gives `failed: [{ name, why: 'It is shared now, so it was left.' }]` and both files stay.
  - E2e, `remove.test.ts` on Little Marrow (six items, tile 2 shared first):
    - `marking, runs and the shared photo`: **Remove photos**; `Removing photos: 0 marked`; click tile 1, Shift-click tile 4: `3 marked`; tile 2 unmarked and says `Shared, can't remove`; clicking a marked tile unmarks it; All or none twice ends at `0 marked`; no `dialog.viewer-dialog[open]` after clicks or keys.
    - `moving to the Trash`: mark 2, the button reads `Move 2 to the Trash`; the question names both and mentions the Trash; Cancel keeps them; confirm: the harness's Trash stub got both, the note says `2 photos moved to the Trash`, `0 marked`.
    - `a photo shared meanwhile is kept`: mark tile 3, share it through the API (`r.page.evaluate(() => window.petsits.setSelected(...))`), confirm the Trash: the file stays, a note names it as shared.
    - `leaving with marks asks first`: mark 1, then in turn: ArrowRight (stays), app bar Timeline (asks; Cancel keeps the mark), the view switcher (disabled), Escape (asks), Done (asks); finally confirm leaving.
    - `every photo shared: nothing to mark`: hint says so, All or none leaves `0 marked`, no Trash button.
    - `keyboard`: Tab to a tile, Space marks, Shift+Enter on a later tile marks the run, `?` lists the mode's keys, Escape with no marks leaves the mode and the `?` list no longer has them.
    - `faults(page)` is `[]` in the mode.
  - Port `photos-library.test.ts:103-111` to the mode: mark the Photos-only item, the button reads `Take 1 out`, confirm, and keep its on-disk assertions (the link marked `out`, the item still gone after reload).
  - Scope `search.test.ts:21`'s `button('Done')` to `.photos-head` with an exact name.
- [ ] **Step 2: Run and see them fail.** `npm run build && node --test test/unit/save.test.ts test/e2e/remove.test.ts`: FAIL.
- [ ] **Step 3: Implement** as above. **Remove photos** sits beside **Tags and pets** in `usualHead()` (owner only). `docs/design.md` "Photos": "Sharing is one click and never opens anything. Removing many photos is its own mode, with a red bar, until Done; shared photos can't be removed in it. Tags and pets for many photos at once are behind their own button…".
- [ ] **Step 4: Run and see them pass.** `npm run build && node --test test/unit/save.test.ts test/e2e/remove.test.ts test/e2e/photos-library.test.ts test/e2e/search.test.ts && npm run test:e2e`: all pass.
- [ ] **Step 5: Commit.** `feat(photos): a mode for removing photos`

### Task 4: Write captions (branch `feat/write-captions`)

**Files:**
- Modify: `src/ui/core/viewer.ts` (`Options`, focus at line 264), `src/ui/core/story-page.ts` (`usualHead()` and `refresh()`)
- Test: `test/e2e/use.test.ts`

**Interfaces:**
- Produces: `Options.caption?: boolean` on `viewer()` / `viewShots()`. When true and the owner's About box exists, the viewer focuses its caption input (`#caption`) instead of `full`.

- [ ] **Step 1: Write the failing e2e tests.**
  - `write captions steps through every shared item`: share three items including the video; switch to Shared; **Write captions**; `#caption` has focus; type `First` and Enter; the second item shows with `#caption` focused; Enter through the video; reopening the sit shows the captions under the tiles.
  - `the button follows the shared count`: with nothing shared there is no **Write captions**; share one: it appears; unshare it while on Shared: it goes.
- [ ] **Step 2: Run and see them fail.** `npm run build && node --test test/e2e/use.test.ts`: FAIL.
- [ ] **Step 3: Implement.** In `usualHead()`, when `now() === 'selected'`, `app.owner`, and `chosen(e).length > 0`, a `btn small main` **Write captions** calling `viewer(e, chosen(e), chosen(e)[0], { changed: refresh, caption: true })`. `refresh()` redraws the head when the shared count crosses zero. In `viewShots`, focus the About box's input when `caption` is set, else `full` as now.
- [ ] **Step 4: Run and see them pass.** `npm run build && node --test test/e2e/use.test.ts`: PASS.
- [ ] **Step 5: Commit.** `feat(photos): write captions for the shared ones`

### Task 5: Status in the folder (branch `feat/sit-status`)

**Files:**
- Create: `src/shared/status.ts`
- Modify: `src/shared/types.ts` (`OwnedEntry`, `Api`), `src/main/library.ts:223-256`, `src/main/save.ts` (new `setStatus`), `src/main/main.ts` (IPC `set-status`), `src/preload/preload.ts`, `docs/files.md`
- Test: `test/unit/status.test.ts` (new), `test/unit/save.test.ts`, `test/unit/light.test.ts`, `test/unit/sharing.test.ts`

**Interfaces:**
- Produces:
  - `type Status = 'pending' | 'done' | 'skipped'` in `src/shared/status.ts`.
  - `readStatus(cell: string): { status: Status; on: string }`: `'Done 2030-02-24'` gives `{ status: 'done', on: '2030-02-24' }`, `'skipped'` gives `{ status: 'skipped', on: '' }`, anything else `{ status: 'pending', on: '' }`. The word is case-insensitive.
  - `statusCell(status: Status, on: string): string`: `'Done 2030-02-24'`, `'Skipped 2030-02-24'`, `''` for pending; without `on`, just the word.
  - `hasStatus(e: OwnedEntry): boolean`: false when `e.row` is null; true for every `Sit`; true for `Between` and `Home` only when `e.media.length > 0 || e.story.trim() !== ''`.
  - `nextPending(entries: OwnedEntry[]): OwnedEntry | null`: earliest `start` (then `end`) among `hasStatus(e) && e.status === 'pending'`.
  - `statusCount(entries: OwnedEntry[]): Record<Status, number>` over entries with `hasStatus`.
  - `OwnedEntry` gains `status: Status` and `statusOn: string`; rowless entries get `'pending'` and `''`.
  - `Api.setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string): Promise<RowKey>` returns the row's new key.

`setStatus(library, was, status, on)` in `save.ts`, as `setStatus = oneAtATime(setStatusOne)`:
- Throws `This entry’s line in timeline.csv was changed somewhere else, so its status wasn’t saved.` when `was.row` is null or the row isn't found by `i` and `raw`, then by `raw` alone.
- When the `Status` column is missing, adds **only the header cell** (append to the header record directly) and lets `C.set` pad the one row it writes (`csv.ts:86`). No other row's text changes, so other entries' keys stay valid. Don't use `C.addColumns`, which pads every row.
- Re-reads the file just before writing and throws `timeline.csv was changed somewhere else while saving, so the status wasn’t saved. Please try again.` if it differs from what was read (the check at `save.ts:229-232`).
- Backs up `timeline.csv` at most once per ten minutes of status changes, as `change-details.ts:17-41` does for photo details.
- Returns `{ i: row.i, raw: C.rawOf(table, row.rec) }`.
- Not added to `FieldName` or `COLUMN`. The IPC handler awaits `finishDelete()` first, as `save-entry` does (`main.ts:397-399`).

- [ ] **Step 1: Write the failing tests.**
  - `status.test.ts`: `reading and writing a status` (the `readStatus` / `statusCell` cases above as assertions); `which entries have a status, and which is next` (a Sit, an empty Home, a Between with a story, a rowless folder: `hasStatus` gives `[true, false, true, false]`; `nextPending` skips done and skipped and picks the earliest; `statusCount`).
  - `save.test.ts`:
    - `a status goes in its own column and comes back`: done on F1 with `2030-02-24`; `readLibrary` gives it back; the header ends with `Status`; **every other line of the file is byte-for-byte unchanged**; one backup.
    - `two sits in a row from one read`: keys from one `readLibrary`; `setStatus` on F1, then on F2 with F2's original key: both succeed.
    - `a status change then an edit save: no clash`: the returned key lets `saveEntry` with a changed place succeed; the old key gives a conflict.
    - `a folder without a row can't be given a status`: rejects; the file is unchanged.
    - `a change made elsewhere during the save isn't overwritten`: wrap `writeSafely` or use a hook so the file changes between read and write; `setStatus` rejects and the other change survives.
    - `backups: one per ten minutes`: three status changes in a row make one backup folder.
  - `light.test.ts`: `a light folder keeps each sit's status`.
  - `sharing.test.ts`: `status never reaches a shared copy`: an entry with `status: 'done'`, `statusOn: '2030-02-24'`; the `shareData` result has no `status` or `statusOn` key anywhere and no `Done 2030-02-24`.
- [ ] **Step 2: Run and see them fail.** `node --test test/unit/status.test.ts test/unit/save.test.ts test/unit/light.test.ts test/unit/sharing.test.ts`: FAIL.
- [ ] **Step 3: Implement** as above. `docs/files.md` gets a "Status" section after "Just for us": the column, its values, family only, kept untouched by older versions as they keep unknown columns.
- [ ] **Step 4: Run and see them pass.** `node --test test/unit/*.test.ts && npm run typecheck`: all pass.
- [ ] **Step 5: Commit.** `feat(status): keep each sit's status in the folder`

### Task 6: The status bar, timeline marks and next pending (branch `feat/sit-status`)

**Files:**
- Create: `src/ui/owner/status.ts`
- Modify: `src/ui/core/state.ts` (`Owner`), `src/ui/owner/owner.ts`, `src/ui/core/story-page.ts` (bar under the heading), `src/ui/core/timeline-page.ts` (`row()` and the top of the page), `src/ui/owner/owner.css`, `docs/design.md`
- Test: `test/e2e/status.test.ts` (new)

**Interfaces:**
- Consumes: Task 5's `Status`, `hasStatus`, `nextPending`, `statusCount`, `Api.setStatus`.
- Produces on `Owner`:
  - `statusBar(e: Entry): Node | ''`: `''` unless `hasStatus`. Pending: **Mark as done** (main) and **Skip for now**. Done: `Done on 24 December` (via `longDay`; `Done` with no date) and **Set back to pending**, plus **Go to the next pending sit** when there is one. Skipped: `Skipped for now` and **Set back to pending**. A press calls `api.setStatus(was, status, today)` (`today` is the local `YYYY-MM-DD`), then sets `e.status`, `e.statusOn`, `e.row` from the result, calls `remember()`, redraws the bar and keeps focus on its first button.
  - `statusMark(e: Entry): Node | ''`: `''` unless `hasStatus`; `span.mark` reading `To do`, `Done` (with `icon('check')`) or `Skipped`.
  - `nextPendingButton(): Node | ''`: **Go to the next pending sit** beside `N of M still to do` (from `statusCount`), going to `nextPending(...)` via `go({ page: 'story', id, from: 'timeline' })`; with nothing pending, `Every sit is done or skipped.` and no button.

- [ ] **Step 1: Write the failing e2e tests** in `test/e2e/status.test.ts`:
  - `marking a sit done and back`: **Mark as done** on Little Marrow; the bar says `Done on` today; `timeline.csv` in `r.family.root` has the `Status` column with `Done <today>` on that row and every other line unchanged; the Timeline row shows `Done`; **Set back to pending** empties the cell.
  - `mark two, then edit a third and delete one`: mark Little Marrow done, **Go to the next pending sit**, mark it done; open a third sit's Edit, change its place, Save: no clash; delete one of the done sits: no error.
  - `skipped is passed over by next pending`: skip the earliest; **Go to the next pending sit** opens the next earliest pending; the count is right.
  - `entries with nothing to sort have no status`: North Coast and Millbrook show no bar and no mark and aren't counted.
  - `status never reaches friends`: mark a sit done; save an offline copy all the way through (the full flow in `share.test.ts:78`, with a date range that includes the fixture); the marked sit is in `files/data.js`; `data.js` has no `status` or `statusOn` key and no `Done <today>`; the friends' page shows no status bar or mark.
- [ ] **Step 2: Run and see them fail.** `npm run build && node --test test/e2e/status.test.ts`: FAIL.
- [ ] **Step 3: Implement** `status.ts` and the hooks; `story-page.ts` appends `app.owner?.statusBar(e)` under the heading; `timeline-page.ts` adds `app.owner?.statusMark(e)` in `row()` and `app.owner?.nextPendingButton()` above the search box. `docs/design.md` "Where things go" describes the status bar.
- [ ] **Step 4: Run and see them pass.** `npm run build && node --test test/e2e/status.test.ts && npm run test:e2e`: all pass.
- [ ] **Step 5: Commit.** `feat(status): done, skipped and next pending`

### Task 7: The status filter (branch `feat/sit-status`)

**Files:**
- Modify: `src/ui/owner/status.ts`, `src/ui/core/state.ts` (`Owner`), `src/ui/core/timeline-page.ts` (`found()`, the Filters panel, chips, `draw()`, `photosIn()`, the count line, Clear all, Show everything)
- Test: `test/e2e/status.test.ts`, `test/e2e/book.test.ts`

**Interfaces:**
- Consumes: Task 6's hooks; `statusCount`.
- Produces on `Owner`: `statusFilter: { picker(changed: () => void): Node; keeps(e: Entry): boolean; on(): boolean; says(): string; clear(): void }`. The value (`'all' | Status`) lives in `status.ts` and is kept across pages, as `filters` is. `picker` draws **Status: All / Pending / Done / Skipped** with counts using `choice()` from `dom.ts`. `keeps(e)` is true for all when `'all'`, else only `hasStatus(e)` entries with that status. `says()` reads after the word "Entries": `still to do`, `marked done`, `skipped for now`.

In `timeline-page.ts`, everything that reads filters also asks `app.owner?.statusFilter.keeps(e) ?? true`: `draw()`, `found()` and `photosIn()`. `found()` returns non-null when `statusFilter.on()` even with no other filter, and adds `says()` to its words. The count line includes `says()`. A chip `Status: Pending` (and so on) calls `clear()`, and so do Clear all (`timeline-page.ts:337`) and Show everything (`:421`).

- [ ] **Step 1: Write the failing e2e tests.**
  - `status.test.ts`, `the status filter`: one sit done, one skipped; Status **Pending**: neither listed; counts `Pending (N)`, `Done (1)`, `Skipped (1)`; chip `Status: Pending`; the count line mentions it; Show as Photos lists only photos from pending sits; Clear all and Show everything both drop it; Status **Done** with a search word combines.
  - `book.test.ts`, `a book of the done sits`: Status **Done** alone; Make a book offers "What Timeline shows"; the preview's `.book-spread` text has the done sit's place and no `Done` status text.
- [ ] **Step 2: Run and see them fail.** `npm run build && node --test test/e2e/status.test.ts test/e2e/book.test.ts`: FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run and see them pass.** `npm run build && npm run lint && npm run typecheck && npm test && npm run test:site && npm run test:e2e`: all pass.
- [ ] **Step 5: Commit.** `feat(status): filter the timeline by status`
