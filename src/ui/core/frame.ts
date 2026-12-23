import { h, icon } from './dom.ts';
import { globePage } from './globe-page.ts';
import { helpButton, showHelp } from './help.ts';
import { setEverywhere } from './keys.ts';
import { petsPage } from './pets-page.ts';
import { settingsDialog } from './settings.ts';
import { app, go, indexOf, type Tab, type View } from './state.ts';
import { storyPage } from './story-page.ts';
import { timelinePage } from './timeline-page.ts';
import './tips.ts';
import { closeViewer } from './viewer.ts';

const NAME = 'Our Pet Sits';
let leave = () => {};
let shown: View | null = null;
const scrolls = new Map<string, number>();
const key = (v: View) => `${v.page} ${v.page === 'timeline' ? '' : v.page === 'pets' ? v.pet : v.id}`;
const scroller = () => app.root.querySelector<HTMLElement>('main.scroller, main .scroller:not(.words)');

export function render() {
  const at = scroller();
  if (shown && at) scrolls.set(key(shown), at.scrollTop);
  leave();
  leave = () => {};
  closeViewer();
  if (app.view.page === 'story' && indexOf(app.view.id) < 0) app.view = { ...app.view, page: app.view.from };
  const { view } = app;
  const tab = view.page === 'story' ? view.from : view.page;
  const nav = (page: Tab, text: string) =>
    h('button', { 'aria-current': tab === page && 'page', onclick: () => go({ page, pet: null }) }, text);
  const main = h('main', { tabindex: '-1' });
  app.root.replaceChildren(
    h(
      'header',
      { class: 'bar' },
      h(
        'div',
        { class: 'bar-row' },
        h('div', { class: 'title' }, h('span', {}, NAME), app.owner?.version()),
        h('nav', { 'aria-label': 'Pages' }, nav('globe', 'Globe'), nav('timeline', 'Timeline'), nav('pets', 'Pets')),
        ...(app.owner?.bar() || []),
        h('button', { class: 'btn', onclick: settingsDialog }, icon('settings'), 'Settings'),
        helpButton(),
      ),
    ),
    main,
  );
  if (view.page === 'globe') leave = globePage(main);
  else if (view.page === 'timeline') leave = timelinePage(main);
  else if (view.page === 'pets') leave = petsPage(main);
  else if (view.page === 'story') leave = storyPage(main);
  else if (app.owner) leave = app.owner.form(main, app.entries[indexOf(view.id)] || null);
  const title = main.querySelector('h1')?.textContent;
  document.title = title ? `${title} - ${NAME}` : NAME;
  const same = shown && key(shown) === key(view);
  // Once the new page is on screen: until then the old one's pictures still count as in use.
  if (shown && !same) setTimeout(() => app.owner?.letGo(), 1500);
  shown = { ...view };
  const to = scroller();
  // Coming back to a page puts it where it was; a story opened afresh starts at the top.
  if (to && (same || view.page === 'timeline' || view.page === 'pets')) to.scrollTop = scrolls.get(key(view)) || 0;
  // Page Down, the space bar and Tab should start from the page itself.
  if (document.activeElement === document.body) (to || main).focus({ preventScroll: true });
}
app.render = render;

setEverywhere([
  { keys: ['Mod+,'], says: 'Settings', run: () => !document.querySelector('dialog[open]') && settingsDialog() },
  { keys: ['?'], says: 'This list', run: showHelp },
]);
