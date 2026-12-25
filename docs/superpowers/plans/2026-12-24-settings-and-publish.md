# Settings and Publish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings is grouped and says where things stand (the site connection, updates), the light folder moves under Advanced with a note on moving Macs, ⌘+ and ⌘− change Text size, and the Publish window says what publishing will do.

**Architecture:** `settingsDialog()` in `src/ui/core/settings.ts` builds seven groups in a fixed order. The family-only groups come from `app.owner.settings()`, which now returns named slots instead of a list. The site status line and the updates line are owner modules. Each keeps one live-region node on the page and changes only its text. The Publish change is wording in `changes()` in `src/ui/owner/publish/dialog.ts`.

**Tech Stack:** Electron 45, TypeScript, no UI framework (`h()` from `src/ui/core/dom.ts`), Biome, `node:test`, Playwright `_electron` for end-to-end tests (run hidden).

**Spec:** `docs/superpowers/specs/2026-12-24-settings-and-publish-design.md` (commit `e20d454`)

## Branches

Each branch works on its own, and they merge in this order:

- `feat/settings-and-publish` (Tasks 1 to 4) holds the design commit `e20d454`.
- `feat/zoom-text-size` (Task 5) is independent of Tasks 1 to 4. It needs only the Text size hint wording, so if it merges before Task 1 it checks nothing about the hint.
- `feat/publish-wording` (Task 6) is independent of the others.

Start each from `feat/sit-status` once the photo plan (`docs/superpowers/plans/2026-12-23-sorting-sits.md`) is complete. That plan changes `settings.ts`, the Publish wording ("selected" becomes "shared") and `owner.css`. For `feat/settings-and-publish`, rebase its design commit onto `feat/sit-status` first. Once the photo branches merge, rebase onto main.

## Global Constraints

- Nothing from `src/ui/owner` may reach the friends' build; `scripts/build.mjs` fails the build if it does. Core code reaches owner features only through `app.owner`.
- Both friends' builds (the offline copy, built with `ON_THE_WEB` false, and `dist/site`, built with it true) have `app.owner` null. Wording that differs between the app and a friends' copy is chosen on `app.owner`, never on `ON_THE_WEB`.
- A friends' copy keeps Colours, Text size, Spacing, Map, Shape of the map, Time at each stop, Open stories as and Shortcuts of one key. It gains none of the web site, updates, Photos or Advanced.
- Colours only from `src/shared/themes.ts`. Text at least 4.5:1 and control edges at least 3:1, in all five themes. Every state has its words, not only a colour. A new colour pair goes into `test/unit/themes.test.ts`.
- Large targets, plain words, never losing anything (README). Nothing in Advanced or the moving note moves, copies or deletes anything.
- No change to what publishing does, or to how the Publish window finds and fixes problems. `siteStatus()` in the main process is not changed.
- Screen order is markup order: groups 1 to 7, whatever the layout.
- A live region (`role="status"`) stays on the page, and only its text changes. A node that is replaced isn't announced (see `src/ui/owner/update.ts:58`).
- E2e tests run the built app hidden. Every targeted e2e run starts with `npm run build &&`. Never run `test/e2e/keys.test.ts` or set `PETSITS_FOCUS_TESTS` while the user is at the Mac. Never use `git stash`, because the stash is shared with the user's other checkouts.
- Commit titles: `type(scope): description`, lower case, at most 52 characters. Bodies are only lower-case `- ` bullets.
- Before each merge: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:site`, `npm run test:e2e`.

## Review Focus

1. **No internet.** Settings opens and works at once without the internet. The status line ends in "Can't reach it" within 10 seconds. Task 2 test: `the site check gives up after ten seconds`.
2. **A late answer.** Settings closes while a check is still running, then opens again. When the old check finally answers, it changes nothing. Task 2 test: `a check that comes back late is ignored`.
3. **Connected, but no password.** The site is connected but friends' password isn't chosen yet. Settings says so rather than "Nothing to do". Task 2 test: `connected but no password yet`.
4. **The ends of Text size.** ⌘+ at Larger and ⌘− at Normal change nothing and break nothing. Task 5 test: `text size stops at either end`.
5. **A friends' copy.** Its Settings has groups 1, 4 and 6, with all eight of their controls, and the Text size hint has no ⌘. Task 1 test: `a friends' copy has its three groups`.

---

### Task 1: Groups, help on every setting, two columns, Advanced (branch `feat/settings-and-publish`)

**Files:**
- Modify: `src/ui/core/settings.ts`, `src/ui/core/state.ts` (`Owner.settings`), `src/ui/owner/owner.ts` (`settings`), `src/ui/owner/photos-dialogs.ts` (`photosSettings`), `src/ui/owner/in-cloud.ts` (`cloudSettings`), `src/ui/core/style.css` (`.settings`)
- Create: `src/ui/owner/advanced.ts`
- Test: `test/e2e/settings.test.ts` (new), `test/e2e/photos-library.test.ts`, `test/e2e/share.test.ts`

**Interfaces:**
- Produces `Owner.settings(): { site: Node; updates: Node; photos: Node; advanced: Node }`:
  - `site` and `updates` are the existing "Your web site" and "Updates" contents, without their `h3`s. Tasks 2 and 3 replace them.
  - `photos` is a `div` holding `photosSettings()` and `cloudSettings()`. Each now draws as a `div.setting` with an `h4` (Photos, iCloud Drive), not as a `section` with an `h3`.
  - Each part takes `shown: () => void` and calls it when its async check makes it visible. `owner.ts` passes a callback that un-hides the Photos group.
  - `advanced` comes from `advancedSettings()`.
- Produces `advancedSettings(): Node` in `src/ui/owner/advanced.ts`:
  - It is a `details` (closed) whose `summary` holds `h3` "Advanced", followed by a `div.setting` for Make a light folder. That setting has the button (`lightDialog`) and the hint "A smaller copy of this folder, for a second Mac that already has the photos in its Photos app."
  - The Make a light folder setting shows only when `photosState().light` is false, as now.
  - Task 4 adds the moving note.
- Core helper in `settings.ts`: `group(title: string | null, rows: Node[], opts?: { class?: string; hidden?: boolean }): Node`.
  - It returns `section.group` (plus `opts.class`) with an `h3` title when `title` is given. Advanced passes `null`, because its `h3` is in the `summary`.
  - It drops only rows that are `''` or null, and never judges by `hidden`, because some rows un-hide later.
  - Each setting is a `div.setting` with an `h4` name, its control and a `p.hint`.
- `photosSettings`: once Make a light folder moves away, a full folder's Connect to Photos hint becomes "Shows the full photos from the Photos app on this Mac." The light-folder hints stay as they are.

The groups, in order, with titles:
1. **Easy to see**: Text size, Spacing, Colours.
2. **Your web site**: the owner's `site`.
3. **Updates**: the owner's `updates`.
4. **Maps and stories**: Map with Shape of the map, Time at each stop, Open stories as.
5. **Photos**: the owner's `photos`. It is drawn with `hidden: true` and un-hidden by `shown`.
6. **Keyboard**: Shortcuts of one key.
7. **Advanced**: `class: 'advanced-group'`, full width.

Groups 2, 3, 5 and 7 exist only when `app.owner` is set. The version and credits line stays at the foot.

New hints (existing hints stay word for word):
- Text size, with `app.owner`: "Makes the words bigger everywhere in the app. ⌘+ and ⌘− do the same from any page."
- Text size, without `app.owner`: "Makes the words bigger everywhere on these pages."
- Colours: with `app.owner`, "Match my computer follows the Mac's light or dark setting." Without it, "Match my device follows this device's light or dark setting." Keep "computer" or "device" matching the label at `settings.ts:37`. Pick that label on `app.owner` too, so the offline copy says "device".
- Open stories as: "How a sit's page is laid out when it opens. Each page can still be switched."

Layout:
- `.settings .groups` is a grid of `repeat(auto-fit, minmax(min(24rem, 100%), 1fr))`. Inside `dialog.wide` (at most 60rem), that gives two columns at 1360 px, one at 900 px, and one on a phone, at every text size.
- `.advanced-group` spans every column (`grid-column: 1 / -1`).
- Cards use `--sheet`, `--line` and the existing spacing tokens.
- Remove the old `.settings section` border rule (`style.css` near 1966), or scope it to `.settings .group`.

- [ ] **Step 1: Write the failing tests** in `test/e2e/settings.test.ts`:
  - `settings come in groups, each setting with its help`: the `.group h3` texts, in order, are `['Easy to see', 'Your web site', 'Updates', 'Maps and stories', 'Keyboard', 'Advanced']`. There is no Photos group, because the fixture has no Photos library. Every `.setting` has a non-empty `.hint`, and the Text size hint contains `⌘+`.
  - `two columns when wide, one when narrow`: at 1360×848, the first two `.group`s share a `top` and differ in `left`. After `page.setViewportSize({ width: 900, height: 620 })` and reopening Settings, every `.group` has the same `left`.
  - `tab order follows what is on screen`, at both sizes:
    - Press Tab from the dialog's first control until focus is back at the start.
    - Record the `.group` each focused element is in, dropping repeats.
    - That list must equal the groups that have a focusable control, sorted by on-screen position (top, then left).
    - Run it once more in a Photos fixture: start with `PETSITS_PHOTOS` set up as `photos-library.test.ts` does, and wait for the Photos group to show.
  - `make a light folder is under advanced`: `Make a light folder` isn't visible until the `Advanced` summary is clicked, then it is.
  - In `photos-library.test.ts`:
    - Open `Advanced` before clicking `Make a light folder` (near line 149).
    - Where a test expects Connect to Photos in Settings (near lines 196, 268, 296 and 339), wait for the Photos group, which shows itself, and expect it to have the heading `Photos`.
  - In `share.test.ts` (the friends' offline copy, near line 195), `a friends' copy has its three groups`:
    - The `.group h3` texts are `['Easy to see', 'Maps and stories', 'Keyboard']`.
    - Each group holds its controls: Text size, Spacing and Colours; Map, Shape of the map, Time at each stop and Open stories as; Shortcuts of one key. Find each by its group label.
    - The Text size hint has no `⌘`, and the Colours choice reads `Match my device`.
- [ ] **Step 2: Run and see them fail.** `npm run build && npm run test:e2e:files -- test/e2e/settings.test.ts test/e2e/share.test.ts test/e2e/photos-library.test.ts`: FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run and see them pass**: the same command, then `npm run lint && npm run typecheck && npm test && npm run test:e2e`. All PASS.
- [ ] **Step 5: Commit** `change(settings): groups, help and two columns`

### Task 2: The web site status line (branch `feat/settings-and-publish`)

**Files:**
- Create: `src/ui/owner/site-status.ts`
- Modify: `src/ui/owner/owner.ts` (`site` slot), `src/ui/owner/publish/dialog.ts` (`publishDialog`), `src/ui/owner/owner.css`
- Test: `test/e2e/settings.test.ts`, `test/e2e/app.ts`, `test/e2e/publish.test.ts`

**Interfaces:**
- Consumes: Task 1's `site` slot.
- Produces `siteStatus(): Node` in `site-status.ts`: a `div.site-status` with `p.site-says` (`role="status"`, made once, with only its text changing) and a `div.row-tools` holding at most one button.
- Produces `publishDialog(connect = false, closed?: () => void)`. Call `closed?.()` inside the existing `closed` handler (`dialog.ts:61-64`), after `turn++; recount()`. Don't replace that handler.
- Produces, in `test/e2e/app.ts`:
  - `connected(t)`, moved from `publish.test.ts:12-29` and unchanged.
  - `siteFaults(r: Running): Promise<{ mode(m: '' | 'offline' | 'key' | 'hold' | 'wait'): Promise<void>; release(answer: 'key' | 'ok'): Promise<void>; asked(): Promise<number> }>`. It is the `net.fetch` replacement from `publish.test.ts:235-250`, moved here.
    - `'hold'` keeps its current meaning, its `sent` counter and its abort wait, unchanged.
    - `'wait'` holds every request until `release()`, keeping the resolvers on `globalThis` like `waiting`. `release('key')` answers 401 `{"error":"key"}`; `release('ok')` passes the request on to the real fetch.
    - `asked()` counts `/status` requests.
  - `publish.test.ts` uses these instead of its own copies.

The check:
1. `api.siteInfo()`. With no `at`, the state is Not set up.
2. Otherwise race `api.siteStatus()` (a `Result<Online>`; read `r.ok`, `r.value` and `r.problem` directly, because `dialog.ts`'s `get()` is not exported) against a 10-second timer, `const LIMIT = 10_000`.
3. A rejected promise counts as "anything else", with `reason(e)` from `src/ui/core/dom.ts`.
4. A turn counter drops any result from a check that is no longer the newest, or whose `div.site-status` is no longer on the page (`!node.isConnected`).

States, words and buttons. Buttons are `btn small`, and `main` unless noted. Problem words come from `PROBLEMS` in `src/ui/owner/publish/problems.ts` where the table says so. Use curly apostrophes, as the rest of the family's text does.

| Result | `.site-says` | Button |
| --- | --- | --- |
| while checking | `Checking the connection to the site...` | none |
| no `at`, or `none` | `There’s no web site yet. You can still save an offline copy for friends.` | `Set up the site` |
| ok, `online.hasPassword` true | `Connected to <at>. Checked just now. Nothing to set up before publishing.` | `Change the address or key` (not `main`) |
| ok, `online.hasPassword` false | `Connected to <at>, but your friends’ password isn’t chosen yet. Publish asks for it.` | `Choose the password`, which opens `publishDialog(false, recheck)` |
| `key` | `The site is there, but it didn’t accept the publish key.` | `Enter the key again` |
| `keychain` | `The publish key isn’t in this Mac’s Keychain any more, or the Keychain didn’t hand it over.` | `Enter the key again` |
| `offline`, `slow`, or past `LIMIT` | `The site can’t be reached just now. Is the internet on? Your settings are kept.` | `Try again` (not `main`), which checks again |
| `address` | `Something answered, but it isn’t the site for Our Pet Sits.` | `Change the address` |
| `old` | the `PROBLEMS` title and text | none |
| `newer` | the `PROBLEMS` title and text, plus ` Use Check now under Updates.` only when the update state isn't `off` | none |
| anything else, or a rejection | the `PROBLEMS` title, or `reason(e)` | `Try again`, which checks again |

`Set up the site`, `Change…` and `Enter the key again` call `publishDialog(true, recheck)`, where `recheck` runs the check again.

- [ ] **Step 1: Write the failing tests** in `test/e2e/settings.test.ts`. Use `connected(t)` and the stand-in site, and connect through Publish first as `publish.test.ts` does.
  - `the site line says connected`: after connecting and choosing a password, `.site-says` reads `Connected to <site.at>. Checked just now. Nothing to set up before publishing.`
  - `connected but no password yet`: connect, then Cancel at "A password for your friends". Settings reads `but your friends’ password isn’t chosen yet`. `Choose the password` opens the password step.
  - `the site line when nothing is set up`: on a fresh start the line reads `There’s no web site yet`. `Set up the site` opens `dialog.publish-dialog` with `Address of the site` visible.
  - `the site line for each problem`. Reopen Settings for each case:
    - `key`: use mode `'key'`. Check the words, press `Enter the key again`, and the connection step opens at the saved address.
    - `offline`: use mode `'offline'`. Check the words, set mode `''`, press `Try again`, and the line reads `Connected`.
    - `keychain`: make `safeStorage.decryptStringAsync` reject via `r.app.evaluate`. Check the words.
    - `address`: start a local `http.createServer` that answers `200 hello` to everything. Rewrite `at` in `site.json` under `r.userData` to its address, keeping `key`, because `site-connect` keeps only an address that works. Check the words, and `Change the address` opens the connection step.
  - `the site check gives up after ten seconds`: with mode `'wait'`, the line shows `Checking`. Text size can still be changed. Within 12 seconds the line reads `The site can’t be reached just now`.
  - `a check that comes back late is ignored`:
    - With mode `'wait'`, open Settings, then close it.
    - Set mode `''` and reopen Settings. The line reads `Connected`.
    - Now `release('key')` the first request. After a moment the line still reads `Connected`, and `faults(page)` is empty.
  - `cancelling the connection step checks again`: with mode `'key'`, press `Enter the key again`, then set mode `'offline'` and Cancel. `asked()` has gone up by one, and the line reads `can’t be reached`.
- [ ] **Step 2: Run and see them fail.** `npm run build && npm run test:e2e:files -- test/e2e/settings.test.ts`: FAIL.
- [ ] **Step 3: Implement** `siteStatus()`, the `closed` argument, and the helpers moved to `app.ts`, and switch `publish.test.ts` to them.
- [ ] **Step 4: Run and see them pass**: `npm run build && npm run test:e2e:files -- test/e2e/settings.test.ts test/e2e/publish.test.ts`, then the full check list. All PASS.
- [ ] **Step 5: Commit** `feat(settings): show if the site connection works`

### Task 3: The updates line (branch `feat/settings-and-publish`)

**Files:**
- Modify: `src/shared/updates.ts`, `src/main/updates.ts`, `src/ui/owner/update.ts`, `src/ui/owner/owner.ts` (`updates` slot)
- Test: `test/unit/updates.test.ts`, `test/e2e/update.test.ts`

**Interfaces:**
- Produces `UpdateState.checked?: string`, the ISO time the last check finished.
- Produces `nextState(was: UpdateState, next: UpdateState, now: string): UpdateState` in `src/shared/updates.ts`:
  - It sets `checked = now` when `next.is` is `latest`, `getting` or `failed`.
  - Otherwise it keeps `was.checked`. That covers `checking`, `ready` and the `autoUpdater` handlers.
  - `set()` in `src/main/updates.ts` calls it, so no path drops `checked`.
- Produces `updatesSettings(): Node` in `update.ts`, the `updates` slot. It holds:
  - `p.update-says` (`role="status"`, made once, with only its text changing)
  - one button
  - a hint
- The line redraws from the existing `take()` in `startUpdates()` (`update.ts:104-108`), the same way `take()` already calls `open?.draw()`. Keep a module-level reference to the line while it is on the page. Don't call `api.onUpdate` again: it adds a listener each time and can't remove one.
- Opening Settings never starts a check.
- Produces `checkedAgo(iso: string, now = new Date()): string`, in `update.ts` or a small shared helper:
  - Less than 2 minutes: `just now`.
  - Less than an hour: `N minutes ago`.
  - Today: `N hours ago`.
  - Otherwise use `ago()` from `src/ui/owner/publish/since.ts` (`yesterday`, `N days ago`, `on 24 December 2026`).

  Don't add another function called `ago`.

Words, after `Version <APP_VERSION>.`. "Last check" below is `checkedAgo(checked)`, or `a while ago` when `checked` is missing (the e2e `say()` helper sends states without it).

| `is` | Says | Button |
| --- | --- | --- |
| `off` | `This copy doesn’t update itself.` | none, and no hint |
| `idle` | `Not checked yet.` | `Check now` |
| `checking` | `Checking for a new version...` | none |
| `latest` | `Up to date. Checked <last check>.` | `Check now` |
| `getting` | `Version <v> is on its way.` | none |
| `ready` | `Version <v> is ready.` | `Restart and update` (the existing `now()`) |
| `failed` | `It couldn’t check just now. Last tried <last check>.` | `Check now` |

The hint, except when `off`: "The app also looks by itself every six hours, and tells you when there’s a new version."

- [ ] **Step 1: Write the failing tests.**
  - `test/unit/updates.test.ts`, `a finished check says when`: `nextState` sets `checked` for `latest`, `getting` and `failed`, and keeps the earlier `checked` for `checking` and `ready`.
  - `test/e2e/update.test.ts`:
    - Keep the test that opens the Updates dialog from the app menu.
    - Rewrite the block near lines 59-62, which pressed the Settings button: Settings now shows the line inline and opens no dialog.
    - With no feed, as the test starts, Settings reads `This copy doesn’t update itself.`, with no `Check now` and no six-hours hint.
    - Then drive the states with the existing `say()` (`update.test.ts:10-11`): `latest` with `checked` set to now (`Up to date. Checked just now.`), `getting` with version `9.9.9` (`Version 9.9.9 is on its way.`), `ready` (`Restart and update` shown), and `failed` without `checked` (`Last tried a while ago.`).
    - Check that `Check now` calls `update-check`, by counting calls through a stubbed handler.
- [ ] **Step 2: Run and see them fail.** `node --test test/unit/updates.test.ts`, then `npm run build && npm run test:e2e:files -- test/e2e/update.test.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, then the full check list.
- [ ] **Step 5: Commit** `feat(settings): say whether the app is up to date`

### Task 4: Moving to a new Mac (branch `feat/settings-and-publish`)

**Files:**
- Modify: `src/ui/owner/advanced.ts`, `src/main/main.ts` (one handler), `src/preload/preload.ts`, `src/shared/types.ts` (`Api`)
- Test: `test/e2e/settings.test.ts`, `test/e2e/photos-library.test.ts`

**Interfaces:**
- Consumes: Task 1's `advancedSettings()`, `api.photosState()` (`light`), `api.inCloud()`, and `api.showRoot()` (`show-root` in main already calls `shell.showItemInFolder(lib().root)`).
- Produces `Api.onOtherDrive(): Promise<boolean>`, from IPC `on-other-drive`. It is true when `lib().root` is under `/Volumes/`, the same test `missingDrive` in `src/main/library.ts` uses.

The note is a `div.setting` with the `h4` "Moving to a new Mac", then these paragraphs in order. It is drawn after all three checks have answered, so it never shows a half-finished version.

1. When `onOtherDrive()` is false: `If you use Apple’s Migration Assistant, the PetSits folder and your photos come across with everything else, and there is nothing to do here.`
2. When `onOtherDrive()` is true: `This PetSits folder is on another drive, not on this Mac. Migration Assistant doesn’t bring it across. Plug the drive into the new Mac, or copy the folder from it.`
3. Always: `Setting up the new Mac from scratch? Copy the PetSits folder to its home folder, then open Our Pet Sits. If it asks where the folder is, choose it.`
4. When `light`: `This is a light folder. Most of its full photos come from the Photos app, and some may be only in the full folder it was made from. On the new Mac, turn on iCloud Photos and let it finish downloading, then choose Connect to Photos in Settings. Keep the full folder until the new Mac shows the full photos.`
5. When `inCloud()`: `This folder is in iCloud Drive. Move it to your home folder before copying it, or some files may stay behind in iCloud. About iCloud Drive, under Photos, explains how.`

After the paragraphs comes a `Show the PetSits folder` button (`api.showRoot()`). Make a light folder follows the note, under Task 1's rule.

- [ ] **Step 1: Write the failing tests.**
  - `settings.test.ts`, `moving to a new mac`:
    - Open Advanced and wait for the `h4` `Moving to a new Mac`. Paragraphs 1 and 3 show; 2, 4 and 5 don't.
    - Stub `shell.showItemInFolder` via `r.app.evaluate`, as `app.ts:122-127` stubs `trashItem`, recording its argument on `globalThis`. `Show the PetSits folder` passes the family root.
    - Stub `on-other-drive` to answer true (`ipcMain.removeHandler`, then `handle`). After reopening Settings, paragraph 2 shows instead of 1.
    - Stub `in-cloud` the same way. Paragraph 5 shows.
  - `photos-library.test.ts`: in the light-folder test, once the light folder is open, Advanced shows paragraph 4 and no Make a light folder. For a real iCloud case, reuse that file's existing iCloud setup (near lines 325-332) and expect paragraph 5.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, then the full check list.
- [ ] **Step 5: Commit** `feat(settings): a note on moving to a new mac`

### Task 5: ⌘+ and ⌘− change Text size (branch `feat/zoom-text-size`)

**Files:**
- Modify: `src/main/main.ts` (the View menu), `src/preload/preload.ts`, `src/shared/types.ts` (`Api`), `src/ui/core/state.ts`, `src/ui/owner/owner.ts` (`startOwner`)
- Test: `test/e2e/settings.test.ts`, or a new `test/e2e/zoom.test.ts` if Task 1 hasn't merged

**Interfaces:**
- Produces `Api.onTextSize(fn: (step: -1 | 0 | 1) => void): void`, from IPC channel `text-size`. The listener is set once in `startOwner()` in `owner.ts`. Core never touches `window.petsits`, and friends' copies have no menu.
- Produces `stepTextSize(step: -1 | 0 | 1): void` in `src/ui/core/state.ts`. It walks `['normal', 'large', 'larger']` with `setPrefs({ textSize })`. `0` sets `normal`, and it stops at either end. If Settings is open, its Text size `choice()` shows the new value, so redraw that one control.

Menu:
- Replace `resetZoom`, `zoomIn` and `zoomOut` with items labelled `Actual Size`, `Zoom In` and `Zoom Out`.
- Give them ids `text-normal`, `text-bigger` and `text-smaller`, and accelerators `CmdOrCtrl+0`, `CmdOrCtrl+Plus` and `CmdOrCtrl+-`.
- Add a hidden item (`visible: false`, `acceleratorWorksWhenHidden: true`) with accelerator `CmdOrCtrl+=`, sending `1`. Most people press ⌘= rather than ⌘⇧=.
- Each item sends `text-size` to `win`, the app's window, as the `Check for Updates…` item does (`main.ts` near 592). Not to the focused window: hidden test windows are never focused.
- When the window is made, call `webContents.setZoomFactor(1)` once.

- [ ] **Step 1: Write the failing tests.** Click items with `r.app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), 'text-bigger')`.
  - `zoom in and out change text size`:
    - From Normal, Zoom In sets `document.documentElement.dataset.text` to `large`, then `larger`. Zoom Out goes back to `large`, and Actual Size goes to `normal`.
    - Settings, open meanwhile, has the matching choice pressed.
    - `webContents.getZoomFactor()` stays `1`.
    - The `CmdOrCtrl+=` item exists, with `visible` false.
  - `text size stops at either end`: from Large, Zoom In three times stays at `larger`. From Normal, Zoom Out three times stays at `normal`, with no faults.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, then the full check list.
- [ ] **Step 5: Check by hand.** These tests click menu items and never press keys. In the built app (`npm start`, not hidden), press ⌘=, ⌘⇧=, ⌘- and ⌘0, and check that Text size steps each time. Ask the controller to have the user do this if no one else can, because it shows a window.
- [ ] **Step 6: Commit** `change(settings): zoom changes the text size`

### Task 6: Publish says what it will do (branch `feat/publish-wording`)

**Files:**
- Modify: `src/ui/owner/publish/dialog.ts` (`changes()`)
- Test: `test/e2e/publish.test.ts`, `test/live/app.test.ts`

Words:
- The section heading `Changes since you last published` (its `h3` and its `aria-label`) becomes `Publishing now will:`.
- The groups `Added`, `Updated` and `Taken off the site` become `Add`, `Update` and `Take off the site`.
- On the first publish, with nothing online, the same section shows every entry under `Add` with its pictures (`changesBetween(null, data)` already puts them all in `added`). Its first line is the total, `<N entries> with <pictures>.`, which replaces the old `This will publish N entries with M photos.` paragraph.
- Unchanged: `Your friends already see everything as it is now.`, and the Publish button's count.

- [ ] **Step 1: Write the failing tests** in `publish.test.ts`:
  - First publish (near line 59): the heading `Publishing now will:`, the group `Add` with the shared sit, and the line `1 entry with 2 photos and 1 video.`
  - After the first publish, change an already-published sit's story and open Publish again. The sit is under `Update`, not `Add`.
  - With **Only entries with shared photos** on (the publish choice), unshare every photo of one published sit, so it leaves the site. It is listed under `Take off the site`.
  - Open Publish again straight after a publish's `Done`. The dialog reads `Your friends already see everything as it is now.`, and the text `Publishing now will:` is absent.
  - Nowhere does the text `Changes since you last published` appear.
  - In `test/live/app.test.ts` near line 64, change the old sentence to the new heading and line. That test runs against Cloudflare and isn't run here; say so in the report.
- [ ] **Step 2: Run and see them fail.** `npm run build && npm run test:e2e:files -- test/e2e/publish.test.ts`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass**, then the full check list.
- [ ] **Step 5: Commit** `change(publish): say what publishing will do`
