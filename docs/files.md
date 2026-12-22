# The family's files

Everything the app knows is in the PetSits folder, in files that other programs can open. This page describes the two that hold what people say about their photos. Neither exists until someone saves something that belongs in it.

Both are JSON, in UTF-8, indented so that a person can read them. The app keeps anything in them that it doesn't recognise, so a file can go back and forth between an older version and a newer one. A file that can't be read is reported and left alone.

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
