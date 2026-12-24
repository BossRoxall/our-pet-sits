// The web site in Settings: whether Publish will work, and if it won't, why and what to do.
import type { SiteProblem } from '../../shared/site.ts';
import { h, reason } from '../core/dom.ts';
import { api } from './owner.ts';
import { publishDialog } from './publish/dialog.ts';
import { PROBLEMS } from './publish/problems.ts';
import { recount } from './publish/since.ts';

/** How long the site has to answer before it counts as out of reach. */
const LIMIT = 10_000;
const AWAY = 'The site can’t be reached just now. Is the internet on? Your settings are kept.';

type Said = [words: string, button?: HTMLElement];

export function siteStatus(): Node {
  // A screen reader says only what is put into a place that is already there.
  const says = h('p', { class: 'site-says', role: 'status' });
  const row = h('div', { class: 'row-tools' });
  const node = h(
    'div',
    // Named, so moving the keyboard here says what this is rather than reading out the old words.
    { class: 'site-status', tabindex: '-1', role: 'group', 'aria-label': 'Connection to the site' },
    says,
    row,
  );
  let turn = 0;

  const button = (text: string, run: () => unknown, main = true) =>
    h('button', { type: 'button', class: main ? 'btn small main' : 'btn small', onclick: () => run() }, text);
  /** The Publish window's connection step, at the address and the key. */
  const connect = (text: string, main = true) => button(text, () => publishDialog(true, check), main);
  const again = (main = true) => button('Try again', check, main);
  const show = ([words, b]: Said) => {
    // A late answer can take away the button the keyboard is on, and the keyboard mustn't leave with it.
    const had = node.contains(document.activeElement);
    says.textContent = words;
    row.replaceChildren(...(b ? [b] : []));
    if (had && !node.contains(document.activeElement)) (b || node).focus();
    // Back to the button, for whoever pressed the one before it.
    else if (b && document.activeElement === node) b.focus();
  };

  async function trouble(code: SiteProblem): Promise<Said> {
    const [title] = PROBLEMS[code];
    const told = PROBLEMS[code].slice(0, 2).join('. ');
    if (code === 'none')
      return ['There’s no web site yet. You can still save an offline copy for friends.', connect('Set up the site')];
    if (code === 'key')
      return ['The site is there, but it didn’t accept the publish key.', connect('Enter the key again')];
    if (code === 'keychain')
      return [
        'The publish key isn’t in this Mac’s Keychain any more, or the Keychain didn’t hand it over.',
        connect('Enter the key again'),
      ];
    if (code === 'offline' || code === 'slow') return [AWAY, again(false)];
    if (code === 'address')
      return ['Something answered, but it isn’t the site for Our Pet Sits.', connect('Change the address')];
    if (code === 'old') return [told];
    if (code === 'newer') {
      const updates = await api.updateState().then(
        // Only while Check now is there to press.
        (s) => ['idle', 'latest', 'failed'].includes(s.is),
        () => false,
      );
      return [updates ? `${told} Use Check now under Updates.` : told];
    }
    return [title, again()];
  }
  /** Still the newest check, in a Settings that is still open. */
  const newest = (mine: number) => mine === turn && node.isConnected;
  async function look(mine: number): Promise<Said> {
    const { at } = await api.siteInfo();
    if (!at) return trouble('none');
    // Out of reach for now, but the answer is still shown when it comes: the first check after an update
    // can wait on the Keychain asking whether the app may have the key.
    const timer = window.setTimeout(() => newest(mine) && show([AWAY, again(false)]), LIMIT);
    const r = await api.siteStatus().finally(() => clearTimeout(timer));
    if (!r.ok) return trouble(r.problem);
    // The check may have brought published.json up to date, and the Publish button counts from it.
    recount();
    const { at: there, status } = r.value;
    return status.hasPassword
      ? [
          `Connected to ${there}. Checked just now. Nothing to set up before publishing.`,
          connect('Change the address or key', false),
        ]
      : [
          `Connected to ${there}, but your friends’ password isn’t chosen yet. Publish asks for it.`,
          button('Choose the password', () => publishDialog(false, check)),
        ];
  }
  async function check() {
    const mine = ++turn;
    // The button goes while the site is asked, so the keyboard waits here rather than falling out of Settings.
    if (row.contains(document.activeElement)) node.focus();
    show(['Checking the connection to the site...']);
    let said: Said;
    try {
      said = await look(mine);
    } catch (e) {
      said = [reason(e), again()];
    }
    // An answer to an older question, or to a Settings that has closed since.
    if (!newest(mine)) return;
    show(said);
  }

  check();
  return node;
}
