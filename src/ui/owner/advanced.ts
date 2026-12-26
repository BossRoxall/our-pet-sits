// The part of Settings that is seldom needed, kept closed.
import { h, problem } from '../core/dom.ts';
import { setting } from '../core/settings.ts';
import { api, inStore } from './owner.ts';
import { lightDialog } from './photos-dialogs.ts';

export function advancedSettings() {
  if (inStore()) {
    // Everything here is about the PetSits folder, which the app doesn't use with its own store, so the card isn't
    // shown. It is drawn in a moment, around this.
    const none = h('div', { hidden: true });
    queueMicrotask(() => {
      const card = none.closest<HTMLElement>('.group');
      if (card) card.hidden = true;
    });
    return none;
  }
  // A light folder can't be made from a light folder, so it stays out of sight there.
  const light = setting(
    'Make a light folder',
    h('button', { class: 'btn', onclick: lightDialog }, 'Make a light folder'),
    'A smaller copy of this folder, for a second Mac that already has the photos in its Photos app.',
  );
  light.hidden = true;
  api
    .photosState()
    .then((s) => {
      light.hidden = s.light;
    })
    .catch(() => {}); // the folder went away while Settings was open
  return h('details', { class: 'advanced' }, h('summary', {}, h('h3', {}, 'Advanced')), movingNote(), light);
}

/** What to do about the PetSits folder on a new Mac. It only tells; nothing is moved, copied or deleted. */
function movingNote() {
  const words = h('div', {}, h('p', { class: 'hint' }, 'Looking at where the PetSits folder is...'));
  const show = h(
    'button',
    { class: 'btn', onclick: () => api.showRoot().catch(problem), hidden: true },
    'Show the PetSits folder',
  );
  const note = h('div', { class: 'setting' }, h('h4', {}, 'Moving to a new Mac'), words, show);
  // Drawn once all three have answered, so it is never half of itself. What couldn't be found out isn't guessed.
  Promise.allSettled([api.onOtherDrive(), api.photosState(), api.inCloud()]).then(([drive, state, cloud]) => {
    const said: string[] = [];
    const light = state.status === 'fulfilled' ? state.value.light : null;
    if (drive.status === 'fulfilled')
      said.push(
        drive.value
          ? 'This PetSits folder is on another drive, not on this Mac. Migration Assistant doesn’t bring it across. Plug the drive into the new Mac, or copy the folder from it.'
          : light
            ? 'If you use Apple’s Migration Assistant, the PetSits folder and your photos come across with everything else.'
            : 'If you use Apple’s Migration Assistant, the PetSits folder and your photos come across with everything else, and there is nothing to do here.',
      );
    said.push(
      'Setting up the new Mac from scratch? Copy the PetSits folder to its home folder, beside Documents and not in it, then open Our Pet Sits. If it asks where the folder is, choose it.',
    );
    if (light === true)
      said.push(
        'This is a light folder. Most of its full photos come from the Photos app, and some may be only in the full folder it was made from. On the new Mac, turn on iCloud Photos and let it finish downloading, then choose Connect to Photos in Settings. Keep the full folder until the new Mac shows the full photos.',
      );
    if (light === null)
      said.push(
        'If this is a light folder, made from another one, keep that full folder until the new Mac shows the full photos.',
      );
    if (cloud.status === 'fulfilled' && cloud.value)
      said.push(
        'This folder is in iCloud Drive. Move it to your home folder before copying it, or some files may stay behind in iCloud. About iCloud Drive, under Photos, explains how.',
      );
    words.replaceChildren(...said.map((text) => h('p', { class: 'hint' }, text)));
    show.hidden = false;
  });
  return note;
}
