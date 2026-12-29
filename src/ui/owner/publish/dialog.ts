// The Publish button. One window that goes from what has changed, to sending it, to the link.
import { type Changes, howMany, pictures } from '../../../shared/changes.ts';
import type { Online, PublishChoices, Result, SiteProblem } from '../../../shared/site.ts';
import type { Entry } from '../../../shared/types.ts';
import { h, icon, problem } from '../../core/dom.ts';
import { ask, buttons, type Dialog, dialog } from '../../core/overlay.ts';
import { app } from '../../core/state.ts';
import { ago, chosen, dates, plural } from '../../core/words.ts';
import { stopIfBroken, strayText } from '../broken.ts';
import { api } from '../owner.ts';
import { shrink } from '../thumbs.ts';
import { copyDialog } from './copy.ts';
import { newPhrase, weak } from './phrases.ts';
import { CHOICES, dataFor, ending, isBad, type Photo, type Plan, plan } from './plan.ts';
import { PROBLEMS } from './problems.ts';
import { recount } from './since.ts';

class Trouble extends Error {
  code: SiteProblem;
  constructor(code: SiteProblem) {
    super(PROBLEMS[code][0]);
    this.code = code;
  }
}
async function get<T>(from: Promise<Result<T>>): Promise<T> {
  const r = await from;
  if (!r.ok) throw new Trouble(r.problem);
  return r.value;
}
const btn = (text: string, run: () => unknown, kind = '') =>
  h('button', { type: 'button', class: `btn ${kind}`, onclick: () => run() }, text);
const megabytes = (n: number) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);

/** A group longer than this starts with this many. */
const SHORT = 5;
/** "Add 12, update 3, take 1 off the site." Only the groups that have something in them. */
const summary = ({ added, updated, removed }: Changes) => {
  const parts = [
    added.length && `add ${added.length}`,
    updated.length && `update ${updated.length}`,
    removed.length && `take ${removed.length} off the site`,
  ].filter(Boolean);
  const text = parts.length === 2 ? parts.join(' and ') : parts.join(', ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
};
/** Marks a scrolling area while there is more below what shows, so that a fade can say so. */
function fade(area: HTMLElement) {
  const check = () => {
    const more = area.scrollHeight - area.scrollTop - area.clientHeight > 1;
    area.toggleAttribute('data-more', more);
  };
  area.addEventListener('scroll', check, { passive: true });
  // The window changing size, and what is inside growing: a list opening out, a section unfolding.
  const watch = new ResizeObserver(check);
  watch.observe(area);
  for (const kid of area.children) watch.observe(kid);
  return area;
}

let sending: ((done: number, of: number) => void) | null = null;
export const startPublishing = () => api.onSending((done, of) => sending?.(done, of));

/** `connect` opens it at the address and the key, whether or not they work. `closed` is told once it has gone. */
export async function publishDialog(connect = false, closed?: () => void) {
  if (!(await app.mayLeave())) return;
  let online: Online | null = null;
  let choices: PublishChoices;
  let turn = 0;
  /** Groups of the list that have been opened out in full, and where the list was scrolled to when it was last redrawn. */
  const opened = new Set<string>();
  let scrolled = 0;
  /** Something is under way that shouldn't be left without a word. */
  let busy: null | { stop(): void; ask: [string, string] } = null;
  const d: Dialog = dialog('Publish', [], {
    class: 'publish-dialog',
    mayClose: async () => {
      if (!busy) return true;
      const pick = await ask(
        busy.ask[0],
        [busy.ask[1]],
        [
          { text: 'Stop', value: 'stop' },
          { text: 'Carry on', value: '', main: true },
        ],
      );
      // It stays open to say what has become of it, unless that came to an end by itself in the meantime.
      if (pick) busy?.stop();
      return false;
    },
    closed: () => {
      turn++;
      recount();
      closed?.();
    },
  });

  /** Runs one step, and shows what went wrong if it does. */
  async function step(run: () => Promise<unknown>) {
    const mine = ++turn;
    try {
      await run();
    } catch (e) {
      busy = null;
      if (mine !== turn && !(e instanceof Trouble)) return;
      if (e instanceof Trouble) return trouble(e.code);
      d.close();
      problem(e);
    }
  }
  const wait = (text: string) =>
    d.fill('Publish', h('p', { role: 'status' }, text), buttons(btn('Cancel', () => d.close())));

  const check = () =>
    step(async () => {
      const mine = turn;
      const info = await api.siteInfo();
      if (!info.at) return connection('none');
      const some = app.entries.some((e) => chosen(e).length);
      choices = info.choices || { ...CHOICES, only: some };
      wait('Looking at the site...');
      const now = await get(api.siteStatus());
      if (mine !== turn) return;
      online = now;
      await overview();
    });

  function trouble(code: SiteProblem) {
    if (code === 'none' || code === 'key' || code === 'keychain') return connection(code);
    if (code === 'password' || code === 'weak') return password(PROBLEMS[code].slice(1));
    const [title, ...text] = PROBLEMS[code];
    d.fill(
      title,
      ...text,
      buttons(
        ...(code === 'address' ? [btn('Change the address', () => connection('address'))] : []),
        btn('Close', () => d.close()),
        btn(code === 'busy' || code === 'stopped' ? 'Look again' : 'Try again', check, 'main'),
      ),
    );
    d.box.querySelector<HTMLElement>('.main')?.focus();
  }

  // ---------- connecting ----------
  async function connection(why: SiteProblem | '') {
    const { at } = await api.siteInfo();
    const [title, ...text] = why ? PROBLEMS[why] : ['Connection to the site'];
    const address = h('input', {
      type: 'text',
      id: 'site-address',
      value: at,
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'our-pet-sits.example.workers.dev',
    });
    const key = h('input', { type: 'password', id: 'site-key', autocomplete: 'off', spellcheck: 'false' });
    const said = h('p', { class: 'warn', role: 'alert', hidden: true });
    const go = h('button', { class: 'btn main' }, at ? 'Reconnect' : 'Connect');
    const form = h(
      'form',
      {
        class: 'stack',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          if (!address.value.trim() || !key.value.trim()) return tell('Both are needed.');
          go.disabled = true;
          go.textContent = 'Connecting...';
          try {
            online = await get(api.siteConnect(address.value, key.value));
            await check();
          } catch (err) {
            if (!(err instanceof Trouble)) throw err;
            const c = err.code;
            tell(
              c === 'key'
                ? 'The site doesn’t know that key. Copy it again, all of it, without spaces.'
                : c === 'keychain'
                  ? 'The computer’s keychain wouldn’t keep the key safe, so it hasn’t been kept at all. If it asked for permission, try again and allow it.'
                  : PROBLEMS[c].slice(0, 2).join('. '),
            );
          }
          go.disabled = false;
          go.textContent = at ? 'Reconnect' : 'Connect';
        },
      },
      h('label', { for: 'site-address' }, 'Address of the site'),
      address,
      h('label', { for: 'site-key' }, 'Publish key'),
      key,
      h('p', { class: 'hint' }, 'The key can only change this one site. It is kept in this computer’s keychain.'),
      said,
      buttons(
        ...(why === 'none' ? [btn('Save an offline copy instead', offlineCopy)] : []),
        btn('Cancel', () => d.close()),
        go,
      ),
    );
    const tell = (t: string) => {
      said.textContent = t;
      said.hidden = false;
    };
    d.fill(title, ...text, form);
    (at ? key : address).focus();
  }

  // ---------- the friends' password ----------
  function password(why: string[] = []) {
    const first = !online?.status.hasPassword;
    const box = h('input', {
      type: 'text',
      id: 'phrase',
      class: 'phrase',
      value: newPhrase(),
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const said = h('p', { class: 'warn', role: 'alert', hidden: true });
    const use = async () => {
      said.textContent = weak(box.value);
      said.hidden = !said.textContent;
      if (!said.hidden) return;
      await step(async () => {
        wait('Setting the password...');
        online = await get(api.sitePassword(box.value.trim()));
        await overview(first ? '' : 'The password has been changed. Tell your friends the new one.');
      });
    };
    d.fill(
      first ? 'A password for your friends' : 'Change the password',
      ...why,
      first
        ? 'Everyone who has the link also needs this password, once on each phone or computer. It is made of ordinary words, so you can tell someone over the telephone.'
        : 'Everyone will have to type the new password, so use this if the old one has reached someone it shouldn’t have.',
      h('label', { for: 'phrase' }, 'Password'),
      h(
        'div',
        { class: 'phrase-row' },
        box,
        btn('Another one', () => {
          box.value = newPhrase();
          said.hidden = true;
        }),
      ),
      h('p', { class: 'hint' }, 'You can type your own. Capitals and dashes make no difference.'),
      said,
      buttons(
        first ? btn('Cancel', () => d.close()) : btn('Back', () => step(() => overview())),
        btn('Use this password', use, 'main'),
      ),
    );
  }

  // ---------- what will change ----------
  const link = () => {
    const { at, phrase } = online!;
    // Said in the dialog: a note would be behind it, where it can't be read.
    const failed = h('p', { class: 'hint', role: 'status' });
    const copied = (text: string, name: string) => {
      let back = 0;
      const b = btn(name, async () => {
        clearTimeout(back);
        b.textContent = name;
        failed.textContent = '';
        try {
          await api.copy(text);
        } catch {
          failed.textContent = 'That couldn’t be copied. Highlight the words above and copy them from the Edit menu.';
          return;
        }
        b.textContent = 'Copied';
        back = window.setTimeout(() => {
          b.textContent = name;
        }, 2000);
      });
      return b;
    };
    return h(
      'div',
      { class: 'link-box' },
      h('p', {}, h('strong', {}, 'Link: '), h('span', { class: 'address' }, at), copied(at, 'Copy link')),
      phrase
        ? h(
            'p',
            {},
            h('strong', {}, 'Password: '),
            h('span', {}, phrase),
            copied(`Our Pet Sits: ${at}\nPassword: ${phrase}`, 'Copy both'),
          )
        : h('p', {}, 'The password was set on another computer, so it can’t be shown here.'),
      failed,
    );
  };
  async function overview(news = '') {
    const mine = turn;
    if (!online!.status.hasPassword) return password();
    // Whether what goes on the site was open, before waiting takes the list away.
    const unfolded = d.box.querySelector<HTMLDetailsElement>('.goes')?.open;
    wait('Looking for what has changed...');
    const p = await plan(choices, online!.data);
    if (mine !== turn) return;
    const { current, previous } = online!.status;
    const n = howMany(p.changes);
    const box = (key: keyof PublishChoices, text: string) =>
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: choices[key],
          onchange: async (e: Event) => {
            choices = { ...choices, [key]: (e.target as HTMLInputElement).checked };
            scrolled = d.box.querySelector('.scroll')?.scrollTop || 0;
            await api.siteChoices(choices);
            await step(() => overview());
            // Drawn again: the same box should still have the keyboard.
            d.box.querySelector<HTMLElement>(`[data-choice="${key}"]`)?.focus();
          },
          'data-choice': key,
        }),
        h('span', {}, text),
      );
    const empty = !p.data.entries.length;
    const broken = p.out.broken.length > 0;
    d.fill(
      'Publish',
      // What scrolls. The buttons below it stay where they are.
      fade(
        h(
          'div',
          { class: 'scroll' },
          news && h('p', { class: 'good', role: 'status' }, news),
          current
            ? h(
                'p',
                {},
                `The site is online. It was published ${ago(current.made)}, with ${plural(current.entries, 'entry', 'entries')} and ${plural(current.photos, 'photo or video', 'photos and videos')}.`,
              )
            : h(
                'p',
                {},
                'Nothing is online yet. Publishing puts your stories and shared photos on a web site that your friends can look at but not change.',
              ),
          current && link(),
          broken
            ? h(
                'div',
                { class: 'warn' },
                h(
                  'p',
                  {},
                  `A “Just for us” mark is damaged in ${plural(p.out.broken.length, 'story', 'stories')}, so nothing can be published until it is put right.`,
                ),
                btn('Show me', () => {
                  d.close();
                  stopIfBroken(p.out);
                }),
              )
            : empty
              ? h(
                  'p',
                  {},
                  h('strong', {}, 'There is nothing to publish.'),
                  ' Everything is left out for the reasons below.',
                )
              : changes(p, !!current),
          heldBack(p),
          p.unreadable > 0 &&
            h(
              'p',
              {},
              `${plural(p.unreadable, 'photo or video', 'photos and videos')} can’t be read, so they will be left out.`,
            ),
          h(
            'details',
            { class: 'goes', open: !current || unfolded },
            h('summary', {}, 'What goes on the site'),
            box(
              'stories',
              'The stories. They say candid things about some homes and owners, so read them first if owners might see this.',
            ),
            box('only', 'Only entries with shared photos'),
            box('over', 'Leave out anything that isn’t over yet, so nobody can tell when you’re away'),
            h(
              'p',
              { class: 'hint' },
              'Only the photos you shared go, made smaller, without the details of where they were taken. Owners’ names from the list are left out. Names written in the stories stay.',
            ),
          ),
        ),
      ),
      buttons(
        h('span', { class: 'spread' }, more(!!current, !!previous)),
        btn('Preview', () => preview(p)),
        h(
          'button',
          { type: 'button', class: 'btn main', disabled: broken || empty, onclick: () => send(p) },
          current ? (n ? `Publish ${plural(n, 'change')}` : 'Publish again') : 'Publish now',
        ),
      ),
    );
    d.box.querySelector<HTMLElement>('.main:not(:disabled)')?.focus({ preventScroll: true });
    d.box.querySelector('.scroll')!.scrollTop = scrolled;
    scrolled = 0;
  }
  function changes({ changes: c, data }: Plan, before: boolean) {
    if (before && !howMany(c)) return h('p', {}, 'Your friends already see everything as it is now.');
    const name = (e: Entry) => h('strong', {}, `${e.place}, ${dates(e)}`);
    /** The first few, then a button for the rest. The keyboard follows it to the first one that was hidden. */
    const names = (items: Node[], group: string) => {
      const ul = h('ul', { class: 'names' }, opened.has(group) ? items : items.slice(0, SHORT));
      if (opened.has(group) || items.length <= SHORT) return [ul];
      const rest = h(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-expanded': 'false',
          'aria-label': `Show all ${items.length} ${group}`,
          onclick: () => {
            opened.add(group);
            rest.setAttribute('aria-expanded', 'true');
            ul.append(...items.slice(SHORT));
            rest.remove();
            const first = items[SHORT] as HTMLElement;
            first.tabIndex = -1;
            first.focus();
          },
        },
        `Show all ${items.length}`,
      );
      return [ul, rest];
    };
    const list = (title: string, items: Node[], group: string) =>
      items.length ? [h('h4', {}, title), ...names(items, group)] : [];
    const added = c.added.map((e) =>
      h('li', {}, name(e), e.media.length ? `: ${pictures(e.media.map((m) => m.file!))}` : ''),
    );
    // With nothing online, everything is added, so the heading says how much and the sits follow.
    const files = data.entries.flatMap((e) => e.media.map((m) => m.file!));
    const title = before
      ? 'Publishing now will:'
      : `Publishing now will add ${plural(data.entries.length, 'entry', 'entries')}${files.length ? ` with ${pictures(files)}` : ''}:`;
    return h(
      'section',
      { class: 'changes' },
      h('h3', {}, title),
      before && h('p', { class: 'summary' }, summary(c)),
      ...(before ? list('Add', added, 'to add') : names(added, 'to add')),
      ...list(
        'Update',
        c.updated.map(({ entry, what }) => h('li', {}, name(entry), `: ${what.join(', ')}`)),
        'to update',
      ),
      ...list(
        'Take off the site',
        c.removed.map((e) => h('li', {}, name(e))),
        'to take off the site',
      ),
    );
  }
  function heldBack({ out }: Plan) {
    const lines = [
      ...(out.away.length
        ? [
            `${plural(out.away.length, 'entry', 'entries')} not over yet: ${out.away.map((e) => `${e.place} (ends ${dates({ start: e.end, end: e.end })})`).join(', ')}. Publish again afterwards to add ${out.away.length === 1 ? 'it' : 'them'}.`,
          ]
        : []),
      ...(out.ours.length ? [`${plural(out.ours.length, 'entry', 'entries')} marked Just for us`] : []),
      ...(out.stray.length ? [strayText(out)] : []),
    ];
    return (
      !!lines.length &&
      h(
        'div',
        { class: 'held' },
        h('h3', {}, 'Left out'),
        h(
          'ul',
          { class: 'names' },
          lines.map((l) => h('li', {}, l)),
        ),
      )
    );
  }
  const preview = (p: Plan) => {
    api
      .sitePreview(
        p.data,
        p.photos.map((x) => [x.id, x.from]),
        false,
      )
      .catch(problem);
  };
  function more(live: boolean, before: boolean) {
    return h(
      'details',
      { class: 'more' },
      h('summary', { class: 'btn' }, 'More', icon('down')),
      h(
        'div',
        { class: 'menu' },
        btn('Save an offline copy', offlineCopy),
        btn('Change the password', () => password()),
        before && btn('Go back to the version before', undo),
        live && btn('Take the site offline', offline, 'danger'),
        btn('Connection', () => connection('')),
      ),
    );
  }
  function offlineCopy() {
    d.close();
    copyDialog();
  }

  // ---------- sending ----------
  const send = (p: Plan) =>
    step(async () => {
      if (await stopIfBroken(p.out)) return d.close();
      let stopped = false;
      const bar = h('progress', { 'aria-label': 'Sent so far', max: 1, value: 0 });
      const words = h('p', { role: 'status' }, 'Getting ready...');
      const detail = h('p', { class: 'hint' });
      const stop = () => {
        stopped = true;
        busy = null;
        api.publishStop();
        trouble('stopped');
      };
      const leave = () => ({
        stop,
        ask: [
          'Stop publishing?',
          'Friends still see the site as it was. What has been sent is kept, so next time will be quicker.',
        ] as [string, string],
      });
      busy = leave();
      d.fill('Publishing', words, h('p', {}, bar), detail, buttons(btn('Stop', stop)));
      const files = p.photos.flatMap((x) => [`photos/${x.id}.${ending(x.m)}`, `photos/${x.id}-small.jpg`]);
      const { need, stored, nearlyFull } = await get(api.publishStart([...new Set(files)]));
      try {
        const wanted = new Set(need);
        // The same picture can be in two places. It is sent once.
        const todo = [...new Map(p.photos.map((x) => [x.id, x])).values()].filter(
          (x) => wanted.has(`photos/${x.id}.${ending(x.m)}`) || wanted.has(`photos/${x.id}-small.jpg`),
        );
        const heavy = todo.filter((x) => x.m.kind === 'video').length;
        // A guess, from what videos and photos come to: better too much than too little.
        const guess = stored + (todo.length - heavy) * 1e6 + heavy * 60e6;
        if (guess > nearlyFull && !(await roomy(stored, heavy))) {
          busy = null;
          await api.publishStop();
          return overview();
        }
        // A video counts for more, since it takes longer.
        const weight = (x: Photo) => (x.m.kind === 'video' ? 12 : 1);
        bar.max = todo.reduce((n, x) => n + weight(x), 0) + 2;
        let done = 0;
        const say = () => {
          words.textContent = todo.length
            ? `Sending photos and videos: ${done} of ${todo.length}`
            : 'Sending the stories and pages...';
        };
        say();
        const damaged: string[] = [];
        const one = async (x: Photo) => {
          const video = x.m.kind === 'video';
          const bytes = await shrink(x.e, x.m).catch(() => null);
          const large =
            video || !bytes ? null : await shrink(x.e, x.m, { edge: 2000, quality: 0.86 }).catch(() => null);
          if (!bytes || (!video && !large)) {
            damaged.push(x.id);
            isBad(x.id);
          } else {
            await get(api.publishPhoto(`${x.id}-small`, bytes));
            if (large) await get(api.publishPhoto(x.id, large));
            else {
              detail.textContent = 'Making a video smaller. This can take a minute.';
              const from = bar.value;
              sending = (n, of) => {
                detail.textContent = n < of ? `Sending a video: ${megabytes(n)} of ${megabytes(of)}` : '';
                bar.value = Math.max(bar.value, from + (n / of) * (weight(x) - 1));
              };
              await get(api.publishVideo(x.id, x.from));
              sending = null;
              detail.textContent = '';
              bar.value = from;
            }
          }
          bar.value += weight(x);
          done++;
          say();
        };
        // Photos three at a time. Videos one by one, last, because they take the whole line.
        const photos = todo.filter((x) => x.m.kind === 'photo');
        const line = async () => {
          for (let x = photos.shift(); x && !stopped; x = photos.shift()) await one(x);
        };
        await Promise.all([line(), line(), line()]);
        for (const x of todo) if (x.m.kind === 'video' && !stopped) await one(x);
        if (stopped) return;
        words.textContent = 'Changing over...';
        busy = null;
        d.box.querySelector('.actions')?.remove();
        const good = p.photos.filter((x) => !damaged.includes(x.id));
        online = await get(api.publishFinish(dataFor(p.out, good, choices)));
        d.fill(
          'Published',
          'Your friends can see it now.',
          link(),
          damaged.length > 0 &&
            `${plural(damaged.length, 'photo or video', 'photos and videos')} couldn’t be read, so they were left out.`,
          buttons(btn('Done', () => d.close(), 'main')),
        );
        d.box.querySelector<HTMLElement>('.main')?.focus();
      } catch (e) {
        await api.publishStop();
        if (!stopped) throw e;
      } finally {
        sending = null;
      }
    });
  const roomy = async (stored: number, videos: number) =>
    (await ask(
      'The site is getting full',
      [
        `It has ${megabytes(stored)} on it, and the free amount is 10 GB. Past that, storage costs a little each month.`,
        videos
          ? `There ${videos === 1 ? 'is 1 video' : `are ${videos} videos`} to send, and videos take the most room. The app stops before 10 GB, so this won’t cost anything, but not everything may fit.`
          : 'The app stops before 10 GB, so this won’t cost anything, but not everything may fit.',
      ],
      [
        { text: 'Not now', value: '' },
        { text: 'Publish anyway', value: 'yes', main: true },
      ],
    )) === 'yes';

  // ---------- taking it back ----------
  async function undo() {
    const { previous } = online!.status;
    const yes = await ask(
      'Go back to the version before?',
      [
        `Friends will see the site as it was published ${ago(previous!.made)}, including anything you have taken out since. Nothing on this computer changes.`,
        'You can switch forward again in the same way.',
      ],
      [
        { text: 'Cancel', value: '' },
        { text: 'Go back', value: 'yes', main: true },
      ],
    );
    if (!yes) return;
    await step(async () => {
      wait('Going back...');
      online = await get(api.siteUndo());
      await overview('The site is back to the version before.');
    });
  }
  async function offline() {
    const { current } = online!.status;
    const yes = await ask(
      'Take the site offline?',
      [
        `Friends will no longer see anything, from this moment. The site’s copies of ${plural(current!.entries, 'entry', 'entries')} and ${plural(current!.photos, 'photo or video', 'photos and videos')} will be deleted, and so will the version before.`,
        'Nothing on this computer is deleted. You can publish again later at the same link, but everything will have to be sent again.',
      ],
      [
        { text: 'Cancel', value: '', main: true },
        { text: 'Take it offline', value: 'yes', danger: true },
      ],
    );
    if (!yes) return;
    await step(async () => {
      const bar = h('progress', { 'aria-label': 'Deleted so far' });
      d.fill('Taking the site offline', h('p', { role: 'status' }, 'Deleting what is on the site...'), h('p', {}, bar));
      sending = (n, of) => {
        bar.max = of || 1;
        bar.value = n;
      };
      try {
        online = await get(api.siteOffline());
      } finally {
        sending = null;
      }
      d.fill(
        'The site is offline',
        'Friends who open the link see a page that says it is closed. Everything on this computer is as it was.',
        buttons(btn('Done', () => d.close(), 'main')),
      );
      d.box.querySelector<HTMLElement>('.main')?.focus();
    });
  }

  if (connect) await step(() => connection(''));
  else await check();
}
