// Line diff between two versions of a document.

// Beyond this many changed lines the middle is shown as one replaced block;
// finding the shortest diff there would be slow and of little use.
const MAX_EDITS = 1200;

// Myers' algorithm: the shortest list of removed and added lines.
function shortest(a, b) {
  const n = a.length;
  const m = b.length;
  const most = Math.min(n + m, MAX_EDITS);
  const off = most + 1;
  let v = new Int32Array(2 * most + 3);
  const trace = [];
  for (let d = 0; d <= most; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]);
      let x = down ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) return walkBack(trace, n, m);
    }
  }
  return null;
}

function walkBack(trace, n, m) {
  const out = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const v = trace[d];
    const at = (k) => v[k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const px = d ? (down ? at(k + 1) : at(k - 1)) : 0;
    const py = d ? px - (down ? k + 1 : k - 1) : 0;
    while (x > px && y > py && x > 0 && y > 0) {
      x--;
      y--;
      out.push('same');
      if (d === 0 && x === 0 && y === 0) break;
    }
    if (d) {
      out.push(down ? 'add' : 'del');
      x = px;
      y = py;
    }
  }
  return out.reverse();
}

/**
 * [{ type: 'same' | 'del' | 'add', a, b, text }] where a and b are 0-based line
 * numbers in the old and the new text; the one that does not apply is null.
 */
export function diffLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const middle = shortest(midA, midB) ?? [...midA.map(() => 'del'), ...midB.map(() => 'add')];
  const rows = [];
  let i = 0;
  let j = 0;
  for (const type of [...Array(head).fill('same'), ...middle, ...Array(tail).fill('same')]) {
    if (type === 'add') rows.push({ type, a: null, b: j, text: b[j++] });
    else if (type === 'del') rows.push({ type, a: i, b: null, text: a[i++] });
    else rows.push({ type, a: i++, b: j, text: b[j++] });
  }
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
