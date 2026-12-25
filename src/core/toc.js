// A table of contents inside the document, between two comments, so it can be
// brought up to date without touching the rest:
//
//   <!-- toc -->
//   - [Heading](#heading)
//   <!-- /toc -->

import { inFence } from './smart-paste.js';

// With four spaces or more it is an example, not a comment.
const OPEN = /^ {0,3}<!--[ \t]*toc[ \t]*-->[ \t]*$/i;
const CLOSE = /^ {0,3}<!--[ \t]*\/toc[ \t]*-->[ \t]*$/i;

const label = (text) => text.replace(/[\\[\]*_`<>]/g, '\\$&').trim();

/** The headings that belong into a table of contents, down to level `max`. */
export function listed(headings, max = 3) {
  // A single first-level heading is the title of the document, not a part of it.
  const titles = headings.filter((h) => h.level === 1);
  return headings.filter((h) => h.level <= max && !(titles.length === 1 && h.level === 1));
}

/**
 * @param {{level: number, text: string, id: string}[]} headings  `toc` of render()
 * @param {object} [o]
 * @param {number} [o.max]  deepest level to list
 */
export function tocBlock(headings, { max = 3 } = {}) {
  const levels = [];
  const lines = listed(headings, max).map((h) => {
    while (levels.length && levels.at(-1) >= h.level) levels.pop();
    levels.push(h.level);
    return `${'  '.repeat(levels.length - 1)}- [${label(h.text)}](#${encodeURI(h.id)})`;
  });
  return ['<!-- toc -->', '', ...lines, ...(lines.length ? [''] : []), '<!-- /toc -->'].join('\n');
}

/** Line ranges { a, b } of the blocks, both comments included. */
export function findTocs(source) {
  const lines = source.split('\n');
  const out = [];
  let open = -1;
  let offset = 0;
  lines.forEach((line, i) => {
    const opens = OPEN.test(line);
    if ((opens || CLOSE.test(line)) && !inFence(source, offset)) {
      if (!opens && open >= 0) out.push({ a: open, b: i + 1 });
      open = opens ? i : -1;
    }
    offset += line.length + 1;
  });
  return out;
}

/** The source with every block rebuilt; the same string when nothing changed. */
export function refreshTocs(source, headings, options) {
  const lines = source.split('\n');
  const block = tocBlock(headings, options).split('\n');
  for (const { a, b } of findTocs(source).reverse()) lines.splice(a, b - a, ...block);
  return lines.join('\n');
}
