// The web site in Settings: whether Publish will work, and if it won't, why and what to do.
import type { SiteProblem } from '../../shared/site.ts';
import { h, reason } from '../core/dom.ts';
import { api } from './owner.ts';
import { publishDialog } from './publish/dialog.ts';
import { PROBLEMS } from './publish/problems.ts';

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
    says.textContent = words;
    row.replaceChildren(...(b ? [b] : []));
    // Back to the button, for whoever pressed the one before it.
    if (b && document.activeElement === node) b.focus();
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
  async function look(): Promise<Said> {
    const { at } = await api.siteInfo();
    if (!at) return trouble('none');
    let timer = 0;
    const r = await Promise.race([
      api.siteStatus(),
      new Promise<null>((ok) => {
        timer = window.setTimeout(() => ok(null), LIMIT);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!r) return [AWAY, again(false)];
    if (!r.ok) return trouble(r.problem);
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
      said = await look();
    } catch (e) {
      said = [reason(e), again()];
    }
    // An answer to an older question, or to a Settings that has closed since.
    if (mine !== turn || !node.isConnected) return;
    show(said);
  }

  check();
  return node;
}
