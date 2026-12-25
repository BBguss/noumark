// Rows that lead to a place in a file, grouped by file: search results and links.

import { escapeHtml, focusDocument } from './dom.js';
import { icon } from './icons.js';
import { MD_RE, basename, dirname } from './paths.js';
import { openAt } from './place.js';
import { rowKeys } from './rows.js';

export const ROWS = '.t-dir, .s-hit';

/** A source line the way it reads, without Markdown marks. */
export const plainLine = (line) =>
  line
    .replace(/^\s*(#{1,6}\s+|>\s?(\[!\w+\])?\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/\[\[([^\]|]+)(?:\\?\|([^\]]*))?\]\]/g, (_, page, text) => text || page)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|`/g, '')
    .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();

/** `text` with a part of it marked. */
export const marked = (text, at, length, cls = '') =>
  `${escapeHtml(text.slice(0, at))}<mark${cls && ` class="${cls}"`}>${escapeHtml(text.slice(at, at + length))}</mark>${escapeHtml(text.slice(at + length))}`;

/** The name of a file, and its folder if it is not at the top. */
export const nameOf = (rel) => basename(rel).replace(MD_RE, '');

/** A file with the rows that belong to it. */
export function hitGroup({ path, rel }, count, open, rows) {
  const dir = dirname(`/${rel}`).slice(1);
  return (
    `<div class="t-dir${open ? ' open' : ''}" role="button" tabindex="-1" aria-expanded="${open}" data-path="${escapeHtml(path)}" title="${escapeHtml(path)}" style="--depth:0">` +
    `${icon('chevron', 14)}<span>${escapeHtml(nameOf(rel))}</span>${dir ? `<small>${escapeHtml(dir)}</small>` : ''}<em>${count}</em></div>${open ? rows : ''}`
  );
}

/** @param {{line: number, column?: number, length?: number}} place */
export const hitRow = (path, { line, column = 0, length = 0 }, html, title = '') =>
  `<div class="s-hit" role="link" tabindex="-1" data-path="${escapeHtml(path)}" data-line="${line}:${column}:${length}"${title && ` title="${escapeHtml(title)}"`}>${html}</div>`;

export function openRow(row, opts) {
  const [line, column, length] = row.dataset.line.split(':').map(Number);
  return openAt(row.dataset.path, { line, column, length }, opts);
}

/** @param {(path: string) => void} toggle  opens or closes the group of a file */
export function initHits(list, toggle) {
  const onClick = (e) => {
    const row = e.target.closest(ROWS);
    if (!row || e.target.closest('button')) return;
    if (!row.dataset.line) return e.button || toggle(row.dataset.path);
    // With the keyboard, one can go on through the list.
    if (e.detail) focusDocument();
    openRow(row, { newTab: e.ctrlKey || e.button === 1 });
  };
  list.addEventListener('click', onClick);
  list.addEventListener('auxclick', (e) => e.button === 1 && onClick(e));
  rowKeys(list, ROWS);
}
