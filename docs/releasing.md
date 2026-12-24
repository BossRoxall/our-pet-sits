# Releasing

The app is handed out from a small public address on Cloudflare, `pet-sits-updates`. It has storage of its own and holds nothing but the app. It can't reach the family's site, its storage or anyone's photos.

An app that is signed asks that address for a list of versions 20 seconds after it opens, every six hours, and a minute after the Mac wakes up. When there is a newer version it is fetched in the background, and Electron's own updater puts it in place. macOS checks that the new version is signed by the same developer as the old one, and its size and fingerprint have to match the list.

An app built without a certificate never looks.

## Once, on the Mac that makes releases

1. Make a "Developer ID Application" certificate. In Keychain Access choose Certificate Assistant, Request a Certificate From a Certificate Authority, and save the request to disk. Upload it at developer.apple.com under Certificates, with the G2 intermediary, and double-click what comes back. Install Apple's own [G2 intermediate](https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer) too. `security find-identity -v -p codesigning` should then list one identity.
2. Make an app-specific password at account.apple.com, then run the command below. It asks for everything, and keeps it in the keychain.
3. Make the place for updates.

```bash
xcrun notarytool store-credentials our-pet-sits
```

```bash
npm run updates:setup -- --dry-run
```

```bash
npm run updates:setup
```

The last one writes the address in `.release.json`, which git leaves out. The address is built into every app, so it has to stay the same once one is handed out.

Keep a backup of the certificate with its private key. In Keychain Access, export it as a `.p12` and store that in a password manager, never in this folder. A new certificate for the same Apple team works for updates as well, so losing it isn't the end, but Apple limits how many there can be.

## For each version

1. Raise `version` in `package.json` and write what is new in `CHANGELOG.md`, under a heading with that number.
2. Commit, on `main`.
3. Try it, then do it:

```bash
npm run release -- --dry-run
```

```bash
npm run release
```

It runs the tests, builds the app for both kinds of Mac, and checks every program inside it for what Apple asks for. It sends the app and the disk images to Apple, and waits. It looks through the finished app for keys, names and photos. Then it says what it is about to send, and does so only after you type yes. The list of versions goes last, so if anything stops half way, everyone still has the version before.

The version before stays available, and older ones are deleted. `--keep-old` leaves them.

`--apple-chip-only` leaves out Macs with an Intel processor, which saves about half the wait. They stay on the version they have.

There is no way to take a version back from people who have it. If something is wrong with one, release a higher number with the old code.

## The first copy on a new Mac

Open the address in a browser and download the disk image for that Mac: "Apple chip" or "Intel", which About This Mac in the Apple menu says. It needs macOS 13 or later. Open the disk image, drag the app onto Applications, and open it from there. An app that is opened from somewhere else offers to move itself.

Then it looks for the PetSits folder in Documents and in the home folder, and asks for it if it isn't in either. If the folder came on an external drive, copy it into the home folder first, beside Documents, and the app finds it there. In Documents it may end up in iCloud Drive, and be slow to open. A folder on a drive works too, as long as the drive is connected.

If whoever uses the Mac isn't an administrator on it, updates can't replace the app in Applications. Put it in an Applications folder inside their home folder instead.

## Trying updates without releasing

```bash
npm run updates:try
```

This makes two small versions under another name, serves the newer one from this computer, and checks three things: a damaged version is refused, "Later" puts it in place on closing, and "Restart and update" opens the new one. It keeps to a temporary folder.
