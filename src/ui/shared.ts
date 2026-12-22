// The copy friends open in a web browser. It can look but not change anything.
import './core/frame.ts';
import { app, startPrefs } from './core/state.ts';

const KEY = 'our-pet-sits';
const PHOTOS = ON_THE_WEB ? '/photos' : 'files/photos';
app.mediaUrl = (_e, m) => `${PHOTOS}/${m.file}`;
app.thumbUrl = (_e, m) => `${PHOTOS}/${m.thumb}`;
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
