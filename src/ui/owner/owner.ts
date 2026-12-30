// The parts only the family has: adding, editing, choosing photos and sharing.
import type { Api, Entry, LoadResult, MediaItem, OwnedEntry } from '../../shared/types.ts';
import { h, icon, note, problem } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { setting } from '../core/settings.ts';
import { app, go, indexOf, stepTextSize } from '../core/state.ts';
import { aboutPhoto } from './about-photo.ts';
import { advancedSettings } from './advanced.ts';
import { bookDialog } from './book/dialog.ts';
import { duplicatesDialog } from './duplicates.ts';
import { formPage } from './form.ts';
import { cloudOnce, cloudSettings } from './in-cloud.ts';
import { labels } from './labels.ts';
import { movePage, watchLooking } from './move.ts';
import { photosSettings, startPhotos, things } from './photos-dialogs.ts';
import { isAway, notFoundNote, photoMark, whyAway } from './photos-library.ts';
import { publishDialog, startPublishing } from './publish/dialog.ts';
import { publishButton, recount } from './publish/since.ts';
import { trashPhotos } from './remove.ts';
import { sayRestored } from './restore.ts';
import { notThisPet, petTools, pictureButton, sameQuestion } from './same-pets.ts';
import { siteStatus } from './site-status.ts';
import { nextPendingButton, statusBar, statusFilter, statusMark } from './status.ts';
import { makeThumb } from './thumbs.ts';
import { startUpdates, updateDialog, updatesSettings } from './update.ts';
import { lookDialog } from './uploads.ts';
import { welcome } from './welcome.ts';

export const api = window.petsits as Api;
export const own = (e: Entry) => e as OwnedEntry;

let snapshot = '';
let told = ''; // about files that couldn't be read
let where: 'folder' | 'store' = 'folder';
/** The data is in the app's own store, so there is no PetSits folder to show or change. */
export const inStore = () => where === 'store';
/** The screen's own copy has just been brought up to date with the folder. */
export const remember = () => {
  snapshot = JSON.stringify([app.entries, app.pets]);
  recount();
};
/** Takes in what is in the folder now, and redraws only if something changed. */
export function accept(r: LoadResult | null) {
  if (!r) return;
  if (!r.ok) {
    // Nothing that is on the screen has gone away, so it stays.
    if (r.reason === 'cloud' && snapshot)
      return note('Part of the PetSits folder is still in iCloud. It will be here once this Mac has fetched it.');
    snapshot = '';
    if (r.reason === 'move') {
      app.root.replaceChildren(movePage(r));
      return;
    }
    return welcome(r);
  }
  where = r.where;
  if (where === 'store' && !offering) {
    offering = true;
    offerLook().catch(() => {}); // asked again next time
    // Once: what a restore before this launch did. Later loads have nothing to add.
    sayRestored().catch(() => {});
  }
  if (r.problems.join() !== told) note(r.problems[0] || '');
  told = r.problems.join();
  if (r.cloud) cloudOnce();
  // A redraw would forget photos marked for removing. The next look, once they are gone, picks this up.
  if (document.querySelector('.tile.marked-remove')) return;
  const now = JSON.stringify([r.entries, r.pets]);
  if (now === snapshot) return;
  snapshot = now;
  app.entries = r.entries;
  app.pets = r.pets;
  recount();
  if (app.view.id && indexOf(app.view.id) < 0)
    app.view = { ...app.view, id: null, page: app.view.page === 'story' ? app.view.from : app.view.page };
  app.render();
}
export const reload = async () => accept(await api.load());

let offering = false;
/** Once, after the move: the files that came across without a link into Photos, to look for there. */
async function offerLook() {
  if ((await api.photosState()).may !== 'yes') return;
  const n = await api.uploadsOffer();
  if (!n) return api.uploadsOffered();
  const solo = n === 1;
  const answer = await ask(
    'Look for these in Photos?',
    [
      `${things(n)} in your entries ${solo ? 'is a file' : 'are files'} kept only in this app, not in Photos. The app can look for ${solo ? 'it' : 'them'} in Photos now. Nothing is added to Photos unless you say so.`,
    ],
    [
      { text: 'Not now', value: '' },
      { text: 'Look for them', value: 'look', main: true },
    ],
  );
  await api.uploadsOffered();
  if (answer === 'look') await lookDialog('waiting');
}

async function toggle(e: Entry, m: MediaItem) {
  const on = !m.selected;
  // Unsharing one Photos can give back leaves it in Photos only, so it is shown from there.
  const from = await api.setSelected(own(e).folder!, m.name, on);
  m.selected = on;
  m.from = from;
  remember();
}
export function selectButton(e: Entry, m: MediaItem, changed: () => void) {
  const b = h('button', {
    type: 'button',
    class: 'tick share',
    // Busy rather than disabled: a disabled button loses the keyboard, and a photo from iCloud can take a while.
    onclick: async () => {
      if (b.getAttribute('aria-disabled') === 'true') return;
      b.setAttribute('aria-disabled', 'true');
      try {
        await toggle(e, m);
        draw();
        changed();
      } catch (err) {
        problem(err);
      }
      b.removeAttribute('aria-disabled');
    },
  });
  const draw = () => {
    b.replaceChildren(...(m.selected ? [icon('check'), 'Shared'] : ['Share']));
    b.setAttribute('aria-pressed', String(m.selected));
  };
  draw();
  return b;
}
const folderWord = { darwin: 'Show in Finder', win32: 'Show in File Explorer' }[api?.platform] || 'Show the folder';
export const trashWord = api?.platform === 'win32' ? 'Recycle Bin' : 'Trash';

/** Where the window is narrow the bar has only room for the short name. */
const barButton = (name: string, short: string, open: () => unknown) =>
  h(
    'button',
    { class: 'btn', 'aria-label': name, onclick: () => open() },
    h('span', { class: 'long' }, name),
    h('span', { class: 'brief' }, short),
  );
export function startOwner() {
  const media = (kind: string) => (e: Entry, m: MediaItem) =>
    `/${kind}/${[own(e).folder!, m.from, m.name].map(encodeURIComponent).join('/')}`;
  api.onTextSize(stepTextSize);
  watchLooking();
  app.mediaUrl = media('media');
  app.thumbUrl = media('thumb');
  app.storePrefs = (p) => {
    api.setPrefs(p).catch(problem);
  };
  // The day this version was first opened here, or nothing if that couldn't be kept.
  let since = '';
  const version = () => {
    const tip = since && `Updated on ${since}`;
    return h(
      'button',
      { class: 'version', 'data-tip': tip || null, 'aria-description': tip || null, onclick: updateDialog },
      `Version ${APP_VERSION}`,
    );
  };
  api
    .versionSince()
    .then((day) => {
      since = day;
      document.querySelector('.bar .version')?.replaceWith(version());
    })
    .catch(() => {});
  app.owner = {
    version,
    bar: () => [
      h(
        'button',
        {
          class: 'btn',
          onclick: () => {
            const { page, from } = app.view;
            go({ page: 'form', id: null, from: page === 'story' || page === 'form' ? from : page });
          },
        },
        icon('plus'),
        'Add new',
      ),
      barButton('Make a book', 'Book', bookDialog),
      publishButton(publishDialog),
    ],
    storyTools: (e) => [
      ...(own(e).ours ? [h('span', { class: 'ours-badge' }, icon('lock'), 'Just for us')] : []),
      h('button', { class: 'btn', onclick: () => go({ page: 'form', id: e.id }) }, 'Edit'),
      ...(own(e).folder && !inStore()
        ? [h('button', { class: 'btn', onclick: () => api.showFolder(own(e).folder!).catch(problem) }, folderWord)]
        : []),
    ],
    photoTools: (e) =>
      e.media.length > 1
        ? [h('button', { class: 'btn small', onclick: () => duplicatesDialog(own(e)) }, 'Find duplicates')]
        : [],
    statusBar,
    statusMark,
    nextPendingButton,
    statusFilter,
    selectButton,
    trash: (e, list) => trashPhotos(own(e), list),
    trashWord,
    holding: (on, count = 0) => api.setMarked(on ? count : 0),
    aboutPhoto,
    labels,
    sameQuestion,
    petTools,
    notThisPet,
    pictureButton,
    settings: (shown) => ({
      site: setting(
        'Connection',
        siteStatus(),
        'Publish uses this. If it stops working, this says why and what to do.',
      ),
      updates: updatesSettings(),
      photos: h('div', {}, photosSettings(shown), cloudSettings(shown)),
      advanced: advancedSettings(),
    }),
    form: formPage,
    makeThumb,
    letGo: api.letGo,
    isAway,
    whyAway,
    photoMark,
    notFoundNote,
  };
  // Pick up stories saved in another program and photos moved by hand. Never
  // while something is open that a redraw would throw away, such as photos marked for removing.
  // A look that finds something open is kept, and made once nothing holds it back or the window is focused again.
  const holdsBack = () =>
    !!document.querySelector('dialog[open], .panel, .tile.marked, .tile.marked-remove') || app.view.page === 'form';
  let kept = false;
  const look = async () => {
    kept = false;
    if (holdsBack()) {
      kept = true;
      return;
    }
    const r = await api.load();
    // Something may have been opened while it loaded.
    if (holdsBack()) kept = true;
    else accept(r);
  };
  api.onFocus(() => {
    look().catch(problem);
  });
  // A dialog or a panel leaves the page as it closes (overlay.ts), and a panel hangs deep in it, so the whole page is
  // watched for the moment nothing holds back any more.
  let soon = false;
  new MutationObserver(() => {
    if (!kept || soon || holdsBack()) return;
    soon = true;
    // After a macrotask, so whatever the dialog's answer sets off (a write to the store, say) goes first.
    setTimeout(() => {
      soon = false;
      if (kept) look().catch(problem);
    });
  }).observe(document.body, { childList: true, subtree: true });
  api.onProblem((text) => note(text));
  startPhotos();
  startPublishing();
  startUpdates();
}
