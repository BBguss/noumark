// Find in document.

import { $, borrowFocus, docEl, scroller, smooth } from './dom.js';
import { state } from './state.js';
import { t } from './strings.js';

const find = { ranges: [], idx: 0, leave: null };

export function openFind() {
  if (!state.path) return;
  const bar = $('#findbar');
  const input = $('#find-input');
  const sel = window.getSelection()?.toString();
  if (sel && sel.length < 80 && !sel.includes('\n')) input.value = sel;
  if (bar.hidden) {
    bar.hidden = false;
    find.leave = borrowFocus(input);
  } else input.focus();
  input.select();
  runFind();
}

export function closeFind() {
  if ($('#findbar').hidden) return;
  $('#findbar').hidden = true;
  CSS.highlights?.clear();
  find.leave();
}

export function runFind(jump = true) {
  const q = $('#find-input').value.toLowerCase();
  find.ranges = [];
  CSS.highlights?.clear();
  if (q) {
    const walker = document.createTreeWalker(docEl, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const text = n.data.toLowerCase();
      for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        find.ranges.push(r);
      }
    }
  }
  if (find.ranges.length && CSS.highlights) CSS.highlights.set('find', new Highlight(...find.ranges));
  find.idx = Math.min(find.idx, Math.max(0, find.ranges.length - 1));
  if (jump) find.idx = 0;
  showMatch(jump);
}

function showMatch(scroll = true) {
  const n = find.ranges.length;
  $('#find-count').textContent = $('#find-input').value ? (n ? `${find.idx + 1} / ${n}` : t('find.none')) : '';
  if (!n) return;
  const r = find.ranges[find.idx];
  CSS.highlights?.set('find-current', new Highlight(r));
  if (scroll) {
    const rect = r.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    if (rect.top < sr.top + 60 || rect.bottom > sr.bottom - 60) {
      scroller.scrollTo({ top: scroller.scrollTop + rect.top - sr.top - sr.height / 3, behavior: smooth() });
    }
  }
}

export function stepFind(d) {
  if (!find.ranges.length) return;
  find.idx = (find.idx + d + find.ranges.length) % find.ranges.length;
  showMatch();
}
