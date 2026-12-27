// Words and small questions about photos that are kept in the Photos library.
import type { Entry, MediaItem, PhotoTrouble } from '../../shared/types.ts';
import { h, icon } from '../core/dom.ts';
import { api, own } from './owner.ts';
import { trashPhotos } from './remove.ts';

export const isAway = (m: MediaItem) => m.from === 'Photos';

const WHY: Record<PhotoTrouble, string> = {
  denied: 'Our Pet Sits isn’t allowed to look in Photos. This is the small picture.',
  offline: 'The full one is in iCloud. It will open when this Mac is online.',
  away: 'The full one is in iCloud. It will open when this Mac is online.',
  gone: 'This isn’t in Photos any more, or hasn’t arrived there yet. This is the small picture.',
  drive: 'The drive with the Photos library isn’t connected. This is the small picture.',
  disk: 'There isn’t enough room on this Mac to open the full one.',
  cancelled: 'Photos stopped before the full one was here.',
  failed: 'Photos didn’t answer. This is the small picture.',
  unmatched: 'This hasn’t been found in Photos. This is the small picture.',
};
/** One that is marked says nothing here: its note already says why. */
export const whyAway = async (e: Entry, m: MediaItem) =>
  m.notFound ? '' : WHY[(await api.photoTrouble(own(e).folder!, m.name).catch(() => null)) || 'failed'];

const NOT_FOUND = {
  missed:
    'Not found in Photos. It may have been deleted there, or iCloud may not have brought it to this Mac yet. The app keeps its small picture.',
  never: 'Only a small picture of this is here. It hasn’t been found in Photos.',
};
/**
 * On the tile of one that isn't found in Photos, with the words as its tip. It lies over the tile's button, so a click
 * on it is passed on to that, Shift and all.
 */
export function photoMark(m: MediaItem) {
  if (!m.notFound) return '';
  const tip = NOT_FOUND[m.notFound];
  return h(
    'span',
    {
      class: 'not-found',
      role: 'img',
      'aria-label': 'Not found in Photos',
      'data-tip': tip,
      'aria-description': tip,
      onclick: (c: MouseEvent) =>
        (c.currentTarget as Element).parentElement?.querySelector('.open')?.dispatchEvent(new MouseEvent('click', c)),
    },
    icon('unfound'),
  );
}
/** Under one that isn't found in Photos, when it fills the window. With `gone`, a way to take it out of the entry. */
export function notFoundNote(e: Entry, m: MediaItem, gone: (() => void) | null) {
  if (!m.notFound) return '';
  return h(
    'p',
    { class: 'not-found-note' },
    NOT_FOUND[m.notFound],
    gone &&
      h(
        'button',
        {
          class: 'btn',
          onclick: async () => {
            if ((await trashPhotos(own(e), [m])).includes(m.name)) gone();
          },
        },
        'Take it out of this entry',
      ),
  );
}
