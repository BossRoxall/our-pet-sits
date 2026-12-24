# The family's files

Everything the app knows is in the PetSits folder, in files that other programs can open. This page describes the marks for what is private, and the files that hold what is known about their photos. None of them exists until someone saves something that belongs in it.

All are JSON, in UTF-8, indented so that a person can read them. The app keeps anything in them that it doesn't recognise, so a file can go back and forth between an older version and a newer one. A file that can't be read is reported and left alone.

## Just for us

Words the family keeps to itself are marked where they stand in `Our story.txt`:

```text
We walked to the mill. [[Just for us: The kitchen was filthy.]] Then it rained.

[[Just for us: They asked us back in June and we aren't sure.]]
```

Each paragraph, heading and list item has marks of its own, so they never run over the end of a line. They can be typed in any text editor. `src/shared/story.ts` reads them, and `src/shared/sharing.ts` takes the words out before anything goes to the web site, the folder for friends or the book.

If part of a mark is missing, nothing is shared until someone has looked at it. The test for that is strict on purpose: it also stops at a stray `[[` or `]]`, and at "just for us:" with a colon.

A whole entry is kept back with `Yes` in the column `Just for us` of `timeline.csv`. The column is added the first time it is needed. Anything in it except no, n, false or 0 counts as yes.

Versions before 0.6.0 know neither. They show the marks as ordinary words, in the app and in anything shared from it, and they share an entry whatever that column says. Saving such a story in an older version can also damage its marks, which 0.6.0 then reports.

## Status

Whether each sit has been dealt with is kept in a column called `Status` of `timeline.csv`. It is empty for a sit still to do, `Done 2030-02-24` for one that is done, and `Skipped 2030-02-24` for one that was skipped, with the day it was marked. The word may be in any case, and the day may be missing. Anything else counts as still to do.

Time between sits and at home has a status only once it has photos or a story. The column is added the first time a status is set, and only the entry that was marked gets a cell in it.

It is for the family only: nothing about it goes to the web site, the folder for friends or the book. Older versions keep columns they don't know, so a status is still there after one of them saves the list.

## Photo details.json

One in each entry's folder, beside `Our story.txt`. It goes wherever the folder goes: when the entry is renamed, moved to the Trash, or taken back out.

```json
{
  "about": "Captions, tags and pets for the photos in this folder. Made by Our Pet Sits.",
  "format": 1,
  "pets": [{ "id": "pet-3f9a01bc", "type": "Dog", "name": "Pip" }],
  "photos": {
    "2030-02-02 10.58.21 A.JPG": {
      "caption": "Pip, digging",
      "tags": ["garden", "mud"],
      "pets": ["pet-3f9a01bc"],
      "cardFor": ["pet-3f9a01bc"],
      "file": "2184733-0d1f6a7c55e0b9c4"
    }
  }
}
```

| | |
| --- | --- |
| `pets`, at the top | Which record in `Pets.json` each pet in this entry's Pets column is. Pets nobody has said anything about aren't listed |
| `photos` | One record for each photo that has something to say, under its file name. A photo has the same name in "All images" and "Selected images", so it has one record |
| `caption` | One line of text |
| `tags` | Words. Capitals, extra spaces, hyphens and underscores make no difference: "Front-Garden" is "front garden" |
| `pets` | The pets in the photo |
| `cardFor` | The pets this photo stands for on the Pets page |
| `file` | The photo's size in bytes, and the start of the SHA-1 of its first megabyte. If a photo is renamed outside the app, this is how its record finds it again |

A record whose photo has gone is kept, because the photo may come back.

## Pets.json

One, beside `timeline.csv`.

```json
{
  "about": "The pets the app has been told about. Made by Our Pet Sits.",
  "format": 1,
  "pets": [
    { "id": "pet-3f9a01bc", "type": "Dog", "name": "Pip", "breed": "dachshund" },
    { "id": "pet-77c2e410", "type": "Dog", "name": "Pip", "sameAs": "pet-3f9a01bc" },
    { "id": "pet-90ab12cd", "type": "Dog", "name": "Pip", "notSameAs": ["pet-3f9a01bc"] }
  ]
}
```

The Pets column of `timeline.csv` still says which pets were at a sit. Each pet in it counts as a different one from every other sit's until someone says otherwise. Two pets can share a name, so a pet is known by its `id` and never by its name.

| | |
| --- | --- |
| `sameAs` | This is the same pet as that one. Both records stay, so the sits can be separated again and each keeps its own photos |
| `notSameAs` | Someone said these are different pets, so the app doesn't suggest it again |

## Backups

Before the app changes either file it puts a copy in `Backups`. Small changes tend to come in a row, so a file is copied once in any ten minutes of changes and not at every one.

## Photos library.json

In an entry's folder, when some of its photos are in the Photos library of a Mac and have no file here. It lists them under the names their files had, so `Photo details.json` works for them as for any other photo. A light folder has them, and `Light folder.json` beside `timeline.csv` marks it as one. [photos-library.md](photos-library.md) describes both.
