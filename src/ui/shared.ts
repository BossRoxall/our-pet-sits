// The copy friends open in a web browser. It can look but not change anything.
import './core/frame.ts';
import { app, startPrefs } from './core/state.ts';

const KEY = 'our-pet-sits';
app.mediaUrl = (_e, m) => `files/photos/${m.file}`;
app.thumbUrl = (_e, m) => `files/photos/${m.thumb}`;
let saved: unknown = null;
try {
  saved = JSON.parse(localStorage.getItem(KEY) || 'null');
} catch {
  /* private browsing: choices last until the page closes */
}
app.storePrefs = (p) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* as above */
  }
};
startPrefs(saved);
app.entries = window.PETSITS_SHARE?.entries || [];
app.pets = window.PETSITS_SHARE?.pets || [];
app.render();
