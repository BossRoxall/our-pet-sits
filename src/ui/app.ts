import './core/frame.ts';
import { startPrefs } from './core/state.ts';
import { accept, api, startOwner } from './owner/owner.ts';

startOwner();
Promise.all([api.getPrefs(), api.load()]).then(([prefs, library]) => {
  startPrefs(prefs);
  accept(library);
});
