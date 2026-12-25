// Marks in the source editor. A text area can't show any, so a copy of its text
// lies behind it and carries them.

import { sourceEl } from './dom.js';

let copy = null;

function follow() {
  copy.style.width = `${sourceEl.clientWidth}px`;
  copy.style.transform = `translateY(${-sourceEl.scrollTop}px)`;
}
const resized = new ResizeObserver(() => copy && follow());

/** @param {{start: number, end: number}[]} places  in the text of the editor */
export function sourceRanges(places) {
  if (!copy) {
    copy = document.createElement('div');
    copy.className = 'source-copy marks';
    copy.setAttribute('aria-hidden', 'true');
    copy.append(new Text());
    sourceEl.before(copy);
    sourceEl.addEventListener('scroll', follow);
    resized.observe(sourceEl);
  }
  const text = copy.firstChild;
  if (text.data !== sourceEl.value) text.data = sourceEl.value;
  follow();
  return places.map(({ start, end }) => {
    const r = new Range();
    r.setStart(text, start);
    r.setEnd(text, end);
    return r;
  });
}

export function clearSource() {
  if (!copy) return;
  sourceEl.removeEventListener('scroll', follow);
  resized.disconnect();
  copy.remove();
  copy = null;
}
