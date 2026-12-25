# Settings that say where things stand, and a Publish window that says what it will do

## Why

Ross's mother went to publish some new sits, and first opened Settings to press **Connection to the site**, because she thought she had to connect again before each publish. She didn't. The Publish window checks the connection itself and only asks for the address and key when something is wrong. But the Settings button looks the same whether the connection works or not, so it reads as a chore.

The Publish window has a similar problem. It lists what publishing will do under the heading "Changes since you last published". To her that read as a report on the last publish, so she couldn't tell what pressing Publish would change.

The rest of Settings has grown one row at a time. Some settings explain themselves (Spacing) and some don't (Text size). On a wide window the page is one narrow column with a lot of empty space. And **Make a light folder**, which was a one-off for setting up her Mac, sits in the middle of everything as though she might need it any day.

## Goals

- Settings opens on what she changes most: Text size and Spacing, which she changes depending on whether she has her glasses on.
- Settings shows whether the web site connection works, without her pressing anything. When it doesn't work, it says which of the possible problems it is and offers the one thing that fixes it.
- Settings shows whether the app is up to date, and when it last checked.
- Every setting has one line of help.
- A wide window uses its width; a narrow one still works.
- The Publish window says plainly what will happen if she presses Publish now.
- The light folder moves out of the way, and Settings explains what to do when they move to a new Mac.

## Not goals

- No export and import feature for moving Macs. A note explains the move instead, and export and import can come later if moving turns out to need more than that.
- No change to what publishing does, or to how the Publish window finds and fixes problems. Publish keeps repairing the connection itself when it needs to.
- No change to where the PetSits folder lives or how its files are kept (that is a separate review, on the to-do list).
- No new settings.

## Would make it a failure

- Settings says "Connected" when publishing would fail, or shows a problem when there isn't one.
- Opening Settings becomes slow, or hangs on a page with no internet, while it checks the site.
- She has to open Settings before publishing, for any reason.
- A setting that friends' copies show today (Colours, Text size, Spacing, Map, Time at each stop, Open stories as, Shortcuts of one key) disappears from them, or an owner-only one (web site, updates, Photos, Advanced) appears in them.
- Keyboard and screen-reader order no longer follows what the page shows.
- Something in Advanced, or the "Moving to a new Mac" note, could lose or damage the PetSits folder.

## Decided

These came from Ross, or from him reacting to the mockup (`.superpowers/brainstorm/39255-1798133084/content/settings.html` on his machine).

### Settings: groups, in this order

Each group has a heading. Every setting in it has a one-line hint under its control.

1. **Text and colours.** Text size, Spacing and Colours. Text size gains a hint; the draft is "Makes the words bigger everywhere in the app. ⌘+ and ⌘− do the same from any page."
2. **Your web site.** The connection status line described below, owner only.
3. **Updates.** The version, whether it is up to date and when it last checked, and **Check now**. The hint says the app also looks by itself every six hours (it already does, `src/main/updates.ts`). Owner only.
4. **Maps and stories.** Map, Shape of the map, Time at each stop, Open stories as. Open stories as gains a hint.
5. **Photos.** Connect to Photos and the iCloud Drive notice, each shown only when it applies, as now. Owner only.
6. **Keyboard.** Shortcuts of one key.
7. **Advanced**, closed until opened. **Moving to a new Mac** and **Make a light folder**. Owner only.

On a wide window the groups are cards in two flowing columns: each card sits directly under the one above it, so a short card never leaves a gap beside a tall one. Advanced runs across the full width at the bottom, after both columns. On a narrow window they stack in one column. The order in the page's markup is the order above, so Tab and screen readers go down the left column, then the right, then Advanced. That is groups 1 to 7 whichever way they are laid out. The Colours choices are small tiles, about half the size they were, so three or more fit in a row of a card; each keeps its name, a clear checked state and a focus ring. The version and credits line stays at the foot.

In a friends' copy only groups 1, 4 and 6 exist, so their page is shorter but grouped the same way.

### The web site status

The group shows one status line, checked when Settings opens, and a button only when there is something to do. The states, with draft wording:

| State | Says | Button |
| --- | --- | --- |
| Checking | Checking the connection to the site... | none |
| Connected | Connected to `<address>`. Checked just now. Nothing to set up before publishing. | **Change the address or key** (small, not the main button) |
| Not set up | There's no web site yet. You can still save an offline copy for friends. | **Set up the site** |
| Key refused | The site is there, but it didn't accept the publish key. | **Enter the key again** |
| Key missing from the Keychain | The publish key isn't in this Mac's Keychain any more, or the Keychain didn't hand it over. | **Enter the key again** |
| Can't reach it | The site can't be reached just now. Is the internet on? Your settings are kept. | **Try again** |
| Wrong address | Something answered, but it isn't the site for Our Pet Sits. | **Change the address** |
| Anything else the site can report | That problem's own title from `PROBLEMS` | **Try again** |

The buttons open the Publish window's existing connection step (`connection()` in `src/ui/owner/publish/dialog.ts`), at the address and key, as **Connection to the site** does today. The words come from `src/ui/owner/publish/problems.ts` where it already has them, so Settings and Publish never disagree.

How the states come from what the app already reports (`SiteProblem` in `src/shared/site.ts`, thrown by `src/main/online.ts` and `src/main/site.ts`):

| What the app reports | State |
| --- | --- |
| `siteInfo().at` is empty, or `none` (an address is saved but no key) | Not set up |
| `siteStatus()` succeeds | Connected |
| `key` | Key refused |
| `keychain` | Key missing from the Keychain |
| `offline` or `slow`, or the check runs past its time limit | Can't reach it |
| `address` | Wrong address |
| `old` or `newer` | That problem's own title and text, and no button, because the fix is an update. For `newer`, the line points to **Check now** in the Updates group just below. |
| anything else | That problem's own title, and **Try again** |

The connection step opens on top of Settings, as it does today (both are modal `<dialog>`s, which stack). When it closes, whether it connected or was cancelled, Settings checks the site again and redraws only the status line.

### The Publish window says what it will do

- The heading "Changes since you last published" becomes one that looks forward. The draft is "Publishing now will:". Its groups become **Add**, **Update** and **Take off the site**. The items stay as they are (the sit, its dates, and what changes).
- The first publish, with nothing online yet, says it in the heading, "Publishing now will add 12 entries with 40 photos:", and lists the sits under it, instead of only "This will publish 12 entries with 40 photos".
- When nothing has changed it still says "Your friends already see everything as it is now."
- The Publish button keeps its count ("Publish 3 changes"), which now matches the list above it.

A long list stays easy to read. When something is already online, the list of changes opens with one line that adds it up, such as "Add 12, update 3, take 1 off the site", naming only the groups that have entries. The first publish keeps its total in the heading and has no summary line. A group of more than five entries shows the first five and a "Show all N" button; pressing it shows the rest in place and moves the keyboard to the first new entry. The Publish window's content scrolls on its own while Publish, Preview and More stay pinned at the bottom, and a fade at the bottom edge shows while there is more below it and goes once the end is reached. macOS hides scrollbars until something scrolls, so these say there is more without relying on one. The fade is a mask, so it takes no clicks, and nothing about it moves.

### Moving to a new Mac

A short note in Advanced:

- If they use Apple's Migration Assistant, the PetSits folder and the Photos library come across with everything else, and the app needs nothing from them.
- If the new Mac is set up from scratch, copy the PetSits folder to the new Mac's home folder, beside Documents and not in it, then open the app. The app looks there by itself (`getRoot` in `src/main/settings.ts`). If it asks where the folder is, choose it (the app already has this step, `findRoot` in `src/main/library.ts`).
- If this is a light folder (it has `Light folder.json`, and the app knows, `photosState().light`), the note adds one line: turn on iCloud Photos on the new Mac and let it finish downloading before choosing Connect to Photos. Until then those photos show as small pictures. Nothing is lost, because the links are kept in the folder.
- If the folder is in iCloud Drive (`api.inCloud()`), the note says to move it to the home folder first, and points to **About iCloud Drive** in the Photos group. A copy made from iCloud Drive can leave out files that are only in the cloud.
- A **Show the PetSits folder** button opens the folder in Finder, so it's clear which folder to copy and where it is.

The note must be right for both kinds of folder: a full one, and a light one whose full photos are in Photos. It never offers to move, copy or delete anything itself.

## The builder's calls

Settled without Ross. Marked so he can check them.

- **⌘+ and ⌘− change Text size.** The View menu's Zoom In and Zoom Out (`src/main/main.ts`, the menu template) scale the whole window today, separately from the Text size setting. In the app they become custom menu items, with the same names and shortcuts, that send a message to the window, which steps Text size through Normal, Large and Larger with `setPrefs` as Settings does. They stop at either end rather than wrapping. Actual Size sets Normal. The window's own zoom factor is set back to 1 once, so a window zoomed by the old items doesn't stay zoomed. Friends' copies in a browser keep the browser's own zoom, and their Text size hint leaves out the sentence about ⌘+ and ⌘−, which only the app's hint has.
- **When the site check runs.** Once each time Settings opens, and again after the connection step closes, using the same calls the Publish window uses (`api.siteInfo()`, then `api.siteStatus()`). The time limit is 10 seconds and lives in Settings, not in `siteStatus()`, so the Publish window's own retries are unchanged. Past the limit the line says "Can't reach it". A result that arrives after Settings was closed, or after a newer check began, is ignored (a turn counter, as `dialog.ts` uses). The rest of Settings is usable while it runs. "Checked just now" means this check. No timer and no background checking.
- **Wide and narrow.** Settings is already `dialog.wide`, up to 60rem wide. The groups use CSS columns (`columns: 2 24rem`), each card kept whole with `break-inside: avoid` and a gap under it. That gives two columns once each can be 24rem wide, so the window is two columns at 1360 px and one at 900 px at every text size, and one column below that. The dialog doesn't get wider. Advanced sits after the columns, not in one. The Colours tiles are about 6.5rem wide with a swatch about half the old height.
- **Updates line.** It reads the state that `src/main/updates.ts` already keeps (`api.updateState()`), so opening Settings doesn't start a check. **Check now** does, as **Check for updates** does today.
- **Help text wording.** Each new hint is one plain sentence. Existing hints stay as they are.
- **The Advanced section** is a `<details>`, closed by default. It remembers being opened only for as long as Settings is open.
- **Show the PetSits folder** uses Electron's `shell.showItemInFolder` on the folder, from the main process.
- **The Publish wording** goes through `src/ui/owner/publish/dialog.ts` (`changes()`), and `test/e2e/publish.test.ts` changes where it checks the old heading.

## Constraints

- No UI framework; pages are built with `h()` from `src/ui/core/dom.ts`. Settings is `settingsDialog()` in `src/ui/core/settings.ts`. Owner-only parts come through `app.owner.settings()`, and nothing from `src/ui/owner` may reach the friends' build (`scripts/build.mjs` checks this).
- Colours only from `src/shared/themes.ts`. Text at least 4.5:1 and control edges at least 3:1, in all five themes. A status is never shown by colour alone: every state has its words.
- Large targets, plain words, and never losing anything come before features (README).
- The status line is a live region, so a screen reader hears it change from Checking to the result.

## Tests

- **End to end, Settings:** the groups appear in order, each with its heading; every setting has a hint; two flowing columns with no gaps at 1360 px wide and one column at 900 px; Tab order goes down the left column, then the right, then Advanced.
- **End to end, the web site status:** each state from a stand-in site (connected, not set up, key refused, key missing, can't reach it, wrong address), each with its words and the right button, and each button opening the connection step. The check with no internet ends within its time limit.
- **End to end, a friends' copy:** Settings has groups 1, 4 and 6 only.
- **End to end, the keyboard:** ⌘+ and ⌘− step Text size and Settings shows the new value.
- **End to end, Publish:** the forward-looking heading and groups, the first publish listing what will be added, and the unchanged "everything as it is now" case.
- **Contrast:** any new colour pairs added to `test/unit/themes.test.ts`.
- All end-to-end tests run the app hidden, as the suite already does.
