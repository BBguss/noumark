// A card at a place in the text of the source editor.

import { caretBox } from './caret.js';
import { sourceEl } from './dom.js';

const GAP = 6;
const EDGE = 8;
const STATUS_BAR = 34;

/**
 * Shows `el` below a character, or above it where there is no room. It moves
 * along when the text scrolls. The result takes it away again.
 */
export function floatAt(el, pos, { centre = false } = {}) {
  document.body.append(el);
  const at = caretBox(pos);
  const start = sourceEl.scrollTop;
  const { offsetWidth: w, offsetHeight: h } = el;
  const left = at.left - (centre ? w / 2 : EDGE);
  el.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - w - EDGE))}px`;

  const place = () => {
    const by = start - sourceEl.scrollTop;
    const below = at.bottom + by + GAP;
    const top = below + h > innerHeight - STATUS_BAR ? at.top + by - h - GAP : below;
    el.style.top = `${Math.max(EDGE, top)}px`;
    const view = sourceEl.getBoundingClientRect();
    el.style.visibility = at.bottom + by < view.top || at.top + by > view.bottom ? 'hidden' : '';
  };
  place();
  sourceEl.addEventListener('scroll', place);
  return () => {
    sourceEl.removeEventListener('scroll', place);
    el.remove();
  };
}
