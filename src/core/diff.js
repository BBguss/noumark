// Line diff between two versions of a document, as rows to show.

import { diffLines } from '../lines.js';

/**
 * [{ type: 'same' | 'del' | 'add', a, b, text }] where a and b are 0-based line
 * numbers in the old and the new text; the one that does not apply is null.
 */
export function diffRows(before, after) {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const rows = [];
  let i = 0;
  let j = 0;
  const same = (until) => {
    for (; i < until; i++, j++) rows.push({ type: 'same', a: i, b: j, text: b[j] });
  };
  for (const h of diffLines(a, b)) {
    same(h.a0);
    for (; i < h.a1; i++) rows.push({ type: 'del', a: i, b: null, text: a[i] });
    for (; j < h.b1; j++) rows.push({ type: 'add', a: null, b: j, text: b[j] });
  }
  same(a.length);
  return rows;
}

export const diffStats = (rows) => ({
  added: rows.filter((r) => r.type === 'add').length,
  removed: rows.filter((r) => r.type === 'del').length,
});

/** Replaces long runs of equal lines by { type: 'skip', count, rows }. */
export function collapse(rows, context = 3) {
  const near = new Uint8Array(rows.length);
  rows.forEach((r, i) => r.type !== 'same' && near.fill(1, Math.max(0, i - context), i + context + 1));
  const out = [];
  for (let i = 0; i < rows.length; ) {
    let end = i;
    while (end < rows.length && !near[end]) end++;
    // A gap of one line takes as much room as the line itself.
    if (end - i > 1) out.push({ type: 'skip', count: end - i, rows: rows.slice(i, end) });
    else out.push(...rows.slice(i, end));
    i = end;
    while (i < rows.length && near[i]) out.push(rows[i++]);
  }
  return out;
}
