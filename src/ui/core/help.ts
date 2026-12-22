import { h, iconButton } from './dom.ts';
import { keyWords, shortcuts } from './keys.ts';
import { dialog } from './overlay.ts';

const TITLE = 'Keyboard shortcuts';
/** The shortcuts that work right now, from the tables that make them work. */
export function showHelp() {
  if (document.querySelector('dialog.help')) return;
  const lists = shortcuts();
  dialog(
    TITLE,
    lists.map((l) =>
      h(
        'section',
        {},
        h('h3', {}, l.title),
        h(
          'dl',
          {},
          l.rows.map((r) =>
            h(
              'div',
              {},
              h(
                'dt',
                {},
                r.keys.flatMap((k, i) => [
                  i > 0 && ' or ',
                  h(
                    'span',
                    { class: 'keys' },
                    keyWords(k).map((w) => h('kbd', {}, w)),
                  ),
                ]),
              ),
              h('dd', {}, r.says),
            ),
          ),
        ),
      ),
    ),
    { class: 'help' },
  );
}
export const helpButton = () => iconButton('help', TITLE, showHelp, { class: 'btn square' });
