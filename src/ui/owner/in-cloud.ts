// What to say when the PetSits folder is in iCloud Drive. The app works there, but may have to wait for files.
import { h, problem } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { api } from './owner.ts';

async function cloudDialog() {
  const pick = await ask(
    'This folder is in iCloud Drive',
    [
      'Everything works, and nothing is lost. But your Mac may move files to iCloud to save space, and fetch them again when they’re needed. Then stories and photos can take a while to open, or not open without the internet.',
      'It’s better to keep the folder in your home folder, beside Documents:',
      h(
        'ol',
        { class: 'names' },
        h('li', {}, 'Press Show in Finder below, then quit Our Pet Sits.'),
        h('li', {}, 'In Finder, choose New Finder Window from the File menu, then Home from the Go menu.'),
        h(
          'li',
          {},
          'Drag the PetSits folder there. If your Mac asks about moving it out of iCloud Drive, agree, and wait until it has finished.',
        ),
        h('li', {}, 'Open Our Pet Sits again and choose the folder in its new place.'),
      ),
      'You can do this another day.',
    ],
    [
      { text: 'Leave it there', value: 'leave' },
      { text: 'Not now', value: '' },
      { text: 'Show in Finder', value: 'show', main: true },
    ],
    true,
  );
  if (pick === 'leave') api.letCloud().catch(problem);
  if (pick === 'show') api.showRoot().catch(problem);
}

let told = false;
/** Once each time the app is opened, until someone says that the folder may stay. */
export function cloudOnce() {
  if (told) return;
  told = true;
  setTimeout(() => {
    if (!document.querySelector('dialog[open]')) cloudDialog();
  }, 600);
}

export function cloudSettings(shown: () => void) {
  const box = h(
    'div',
    { class: 'setting', hidden: true },
    h('h4', {}, 'iCloud Drive'),
    h('button', { class: 'btn', onclick: cloudDialog }, 'About iCloud Drive'),
    h('p', { class: 'hint' }, 'The PetSits folder is in iCloud Drive. It’s better kept in your home folder.'),
  );
  api
    .inCloud()
    .then((is) => {
      box.hidden = !is;
      if (is) shown();
    })
    .catch(() => {});
  return box;
}
