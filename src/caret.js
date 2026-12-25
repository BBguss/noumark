// Where a character is in the source editor. A text area doesn't tell, so the
// same text is laid out in a hidden copy behind it.

import { sourceEl } from './dom.js';

/** The place of a character on screen: { left, top, bottom }. */
export function caretBox(pos) {
  const { value } = sourceEl;
  const copy = document.createElement('div');
  copy.className = 'source-copy';
  copy.style.width = `${sourceEl.clientWidth}px`;
  const mark = document.createElement('span');
  const end = value.indexOf('\n', pos);
  mark.textContent = value.slice(pos, end < 0 ? undefined : end) || '.';
  copy.append(value.slice(0, pos), mark);
  sourceEl.before(copy);
  const { left, top, bottom } = mark.getClientRects()[0] ?? mark.getBoundingClientRect();
  copy.remove();
  return { left, top: top - sourceEl.scrollTop, bottom: bottom - sourceEl.scrollTop };
}

/** Scrolls the editor so that a character is on screen. */
export function revealCaret(pos = sourceEl.selectionStart) {
  const caret = caretBox(pos);
  const view = sourceEl.getBoundingClientRect();
  if (caret.top < view.top + 30 || caret.bottom > view.bottom - 60) sourceEl.scrollTop += caret.top - view.top - view.height / 3;
}
