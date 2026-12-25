import type { LoadResult } from '../../shared/types.ts';
import { h } from '../core/dom.ts';
import { app } from '../core/state.ts';
import { plural } from '../core/words.ts';
import { accept, api } from './owner.ts';

const COPY =
  'If it is on another drive, first drag the whole PetSits folder from there into your home folder, beside Documents and not in it. It is large, so that can take an hour or more.';

/** What to say, and whether trying again is the likelier thing to help. */
function words({
  reason,
  message,
  where = '',
  drive,
}: Extract<LoadResult, { ok: false }>): [string, string[], boolean] {
  const mac = api.platform === 'darwin';
  if (reason === 'permission') {
    if (!mac)
      return [
        'The app can’t see your photos yet',
        ['Your computer is blocking the PetSits folder. Check that you can open it yourself, then try again.'],
        true,
      ];
    const outside = where.startsWith('/Volumes/');
    return [
      'The app can’t see your photos yet',
      [
        `Your Mac is blocking the ${outside ? 'drive' : 'folder'} they are in. Open System Settings, then Privacy & Security, then Files and Folders, and turn on ${outside ? 'Removable Volumes' : 'Documents'} for Our Pet Sits.`,
      ],
      true,
    ];
  }
  if (reason === 'cloud')
    return [
      'Fetching the folder from iCloud',
      [
        `The PetSits folder is in iCloud Drive, and ${plural(Number(message), 'file')} with stories and lists ${message === '1' ? 'isn’t' : 'aren’t'} on this Mac yet.`,
        'They are on their way, and the app opens by itself when they are here. If this takes more than a few minutes, check that the Mac is connected to the internet.',
      ],
      true,
    ];
  if (drive)
    return [
      `The drive “${drive}” isn’t connected`,
      ['Your stories and photos are on it. Plug it in, wait a moment, then press Try again.'],
      true,
    ];
  if (reason === 'gone')
    return [
      'The PetSits folder has moved',
      [
        `It was here: ${where}`,
        'If you moved it or gave it another name, choose it again. Nothing in it has been changed.',
      ],
      false,
    ];
  if (reason === 'wrong')
    return [
      'That isn’t the PetSits folder',
      [
        `There are no stories in “${where.split(/[\\/]/).pop()}”.`,
        'Look for the folder called PetSits or OurPetSits. It has one called Timeline inside it.',
      ],
      false,
    ];
  if (reason === 'missing')
    return [
      'Where is the PetSits folder?',
      [
        'It holds all the stories and photos, and is usually in Documents or in your home folder. Choose it to begin.',
        COPY,
      ],
      false,
    ];
  return ['Something in the PetSits folder couldn’t be read', [message || ''], true];
}

export function welcome(r: Extract<LoadResult, { ok: false }>) {
  const [title, text, again] = words(r);
  const choose = h(
    'button',
    { class: `btn${again ? '' : ' main'}`, onclick: async () => accept(await api.chooseFolder()) },
    'Choose the folder',
  );
  const retry = h(
    'button',
    { class: `btn${again ? ' main' : ''}`, onclick: async () => accept(await api.load()) },
    'Try again',
  );
  app.root.replaceChildren(
    h(
      'main',
      { class: 'welcome' },
      h('h1', {}, title),
      text.map((t) => h('p', {}, t)),
      h('div', { class: 'tools' }, ...(again ? [retry, choose] : [choose, retry])),
    ),
  );
  document.title = `${title} - Our Pet Sits`;
  if (r.reason !== 'cloud') return;
  const page = app.root.firstElementChild!;
  const look = async () => {
    const next = await api.load().catch(() => null);
    // Someone may have chosen another folder meanwhile.
    if (!page.isConnected) return;
    if (next && (next.ok || next.reason !== 'cloud')) return accept(next);
    if (next && !next.ok) page.querySelector('p')!.textContent = words(next)[1][0];
    setTimeout(look, 3000);
  };
  setTimeout(look, 3000);
}
