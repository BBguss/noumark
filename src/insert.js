// The menu of the source editor: "/" lists what can be inserted, "[[" the pages
// to link to. The focus stays in the text, so one can go on typing.

import { samePath } from './core/documents.js';
import { applyToTextarea } from './core/findreplace.js';
import { applyItem, filterItems, itemLabel, slashContext } from './core/insert-menu.js';
import { inFence } from './core/smart-paste.js';
import { escapeHtml, sourceEl } from './dom.js';
import { floatAt } from './float.js';
import { icon } from './icons.js';
import { choosePicture } from './paste.js';
import { MD_RE, basename } from './paths.js';
import { state } from './state.js';
import { t } from './strings.js';

const ICONS = {
  heading1: 'heading', heading2: 'heading', heading3: 'heading', numbered: 'numbers', task: 'tasks',
  note: 'info', tip: 'bulb', important: 'message', warning: 'alert', caution: 'stop',
  math: 'formula', details: 'chevron', toc: 'outline', wikilink: 'page', footnote: 'hash', date: 'history',
};
const SIGNS = { code: '```', table: '| |', math: '$$', diagram: 'mermaid', divider: '---', link: '[ ]( )', wikilink: '[[ ]]', footnote: '[^1]', image: '![ ]' };

let menu = null; // { kind, items, idx, query, from, to, el, remove }
let dismissed = null; // where Esc closed it: it stays closed for this word

const insertRows = (query) =>
  filterItems(query).map((item) => ({
    item,
    icon: ICONS[item.id] ?? item.id,
    label: itemLabel(item),
    hint: item.line?.trim() ?? (item.group === 'callout' ? `[!${item.id.toUpperCase()}]` : SIGNS[item.id]) ?? '',
  }));

function pageContext(value, caret) {
  const line = value.slice(value.lastIndexOf('\n', caret - 1) + 1, caret);
  const m = line.match(/\[\[([^[\]|#]{0,80})$/);
  if (!m || (line.match(/`/g)?.length ?? 0) % 2 || inFence(value, caret)) return null;
  return { from: caret - m[0].length, to: caret, query: m[1] };
}

/** The best pages for what was typed after "[[". */
function pageRows(query) {
  const want = query.trim().toLowerCase();
  // These signs mean something else inside a link.
  const pages = state.files.filter((f) => !/[[\]|#]/.test(f.rel)).map((f) => ({ path: f.path, page: f.rel.replace(MD_RE, '') }));
  const uses = new Map();
  for (const p of pages) {
    p.name = basename(p.page);
    p.key = p.name.toLowerCase();
    uses.set(p.key, (uses.get(p.key) ?? 0) + 1);
  }
  const score = (p) => (p.key.startsWith(want) ? 0 : p.key.includes(want) ? 1 : p.page.toLowerCase().includes(want) ? 2 : 9);
  return pages
    .filter((p) => !samePath(p.path, state.path))
    .map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s)
    .slice(0, 8)
    // Pages with the same name are told apart by their folder.
    .map(({ p }) => ({ page: uses.get(p.key) > 1 ? p.page : p.name, icon: 'file', label: p.name, hint: p.page.slice(0, -p.name.length - 1) }));
}

/** Opens, updates or closes the menu for the text in front of the cursor. */
export function detect() {
  const { value, selectionStart: caret, selectionEnd } = sourceEl;
  const free = caret === selectionEnd && !sourceEl.readOnly && state.mode === 'edit';
  const pages = free && pageContext(value, caret);
  const at = pages || (free && slashContext(value, caret));
  if (!at || at.from !== dismissed) dismissed = null;
  if (!at || dismissed !== null) return closeInsert();
  const items = pages ? pageRows(at.query) : insertRows(at.query);
  if (!items.length) return closeInsert();
  const same = menu?.from === at.from && menu.query === at.query;
  if (same) return void (menu.to = at.to);
  show(pages ? 'page' : 'insert', items, at);
}

function show(kind, items, at) {
  closeInsert();
  const title = t(kind === 'page' ? 'insert.wikilink' : 'insert.title');
  const el = document.createElement('div');
  el.className = 'menu slash';
  el.id = 'insert-menu';
  el.setAttribute('role', 'listbox');
  el.setAttribute('aria-label', title);
  el.innerHTML =
    `<div class="menu-head" role="presentation">${title}</div>` +
    items
      .map((it, i) => `<div class="menu-item" role="option" id="insert-${i}" data-i="${i}">${icon(it.icon, 15)}<span>${escapeHtml(it.label)}</span>${it.hint ? `<em>${escapeHtml(it.hint)}</em>` : ''}</div>`)
      .join('');
  el.addEventListener('mousedown', (e) => e.preventDefault()); // the text keeps the focus
  el.addEventListener('click', (e) => {
    const row = e.target.closest('[data-i]');
    if (row) pick(Number(row.dataset.i));
  });
  menu = { ...at, kind, items, idx: 0, el, remove: floatAt(el, at.from) };
  sourceEl.setAttribute('aria-controls', el.id);
  select(0);
}

function select(i) {
  menu.idx = (i + menu.items.length) % menu.items.length;
  const rows = menu.el.querySelectorAll('[data-i]');
  rows.forEach((row, n) => row.setAttribute('aria-selected', n === menu.idx));
  sourceEl.setAttribute('aria-activedescendant', `insert-${menu.idx}`);
  if (menu.idx) rows[menu.idx].scrollIntoView({ block: 'nearest' });
  else menu.el.scrollTop = 0;
}

export function closeInsert() {
  if (!menu) return;
  menu.remove();
  menu = null;
  sourceEl.removeAttribute('aria-activedescendant');
  sourceEl.removeAttribute('aria-controls');
}

function pick(i) {
  const { items, kind, from, to } = menu;
  const { item, page } = items[i];
  const { value } = sourceEl;
  closeInsert();
  if (kind === 'page') {
    const link = `[[${page}]]`;
    const end = value.startsWith(']]', to) ? to + 2 : to;
    return applyToTextarea(sourceEl, value.slice(0, from) + link + value.slice(end), [from + link.length, from + link.length]);
  }
  const next = applyItem(value, { from, to }, item, { headings: state.toc });
  if (next) {
    applyToTextarea(sourceEl, next.text, next.selection);
    return detect(); // "Link to a page" goes on with the list of pages
  }
  applyToTextarea(sourceEl, value.slice(0, from) + value.slice(to), [from, from]);
  if (item.id === 'image') choosePicture();
}

// On the way down, before the editor's own keys.
sourceEl.parentElement.addEventListener(
  'keydown',
  (e) => {
    if (!menu || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'ArrowDown') select(menu.idx + 1);
    else if (e.key === 'ArrowUp') select(menu.idx - 1);
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) pick(menu.idx);
    else if (e.key === 'Escape') {
      dismissed = menu.from;
      closeInsert();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  },
  true,
);
sourceEl.addEventListener('input', detect);
// The cursor went somewhere else without a change.
const moved = () => menu && sourceEl.selectionStart !== menu.to && detect();
sourceEl.addEventListener('keyup', moved);
sourceEl.addEventListener('mouseup', moved);
sourceEl.addEventListener('blur', closeInsert);
