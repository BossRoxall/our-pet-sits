# Sorting the sits: removing, sharing and finishing

## Why

Ross's mother is about to go through every sit, one at a time, over a week or more. For each one she will read the story, throw away the photos nobody needs (many are "before" photos of a house, taken so it could be put back as it was), choose the few to share, write captions for those, add tags and pets, and move on. She has not used the app for this yet, so this design is built from what Ross expects rather than from watching her.

What gets in the way today:

- Choosing photos takes two passes in two places. Photos are removed on the Edit page and chosen for sharing on the sit's page.
- The same kind of control means opposite things. On the Edit page a tick box marks a photo for the Trash. On the sit's page the Select button marks it to be shared. On the sit's page there is also a third mode, "Tags and pets", that marks photos with a check. It is easy to share a photo meant for the Trash, or throw away one meant to be shared.
- From the Edit page a photo can only be shared by opening it full size and pressing Select there.

She also has no way to see which sits she has finished, so picking up again on another day means remembering.

## Goals

- Removing many photos at once is quick, and can't be confused with sharing.
- Sharing is one click per photo, with the same word and look on every page that shows photos.
- Captions for the shared photos can be written one after another without hunting for them.
- Each sit can be marked done or skipped, the timeline shows which, and she can jump to the next one still to do.

## Not goals

- No limit on how many photos are shared. The app shows the count; it never sets a number.
- No change to what sharing means underneath. A shared photo is still a copy in `Selected images`, and still goes in the offline copy, the web site and the book exactly as now. The folder keeps its name.
- Captions are still never asked for (`docs/design.md`: "A photo without them looks finished"). Nothing says a photo is missing a caption.

## Would make it a failure

- A click meant to share removes a photo, or the other way round.
- A photo goes to the Trash without the family seeing how many and saying yes.
- Marks in the removal mode are lost by a stray key or click that leaves the page without asking.
- The status of a sit (done, skipped) reaches friends, the web site, an offline copy or the book's pages.
- Status is lost when the PetSits folder moves to another Mac or is made into a light folder, or an older version of the app damages it or shows it to friends.

## Decided

These came from Ross, from him choosing between mockups, or from what the app already does. Where a reviewer's question was settled without Ross, it is under "The builder's calls" instead.

### Removing photos: a mode of its own (option A)

On a sit's page a **Remove photos** button turns the photo grid into a removal mode until **Done** is pressed.

- Entering the mode shows All photos, whichever list was showing before.
- The bar above the grid is red for the whole time and says how many are marked: "Removing photos: 7 marked".
- Clicking a photo marks it; clicking again unmarks it. Shift-click marks or unmarks everything between the last one clicked and this one, as the Tags and pets mode already does. A marked photo shows a bin badge and is greyed, so colour is not the only sign.
- Shared photos can't be marked. Their tile says "Shared, can't remove". Shift-runs and **All or none** pass over them, and All or none decides between all and none by the photos that can be marked. To remove a shared photo, unshare it first.
- Nothing else happens in this mode: a click only marks, photos don't open full size, and the arrow keys that go to the next and previous sit don't work. Leaving the page any other way with photos marked asks first ("Leave without removing the 7 marked photos?"), through `app.mayLeave` as the Tags and pets mode does.
- **Move 7 to the Trash** asks once, saying how many and that they can be got back from the Trash, then moves them, using the same code and wording as removal on the Edit page today (photos only in the Photos library are "taken out" instead). There is no Undo: the question before, and the Mac's Trash after, are enough (Ross).
- The hint under the bar says how it works ("Click photos to mark them. Hold Shift for a whole run. Click again to unmark.").
- Keyboard: each tile is a button, so Tab and Space or Enter mark and unmark. Shift with Space or Enter marks a run. The `?` list for the page shows these while the mode is on, which means registering them as real key bindings, since that list only shows what is registered.

### Sharing: "Share" everywhere

- The per-photo button on the sit's page, on the Edit page and in the full-size viewer says **Share**. When on it says **Shared** with a tick, and the tile has a green border.
- On the Edit page the Share button works at once, as it already does in the full-size viewer opened from there. It doesn't wait for Save, because sharing is kept apart from the fields that Save writes.
- The Edit page loses its tick boxes for removing, so "selecting" never means removing anywhere. Removing photos happens only in the removal mode.
- All the family's wording that says select, selected or selecting about photos changes to share wording. Known places: the sit's page ("Selected (6)", "Select the ones you want people to see", "None selected yet. Go to All and press Select…"), the full-size viewer, the book dialog, the duplicates dialog, the Publish dialog and `publish/copy.ts` ("Only entries with selected photos"), `photos-dialogs.ts`, and `library.ts` ("The selected copy was edited…"). The builder searches for the rest. Code names (`selected`, `setSelected`) can stay.

### Captions for the shared photos

- When the photo list shows Shared, a **Write captions** button opens the first shared photo full size with the keyboard already in its caption box. Enter saves and goes to the next shared photo, which the viewer already does. The viewer needs a small change to start with the caption box focused.
- With no shared photos the button isn't shown.
- The Edit page keeps its caption boxes for anyone who prefers to type them there.

### A status for each sit

- Every Sit has a status, starting as **Pending**. So does a Between or Home entry that has photos or a story; one with neither has no status, no status bar and no mark, and doesn't count (Ross). An entry that gains photos or a story later starts as Pending then.
- A sit's page has a status bar with **Mark as done** and **Skip for now**. Once done, the bar says "Done on 24 December" and offers **Set back to pending**; skipped is the same with its own words.
- Nothing changes a status except these buttons. Editing a done sit leaves it done, and doesn't report a clash with the status change.
- On the Timeline each entry with a status carries a mark: a tick for done, a quieter mark for skipped, "To do" or nothing for pending.
- The Timeline's Filters panel gets **Status: All / Pending / Done / Skipped**, with counts. Pending hides done and skipped entries. It combines with the other filters as they combine with each other.
- The Timeline has **Go to the next pending sit**, with "14 of 52 still to do" beside it. It opens the earliest pending entry by date, and skipped entries are passed over. After Mark as done or Skip for now, the status bar offers the same button, with the focus on it.
- Status is for the family only. It never goes into a shared copy, the web site, an offline copy or the printed book. `src/shared/share-data.ts` lists what goes to friends field by field and must not gain it. The status bar, the filter and the next-pending button are owner-only.

## The builder's calls

Settled without Ross, mostly from the reviewers' questions. Marked so he can check them.

- **Where status is kept: a new column in `timeline.csv`**, added the first time any entry gets a status, as `Just for us` is (`docs/files.md`). A file beside `timeline.csv` was the other choice, and it loses: making a light folder copies only `timeline.csv`, `places.json` and `Pets.json`, and the Photos helper fetches a fixed list of files. Things to handle:
  - A folder with no row in `timeline.csv` (one added by hand) can't have a status. It doesn't count towards "still to do", and setting a status must never add a row for it, because that would make a withheld folder publishable.
  - Saving a status writes only that column, refreshes the entry's row in memory, and must not show up as a clash the next time the entry is edited or deleted.
  - It isn't one of the Edit form's fields (`FieldName`).
  - `docs/files.md` describes the column, and an older version of the app must keep it as it keeps unknown columns.
- **"Done on" records a date** in that column (for example `Done 2030-02-24`), or just `Done` if a date turns out awkward. `Skipped` likewise.
- **The status filter and the book.** "What Timeline shows" in Make a book uses the Timeline's filters, and Status is one of them, so a book of only the done sits can be made. Nothing about status is printed. If Status is the only filter set, "What Timeline shows" is still offered. The filter is owner-only, so it is added through the owner's hooks, not built into `src/shared/search.ts` for friends.
- **No "No caption yet".** An earlier draft showed it under shared photos without a caption. That goes against "Captions are never asked for", and it would have shown in friends' copies, where every photo counts as shared. Write captions stepping through every shared photo finds the gaps anyway.
- **Colours** come from the themes. New tokens for the shared green and for the removal bar's red, with their text colours, go into all five themes in `src/shared/themes.ts`, with contrast checked by `test/unit/themes.test.ts`. The existing `warn` colour is not dark enough on the dark themes for a red bar. `.viewer .tick` in `owner.css` hard-codes colours today and moves to the tokens.
- **Updating `docs/design.md`.** Its Photos rules describe selecting and marking. They change to describe Share, the removal mode and the status bar.
- **The Tags and pets mode** stays as it is, apart from sharing code with the removal mode where that makes sense.

## Constraints

- No UI framework; pages are built with `h()` from `src/ui/core/dom.ts`, as now.
- Nothing from `src/ui/owner` may reach the friends' build; `scripts/build.mjs` checks this. Code in `src/ui/core` that shows any of this (the sit's page, the timeline) must ask `app.owner` first.
- Large targets, plain words and never losing anything come before features (README).

## Tests

- Unit: reading and writing the status column, including a folder with no row, an older file with no column, and a status save followed by an Edit save with no clash. Making a light folder keeps statuses. `shareData()` and the book never contain status. Theme contrast for the new tokens.
- End to end: the removal mode (marking, Shift runs, shared photos passed over by runs and All or none, the question on leaving with marks, Trash), Share on the sit's page and the Edit page, the wording, Write captions starting in the caption box, status (marking, the bar, timeline marks, the filter and its counts, next pending passing over skipped), and an offline copy with no sign of status.
- The end-to-end suite runs the app hidden (branch `test/hidden-app`), so it can run before each push without taking over the Mac.

## Mockups

The mockups Ross reacted to are in `.superpowers/brainstorm/` on his machine: `share-and-remove.html` (options A and B; he chose A) and `status.html` (the timeline and a sit's page). They predate the reviewers' changes: "No caption yet" is gone.
