// Jumps to a place in a document, for search results and links.

import { revealCaret } from './caret.js';
import { samePath } from './core/documents.js';
import { openFile } from './document.js';
import { docEl, scroller, smooth, sourceEl } from './dom.js';
import { lineOffset, lineRange, rangeFromSource } from './srcmap.js';
import { state } from './state.js';

/** The smallest part of the page that shows a source line. */
function blockAt(line) {
  let found = null;
  for (const el of docEl.querySelectorAll('[data-ln], [data-src]')) {
    const [from, to] = lineRange(el);
    if (from <= line && line < to) found = el;
  }
  return found;
}

let fade;

/**
 * Shows a place of the open document: selected in the editor, marked on the page.
 * @param {{line: number, column?: number, length?: number}} place  as the core counts them
 */
export function showPlace({ line, column = 0, length = 0 }, animate = true) {
  const from = lineOffset(state.source, line) + column;
  if (state.mode === 'edit') {
    // Only an editor with the focus shows its selection.
    sourceEl.focus({ preventScroll: true });
    sourceEl.setSelectionRange(from, from + length);
    return revealCaret(from);
  }
  const range = length ? rangeFromSource(docEl, state.source, from, from + length) : null;
  const block = range?.startContainer.parentElement ?? blockAt(line);
  if (!block) return;
  for (let d = block; (d = d.closest('details:not([open])')); ) d.open = true;
  const view = scroller.getBoundingClientRect();
  const { top } = (range ?? block).getBoundingClientRect();
  scroller.scrollTo({ top: scroller.scrollTop + top - view.top - view.height / 3, behavior: animate ? smooth() : 'auto' });
  if (range && CSS.highlights) {
    CSS.highlights.set('place', new Highlight(range));
    clearTimeout(fade);
    fade = setTimeout(() => CSS.highlights.delete('place'), 4000);
  } else {
    block.classList.remove('flash');
    void block.offsetWidth;
    block.classList.add('flash');
  }
}

/** Opens a file at a place. */
export function openAt(path, place, opts = {}) {
  if (samePath(path, state.path) && !opts.newTab) return showPlace(place);
  return openFile(path, { ...opts, place });
}
