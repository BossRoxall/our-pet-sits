import type { Outgoing } from '../../shared/sharing.ts';
import { h } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { go } from '../core/state.ts';
import { dates, plural } from '../core/words.ts';

export const BROKEN_HELP =
  'The app can’t tell which words are private. In a story, take out what is left of the brackets and of “Just for us:”, select the private words, and press Just for us again. Captions, tags, places and pets’ names can’t have private words in them, so take those words out.';
export const short = (line: string) => (line.length > 160 ? `${line.slice(0, 160)}...` : line);

/** Why some folders are left out of everything that is shared, or nothing. */
export const strayText = ({ stray }: Outgoing) =>
  stray.length
    ? `${plural(stray.length, 'folder')} not in the timeline’s list, so the app can’t tell whether ${stray.length === 1 ? 'it is' : 'they are'} private: ${stray.map((e) => `${e.place} (${dates(e)})`).join(', ')}. To include one, open it, press Edit, look at it and press Save.`
    : '';

/** Says which stories have damaged marks. True if there are any: then nothing may be shared. */
export async function stopIfBroken({ broken }: Outgoing): Promise<boolean> {
  if (!broken.length) return false;
  const pick = await ask(
    broken.length === 1 ? 'A “Just for us” mark is damaged' : 'Some “Just for us” marks are damaged',
    [
      'Nothing has been shared. These lines need a look first:',
      h(
        'ul',
        { class: 'names' },
        broken.flatMap(({ e, lines }) =>
          lines.map((l) => h('li', {}, h('strong', {}, `${e.place}, ${dates(e)}`), h('p', {}, short(l)))),
        ),
      ),
      BROKEN_HELP,
    ],
    [
      { text: 'Close', value: '' },
      { text: `Open ${broken[0].e.place}`, value: 'open', main: true },
    ],
    true,
  );
  if (pick) go({ page: 'form', id: broken[0].e.id });
  return true;
}
