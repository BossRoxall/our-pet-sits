// Shows the name of a button that has only a picture on it, on hover and on keyboard focus.
import { h } from './dom.ts';

const tip = h('div', { class: 'tooltip', popover: 'manual', 'aria-hidden': 'true' });
let wait = 0;
let on: Element | null = null;

function hide() {
  clearTimeout(wait);
  on = null;
  if (tip.isConnected && tip.matches(':popover-open')) tip.hidePopover();
}
function show(el: Element, ms: number) {
  if (el === on) return;
  hide();
  on = el;
  wait = window.setTimeout(() => {
    const text = el.getAttribute('data-tip');
    if (!el.isConnected || !text || !tip.showPopover) return;
    if (!tip.isConnected) document.body.append(tip);
    tip.textContent = text;
    tip.showPopover();
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const ht = tip.offsetHeight;
    const above = r.bottom + ht + 10 > innerHeight;
    tip.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2))}px`;
    tip.style.top = `${above ? r.top - ht - 7 : r.bottom + 7}px`;
  }, ms);
}
const over = (e: Event) => (e.target instanceof Element ? e.target.closest('[data-tip]') : null);
document.addEventListener('pointerover', (e) => {
  const el = over(e);
  if (el && e.pointerType !== 'touch') show(el, 450);
  else hide();
});
document.addEventListener('focusin', (e) => {
  const el = over(e);
  if (el?.matches(':focus-visible')) show(el, 150);
});
document.addEventListener('focusout', hide);
document.addEventListener('pointerdown', hide, true);
document.addEventListener('keydown', hide, true);
document.addEventListener('scroll', hide, true);
