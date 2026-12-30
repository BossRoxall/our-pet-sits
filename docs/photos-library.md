# Photos from the Photos library

Status: built, and tried once on the Mac with the library, with version 0.9.0. macOS asked for permission and named the app. It found 97% of the photos and videos, wasn't sure of 2%, and didn't find 1%.

The family's photos live in one person's iCloud Photos library, and come to more than 100 GB. The person who uses the app most has that library on their own Mac, where a second full copy won't fit. So the app shows photos from the library itself, and the PetSits folder keeps only what Photos doesn't have: the stories, the list, which photos are shared, captions, tags and pets.

## What is where

| | In the PetSits folder | From Photos |
| --- | --- | --- |
| Stories, list, captions, tags, pets | Yes | |
| Shared photos and videos | Yes, the original file, in `Selected images` | |
| Small pictures of all the others | Yes, 560 pixels, about 95 KB each | If one is missing |
| All the others at full size | | When someone opens one |

Stories, publishing, the book and offline copies use shared photos, so none of them ever waits for Photos or needs the internet. With the small pictures in the folder, every page also looks complete when Photos can't be reached. Thirty thousand of them come to about 3 GB.

A shared photo keeps its original file and not a smaller one. It has the file name its caption is stored under, the right ending, its date, and enough pixels for a full page in the book.

## Seeing without touching

Electron can't open the Photos library, so a helper does: `photos/helper.swift`, about 400 lines, using Apple's PhotoKit. It starts when it's first needed and ends with the app. The app writes a line of JSON to it and gets lines back. Pictures go into files in the app's cache.

It can say whether it may look, ask for permission, list what was taken between two dates, find items of one size or videos of one length, turn an identifier into an item on this Mac and back, make a print of a picture, and hand over a small picture or an original. One request adds a photo or video to Photos, after she has chosen "Add to Photos". That is the only code in it that adds anything, it can't change or delete anything, and a test reads the source to keep it so. PhotoKit has no permission for reading only: macOS asks for "full access" because that is the only kind that includes looking.

Reading the library's database directly would avoid the helper. Its layout is private and changes between versions of macOS, and it would need Full Disk Access.

## Permission

- macOS asks once. The question names Our Pet Sits, with our own sentence: "Our Pet Sits shows your photos beside your stories. It adds a photo to Photos only when you ask, and never changes or deletes anything there."
- The app asks only after someone has chosen "Connect to Photos" and read what is about to happen.
- `NSPhotoLibraryUsageDescription` goes in the app and in the helper, whose copy is built into the program. So does the entitlement `com.apple.security.personal-information.photos-library`, which the hardened runtime needs. macOS holds the app responsible for what its helper asks, but it isn't documented whether one of the two would be enough.
- The permission belongs to the signing team and the app's identifier, so it lasts through updates. A build without the certificate counts as a different app.
- The helper is signed with the same certificate and is inside the app when Apple checks it. `scripts/package.mjs` compiles it, which needs Xcode's command line tools.
- A full folder has no use for Photos. There the app doesn't even ask whether it may look.

| What happens | What the app does |
| --- | --- |
| "Don't Allow", or turned off later | Everything in the folder still works. Opening another photo says that Photos is turned off for this app, with a button that opens the right page of System Settings |
| Only some photos allowed | What can be seen is shown. It says that some are missing, and how to allow the rest |
| Not allowed by whoever manages the Mac | The same as "Don't Allow", without the button |
| No internet, and the original is only in iCloud | The small picture, larger, with "The full one is in iCloud. It will open when this Mac is online" |
| Optimize Mac Storage is on | The usual case. An original is fetched when it's opened, and the small picture stays until it's here. It goes in the app's cache, which has a limit |
| A download stops half way | It gives up after a minute with nothing new, and offers to try again |
| iCloud Photos is off | Whatever is in the library on this Mac still matches |
| Another library was made the system one | Nothing is found. Links are kept, and it says so |

## Which file is which item

The files in the folder were downloaded from the same library, so nearly all of them should be in it. `src/shared/photo-match.ts` decides, from what is in the file name and the file:

- the camera's name, such as `IMG_0041`. The ending may differ, because a HEIC may have been downloaded as a JPG. So may `IMG_E0041`, the edited one of `IMG_0041`
- the time. Our file names have the time on the clock where the photo was taken. Photos has the moment itself. The two may differ by whole quarter hours, up to 14 hours, and by two seconds on top
- the size in pixels, either way up: the size it has now, or else the one it had before any cropping
- photo or video
- the place, where both have one: within about 5 km

It's a match only if all of these agree, no other item fits, and no other file fits the same item. A size or time that is missing isn't an agreement. There are two exceptions, both for a camera's own kind of name:

- An item that is alone in having that name and time is a match whatever its size, because it was probably cropped or made smaller. No other file may be waiting for it.
- Items with the same name, second and size, none of them edited, are copies of one photo. Which one is taken makes no difference.

 The camera starts again at `IMG_0001` after 9,999 photos, so a name alone says little.

Connect to Photos asks the library only for items that could match, so it never reads the whole library. For each entry it lists what was taken from 15 hours before its earliest photo to 15 hours after its latest, and entries whose days overlap share one list. A photo with no time in its name can only be matched by its name and size, so it is looked for among the items of its size, taken at any time. A photo with neither isn't looked for. PhotoKit can't search by name, or by the size an item had before it was cropped, so those are compared once the items are listed. Photos can't give a checksum of an item without downloading its original, which for this library would be more than 100 GB, so matching here uses the name, time, size and place instead.

Everything else is listed for a person, with the likely ones side by side:

| | Usual reason |
| --- | --- |
| More than one fits, and they differ | The photo is in the library twice, and one was edited |
| The size is different, and the name isn't one a camera gives | It was made smaller somewhere |
| The name is different, and the size is the same | It came by message or from another app |
| There is no time to compare | A scan, or a photo that lost its date |
| Nothing fits | It was deleted from the library, or is in someone else's |

Those with one likely item come first, twelve on a page, to be ticked and connected together. Those with several come one at a time, with Back to undo the last answer. "None of these" can be taken back later too: Connect to Photos says how many there are and offers to ask again.

Nobody has to work through that list. An unmatched photo still has its small picture, caption and tags, and says that it hasn't been found in Photos when it's opened. If the original only exists in the full folder, it can be carried across as a file.

A Live Photo is one item in Photos and was downloaded as a photo and a video. The photo is matched. A light folder doesn't list the video, which stays in the full folder and in Photos.

## Links

Each entry's folder gets a file, `Photos library.json`, beside `Photo details.json`:

```json
{
  "about": "Photos of this entry that are in the Photos library. Made by Our Pet Sits.",
  "format": 1,
  "photos": {
    "2030-02-04 17.31.00 IMG_0041.HEIC": {
      "size": [4032, 3024],
      "at": [51.75, -1.26],
      "cloud": "7C1B...:001:AbC"
    }
  }
}
```

The name is the one the file had, so captions, tags, pets and sharing carry on without any change to `Photo details.json`. `cloud` is there once the photo is matched. It is Apple's cloud identifier, which means the same item on every Mac that shares the library. The identifier that a Mac uses for itself is only kept in the app's cache and looked up again when it's missing.

Two more marks can be there. `none` means that someone looked at the likely ones and it was none of them, so it isn't asked again unless they want it to be. `out` means that someone took the photo out of the entry, which changes nothing in Photos.

Small pictures are in the folder `Small pictures`, each called what the photo is called with `.jpg` after it.

An identifier that stops working is kept, and the photo is matched again from its name, time and size. Apple says that a missing item can be one that hasn't arrived yet.

The place is rounded to about a kilometre. It stays in the family's folder: nothing that is shared is made from this file.

## A folder to carry

"Make a light folder" in Settings makes a new PetSits folder, called `OurPetSits` unless another name is chosen, for a Mac that has the library. It holds the stories, the list, details, pets, the originals of shared photos, small pictures and the links, still without identifiers. Text files and documents in other folders beside the sits, such as an introduction, are copied too. The app doesn't show those. The full folder isn't changed. The matching then happens on the other Mac, because only that one can see the library.

From then on the light folder is the one to write in. Changes made in both would have to be put together by hand, and the app says so before it makes one. `Light folder.json` marks a light folder, with the date it was made. The full one gets no mark, because nothing in it is changed. The full folder is still the family's complete copy of the originals. It should be kept, and backed up.

## A folder that iCloud Drive looks after

Status: built, and tested with an invented iCloud Drive. Not tried in a real one.

A Mac can keep Desktop and Documents in iCloud Drive. macOS may then remove the contents of files it thinks aren't needed, and fetch them again when something reads them. Reading waits for the download, and without the internet it can wait for minutes.

So the light folder belongs in the home folder, beside Documents, where iCloud Drive doesn't reach. The app looks for `OurPetSits` there by itself.

If the folder is in iCloud Drive all the same:

- The helper asks macOS whether it is, which needs no permission. The app only asks about a folder in Desktop, Documents or iCloud Drive's own folder.
- One window says so, with the steps for moving it. "Not now" leaves it until the app is next opened, and "Leave it there" until another folder is chosen. Settings has the same window. The app never moves the folder or changes an iCloud setting.
- Before the app reads the folder, the helper looks for stories, lists and details that aren't on this Mac, without opening them, and asks macOS to fetch them. If they take more than eight seconds, a page says how many are still to come and opens the folder when they are here.
- A picture that isn't here is fetched when it's shown. Its place stays empty if that fails.
- Every save reads the old file first and stops if it can't, so nothing is overwritten unseen.

The folder takes about 3 GB of iCloud storage there, and a second Mac on the same account would have it too.

## New sits

"Check for photos" is beside the dates, on the page for a new entry and on the one for changing it. It offers the photos in Photos from the days on the page, saved or not, and puts those near its place first. Photos that the entry has are left out, and those of another entry are in a group of their own that names it. The choice is kept on the page and becomes links when the entry is saved, so leaving the page drops it. Nothing is copied until a photo is shared.

A full folder doesn't have the button, because its photos are files. If the app may not look in Photos yet, the button leads there and back without losing what was typed.

Photos knows the moment a photo was taken, and doesn't say in which time zone. The name of a new link uses this Mac's own time, or the time by the sun where the photo was taken if that is more than two hours away. A photo that doesn't say where is taken to be from the entry's place. It can be an hour out.

## Photos from outside

Status: being built. The helper's part is done, and tested with real files but never with a real library.

Her own photos come from her iPhone and are in Photos already. Others come from outside: an attachment in an email, a picture from Messages, something saved from the web. When she adds some to an entry, the app looks for each one in Photos before it keeps a copy, because many of them are there too.

It narrows the search by what the file says, so it never reads the whole library:

- With a time in its name or its tags, only the items taken within a few hours of it are listed.
- Without one, only the items of exactly its size in pixels, either way up. A video is found by its length instead, to within half a second.

These lists include hidden photos and every frame of a burst, which an ordinary list leaves out. They need full access, as adding does.

Mail and Messages often make a picture smaller or save it again, so its bytes differ from the item's even when it is the same photo. The app compares prints instead: the picture made 17 pixels wide and 16 high, from which `src/shared/similar.ts` makes a fingerprint. The helper makes the print of her file from the file itself, which needs no permission, and the print of an item from the small picture Photos keeps on this Mac, so nothing is downloaded. In the test photos, a smaller copy is 8 bits of 256 away from its original, and a different photo more than 100.

An item that is surely the same becomes a link, and no copy is kept. One that might be is shown side by side for her to choose. For the rest she is asked once for the whole batch: "Add to Photos", which is recommended, or "Keep it in this app only".

Adding makes one new item from one file, with the name the file came with, and leaves the file where it is. It is never tried again by itself. If no answer comes, the app can't know whether the item was made, and doesn't risk making it twice. Photos gives the new item's identifier on this Mac at once, and its cloud identifier when it has one, which can take a while.

## Safety copies

Status: built, and tested with invented stores and an invented iCloud Drive. Not tried on her Mac yet.

The app makes a safety copy of the store each day. It looks two minutes after the store opens, then every hour, and makes one when the newest is more than 20 hours old. The copies go in `Safety copies` in the app's own folder in Library, and the 7 newest are kept. A restore makes a copy of how things were just before it. Those are kept apart from the daily ones: each one for 30 days, and the 3 newest however old they are. A copy dated later than now, by a clock that was wrong, counts as older than all the rest, so it goes first. Settings says when the last copy was made. When the newest is more than 2 days old, or there is none a day after the store first ran with safety copies, it says the app hasn't been able to make one.

A copy is a folder named by its local time, such as `2026-12-28 09.05.12`. It holds a snapshot of `pets.db`, the files beside it as hard links, and `copy.json`, which lists every file with its size and sum and counts the sits and photos. A file the database names that isn't on disk is left out and listed under `missing`, so a damaged store still gets its copies and can still be restored. The check lets those files be absent, and no others. Settings says how many files the last copy couldn't find, and the newest daily copy with nothing missing is kept past the 7, so a file that goes missing is still in a copy. The store never changes a file in place, so a link takes no room and can't change under the copy. Where a link can't be made, the file is copied. The snapshot and the links are taken in one turn of the write queue. Each copy is built in a marked folder, checked, and only then given its name. An older copy is let go only after a newer one has passed its check.

"Also keep them in iCloud Drive" in Settings puts every copy on this Mac into `Our Pet Sits safety copies` in iCloud Drive as well. The live database never goes there, only finished copies. Each file goes into `pool` once, named by its sum, so a photo shared in many copies takes room once. Each copy is a folder in `copies` with its database and its note. An iCloud copy leaves out the small pictures that Photos can give again: those of linked photos with no file of their own, that Photos has given before. That keeps about 3 GB out of her iCloud Drive. A photo deleted from Photos since the last check would come back from such a copy without its small picture, and the next check marks it "Not found in Photos". Settings says when the last copy was put in iCloud Drive. It can't say when iCloud finished uploading it.

Each store has a random `store_id`, and an iCloud copy's folder name ends with its first 8 characters. Pruning in iCloud counts only this store's copies. A pool file is let go only when no note names it and it is more than a week old, so a copy from another Mac whose note hasn't arrived yet keeps its files.

"Restore to a previous version" in Settings lists the copies, newest first, each marked "Daily" or "Before a restore". A restore runs across a restart, so nothing else is running when the store is swapped:

1. Before the restart, the app builds the copy beside the store in `<store>.restoring-<id>`, checks it, and reads every file's sum. For an iCloud copy it fetches each file first. A copy made by a newer version of the app is refused before anything is made. So is one that fails its check, can't be fetched, or doesn't fit. In each case nothing has changed.
2. It notes the restore in `settings.json` and restarts.
3. At the next launch, before the store opens, it makes a "before restore" copy, keeps a note of what has been added to Photos, puts the store aside as `<store>.aside-<id>` and moves the restored copy into its place. It saves its step before each move.
4. If the restored store opens, the step is saved as opened, and the store put aside goes to the Trash. If it won't open, the store put aside comes back, and the one that failed goes to the Trash.

A stop at any point is carried on at the next launch from the saved step, and the store's folder is never missing between launches. Once a restored store has opened it is never undone. The photos added to Photos since the copy are merged into the restored store, so none is added again.

Every path in a note is checked before a file is touched. Working folders are removed only when they carry the app's mark from a run that has ended, and copies only when they are named as copies are and have a readable note.

`PETSITS_COPIES` puts the local copies somewhere else, and `PETSITS_ICLOUD` stands in for iCloud Drive. Both are read always, as `PETSITS_STORE` is, and the tests set all three to folders of their own. The tests also use these, which a packaged app ignores:

| Variable | What it does |
| --- | --- |
| `PETSITS_COPY_SOON_MS` | how long after the store opens the first look is, 120000 unless set |
| `PETSITS_COPY_EVERY_MS` | how often it looks after that, an hour unless set |
| `PETSITS_NOW_STEP_MS` | moves the clock on this much for each daily copy |
| `PETSITS_RESTART=exit` | quits when a restore is ready, and the test launches again |
| `PETSITS_FAIL_OPEN=1` | the first open after a swap fails, once |
| `PETSITS_RESTORE_STOP=after-first-rename` | stops right after the swap's first move |
| `PETSITS_TRASH` | a folder that takes what would go to the Trash |

## What could go wrong

1. Cloud identifiers are Apple's to change. That is why name, size and place are kept beside them.
2. Originals from iCloud can take many seconds each on a slow connection. The app shows the small picture at once and the full one when it comes.
3. Deleting a photo from Photos deletes it everywhere, including for this app. Only shared ones are safe in the folder. The full folder has the rest.
4. Two folders can drift apart, as above.
5. A few aren't found, fewer than one in a hundred in the first real library, and better matching didn't change that. The cause isn't confirmed. The likely ones are what Photos leaves out of a list unless it's asked: hidden photos and the unpicked frames of a burst. Others may have been deleted since the download. They keep their small pictures, and it was decided to leave it at that.

## In order

1. Matching, the helper and an invented library to test with. Done.
2. Listing, showing and sharing photos through links. Done.
3. The light folder. Done.
4. Connecting, matching and the list of near misses. Done.
5. Suggestions for new sits. Done.
6. A trial on the Mac with the library. Done.
7. The folder that stays, made with the version after the trial. Done.

Sources: Apple on [PHCloudIdentifier](https://developer.apple.com/documentation/photos/phcloudidentifier), [the entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.personal-information.photos-library), [asking for access](https://developer.apple.com/documentation/photokit/delivering-an-enhanced-privacy-experience-in-your-photos-app), [Photos permissions on a Mac](https://support.apple.com/guide/mac-help/mchl244f2895/mac) and [how macOS recognises an updated app](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements); Apple's engineers on [helpers inside an app](https://developer.apple.com/forums/thread/751802) and [local availability](https://developer.apple.com/forums/thread/833066).
