// Menus: one card with actions, at a button or at the pointer.

import { escapeHtml } from './dom.js';
import { icon } from './icons.js';

let menu = null;
let last = { opener: null, at: 0 };

const EDGE = 8;

/**
 * @param {(('|')|{label: string, icon?: string, key?: string, run: Function, off?: boolean, on?: boolean, danger?: boolean})[]} items
 *   '|' draws a line. `on` marks the current choice.
 * @param {{x?: number, y?: number, opener?: Element, right?: boolean}} at  a
 *   point, or the button to open below (`right` lines up the right edges)
 */
export function openMenu(items, { x = 0, y = 0, opener = null, right = false } = {}) {
  // The press that closed the menu must not open it again.
  if (opener && last.opener === opener && performance.now() - last.at < 300) return;
  closeMenu();
  const el = document.createElement('div');
  el.className = 'menu';
  el.tabIndex = -1;
  el.setAttribute('role', 'menu');
  const choice = items.some((it) => it.on !== undefined);
  el.innerHTML = items
    .map((it, i) => {
      if (it === '|') return '<div class="menu-sep" role="separator"></div>';
      const role = choice ? `menuitemradio" aria-checked="${!!it.on}` : 'menuitem';
      return (
        `<button class="menu-item${it.danger ? ' danger' : ''}${it.on ? ' on' : ''}" role="${role}" tabindex="-1" data-i="${i}"${it.off ? ' disabled' : ''}>` +
        `${it.icon ? icon(it.icon, 15) : ''}<span>${escapeHtml(it.label)}</span>${it.key ? `<em>${escapeHtml(it.key)}</em>` : ''}</button>`
      );
    })
    .join('');
  // A press on an entry leaves the focus and the selected text alone.
  el.addEventListener('mousedown', (e) => e.preventDefault());
  document.body.append(el);

  if (opener) {
    const r = opener.getBoundingClientRect();
    x = right ? r.right - el.offsetWidth : r.left;
    y = r.bottom + 6;
    opener.setAttribute('aria-expanded', 'true');
  }
  const { offsetWidth: w, offsetHeight: h } = el;
  if (y + h > innerHeight - EDGE) y = opener || y - h < EDGE ? innerHeight - h - EDGE : y - h;
  el.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - w - EDGE))}px`;
  el.style.top = `${Math.max(EDGE, y)}px`;
  menu = { el, items, opener, before: document.activeElement };
  el.focus({ preventScroll: true });
}

export const menuOpen = () => !!menu;

/**
 * Gives elements a menu: at the pointer on a right click, and below the
 * element with the menu key or Shift+F10.
 * @param {(el: Element) => ?object[]} items  the menu, or null for none here
 */
export function onContextMenu(root, selector, items) {
  root.addEventListener('contextmenu', (e) => {
    const el = e.target.closest(selector);
    if (!el || e.target.closest('input')) return;
    const list = items(el);
    if (!list) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openMenu(list, { x: e.clientX, y: e.clientY });
  });
  root.addEventListener('keydown', (e) => {
    const el = e.target.closest(selector);
    if (el !== e.target || (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    e.stopPropagation();
    openMenu(items(el), { opener: el });
  });
}

/** `refocus` gives the focus back to where it was before the menu opened. */
export function closeMenu(refocus = false) {
  if (!menu) return;
  const { el, opener, before } = menu;
  menu = null;
  last = { opener, at: performance.now() };
  el.remove();
  opener?.setAttribute('aria-expanded', 'false');
  if (refocus) before?.focus?.({ preventScroll: true });
}

function run(i) {
  const it = menu.items[i];
  closeMenu(true);
  it.run();
}

function onKey(e) {
  if (!menu) return;
  // While a menu is open every key belongs to it.
  e.stopPropagation();
  const rows = [...menu.el.querySelectorAll('.menu-item:not(:disabled)')];
  const at = rows.indexOf(document.activeElement);
  const go = (i) => rows[(i + rows.length) % rows.length]?.focus();
  if (e.key === 'ArrowDown') go(at + 1);
  else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(-1);
  else if (e.key === 'Escape' || e.key === 'Tab') closeMenu(true);
  else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) run(rows[at].dataset.i);
  else if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
    const letter = e.key.toLowerCase();
    const next = [...rows.slice(at + 1), ...rows].find((r) => r.textContent.trim().toLowerCase().startsWith(letter));
    next?.focus();
  }
  e.preventDefault();
}

document.addEventListener('keydown', onKey, true);
document.addEventListener(
  'pointerdown',
  (e) => {
    if (menu && !menu.el.contains(e.target)) closeMenu();
  },
  true,
);
document.addEventListener('click', (e) => {
  const b = menu && e.target.closest?.('.menu-item');
  if (b) run(b.dataset.i);
});
addEventListener('blur', () => closeMenu());
addEventListener('resize', () => closeMenu());
document.addEventListener('scroll', (e) => menu && !menu.el.contains(e.target) && closeMenu(), true);
