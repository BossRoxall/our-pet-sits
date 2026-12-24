// The part of Settings that is seldom needed, kept closed.
import { h } from '../core/dom.ts';
import { setting } from '../core/settings.ts';
import { api } from './owner.ts';
import { lightDialog } from './photos-dialogs.ts';

export function advancedSettings() {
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
  return h('details', { class: 'advanced' }, h('summary', {}, h('h3', {}, 'Advanced')), light);
}
