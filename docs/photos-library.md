# Photos from the Photos library

Status: built, and tested with an invented library. Nothing here has run against a real Photos library yet.

The family's photos live in one person's iCloud Photos library, and come to more than 100 GB. The person who uses the app most has that library on their own Mac, where a second full copy won't fit. So the app shows photos from the library itself, and the PetSits folder keeps only what Photos doesn't have: the stories, the list, which photos were selected, captions, tags and pets.

## What is where

| | In the PetSits folder | From Photos |
| --- | --- | --- |
| Stories, list, captions, tags, pets | Yes | |
| Selected photos and videos | Yes, the original file | |
| Small pictures of all the others | Yes, 560 pixels, about 95 KB each | If one is missing |
| All the others at full size | | When someone opens one |

Stories, publishing, the book and offline copies use selected photos, so none of them ever waits for Photos or needs the internet. With the small pictures in the folder, every page also looks complete when Photos can't be reached. Thirty thousand of them come to about 3 GB.

A selected photo keeps its original file and not a smaller one. It has the file name its caption is stored under, the right ending, its date, and enough pixels for a full page in the book.

## Seeing without touching

Electron can't open the Photos library, so a helper does: `photos/helper.swift`, about 250 lines, using Apple's PhotoKit. It starts when it's first needed and ends with the app. The app writes a line of JSON to it and gets lines back. Pictures go into files in the app's cache.

It can say whether it may look, ask for permission, list what was taken between two dates, turn an identifier into an item on this Mac, and hand over a small picture or an original. It has no code that adds, changes or deletes anything, and a test reads the source to keep it so. PhotoKit has no permission for reading only: macOS asks for "full access" because that is the only kind that includes looking.

Reading the library's database directly would avoid the helper. Its layout is private and changes between versions of macOS, and it would need Full Disk Access.

## Permission

- macOS asks once. The question names Our Pet Sits, with our own sentence: "Our Pet Sits shows your photos beside your stories. It never changes or deletes anything in Photos."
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

It's a match only if all of these agree, no other item fits, and no other file fits the same item. A size or time that is missing isn't an agreement. The one exception is an edited photo that is alone in having that name and time: it's a match whatever its size, because it may have been edited again since the file was downloaded. The camera starts again at `IMG_0001` after 9,999 photos, so a name alone says little.

Everything else is listed for a person, with the likely ones side by side:

| | Usual reason |
| --- | --- |
| More than one fits | The photo is in the library twice |
| The size is different, and Photos doesn't say that it was edited | It was made smaller somewhere, or the edit was undone |
| The name is different, and the size is the same | It came by message or from another app |
| There is no time to compare | A scan, or a photo that lost its date |
| Nothing fits | It was deleted from the library, or is in someone else's |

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

The name is the one the file had, so captions, tags, pets and the selection carry on without any change to `Photo details.json`. `cloud` is there once the photo is matched. It is Apple's cloud identifier, which means the same item on every Mac that shares the library. The identifier that a Mac uses for itself is only kept in the app's cache and looked up again when it's missing.

Two more marks can be there. `none` means that someone looked at the likely ones and it was none of them, so it isn't asked again. `out` means that someone took the photo out of the entry, which changes nothing in Photos.

Small pictures are in the folder `Small pictures`, each called what the photo is called with `.jpg` after it.

An identifier that stops working is kept, and the photo is matched again from its name, time and size. Apple says that a missing item can be one that hasn't arrived yet.

The place is rounded to about a kilometre. It stays in the family's folder: nothing that is shared is made from this file.

## A folder to carry

"Make a light folder" in Settings makes a new PetSits folder, called `OurPetSits` unless another name is chosen, for a Mac that has the library. It holds the stories, the list, details, pets, selected originals, small pictures and the links, still without identifiers. The full folder isn't changed. The matching then happens on the other Mac, because only that one can see the library.

From then on the light folder is the one to write in. Changes made in both would have to be put together by hand, and the app says so before it makes one. `Light folder.json` marks a light folder, with the date it was made. The full one gets no mark, because nothing in it is changed. The full folder is still the family's complete copy of the originals. It should be kept, and backed up.

## A folder that iCloud Drive looks after

Status: planned for the next version. Worked out from the code and Apple's documentation, and not tried.

A Mac can keep Documents in iCloud Drive. macOS may then remove the contents of files it thinks aren't needed, and fetch them again when something reads them. A light folder in there would be affected like this:

- Reading waits for the download, and only a few files are read at once, so the app can seem stuck.
- If a story or the list can't be fetched, the whole folder doesn't open. For a small or selected picture, only that picture is missing.
- Every save reads the old file first and stops if it can't, so nothing is overwritten unseen.
- The folder takes about 3 GB of iCloud storage, and a second Mac on the same account would have it too.

The app should ask macOS whether the folder is in iCloud Drive, through the helper, when it opens and when one is chosen. If it is, one message says so and suggests moving the folder to the home folder, outside Documents, and then choosing it again. It offers to continue anyway, and doesn't ask twice for the same folder. The app never moves the folder or changes an iCloud setting. A story that can't be fetched should be reported by name, with the rest of the folder still open and that story locked against editing.

## New sits

Once an entry is saved, "Find in Photos" on its Edit page offers the photos in Photos that were taken then, and puts those near the entry's place first. It adds links, never copies, except for photos that are selected. It suggests and never adds by itself.

Photos knows the moment a photo was taken, and doesn't say in which time zone. The name of a new link uses this Mac's own time, or the time by the sun where the photo was taken if that is more than two hours away. It can be an hour out.

## What could go wrong

1. The permission has only been worked out from documentation. If macOS doesn't connect the helper with the app, it refuses without asking. The way out is to give the helper a small app bundle of its own.
2. How many files match is unknown until it's tried on the real library. Downloads from iCloud may have lost their place, or been made from edited versions with another size.
3. Cloud identifiers are Apple's to change. That is why name, size and place are kept beside them.
4. Originals from iCloud can take many seconds each on a slow connection. The app shows the small picture at once and the full one when it comes.
5. Deleting a photo from Photos deletes it everywhere, including for this app. Only selected ones are safe in the folder. The full folder has the rest.
6. Two folders can drift apart, as above.

## In order

1. Matching, the helper and an invented library to test with. Done.
2. Listing, showing and selecting photos through links. Done.
3. The light folder. Done.
4. Connecting, matching and the list of near misses. Done.
5. Suggestions for new sits. Done.
6. A trial on the Mac with the library: ten photos first, then everything.

Sources: Apple on [PHCloudIdentifier](https://developer.apple.com/documentation/photos/phcloudidentifier), [the entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.personal-information.photos-library), [asking for access](https://developer.apple.com/documentation/photokit/delivering-an-enhanced-privacy-experience-in-your-photos-app), [Photos permissions on a Mac](https://support.apple.com/guide/mac-help/mchl244f2895/mac) and [how macOS recognises an updated app](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements); Apple's engineers on [helpers inside an app](https://developer.apple.com/forums/thread/751802) and [local availability](https://developer.apple.com/forums/thread/833066).
