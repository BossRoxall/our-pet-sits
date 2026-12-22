import type { Outgoing } from '../../shared/sharing.ts';
import { h } from '../core/dom.ts';
import { ask } from '../core/overlay.ts';
import { go } from '../core/state.ts';
import { dates } from '../core/words.ts';

export const BROKEN_HELP =
  'It has lost part of its [[ or ]], so the app can’t tell which words are private. Take out what is left of the brackets and of “Just for us:”, select the private words, and press Just for us again.';
export const short = (line: string) => (line.length > 160 ? `${line.slice(0, 160)}...` : line);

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
