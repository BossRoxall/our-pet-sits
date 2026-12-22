# Changelog

Versions follow [Semantic Versioning](https://semver.org).

## 0.2.0 - Unreleased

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
- HEIC photos on any computer, and an untested Windows build.

### Changed

- Shared copies are built from a separate bundle that contains no editing code.
- Map points live in the family's folder and are no longer part of the app.
- The project is written in TypeScript, with linting, unit tests, end-to-end tests and CI.

### Fixed

- Photos far from the screen are let go, so a big sit no longer holds every picture in memory.
- Selecting a photo no longer moves the page.

## 0.1.0 - 2026-12-20

- First version: globe, timeline, stories, selecting photos and sharing a copy.
