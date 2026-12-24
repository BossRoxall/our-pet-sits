# Publishing

The Publish button puts a view-only copy of the stories and selected photos at one web address. Friends open the link, type a shared password once, and can look but change nothing. The site runs on Cloudflare, in an account that belongs to whoever sets it up.

The setup below is done once, by someone comfortable with a terminal. After that, publishing happens in the app and nobody needs to see Cloudflare again.

## Setting it up

Allow about half an hour. Steps 1 and 2 are on Cloudflare's own pages.

1. Create a free account at https://dash.cloudflare.com/sign-up and confirm the email address. Turn on two-factor sign-in under My Profile, Authentication: this account controls the site.
2. In the dashboard open R2 (the file storage) and turn it on. Cloudflare asks for a card or PayPal even though the free amount is enough for this site.
3. In this folder, on the Mac:

   ```bash
   npm ci
   npm run site:setup
   ```

   The browser opens to sign in to Cloudflare. Press Allow. If the terminal asks to register a workers.dev subdomain, say yes and choose a name: it becomes part of the link, as in `pet-sits.<name>.workers.dev`, and friends will see it.

   The command makes the private storage, puts up the site and finishes by printing the address and the publish key. The key is shown once. Save both in a password manager.
4. In Our Pet Sits press Publish, paste in the address and the key, and press Connect. The app then suggests a password for friends.
5. Set a budget alert, described under [What it costs](#what-it-costs).

The site shows nothing to anyone until the first time someone presses Publish now.

`npm run site:setup` is safe to run again. It keeps the storage, everything published and the key. Run it after updating the app if the changelog says the site changed, or if a step went wrong the first time.

## Publishing

Publish shows what has been added, changed and taken out since last time. Preview opens exactly the pages that friends will get. Only new and changed files are sent. Friends see the old version until all of the new one has arrived. If the connection drops or the app closes, publish again and it carries on from what was already sent.

These never leave the Mac:

- words in a story marked "Just for us", and entries marked to be kept out
- folders that aren't in `timeline.csv`, because the row is what says whether an entry is private
- photos that aren't selected
- owners' names from the list, though a name written in a story stays in it
- the place, camera and other details stored inside photos and videos, including the separate location track that action cameras and drones record
- by default, any sit that hasn't ended yet, so nobody can tell when the house is empty

If a "Just for us" mark is damaged, or turns up in a caption, tag, place or pet's name, where it can't hide anything, publishing stops and says where to look.

The More menu has the rest:

| | |
| --- | --- |
| Go back to the version before | Friends see the previous version within seconds. Going back a second time returns to the newer one. |
| Change the password | Signs everyone out. They need the new password to get back in. |
| Take the site offline | Closes the site at once, then deletes all of its photos and pages from Cloudflare. Nothing on the Mac changes. |
| Connection | The address and the key, for connecting again. |

A photo that is taken out can't be opened by friends once the new version is up. Its file stays in the private storage until the publish after that, so that going back still works. Nothing can recall a photo that a friend has already saved, and a browser may keep what it has shown until the friend next opens the link.

## Changing the address

Do this before sending friends the link, because the old one stops working. In the Cloudflare dashboard, under Workers & Pages, Change next to "Your subdomain" sets the second part of the address. The first part is the Worker's name: rename the Worker in the dashboard, then put the same name in `site/wrangler.jsonc`. Changing only the file would make a second site at the next `npm run site:setup`. Afterwards, connect the app again with the new address.

## If the key stops working, or gets out

The app says that the site no longer knows the key and offers to reconnect. To make a new key:

```bash
npm run site:setup -- --new-key
```

The old key stops working straight away. Paste the new one into Publish, More, Connection. The site and the friends' password stay as they are.

The key can only change this one site. It can't sign in to Cloudflare, see the bill or reach anything else in the account. The app keeps it, and the friends' password, encrypted with a key held in the Mac's keychain. After an update of the app macOS may ask once whether Our Pet Sits may use the keychain: choose Always Allow. The app never writes the key to its settings or to a log.

## Another Mac

Install the app, copy the PetSits folder across, press Publish and enter the same address and key. The app reads from the site what is already there, so only the differences are sent. The friends' password isn't stored on the site in a readable form, so keep it with the key.

Use one Mac at a time. If two publish from different copies of the folder, the second one's version replaces the first, and its list of changes shows what would be taken out.

To run the setup command from another Mac, clone this repository there, run `npm ci` and sign in when asked.

## An address of your own

This is optional. It needs a domain whose DNS is managed by the same Cloudflare account, about $10 a year for a .com.

1. In `site/wrangler.jsonc`, add `"routes": [{ "pattern": "pets.example.com", "custom_domain": true }]` and set `"workers_dev"` to `false`.
2. Run `npm run site:setup`.
3. In the app, enter the new address and the same key under Publish, More, Connection, and send friends the new link.

The old link stops working, and friends type the password once more at the new one.

## What it costs

Nothing, at the size this is meant for. The free amounts, checked on 22 December 2026:

| | Free | A family's use |
| --- | --- | --- |
| Requests to the site | 100,000 a day | 10 for a first visit, then one for each photo looked at |
| Storage | 10 GB | about 0.7 GB for 500 photos and a few long videos |
| Files written | 1 million a month | about two for each new photo |
| Files read | 10 million a month | about one for each request |
| Data sent to friends | no limit | |

If the daily requests run out, the site shows a Cloudflare error page until midnight UTC. It doesn't cost anything, and it doesn't let anyone past the password, because the site has no other address.

Storage is the only part that could ever cost money. Above 10 GB it is about 2 cents a GB each month. The app warns at 8 GB and won't publish past 9.5 GB. Cloudflare has no spending limit, so set a budget alert as well: in the dashboard open Manage Account, Billing, and look for budget alerts. Choose $1, and it sends an email if the bill reaches that.

## How it is protected

- Every request goes through one small program, `site/src`. The storage behind it has no public address.
- Friends' password: words are suggested, and weak ones are refused. After ten wrong tries in 15 minutes from one home, 60 in an hour from one part of the internet, or 600 in an hour from everywhere, the site stops accepting tries for a while. Someone determined could use that to keep new friends out for a time. Friends who are already in aren't affected.
- A friend stays signed in for about 90 days, through a cookie that pages can't read.
- Search engines are told to stay away, and can't see past the password in any case.
- A link sent in a message shows a card with the name Our Pet Sits, a line saying friends need the password, and a paw print. It is the same for everyone and says nothing about the family. The card and the icons are the only files anyone can fetch without the password. `scripts/icon.py` draws them, into `site/pictures`.
- Cloudflare holds a fingerprint of the publish key and a salted hash of the password.
- Cloudflare itself could read what is stored, as any web host could. Leave out anything that would matter.
- Friends can pass on the link and the password. Change the password to start again.

## Taking it all away

In the app: Publish, More, Take the site offline. Then, in the Cloudflare dashboard, delete the Worker `pet-sits` and the R2 bucket `our-pet-sits`. Turning off R2, or closing the account, removes the card.

## Working on the site

`npm run test:site` runs the site and the setup command against a stand-in on this computer. It needs no account and sends nothing to the internet.

`node scripts/live-test.mjs` says how to try everything on Cloudflare itself. With `--go` it makes a second, temporary site called `our-pet-sits-test` with invented data, runs the app and a friend's browser against it, reports how long requests took, and deletes it again. It never touches the real site. If it is interrupted, `--clean` deletes what is left. Set `PETSITS_APP` to test a packaged app.
