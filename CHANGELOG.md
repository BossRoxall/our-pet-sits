# Changelog

Versions follow [Semantic Versioning](https://semver.org).

From 0.11.0 on, what changed in each version is on the [Releases page](https://github.com/BossRoxall/our-pet-sits/releases).

## 0.11.0

- The app keeps the sits in a store of its own, in its folder in Library, instead of in the PetSits folder. The first time it opens, a page says what it found and moves everything across when you press the button, with a bar and the time left. The PetSits folder isn't changed or deleted. Photos that are in Photos stay there and the store keeps a link to each, and shared photos are copied in full.
- A safety copy of the store is made each day, and the 7 newest are kept. "Also keep them in iCloud Drive", under Advanced in Settings, puts them there as well. "Restore to a previous version", beside it, puts back how things were on an earlier day, and keeps a copy of how they were just before.
- Each time the app opens it checks that its photos are still in Photos. One that has been missing on two days is marked "Not found in Photos", keeps its small picture, and can be taken out of the sit.
- Photos added from an email, Messages or the web are looked for in Photos first. One that is surely there becomes a link, and a likely one is shown side by side to choose. For the rest the app asks once: "Add to Photos" or "Keep it in this app only". Adding is the one thing the app can do in Photos; it still can't change or delete anything there.
- Connect to Photos looks only at the days of each sit, and for a photo with no time in its name only at those of its size, so it no longer reads the whole library.
- Each sit can be marked done, skipped or still to do. The timeline shows the marks, says which is next, and can show only one kind.
- "Remove photos" on a sit's page marks the ones to take out, with a red bar and a count, and asks before anything goes to the Trash. Sharing can be done from the Edit page too, and sharing and removing have colours of their own.
- "Write captions" on the list of shared photos opens the first one with its caption ready to type.
- Settings is in groups, with a line of help under every setting, and uses two columns in a wide window. It says whether the app is up to date and when it last checked, and whether the connection to the site works.
- Zoom in and Zoom out (⌘+ and ⌘-) change the text size setting.
- Publish says what will change on the site before it changes anything, and a long list shows that there is more below. Copy link and Copy both work again.
- A link to the friends' site shows a card with a picture when it is sent in Messages.
- For the developer: `node scripts/seed.ts` makes sits from photos in your own Photos library, and the end-to-end tests run with the app hidden.

## 0.10.0

- The version is under the app's name. Pointing at it shows the day it was first opened on this Mac, and clicking it checks for updates.
- "Check for photos" beside the dates of an entry, when adding one and when changing one. It shows what is in Photos from the days on the page, saved or not, with those near the place first, and says which are already in another entry. What you choose is added when you save. It takes the place of Find in Photos at the end of the Edit page, and is there in a light folder.
- Photos that are only in Photos can have captions, tags and pets again. In 0.9.0 saving one in a light folder failed with an error.
- "Videos" beside All and Selected in a sit shows only its videos.
- Fewer photos have to be sorted by hand after Connect to Photos. Copies that are exactly alike no longer need a choice, and neither does a cropped or smaller photo when nothing else has its name and time.
- The rest are easier to sort: pages of twelve pairs to tick, a Back button, and a way to be asked again about photos you said weren't there. It can all be left for another day, or for good.
- If the PetSits folder is in iCloud Drive, the app says so, and how to move it to the home folder. While stories are still in iCloud, it says how many are on their way and opens when they are here.
- The app finds a folder called OurPetSits in the home folder by itself.
- A light folder also has the text files and documents that are beside the sits, such as an introduction.
- Edited and cropped photos are found in Photos without asking, by the size they have now or had before. So are photos with two marks such as "(1) (2)" in their name, and names with characters that a file can't have.
- A photo from Photos opens, and is kept when it's selected, with its edits. It used to be the one from before them.
- A HEIC in Photos that has the name of a JPG here can be opened.
- Half a light folder, left when the Mac went off, is cleared up the next time one is made in the same place.
- A light folder is called OurPetSits unless you choose another name, and the app finds one of that name in a folder you pick.
- The space a light folder needs is no longer guessed too low.

## 0.9.0

- Make a light folder, in Settings: a copy of the PetSits folder for a Mac that has the same photos in its Photos app. It has the stories, captions, tags, pets and selected photos, and small pictures of all the others.
- Connect to Photos, in Settings, for a light folder. The app finds the photos in Photos by name, time and size. Where it isn't sure it shows the likely ones side by side, and someone chooses.
- A photo that is only in Photos opens at full size from there, or from iCloud. If it can't be had, its small picture is shown and the app says why. Selecting one brings the original into the folder.
- Find in Photos, on the Edit page of an entry: the photos taken on those days, with the ones near the place first.
- The app only looks in Photos. It has nothing that could add, change or delete anything there.
- For the developer: building the app now needs Xcode's command line tools. See docs/photos-library.md.

## 0.8.1

- Uses less memory with a large library. A story that was closed while its small pictures were still being made used to stay in memory, sometimes many at once.
- Small pictures on screen come first, ahead of ones that were scrolled past.
- For the developer: `npm run release -- --apple-chip-only`, and a release no longer ends in an error when git signs its tags.

## 0.8.0

- The app keeps itself up to date. It looks for a new version when it opens and every six hours, fetches it in the background, and then offers "Restart and update" or "Later". It waits until nobody is writing, watching a slideshow or publishing. "Later" puts the new version in place the next time the app is closed.
- "Check for Updates" in the Our Pet Sits menu, and in Settings with the version number.
- A disk image to install from, for Macs with an Apple chip and with an Intel processor. Opened from anywhere but Applications, the app offers to move itself there.
- Clearer words when the PetSits folder isn't there: on a new Mac, after it has been moved, when its drive isn't connected, and when the wrong folder was chosen. Choosing the drive it is on, or the Timeline folder inside it, works as well.
- iPhone photos (HEIC) open about four times faster, with the right colours. macOS converts them.
- A Live Photo is one photo. Its second or two of video no longer shows up beside it as a separate video. It stays in the folder, and goes to the Trash with the photo.
- Photos added from an iPhone get the date they were taken. HEIC files used to be missed.
- Videos in an offline copy are converted, so they play in any browser, as on the web site.
- The app's own cache of small and converted pictures has a limit of 6 GB.
- For the developer: `npm run release` makes, checks and sends out a version, and `npm run updates:setup` makes the place it is sent to. Both have a dry run. See docs/releasing.md.

## 0.7.0 - 2026-12-22

### Added

- A map across the top of every story, with a pin and the name of the place. Clicking anywhere on it opens a larger one that can be moved and zoomed, with the same choices as the Globe page. An entry with no place on the map has no strip.

### Changed

- The name of the chosen place on a map goes under its pin where there is no room beside it.

## 0.6.0 - 2026-12-22

### Added

- Publish: puts the view-only copy online at one link with a shared password. It shows what has changed and a preview first, sends only what is new, and can be stopped and carried on. The button says when the site was last published and how many changes there have been since.
- Going back to the version before, changing the friends' password, and taking the site offline.
- A sit that hasn't ended yet is held back from the site unless someone asks for it.
- "Just for us": words in a story, or a whole entry, that stay out of the site, offline copies and the book.
- Large videos are made smaller for the site.
- `npm run site:setup`, and `docs/publishing.md` about setting the site up.

### Changed

- "Make a copy to share" is now "Save an offline copy", and is in the Publish window.
- What friends see fits a telephone. A finger across a photo turns to the next one.
- On the web the map loads in pieces, and the first page needs about 0.5 MB.

- A folder that isn't in `timeline.csv` is left out of the site, offline copies and the book until someone opens the entry and saves it.

### Fixed

- Videos in shared copies lose the separate location track that action cameras and drones record.
- An entry whose folder is gone no longer takes over the folder of another entry with the same dates.

### Note

- Version 0.5.1 and older show `[[Just for us: ...]]` as ordinary words and would share them. Don't go back to one once a story has such words in it.

## 0.5.1 - 2026-12-22

### Fixed

- In the slideshow no key did anything until the picture was clicked. As a Mac fills the screen it takes the keyboard away from the window, and the app now takes it back. The green button had the same fault.
- Escape did nothing while the cursor was in a photo's caption or tag box and nothing had been typed. It now closes the photo, as it does elsewhere.

### Changed

- In a shared copy on a computer the slideshow fills the browser's window and no longer the whole screen, because a web page can't get the keyboard back. Phones and tablets still fill the screen.

## 0.5.0 - 2026-12-22

### Added

- Captions for photos, typed under the photo or in the entry's form. Enter saves and goes to the next photo. They show wherever the photo does.
- Tags and pets for photos, one at a time or many at once. Tags can be renamed, joined and deleted in one place.
- A Pets page, with a card for every pet and a page with its sits, its photos and what the stories say about it.
- The app asks whether pets with the same name in the same place are one pet. Nothing is joined until someone says so.
- Filters for tags, pets, types of pet and countries. Each can be included or left out, and all or any of them can be asked for. What was found can be shown as entries or as photos.
- Searches such as `dog or cat`, `tagged garden not in the USA` and `"exact words"`.
- A flat map beside the globe, for every kind of map.
- "Make a book": a PDF to print at home or send to a print service, with a cover, contents, maps, a chapter for each entry and pages about the pets.

### Changed

- Typing the name of a country finds the entries in it. Stories that only mention it are found with the name in quotation marks.
- USA, US, United States and America mean the same in a search, and UK covers England, Scotland, Wales and Northern Ireland.
- Shared copies include the captions, tags and pets of the photos in them.
- In a narrow window "Make a copy to share" and "Make a book" are shortened to Share and Book.

### Fixed

- Making small photos could take a second each while anything on the page was moving. They are now made in the background, which also makes shared copies quicker.
- With larger text in a small window, the Filters panel ran off the left edge.

## 0.4.0 - 2026-12-22

### Added

- Spacing in Settings: Comfortable or Compact. Compact has thinner buttons and less room between things. The words stay the same size.
- Lists that can be typed in to find a year, a month, a country or a kind of pet.
- The date rail magnifies around the pointer, like the Dock.

### Changed

- The line that shows the time at each stop moves smoothly and fills from left to right. Changing the speed keeps its place.
- Comfortable spacing is a little tighter than before.
- The vehicle moves at the full speed of the screen.

### Fixed

- The Simple map had no land in a shared copy. Copies made before this version need to be made again.
- Only the month under the pointer lights up in the date rail.
- With few years showing, a click in the date rail could go to a different month from the one drawn there.
- A pause during the first flight to a place, and dropped frames when a slideshow changed photo.

## 0.3.0 - 2026-12-21

### Added

- A story editor that shows bold, italic, headings, lists, quotes and links as they will look. Text pasted from Word or a web page keeps only those.
- Deleting an entry, from the end of its form. The folder goes to the Trash after a backup, and there is an Undo for half a minute.
- A rail of years and months beside the timeline that follows the list and jumps to a month.
- A list of the keyboard shortcuts for the current page, from the `?` button or the `?` key.
- Arrow keys, Space and Escape for the journey.
- A choice in Settings to turn off shortcuts of a single key.
- Spelling corrections, Cut, Copy and Paste on a right-click.
- Tips on every button that has only an icon.
- A message in place of the map on a computer that can't draw it. Before, the page was blank.

### Changed

- The journey's controls are a bar under the map, always there, and never cover the map. The time left is shown by the line alone.
- The timeline shows one search box. The other filters are behind a button that counts them, and each has a chip that removes it.
- Every dialog and panel closes with Escape, a click outside or its close button, and gives the focus back.
- Edit is beside the entry's name in every view, and Find duplicates is beside the photos.
- The name of the app gives way in the top bar when the window is narrow or the text is large.
- Less memory, most of all with big sits. The reasons are in `docs/design.md`.
- macOS makes the small versions of photos and videos.

### Fixed

- Space pauses a slideshow. It used to go to the next photo.
- Buttons whose spoken name didn't match the words on them.

## 0.2.0 - 2026-12-21

### Added

- Settings, with five colour themes, matching the computer's light or dark setting, and three text sizes.
- One form to add or edit an entry: dates, place with a pin on a map, pets, story and photos.
- Safe saving: backups, a check for changes made elsewhere, and a question before leaving with unsaved changes.
- Search on the timeline by place, pet, kind of animal, story words, months and country.
- A journey with a car, plane, train or ferry, closer views, Pause and a countdown of 5, 10 or 30 seconds.
- Previous and Next that are always in reach on stories and on the globe.
- Four ways to read a story, including an easy reader that reads aloud, and a slideshow.
- Photos to flick through on the globe's card.
- Street and satellite maps, with the simple map as the offline fallback.
- Choosing dates on the strip under the globe.
- Finding duplicate and nearly identical photos.
- iPhone's HEIC photos, converted inside the app.

### Changed

- Shared copies are built from a separate bundle that contains no editing code.
- Map points live in the family's folder and are no longer part of the app.
- The project is written in TypeScript, with linting, unit tests, end-to-end tests and CI.

### Fixed

- Photos far from the screen are let go, so a big sit no longer holds every picture in memory.
- Selecting a photo no longer moves the page.

## 0.1.0 - 2026-12-20

- First version: globe, timeline, stories, selecting photos and sharing a copy.
