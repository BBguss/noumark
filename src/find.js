// Find in the document: on the page while reading, in the Markdown while
// editing. Replacing works in the Markdown, so it opens the editor.

import { compile, findAll, nearest, replaceAll, replaceNext } from './core/findreplace.js';
import { $, borrowFocus, docEl, scroller, selectRange, smooth, sourceEl, toast } from './dom.js';
import { changeSource } from './editing.js';
import { closeHistory, keepVersion } from './history.js';
import { setMode } from './layout.js';
import { clearSource, sourceRanges } from './source-marks.js';
import { prefs } from './prefs.js';
import { isOpen, state } from './state.js';
import { t } from './strings.js';

const find = {
  hits: [], // Ranges on the page, or { start, end } in the Markdown
  marks: [], // the same as Ranges
  more: false,
  idx: 0,
  from: 0, // where to start looking in the Markdown
  caseSensitive: false,
  replace: false,
  leave: null,
};

const editing = () => state.mode === 'edit';
const query = () => ({ text: $('#find-input').value, caseSensitive: find.caseSensitive });
const isShown = () => !$('#findbar').hidden;

/** @param {{replace?: boolean}} [o]  shows the second row, for replacing */
export function openFind({ replace = false } = {}) {
  if (!isOpen()) return;
  closeHistory();
  const input = $('#find-input');
  const { selectionStart, selectionEnd, value } = sourceEl;
  const sel = editing() ? value.slice(selectionStart, selectionEnd) : window.getSelection()?.toString();
  if (sel && sel.length < 80 && !sel.includes('\n')) input.value = sel;
  if (replace && !editing()) setMode('edit');
  if (replace) find.replace = true;
  find.from = sourceEl.selectionStart;
  if (!isShown()) {
    $('#findbar').hidden = false;
    find.leave = borrowFocus(input);
  } else input.focus();
  input.select();
  runFind();
}

export function closeFind() {
  if (!isShown()) return;
  const match = !editing() && find.marks[find.idx];
  $('#findbar').hidden = true;
  find.replace = false;
  find.hits = [];
  find.marks = [];
  CSS.highlights?.clear();
  clearSource();
  if (editing()) sourceEl.focus(); // the match is selected there
  else find.leave();
  // As in a browser. The keyboard has no other way to select text on the page.
  if (match) selectRange(match);
}

/** Everything on the page that matches. */
function pageRanges(q) {
  const re = compile(q);
  const ranges = [];
  const walker = document.createTreeWalker(docEl, NodeFilter.SHOW_TEXT);
  while (re && walker.nextNode()) {
    const node = walker.currentNode;
    for (const m of node.data.matchAll(re)) {
      const r = new Range();
      r.setStart(node, m.index);
      r.setEnd(node, m.index + m[0].length);
      ranges.push(r);
    }
  }
  return ranges;
}

function highlight(name, ranges) {
  if (!CSS.highlights) return;
  const all = new Highlight();
  for (const r of ranges) all.add(r);
  CSS.highlights.set(name, all);
}

/** `jump` goes to the first match; without it the current one stays, as after an edit. */
export function runFind(jump = true) {
  const q = query();
  CSS.highlights?.clear();
  const page = pageRanges(q);
  if (editing()) {
    const { matches, more } = findAll(sourceEl.value, q);
    Object.assign(find, { hits: matches, more, marks: sourceRanges(matches) });
  } else {
    Object.assign(find, { hits: page, more: false, marks: page });
    clearSource();
  }
  highlight('find', editing() ? [...find.marks, ...page] : page);
  if (jump) find.idx = editing() ? Math.max(0, nearest(find.hits, find.from)) : 0;
  find.idx = Math.min(find.idx, Math.max(0, find.hits.length - 1));
  showControls();
  showMatch(jump);
}

function showControls() {
  const replacing = find.replace && editing();
  $('#replace-row').hidden = !replacing;
  $('#find-toggle').classList.toggle('on', replacing);
  $('#find-toggle').setAttribute('aria-pressed', replacing);
  $('#find-case').classList.toggle('on', find.caseSensitive);
  $('#find-case').setAttribute('aria-pressed', find.caseSensitive);
  for (const id of ['#replace-one', '#replace-all']) $(id).disabled = !find.hits.length || sourceEl.readOnly;
}

function showMatch(scroll = true) {
  const n = find.hits.length;
  $('#find-count').textContent = $('#find-input').value ? (n ? `${find.idx + 1} / ${n}${find.more ? '+' : ''}` : t('find.none')) : '';
  if (!n) return;
  const mark = find.marks[find.idx];
  highlight('find-current', [mark]);
  if (!scroll) return;
  if (editing()) {
    const { start, end } = find.hits[find.idx];
    find.from = start;
    sourceEl.setSelectionRange(start, end);
  }
  const view = editing() ? sourceEl : scroller;
  const at = mark.getBoundingClientRect();
  const box = view.getBoundingClientRect();
  if (at.top < box.top + 60 || at.bottom > box.bottom - 60) {
    view.scrollTo({ top: view.scrollTop + at.top - box.top - box.height / 3, behavior: smooth() });
  }
}

export function stepFind(d) {
  if (!find.hits.length) return;
  find.idx = (find.idx + d + find.hits.length) % find.hits.length;
  showMatch();
}

export function toggleCase() {
  find.caseSensitive = !find.caseSensitive;
  runFind();
}

export function toggleReplace() {
  if (find.replace && editing()) {
    find.replace = false;
    showControls();
    return $('#find-input').focus();
  }
  openFind({ replace: true });
  $('#replace-input').focus();
}

/** Puts a new text in the editor; the keys keep working where they were. */
function change(text, selection) {
  const before = document.activeElement;
  changeSource(text, selection);
  if (before !== sourceEl) before.focus({ preventScroll: true });
}

export function replaceOne() {
  const hit = find.hits[find.idx];
  if (!hit || sourceEl.readOnly) return;
  const { text, selection } = replaceNext(sourceEl.value, query(), $('#replace-input').value, hit.start, hit.end);
  change(text, selection);
  find.from = selection[0];
  runFind();
}

export function replaceEvery() {
  if (!find.hits.length || sourceEl.readOnly) return;
  const { text, count } = replaceAll(sourceEl.value, query(), $('#replace-input').value);
  // A version of its own, so that the step can be taken back later too.
  const kept = state.path && prefs.historyVersions && keepVersion(state.path, state.source);
  change(text, [sourceEl.selectionStart, sourceEl.selectionStart]);
  runFind(false);
  toast(t('find.replaced', { n: count }));
  if (kept) kept.then((k) => k.text || toast(t('find.replacedOnly', { n: count })));
}

let later;
sourceEl.addEventListener('input', () => {
  if (!isShown()) return;
  clearTimeout(later);
  // Marking a long text again after every key would slow down typing.
  if (sourceEl.value.length < 100_000) runFind(false);
  else later = setTimeout(() => isShown() && runFind(false), 250);
});
