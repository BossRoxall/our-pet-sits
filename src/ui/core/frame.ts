import { h, icon } from './dom.ts';
import { globePage } from './globe-page.ts';
import { settingsDialog } from './settings.ts';
import { app, go, indexOf, type View } from './state.ts';
import { storyPage } from './story-page.ts';
import { timelinePage } from './timeline-page.ts';
import { closeViewer } from './viewer.ts';

let leave = () => {};
let shown: View | null = null;
const scrolls = new Map<string, number>();
const key = (v: View) => `${v.page} ${v.page === 'timeline' ? '' : v.id}`;
const scroller = () => app.root.querySelector<HTMLElement>('main.scroller, main .scroller:last-child');

export function render() {
  const at = scroller();
  if (shown && at) scrolls.set(key(shown), at.scrollTop);
  leave();
  leave = () => {};
  closeViewer();
  if (app.view.page === 'story' && indexOf(app.view.id) < 0) app.view = { ...app.view, page: app.view.from };
  const { view } = app;
  const tab = view.page === 'story' ? view.from : view.page;
  const nav = (page: 'globe' | 'timeline', text: string) =>
    h('button', { 'aria-current': tab === page && 'page', onclick: () => go({ page }) }, text);
  const main = h('main');
  app.root.replaceChildren(
    h(
      'div',
      { class: 'bar' },
      h('span', { class: 'title' }, 'Our Pet Sits'),
      h('nav', {}, nav('globe', 'Globe'), nav('timeline', 'Timeline')),
      ...(app.owner?.bar() || []),
      h('button', { class: 'btn', onclick: settingsDialog }, icon('settings'), 'Settings'),
    ),
    main,
  );
  if (view.page === 'globe') leave = globePage(main);
  else if (view.page === 'timeline') leave = timelinePage(main);
  else if (view.page === 'story') leave = storyPage(main);
  else if (app.owner) leave = app.owner.form(main, app.entries[indexOf(view.id)] || null);
  const same = shown && key(shown) === key(view);
  shown = { ...view };
  const to = scroller();
  // Coming back to a page puts it where it was; a story opened afresh starts at the top.
  if (to && (same || view.page === 'timeline')) to.scrollTop = scrolls.get(key(view)) || 0;
}
app.render = render;
