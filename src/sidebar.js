// The views of the sidebar: files, search and links. The last two are loaded
// when they are first needed.

import { $, app } from './dom.js';
import { setPref, toggleFocus } from './layout.js';
import { prefs } from './prefs.js';

const LOAD = { search: () => import('./side-search.js'), links: () => import('./side-links.js') };
const views = {};
let current = 'files';

export const sideView = () => current;

export async function showSide(name, opts = {}) {
  current = name;
  if (app.classList.contains('focus')) toggleFocus();
  if (!prefs.sidebar) setPref('sidebar', true);
  for (const button of $('#side-seg').children) {
    const on = button.dataset.side === name;
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
    $(`#side-${button.dataset.side}`).hidden = !on;
  }
  if (!LOAD[name]) return;
  views[name] ??= await LOAD[name]();
  if (current === name) views[name].show(opts);
}

/** After a change of the language. */
export function repaintSide() {
  for (const view of Object.values(views)) view.paint();
}

/** Opens the search, for the selected text if there is some. */
export function searchSide() {
  const text = window.getSelection()?.toString().trim() ?? '';
  return showSide('search', { text: text.length < 80 && !text.includes('\n') ? text : '' });
}

let later;

/** Another document is on screen, or something was saved. */
export function refreshSide(wait = 0) {
  if (current !== 'links') return;
  clearTimeout(later);
  later = setTimeout(() => current === 'links' && views.links?.refresh(), wait);
}

export function initSide() {
  $('#side-seg').addEventListener('click', (e) => {
    const { side } = e.target.closest('button')?.dataset ?? {};
    if (side) showSide(side);
  });
}
