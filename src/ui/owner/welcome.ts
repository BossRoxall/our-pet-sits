import type { LoadResult } from '../../shared/types.ts';
import { h } from '../core/dom.ts';
import { app } from '../core/state.ts';
import { accept, api } from './owner.ts';

export function welcome(r: Extract<LoadResult, { ok: false }>) {
  const mac = api.platform === 'darwin';
  const [title, text] = {
    permission: [
      'The app can’t see your photos yet',
      mac
        ? 'Your Mac is blocking the Documents folder. Open System Settings, then Privacy & Security, then Files and Folders, and turn on Documents for Our Pet Sits.'
        : 'Your computer is blocking the PetSits folder. Check that you can open it yourself, then try again.',
    ],
    missing: [
      'Where is the PetSits folder?',
      'It holds the stories and photos, and is usually inside Documents. Choose it to begin.',
    ],
    error: ['Something in the PetSits folder couldn’t be read', r.message || ''],
  }[r.reason];
  app.root.replaceChildren(
    h(
      'div',
      { class: 'welcome' },
      h('h1', {}, title),
      h('p', {}, text),
      h(
        'div',
        { class: 'tools' },
        h('button', { class: 'btn main', onclick: async () => accept(await api.chooseFolder()) }, 'Choose the folder'),
        h('button', { class: 'btn', onclick: async () => accept(await api.load()) }, 'Try again'),
      ),
    ),
  );
}
