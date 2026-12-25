// The bar for the table that was chosen in reading mode: rows, columns,
// alignment and sorting. Every edit rewrites the table in the Markdown source.

import { deleteColumn, deleteRow, insertColumn, insertRow, moveColumn, moveRow, putTable, setAlign, sortRows, tableAt } from './core/tables.js';
import { docEl, focusDocument, scroller, toast } from './dom.js';
import { commitSource, fmtbar, refused } from './editing.js';
import { icon } from './icons.js';
import { openMenu } from './menu.js';
import { renderDoc } from './render.js';
import { lineRange } from './srcmap.js';
import { isOpen, state } from './state.js';
import { applyStrings, t } from './strings.js';

/** The chosen cell: { doc, line, row, col, el }. Row 0 is the header. */
let at = null;

const docId = () => state.path ?? state.untitled;
const clamp = (v, max) => Math.max(0, Math.min(v, max));

// ───────── the bar ─────────

const bar = document.createElement('div');
bar.id = 'tablebar';
bar.className = 'float-bar';
bar.hidden = true;
bar.setAttribute('role', 'toolbar');
bar.dataset.i18nLabel = 'table.tools';
const wide = (cmd, ic) =>
  `<button type="button" class="fb-btn fb-wide" data-cmd="${cmd}" aria-haspopup="menu" aria-expanded="false">${icon(ic, 16)}<span data-i18n="table.${cmd}"></span>${icon('down', 11)}</button>`;
const button = (cmd, ic, more = '') => `<button type="button" class="fb-btn" data-cmd="${cmd}" data-i18n-title="table.${cmd}" data-i18n-label="table.${cmd}"${more}>${icon(ic, 17)}</button>`;
const line = '<span class="fb-sep"></span>';
bar.innerHTML =
  `<div class="fb-row">${wide('row', 'rows')}${wide('column', 'columns')}${line}` +
  `${button('left', 'alignLeft')}${button('center', 'alignCenter')}${button('right', 'alignRight')}${line}` +
  `${button('sort', 'sort', ' aria-haspopup="menu" aria-expanded="false"')}${button('delete', 'trash')}${line}${button('close', 'x')}</div>` +
  '<span class="sr-only" role="status"></span>';
bar.setAttribute('aria-label', t('table.tools'));
applyStrings(bar);
document.body.append(bar);

const rowsOf = (el) => [...el.rows];
const cellOf = () => rowsOf(at.el)[at.row]?.cells[at.col];

function place() {
  if (bar.hidden) return;
  const box = at.el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  bar.style.visibility = box.bottom < view.top + 40 || box.top > view.bottom - 40 ? 'hidden' : '';
  const top = Math.max(view.top + 8, box.top - bar.offsetHeight - 10);
  const left = Math.max(view.left + 8, Math.min(box.left + (box.width - bar.offsetWidth) / 2, view.right - bar.offsetWidth - 8));
  bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

function unmark() {
  for (const el of docEl.querySelectorAll('.picked')) el.classList.remove('picked');
}

function paint() {
  unmark();
  at.row = clamp(at.row, at.el.rows.length - 1);
  at.col = clamp(at.col, at.el.rows[0].cells.length - 1);
  at.el.classList.add('picked');
  cellOf()?.classList.add('picked');
  const align = tableAt(state.source, at.line)?.align[at.col] || 'left';
  for (const id of ['left', 'center', 'right']) {
    const b = bar.querySelector(`[data-cmd="${id}"]`);
    b.classList.toggle('on', id === align);
    b.setAttribute('aria-pressed', String(id === align));
  }
  bar.querySelector('[role="status"]').textContent = t('table.cell', { row: at.row + 1, column: at.col + 1 });
  bar.hidden = false;
  place();
}

function choose(row, col) {
  Object.assign(at, { row, col });
  paint();
  cellOf()?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function open(el) {
  if (refused()) return;
  if (at?.el === el) return close();
  const [first] = lineRange(el);
  const table = tableAt(state.source, first);
  // Tables in a list item, for example, are not where their lines begin.
  if (state.rendered !== state.source || table?.start !== first) return toast(t('table.cannot'));
  fmtbar.hide();
  window.getSelection()?.removeAllRanges();
  at = { doc: docId(), line: first, row: Math.min(1, el.rows.length - 1), col: 0, el };
  paint();
  el.focus({ preventScroll: true });
}

export function close() {
  if (!at) return false;
  const inside = bar.contains(document.activeElement);
  const { el } = at;
  at = null;
  bar.hidden = true;
  unmark();
  if (inside) el.isConnected ? el.focus({ preventScroll: true }) : focusDocument();
  return true;
}

/** Finds the table again after the document was rendered. */
export function refresh() {
  if (!at) return;
  const el = isOpen() && state.mode === 'read' && !state.readOnly && at.doc === docId() && [...docEl.querySelectorAll('table[data-ln]')].find((x) => lineRange(x)[0] === at.line);
  if (!el) return close();
  const focused = at.el === document.activeElement || document.activeElement === document.body;
  at.el = el;
  paint();
  if (focused) el.focus({ preventScroll: true });
}

// ───────── edits ─────────

/** Changes the table and moves the chosen cell to where its text went. */
function change(fn, row = at.row, col = at.col) {
  if (refused()) return;
  const table = state.rendered === state.source && tableAt(state.source, at.line);
  if (table?.start !== at.line) return renderDoc();
  Object.assign(at, { row, col });
  commitSource(putTable(state.source, fn(table)));
}

function remove() {
  if (refused()) return;
  const table = tableAt(state.source, at.line);
  if (table?.start !== at.line) return renderDoc();
  const lines = state.source.split('\n');
  // Not two empty lines where the table was.
  const extra = !lines[table.start - 1]?.trim() && lines[table.end] === '' ? 1 : 0;
  lines.splice(table.start, table.end - table.start + extra);
  close();
  commitSource(lines.join('\n'));
  toast(t('table.deleted'));
  focusDocument();
}

function rowMenu() {
  const { row, el } = at;
  const known = row < (tableAt(state.source, at.line)?.rows.length ?? 0);
  const last = el.rows.length - 1;
  return [
    { icon: 'up', label: t('table.rowAbove'), off: row < 1 || !known, run: () => change((x) => insertRow(x, row)) },
    { icon: 'down', label: t('fmt.rowBelow'), off: !known, run: () => change((x) => insertRow(x, row + 1), row + 1) },
    '|',
    { icon: 'up', label: t('table.up'), off: row < 2 || !known, run: () => change((x) => moveRow(x, row, row - 1), row - 1) },
    { icon: 'down', label: t('table.down'), off: row < 1 || row >= last || !known, run: () => change((x) => moveRow(x, row, row + 1), row + 1) },
    '|',
    { icon: 'trash', label: t('fmt.deleteRow'), danger: true, off: row < 1 || !known, run: () => change((x) => deleteRow(x, row)) },
  ];
}

function columnMenu() {
  const { row, col, el } = at;
  const last = el.rows[0].cells.length - 1;
  return [
    { icon: 'back', label: t('table.columnLeft'), run: () => change((x) => insertColumn(x, col, t('fmt.column'))) },
    { icon: 'forward', label: t('fmt.columnRight'), run: () => change((x) => insertColumn(x, col + 1, t('fmt.column')), row, col + 1) },
    '|',
    { icon: 'back', label: t('table.toLeft'), off: col < 1, run: () => change((x) => moveColumn(x, col, col - 1), row, col - 1) },
    { icon: 'forward', label: t('table.toRight'), off: col >= last, run: () => change((x) => moveColumn(x, col, col + 1), row, col + 1) },
    '|',
    { icon: 'trash', label: t('fmt.deleteColumn'), danger: true, off: !last, run: () => change((x) => deleteColumn(x, col)) },
  ];
}

const sortMenu = () => [
  { icon: 'down', label: t('table.ascending'), run: () => change((x) => sortRows(x, at.col)) },
  { icon: 'up', label: t('table.descending'), run: () => change((x) => sortRows(x, at.col, true)) },
];

const MENUS = { row: rowMenu, column: columnMenu, sort: sortMenu };

bar.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b || !at) return;
  const { cmd } = b.dataset;
  if (cmd in MENUS) openMenu(MENUS[cmd](), { opener: b });
  else if (cmd === 'delete') remove();
  else if (cmd === 'close') close();
  else change((x) => setAlign(x, at.col, cmd));
});

// ───────── choosing a cell ─────────

const STEPS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

document.addEventListener('keydown', (e) => {
  if (!at || e.ctrlKey || e.altKey || e.metaKey) return;
  if (bar.contains(e.target)) {
    // A toolbar is one stop for the Tab key; the arrows go along its buttons.
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    const all = [...bar.querySelectorAll('button')];
    all.at((all.indexOf(e.target) + step) % all.length).focus();
  } else if (e.target === at.el && STEPS[e.key]) {
    const [down, right] = STEPS[e.key];
    choose(at.row + down, at.col + right);
  } else if (e.target === at.el && (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey))) {
    bar.querySelector('button').focus();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}, true);

// A click in the table chooses a cell; links and pictures in it wait.
for (const type of ['click', 'dblclick'])
  docEl.addEventListener(type, (e) => {
    if (!at?.el.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const cell = e.target.closest('td, th');
    if (type === 'click' && cell) choose(cell.parentElement.rowIndex, cell.cellIndex);
  }, true);

docEl.addEventListener('pointerdown', (e) => at && !at.el.contains(e.target) && close());

scroller.addEventListener('scroll', place, { passive: true });
addEventListener('resize', place);
