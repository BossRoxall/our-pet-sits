# Design

The people who use this app every day have no wish to learn software, and should be able to open it after six months away and still know where things are. That decides most arguments: the familiar place for a button beats the clever one, and words beat symbols.

This page has the rules the app follows and the review they came from. When a screen needs something the rules don't cover, add a rule here first.

## Rules

### Where things go

- The app bar is the same on every page: the three views on the left (Globe, Timeline, Pets), then Add new, Make a book, Publish, Settings and the `?` button on the right. Under Publish it says when that was last done. In a narrow window Make a book says Book, and keeps its full name for screen readers. `?` is always last.
- A page's own controls sit in one bar directly under the app bar. "Back" is always its first item, on the left. Previous and Next are always its last, on the right.
- Nothing floats over the map except what acts on the map itself: zoom, globe or flat, kind of map, and the key to the dots.
- What belongs to photos sits beside the word Photos. What belongs to the whole entry sits beside its name.
- A sit's status (Mark as done, Skip for now, Set back to pending) is a bar of its own under the sit's name, only in the family's app. Each sit on the Timeline says To do, Done or Skipped in words, and Go to the next pending sit is above the search box, with how many are left. Skipped is shown more quietly than the other two.

### Buttons

- One filled button per area. It is the thing most people came to do.
- In a dialog or a form, actions are at the bottom right. The filled one is last and Cancel is on its left.
- A button that removes something says what it removes ("Move 3 photos to the Trash"), uses the warning colour, and is never next to Save.
- A button that can't be used now is dimmed in place, so that the others don't move.
- With Comfortable spacing the main buttons are at least 44 pixels tall and the small ones 40. With Compact, nothing is under 24, the least that WCAG 2.2 AA allows. The date handles are 25 wide and also work from the keyboard and from the Dates panel.

### Icons and words

- Buttons have words. An icon alone is allowed for close, zoom, previous and next, play controls, help and the story toolbar, where the sign is one people already know.
- An icon alone always has a name for screen readers and a tip that appears on hover and on keyboard focus.

### Dialogs and panels

There are two kinds, both made in `src/ui/core/overlay.ts`. Nothing else may open over a page.

- A dialog dims the page and is for a question or a task. A panel hangs from the button that opened it and is for a few choices that apply at once.
- A panel lines up with the right edge of its button, and moves over when that would put it outside the window. A test checks every page at 1000 by 680 with the largest text.
- Both have their title at the top left and a close button at the top right.
- Both close with Escape and with a click outside, and give the focus back to where it was.
- Closing is never the same as agreeing. Escape on a question means Cancel.
- Choices in Settings and in panels apply as they are made, so there is no Done or Apply.
- If closing would lose work, ask first, and make keeping the work the filled button.

### Choosing from a list

- Three choices or fewer are a row of buttons, so that all of them can be seen. Dates are the exception, because the list of years grows.
- More than three are a list that can be typed in, made in `src/ui/core/combo.ts`. It follows the ARIA combobox pattern. There are no `<select>` elements.
- A click shows the whole list. Typing keeps what has those letters anywhere in it, so "25" leaves 2025. The first match is ready for Enter.
- On leaving, what was typed is taken if it can only mean one thing. Otherwise the last choice comes back.
- Where several can be chosen, each choice becomes a chip above the list and the list is empty again, ready for the next. A chip is a button that takes itself away.
- Where any words will do (country, kind of pet, town), new ones are kept as typed.

### Photos

- Sharing is one click and never opens anything. Removing many photos is its own mode, with a red bar, until Done; shared photos can't be removed in it. Tags and pets for many photos at once are behind their own button, which turns the grid to marking until Done.
- Captions, tags and pets are never asked for. A photo without them looks finished.
- A caption is saved with Enter, which also goes to the next photo. It is what a screen reader says for the photo.
- A photo is shown whole wherever it is the thing being looked at, and always in the book.

### Pets

- A pet is a record, never a name. The app may ask whether two are the same, and only a person can say so.
- The question can be answered No for good, and a Yes can be taken back from the pet's page.

### Searching

- Typed words and clicked choices become the same chips, and one parser reads both.
- What was found is always said in words above the list, with what was left out.

### The map

- Globe and flat are one map with one place in the middle. Changing the shape or the kind never moves it.
- There is one map in the code, `src/ui/core/map.ts`. The Globe page and the larger map of a story share their buttons too, in `src/ui/core/map-view.ts`.
- The strip at the top of a story is a picture of where the place is. It is always flat, it never takes the mouse wheel or a finger from the page, and all of it is one button.
- One strip serves every story and is moved from page to page, because a new map each time would flicker and browsers allow only a few at once.

### Keys

- Every shortcut is a line in a table handled by `src/ui/core/keys.ts`. The `?` panel is drawn from the same table.
- A key works as soon as something is open, with no click first. `test/e2e/keys.test.ts` opens every view with the mouse and then asks the window itself whether it has the keyboard, because Playwright tells a page that it always has.
- Shortcuts never act while someone is typing, and they leave browser and Mac shortcuts alone.
- Shortcuts that are a single character can be turned off in Settings (WCAG 2.1.4).
- Everything can be done without a mouse. The focus outline is 3 pixels and is never removed.

### Sizes

Everything is in `rem`, so the text size in Settings scales all of it. The root is 17, 19.5 or 22 pixels.

| Scale | Steps |
| --- | --- |
| Space above and below | `--s1` to `--s6`: 0.25, 0.5, 0.7, 1, 1.4, 2. Compact: 0.1, 0.25, 0.4, 0.55, 0.8, 1.1 |
| Controls | `--control` 2.6 and `--control-small` 2.35 high. Compact: 2 and 1.75 |
| Text | 1 for everything read, 1.15 lead, 1.45 section, 1.8 card and dialog, 2.6 page |
| Corners | 6px controls, 10px dialogs and panels, round for chips and dots |
| Lines | 1px divides, 1.5px outlines a control |

Spacing in Settings changes those variables and nothing else, so a height or a space above or below something has to use one of them.

Cabin is for the interface and Literata for the family's own words. Nothing is smaller than 1rem except map credits and the place under Previous and Next.

### Colour

Colours come from the theme (`src/shared/themes.ts`), never from a page. Text is at least 4.5:1 and the edges of controls at least 3:1 in every theme, checked by a unit test. Colour is never the only sign of anything.

### Words

- Sentence case. Plain verbs. No exclamation marks.
- The same thing has the same name everywhere: sit, stop, entry, story, photos, Trash.
- An error says what happened, what was kept safe, and what to do.
- After anything is saved or moved, say so in a note at the bottom. If it can be undone, the note has Undo.

### Motion

- Only the journey moves by itself, and only after Play. It can always be paused.
- Opening something never moves what was already on the page.
- With "Reduce motion" on, the map jumps and nothing slides. The journey's line goes up once a second, and the date rail lights a month without magnifying it.
- Anything that shows time passing is one browser animation of `transform`, and its end is what starts the next thing. A timer that moves it in steps looks rough and can drift from what it is counting.
- The date rail magnifies like the Dock (`src/ui/core/lens.ts`). The point under the pointer never moves, so what is pressed is what is seen there.

## Review, December 2026

Every screen of version 0.2 was gone through at 1360 × 850 and 900 × 620, in a light and a dark theme, by mouse and by keyboard, and with axe-core. It was compared with Apple's Human Interface Guidelines and WCAG 2.2 AA.

### Gets in the way

| Found | Now |
| --- | --- |
| The journey's controls covered the map, sometimes the trip itself | A bar below the map that is always there, so starting a journey moves nothing |
| In a slideshow, Space went to the next photo and didn't pause | Space pauses. Clicking a button no longer leaves the keys stuck on it |
| Settings closed only with Done. Panels and dialogs each closed differently | One way for all of them |
| There was no way to remove an entry | Delete, at the end of the form, with Undo |
| The Dates panel covered "Read the story", and its own Done button did nothing that Escape didn't | It closes like every panel, and has no button of its own to learn |

### Slows people down

| Found | Now |
| --- | --- |
| The globe had two pairs of previous and next buttons, one above the other | The card steps through sits. The bar below the map steps through every stop, with player buttons |
| The story bar was one row or two depending on where you came from, so its buttons moved | One order, in one row, or always the same two where one doesn't fit |
| Four rows of filters and years came before the first entry on the timeline | A search box and a Filters button that stay in view |
| Finding a year meant scrolling back to the top | A rail of years and months beside the list |
| Edit was missing from the easy reader | Edit is beside the name in every view |
| Find duplicate photos was among the entry's buttons, far from the photos | It is beside Photos |
| Stories couldn't have headings, bold text or lists | An editor with a small toolbar |

### Accessibility

| Found | Now |
| --- | --- |
| Previous, Next and All had spoken names that didn't match the words on them (WCAG 2.5.3) | The names match |
| The globe and the timeline had no main heading, and the app's name was outside every landmark | Both added |
| The pin had a name but no role | It is an image with a name. Without a mouse, move the map with the arrow keys and press Put the pin in the middle |
| Words underlined as misspelt couldn't be corrected | Right-click offers corrections, and Cut, Copy and Paste |
| The whole card was read out at each stop of a journey | One short line is |
| Icon buttons had no tips | They all do |
| Nothing listed the shortcuts | The `?` panel |

### Memory

Measured with `scripts/perf.mjs` over all of the app's processes, on an M4 Max with a Retina screen and a copy of a folder of about 500 photos. CPU is a percentage of one core.

| | 0.1 | 0.2 | 0.3 | 0.5 |
| --- | --- | --- | --- | --- |
| Idle on the globe | 249 MB, 1.6% | 481 MB, 0.1% | 342 MB, 0.1% | 420 MB, 0% |
| Idle on the timeline | 292 MB, 0% | 461 MB, 0.4% | 267 MB, 0.2% | 272 MB, 0% |
| Playing the journey | 470 MB, 24% | 992 MB, 22% | 876 MB, 25% | 897 MB, 31% |
| Scrolling a sit of 250 photos, first time | 1259 MB, 77% | 1597 MB, 76% | 649 MB, 24% | 608 MB, 31% |
| The same sit, left alone | 651 MB, 0% | 888 MB, 0.1% | 589 MB, 0% | 624 MB, 0% |
| Six to ten minutes of journeys and scrolling, highest | 841 MB, 25% | 1152 MB, 22% | 1134 MB, 26% | 1031 MB, 32% |

The three things that brought it down in 0.3 were:

- Chromium's graphics process kept about 300 MB of buffers for drawing the page. The page is now drawn in ordinary memory, and the map still uses the graphics chip.
- Small photos far from the screen were let go and loaded again. Each time, Chromium kept another decoded copy. They are now loaded once, and Chromium's low-memory mode limits how many stay decoded.
- The window opened every full-size photo to make its small version. macOS makes them now.

About 400 MB comes and goes while the map is moving. It appears with an empty map too, so it belongs to Chromium's animation buffers, and most of it is given back a few seconds after each move. That is why the journey has hardly changed. Sharpness, the number of map tiles kept, the detail of the coastline and the canvas with the pins made little or no difference.

### Smoothness

Gaps between frames in milliseconds, on a 120 Hz screen, where 8.3 is every frame. Version 0.3 is on the left.

| | 0.3 | 0.4 |
| --- | --- | --- |
| The journey's line moves every | 100 | 8.3 |
| First flight to a place, longest gap | 92 to 131 | 21 |
| Later flights, longest gap | 9 | 10 |
| Slideshow, longest gap | 66 | 11 |
| Vehicle moves every | 16.7 | 8.3 |

The first flight waited for the finer coastline, which is now fetched in the first quiet moment. That uses about 80 MB earlier than before. The slideshow waited for each photo to be decoded after it was put on the page, and now it is decoded before.

### Making small photos

Chromium leaves `convertToBlob` on a page for idle moments, and gives up waiting after a second. With something moving on the page there are no idle moments, so every photo took 1,040 ms where it otherwise takes 8, and a book of 500 photos took over six minutes. It now happens in a worker (`src/ui/owner/jpeg-worker.ts`), where it takes 5 ms whatever the page is doing. Anything that turns a canvas into a file belongs there.

### Shared copies

A page opened from the disk has no origin, so browsers treat it and its own worker as strangers. In 0.2 and 0.3 the worker was given the coastline as a `blob:` address, which Chrome and Safari both refuse, so the Simple map had no land in a shared copy. The shapes are now handed over whole. Electron allows such things for files, which is how it was missed: anything about a shared copy has to be tested in a real browser.

### Left for later

These are ideas. None is in the app.

- Dates typed as words ("3 May 2022"), because the calendar field follows the computer's region and can show the month first.
- Printing one story by itself. The book can hold a single entry.
- A separate cover file for a print service, with a spine.
