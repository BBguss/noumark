// Comparing and merging text line by line, and keeping line endings. Pure
// functions, no DOM.

/** Beyond this many differences the rest is treated as one big change. */
const MAX_EDITS = 1000;

/**
 * The changes that turn `a` into `b` (arrays of lines), as ranges
 * { a0, a1, b0, b1 }: lines a0..a1 were replaced by lines b0..b1.
 */
export function diffLines(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) endA--, endB--;
  if (start === endA && start === endB) return [];
  if (start === endA || start === endB) return [{ a0: start, a1: endA, b0: start, b1: endB }];

  // Myers' algorithm: v[k] is how far down `a` the best path on diagonal k gets.
  const n = endA - start;
  const m = endB - start;
  const trace = [];
  let v = new Map([[1, 0]]);
  let edits = -1;
  for (let d = 0; d <= Math.min(n + m, MAX_EDITS) && edits < 0; d++) {
    trace.push(v);
    const next = new Map();
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1) : v.get(k - 1) + 1;
      let y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) x++, y++;
      next.set(k, x);
      if (x >= n && y >= m) edits = d;
    }
    v = next;
  }
  if (edits < 0) return [{ a0: start, a1: endA, b0: start, b1: endB }];

  // Walk back and join neighbouring single-line edits into ranges.
  const hunks = [];
  let x = n;
  let y = m;
  for (let d = edits; d > 0; d--) {
    const prev = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && (prev.get(k - 1) ?? -1) < (prev.get(k + 1) ?? -1));
    const px = prev.get(down ? k + 1 : k - 1);
    const py = px - (down ? k + 1 : k - 1);
    const edit = { a0: start + px, a1: start + px + (down ? 0 : 1), b0: start + py, b1: start + py + (down ? 1 : 0) };
    const last = hunks[0];
    if (last && last.a0 === edit.a1 && last.b0 === edit.b1) (last.a0 = edit.a0), (last.b0 = edit.b0);
    else hunks.unshift(edit);
    x = px;
    y = py;
  }
  return hunks;
}

/**
 * Applies both sets of changes to `base`. Returns null when they touch the same
 * lines or lines right next to each other, because then only a person can tell
 * what the result should be.
 */
export function merge3(base, mine, theirs) {
  const [o, a, b] = [base, mine, theirs].map((s) => s.split('\n'));
  const left = diffLines(o, a).map((h) => ({ ...h, text: a.slice(h.b0, h.b1) }));
  const right = diffLines(o, b).map((h) => ({ ...h, text: b.slice(h.b0, h.b1) }));
  const out = [];
  let at = 0;
  const take = (h) => {
    out.push(...o.slice(at, h.a0), ...h.text);
    at = h.a1;
  };
  while (left.length || right.length) {
    const [l, r] = [left[0], right[0]];
    if (!r || (l && l.a1 < r.a0)) take(left.shift());
    else if (!l || r.a1 < l.a0) take(right.shift());
    else if (l.a0 === r.a0 && l.a1 === r.a1 && l.text.join('\n') === r.text.join('\n')) take(left.shift()), right.shift();
    else return null;
  }
  return [...out, ...o.slice(at)].join('\n');
}

/** Where character offsets in `before` end up in `after`. */
export function moveOffsets(before, after, offsets) {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const starts = (lines) => lines.reduce((at, l) => (at.push(at.at(-1) + l.length + 1), at), [0]);
  const [sa, sb] = [starts(a), starts(b)];
  const hunks = diffLines(a, b);
  return offsets.map((o) => {
    let moved = 0;
    for (const h of hunks) {
      if (o < sa[h.a0]) break;
      if (o < sa[h.a1]) return Math.min(sb[h.b0] + o - sa[h.a0], Math.max(sb[h.b0], sb[h.b1] - 1), after.length);
      moved = sb[h.b1] - sa[h.a1];
    }
    return Math.min(o + moved, after.length);
  });
}

const EOL = /\r\n|\r|\n/g;

/**
 * Splits a file's text into text with plain \n and its line endings: one string
 * if they are all the same, otherwise a list with the ending of every line.
 */
export function splitEol(raw) {
  const found = raw.match(EOL) || [];
  const uniform = found.every((e) => e === found[0]);
  return { text: raw.replace(EOL, '\n'), eols: uniform ? found[0] || '\n' : found };
}

/**
 * Gives edited text its line endings back. Lines that existed in `before` keep
 * their own; new lines get the ending of the line above them.
 */
export function joinEol(text, before, eols) {
  if (typeof eols === 'string') return { raw: text.replaceAll('\n', eols), eols };
  const lines = text.split('\n');
  const next = [];
  let from = 0;
  const keep = (until) => {
    while (from < until) next.push(eols[from++]);
  };
  for (const h of diffLines(before.split('\n'), lines)) {
    keep(h.a0);
    const own = eols.slice(h.a0, h.a1);
    for (let i = 0; i < h.b1 - h.b0; i++) next.push(own[i] ?? next.at(-1) ?? eols[0]);
    from = h.a1;
  }
  keep(eols.length);
  let raw = lines[0];
  for (let i = 1; i < lines.length; i++) raw += (next[i - 1] ?? next.at(-1) ?? eols[0]) + lines[i];
  return { raw, eols: next.slice(0, lines.length - 1) };
}
