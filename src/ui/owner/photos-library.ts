// Words and small questions about photos that are kept in the Photos library.
import type { Entry, MediaItem, PhotoTrouble } from '../../shared/types.ts';
import { api, own } from './owner.ts';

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
export const whyAway = async (e: Entry, m: MediaItem) =>
  WHY[(await api.photoTrouble(own(e).folder!, m.name).catch(() => null)) || 'failed'];
