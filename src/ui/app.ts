import './core/frame.ts';
import { startPrefs } from './core/state.ts';
import { accept, api, startOwner } from './owner/owner.ts';

startOwner();
// The colours come first: the first load can wait a while on the move's look at the folder.
const prefs = api.getPrefs().then(startPrefs);
Promise.all([prefs, api.load()]).then(([, library]) => accept(library));
