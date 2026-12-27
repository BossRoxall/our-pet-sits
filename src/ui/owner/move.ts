import type { LoadResult, MoveProgress, MoveResult } from '../../shared/types.ts';
import { h } from '../core/dom.ts';
import { app } from '../core/state.ts';
import { count, pacer, plural } from '../core/words.ts';
import { accept, api } from './owner.ts';

type Move = Extract<LoadResult, { reason: 'move' }>;

const TITLE = 'Moving your sits into the app';

const LINE: Record<MoveProgress['step'], string> = {
  looking: 'Looking at the PetSits folder',
  copying: 'Moving',
  checking: 'Checking everything arrived',
};

const COULD_NOT = 'The app couldn’t finish the move. Nothing has changed.';

/** What a move that threw, as the window hears of it, comes to: Electron's own wording is for programmers. */
function failed(e: unknown): MoveResult {
  console.error(e);
  return { ok: false, why: COULD_NOT, handedOff: false };
}

/** A page of the move, in the layout of the folder pages. */
function shell(...kids: (Node | Node[] | null | false)[]) {
  return h('main', { class: 'welcome move' }, ...kids);
}

/** A list of what was found, folded away behind "Show them" when it is long. */
function list(items: string[]) {
  const ul = h(
    'ul',
    {},
    items.map((t) => h('li', {}, t)),
  );
  if (items.length <= 3) return ul;
  return h('details', {}, h('summary', {}, 'Show them'), ul);
}

/** Kept outside the line, so a page drawn again on a window focus carries on with the pace so far. */
const paceOf = pacer();

/**
 * The progress line and its bar. Only the step's name is announced, and only when it changes: the counts and the time
 * left beside it change often and stay out of the live region. The time left goes by this step's own pace.
 */
function line(first: MoveProgress | undefined) {
  const step = h('span', { role: 'status' });
  const numbers = h('span');
  const bar = h('progress', { 'aria-label': 'How far it has come' }) as HTMLProgressElement;
  const set = (p: MoveProgress) => {
    if (step.textContent !== LINE[p.step]) step.textContent = LINE[p.step];
    const left = paceOf(p);
    numbers.textContent = p.of > 0 ? `: ${count(p.done)} of ${count(p.of)}${left ? `, ${left}` : ''}` : '';
    if (p.of > 0) {
      bar.max = p.of;
      bar.value = p.done;
    } else bar.removeAttribute('value');
  };
  set(first ?? { step: 'copying', done: 0, of: 0 });
  return { el: h('div', { class: 'move-progress' }, h('p', {}, step, numbers), bar), set };
}

/** The progress line, kept up to date for as long as its page is on the screen. */
function progress(first: MoveProgress | undefined) {
  const { el, set } = line(first);
  const stop = api.onMoveProgress((p) => {
    if (!el.isConnected) return stop();
    set(p);
  });
  return el;
}

/** A page's heading takes the focus, so that a change of state is where the keyboard and screen reader are. */
function focused<T extends HTMLElement>(page: T): T {
  const title = page.querySelector('h1')!;
  title.setAttribute('tabindex', '-1');
  queueMicrotask(() => title.focus());
  return page;
}

/** Shows how a move ended, once it has, unless the page has moved on. */
function follow(running: Promise<MoveResult | null>, page: HTMLElement) {
  running
    .catch(failed)
    .then((result) => {
      if (!page.isConnected) return;
      // No move runs any more: the look at the folder says how it ended.
      if (!result) return api.load().then(accept);
      app.root.replaceChildren(finished(result));
    })
    .catch((e) => {
      if (page.isConnected) app.root.replaceChildren(finished(failed(e)));
    });
}

/** The move is running: no buttons, only how far it has come. */
function moving(from: MoveProgress | undefined) {
  const page = shell(h('h1', {}, TITLE), progress(from));
  page.setAttribute('aria-busy', 'true');
  return focused(page);
}

function finished(result: MoveResult) {
  return focused(outcome(result));
}
function outcome(result: MoveResult) {
  if (result.ok) {
    const m = result.moved;
    return shell(
      h('h1', {}, 'All done! Your sits are in the app.'),
      h(
        'p',
        {},
        m
          ? `All ${plural(m.sits, 'sit')}, ${plural(m.stories, 'story', 'stories')} and ${plural(m.photos, 'photo')} have moved, and the app checked every one.`
          : 'Everything has moved, and the app checked every one.',
      ),
      h('p', {}, 'From now on the app looks after them itself, so there’s no folder to look after.'),
      h(
        'p',
        {},
        'Your PetSits folder is still where it was, untouched, as a copy to fall back on. You can find it in Settings, under Advanced.',
      ),
      h(
        'div',
        { class: 'tools' },
        h('button', { class: 'btn main', onclick: async () => accept(await api.moveSeen()) }, 'Carry on'),
      ),
    );
  }
  // The store is in charge now. Its own pages say what is wrong.
  if (result.handedOff) {
    queueMicrotask(async () => accept(await api.load()));
    return shell(h('h1', {}, TITLE));
  }
  return shell(
    h('h1', {}, TITLE),
    h('p', {}, 'The move didn’t finish, so nothing has changed. The app carries on with the PetSits folder.'),
    h('p', {}, result.why),
    h('div', { class: 'tools' }, again(true), later()),
  );
}

const again = (main: boolean) =>
  h(
    'button',
    {
      class: `btn${main ? ' main' : ''}`,
      onclick: async (e: Event) => {
        // The page waits for a new look at the folder, and shows it going on.
        (e.currentTarget as HTMLElement).closest('main')?.classList.add('asked');
        accept(await api.movePlanAgain());
      },
    },
    'Try again',
  );
const later = () => h('button', { class: 'btn', onclick: async () => accept(await api.moveLater()) }, 'Not now');

/** The page the first launch of this version shows, and each launch after it until the move is done. */
export function movePage(r: Move): HTMLElement {
  document.title = `${TITLE} - Our Pet Sits`;
  if (r.result) return finished(r.result);
  if (r.moving) {
    const page = moving(r.moving);
    // Main answers with the move that is running.
    follow(api.moveJoin(), page);
    return page;
  }
  const { plan } = r;
  const stuck = plan.blocked.length > 0;
  const start = h(
    'button',
    {
      class: 'btn main',
      disabled: stuck,
      onclick: async () => {
        // The buttons go, and the move shows how far it has come.
        const page = moving(undefined);
        app.root.replaceChildren(page);
        follow(api.moveStart(), page);
      },
    },
    'Move my sits',
  );
  return shell(
    h('h1', {}, TITLE),
    h(
      'p',
      {},
      'Our Pet Sits is moving your stories and photos into a safe place of its own on this Mac, so you won’t need to look after the PetSits folder any more.',
    ),
    h('p', {}, 'Your PetSits folder won’t be changed or deleted. It stays as it is, as a copy to fall back on.'),
    // A plan stopped before the folder was looked at has counted nothing, and needs no room: it says only what stops it.
    plan.need > 0 &&
      h(
        'p',
        {},
        `It will move ${plural(plan.sits, 'sit')}, ${plural(plan.stories, 'story', 'stories')} and ${plural(plan.photos, 'photo')}. It should take about ${plural(plan.minutes, 'minute')}.`,
      ),
    plan.noticed.length > 0 && [
      h('p', {}, 'A few things looked odd, and they’ll be moved as they are:'),
      list(plan.noticed.map((n) => n.what)),
    ],
    stuck && [h('p', {}, 'The move can’t start yet:'), list(plan.blocked)],
    h('div', { class: 'tools' }, start, stuck && again(false), later()),
    h('p', { class: 'hint' }, 'The app opens the folder as before. It will ask again next time.'),
  );
}

/** Says so while the folder is first looked at, which can take a minute on a big one. */
export function watchLooking() {
  let set: ((p: MoveProgress) => void) | null = null;
  api.onMoveProgress((p) => {
    if (p.step !== 'looking') return;
    const page = app.root.firstElementChild;
    // Only while an answer is waited for: the first load, or Try again. A count that comes after the answer never
    // covers it, and a move that runs has its own line.
    if (page && !page.classList.contains('looking') && !page.classList.contains('asked')) return;
    if (page?.classList.contains('looking') && set) return set(p);
    const l = line(p);
    set = l.set;
    // Not now opens the folder as before, and the look that was going on answers with the folder too.
    app.root.replaceChildren(shell(h('h1', {}, TITLE), l.el, h('div', { class: 'tools' }, later())));
    app.root.firstElementChild!.classList.add('looking');
  });
}
