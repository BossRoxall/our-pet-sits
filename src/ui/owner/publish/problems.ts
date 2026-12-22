// What each thing that can go wrong means, and what to do about it.
import type { SiteProblem } from '../../../shared/site.ts';

const SAFE = 'Nothing is lost. Friends still see the site as it was.';
export const PROBLEMS: Record<SiteProblem, [title: string, ...text: string[]]> = {
  offline: ['The site can’t be reached', 'Check that this computer is on the internet, then try again.', SAFE],
  slow: ['The internet is very slow just now', 'The site didn’t answer in time. Try again later.', SAFE],
  key: [
    'The app needs to be connected again',
    'The site no longer knows this app’s publish key. Ask whoever looks after the site for a new one, and paste it here.',
    SAFE,
  ],
  keychain: [
    'The app needs to be connected again',
    'The computer’s keychain didn’t hand over the publish key. If it asked for permission, try again and allow it. Otherwise paste the key here.',
    SAFE,
  ],
  address: [
    'That isn’t the site',
    'Something answered at that address, but it isn’t the web site for Our Pet Sits. Check the address.',
  ],
  busy: [
    'Someone else has just published',
    'The site changed while this was being prepared, perhaps from another computer. Look at what is different now, then publish again.',
    SAFE,
  ],
  full: [
    'There isn’t room on the site',
    'Its storage is nearly full. Select fewer videos, which take the most room, and publish again.',
    SAFE,
  ],
  limit: [
    'The site has had enough for today',
    'It can only be asked so many times a day. It starts afresh at midnight, Greenwich time. Try again tomorrow.',
    'What has been sent so far is kept, and nothing is lost.',
  ],
  weak: ['Choose a stronger password', 'The site found that password too easy to guess.'],
  password: ['The site has no password yet', 'Choose one for your friends first. The site stays closed until then.'],
  missing: ['Something didn’t arrive', 'A photo or video is missing on the site. Publish again to send it.', SAFE],
  damaged: ['Something was damaged on its way', 'Publish again to send it once more.', SAFE],
  nothing: ['There is nothing to go back to', 'The site has only been published once.'],
  server: [
    'The site isn’t working just now',
    'It answered, but with an error. Wait a few minutes and try again.',
    SAFE,
  ],
  old: [
    'The site needs an update',
    'This app is newer than the site. Whoever looks after the site can bring it up to date by running its setup again.',
    SAFE,
  ],
  newer: ['This app needs an update', 'The site is newer than this app. Install the newest Our Pet Sits first.', SAFE],
  stopped: ['Stopped', 'What has been sent is kept, so next time will be quicker.', SAFE],
  none: ['Publishing isn’t set up on this computer yet', 'It needs the address of the site and its publish key.'],
};
