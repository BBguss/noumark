// Markdown tables as data: read, sort, align, move, paste and write back.
// Functions return new tables and never change the one they get.
//
// A table is { start, end, prefix, aligned, align, rows }: the line range in
// the source, what stands before each line ("> " in a quote), whether the
// columns were lined up, one of '' | 'left' | 'center' | 'right' per column,
// and the cells as written. rows[0] is the header.

const DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const PREFIX = /^(?:[ \t]*>)*[ \t]*/;
const ITEM = /^(?:[-+*]|\d{1,9}[.)])[ \t]/;

/** Splits a row at the pipes that are not escaped. */
export function splitCells(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  const cells = [''];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) cells[cells.length - 1] += s[i] + s[++i];
    else if (s[i] === '|') cells.push('');
    else cells[cells.length - 1] += s[i];
  }
  if (cells.length > 1 && !cells.at(-1).trim()) cells.pop();
  return cells.map((c) => c.trim());
}

const alignOf = (cell) => (cell.startsWith(':') ? (cell.endsWith(':') ? 'center' : 'left') : cell.endsWith(':') ? 'right' : '');
const fit = (cells, n) => Array.from({ length: n }, (_, i) => cells[i] ?? '');

/**
 * The table on lines `start` to `end` (without that one). The renderer knows
 * which lines those are: a heading or a quote right after a table is no row,
 * even with a "|" in it. Null when the header is not alone on its line, as in a
 * list item.
 */
export function tableAt(source, start, end) {
  const lines = source.split('\n').slice(start, end);
  if (lines.length < 2) return null;
  const prefix = lines[0].match(PREFIX)[0];
  const texts = lines.map((l) => l.slice(l.match(PREFIX)[0].length).trimEnd());
  if (ITEM.test(texts[0]) || !DELIMITER.test(texts[1])) return null;
  const [header, rule, ...body] = texts.map(splitCells);
  if (rule.length !== header.length) return null;
  const rows = [header, ...body];
  // GitHub does not show cells beyond the header's. They get a column of
  // their own here, so that editing a table never deletes text.
  const cols = Math.max(...rows.map((r) => r.length));
  const width = [...texts[0]].length;
  return {
    start,
    end: start + lines.length,
    prefix,
    aligned: texts.every((s) => [...s].length === width),
    align: fit(rule.map(alignOf), cols),
    rows: rows.map((r) => fit(r, cols)),
  };
}

// Chinese, Japanese, Korean and emoji take two columns in a monospaced font.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const widthOf = (s) => [...s].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

/** The table as source lines, lined up when it was before. */
export function formatTable(t) {
  const cols = t.rows[0].length;
  const widths = Array.from({ length: cols }, (_, c) => (t.aligned ? Math.max(3, ...t.rows.map((r) => widthOf(r[c]))) : 3));
  const pad = (s, c) => {
    if (!t.aligned) return s;
    const free = widths[c] - widthOf(s);
    const before = t.align[c] === 'right' ? free : t.align[c] === 'center' ? free >> 1 : 0;
    return ' '.repeat(before) + s + ' '.repeat(free - before);
  };
  const line = (cells) => `${t.prefix}| ${cells.join(' | ')} |`;
  const rule = t.align.map((a, c) => {
    const dashes = widths[c] - (a === 'center' ? 2 : a ? 1 : 0);
    return (a === 'left' || a === 'center' ? ':' : '') + '-'.repeat(dashes) + (a === 'right' || a === 'center' ? ':' : '');
  });
  const [head, ...body] = t.rows.map((r) => line(r.map(pad)));
  return [head, line(rule), ...body];
}

/** Puts an edited table back where it came from. */
export function putTable(source, t) {
  return source.split('\n').toSpliced(t.start, t.end - t.start, ...formatTable(t)).join('\n');
}

// ───────── edits ─────────

const moved = (list, from, to) => list.toSpliced(from, 1).toSpliced(to, 0, list[from]);
const inside = (i, from, to) => i >= from && i < to;

export function setAlign(t, col, align) {
  return { ...t, align: t.align.with(col, align) };
}

/** Row 0 is the header and stays on top. */
export function moveRow(t, from, to) {
  if (!inside(from, 1, t.rows.length) || !inside(to, 1, t.rows.length)) return t;
  return { ...t, rows: moved(t.rows, from, to) };
}

export function moveColumn(t, from, to) {
  if (!inside(from, 0, t.align.length) || !inside(to, 0, t.align.length)) return t;
  return { ...t, align: moved(t.align, from, to), rows: t.rows.map((r) => moved(r, from, to)) };
}

/** Inserts an empty row so that it becomes row `at` (1 or more). */
export function insertRow(t, at) {
  return { ...t, rows: t.rows.toSpliced(Math.max(1, at), 0, t.align.map(() => '')) };
}

export function insertColumn(t, at, title = '') {
  return { ...t, align: t.align.toSpliced(at, 0, ''), rows: t.rows.map((r, i) => r.toSpliced(at, 0, i ? '' : title)) };
}

/** The header can't be deleted; returns the table as it is. */
export const deleteRow = (t, at) => (inside(at, 1, t.rows.length) ? { ...t, rows: t.rows.toSpliced(at, 1) } : t);

export function deleteColumn(t, at) {
  if (t.align.length < 2) return t;
  return { ...t, align: t.align.toSpliced(at, 1), rows: t.rows.map((r) => r.toSpliced(at, 1)) };
}

// What a reader sees in a cell: "**12**" and "[12](x)" sort as 12.
const visible = (cell) =>
  cell
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>|[*_~`]|\\(?=[^\w\s])/g, '')
    .trim();

/**
 * Reads a cell as a number: "1,234.5", "1.234,5", "Rp 12.000", "45%", "-3".
 * With one separator followed by three digits, it is taken as thousands.
 */
export function toNumber(cell) {
  const m = visible(cell).match(/^(?:[A-Z]{2,3}|\p{Sc})?\s*([-+−]?)\s*(?:\p{Sc})?\s*(\d[\d.,\s]*)\s*(?:%|\p{Sc}|[A-Za-z]{1,3})?$/iu);
  if (!m) return null;
  let s = m[2].replace(/\s/g, '').replace(/[.,]$/, '');
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (last >= 0) {
    const sep = s[last];
    const both = s.includes('.') && s.includes(',');
    const grouped = !both && new RegExp(`^\\d{1,3}(?:\\${sep}\\d{3})+$`).test(s) && !s.startsWith('0');
    s = grouped ? s.replaceAll(sep, '') : s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1);
  }
  const n = Number(s);
  return Number.isNaN(n) ? null : m[1] && m[1] !== '+' ? -n : n;
}

/** Sorts the body by a column; numbers by value, empty cells always last. */
export function sortRows(t, col, descending = false) {
  const [head, ...body] = t.rows;
  const keys = body.map((r) => visible(r[col]));
  const numbers = body.map((r) => toNumber(r[col]));
  const numeric = keys.every((k, i) => !k || numbers[i] !== null);
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
  const order = body.map((_, i) => i);
  order.sort((a, b) => {
    if (!keys[a] || !keys[b]) return (keys[a] ? 0 : 1) - (keys[b] ? 0 : 1) || a - b;
    const by = numeric ? numbers[a] - numbers[b] : compare(keys[a], keys[b]);
    return (descending ? -by : by) || a - b;
  });
  return { ...t, rows: [head, ...order.map((i) => body[i])] };
}

// ───────── pasted data ─────────

/** Reads delimited text with quoted fields (RFC 4180). */
export function parseDelimited(text, sep) {
  const rows = [['']];
  let quoted = false;
  const src = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const row = rows.at(-1);
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (src[i + 1] === '"') row[row.length - 1] += src[++i];
      else quoted = false;
    } else if (c === '"' && !row.at(-1)) quoted = true;
    else if (c === sep) row.push('');
    else if (c === '\n') rows.push(['']);
    else row[row.length - 1] += c;
  }
  return rows;
}

/** Whether the comma between two cells can be part of a number, as in "1,5 kg", "Rp1,5" or "1,234". */
const inNumber = (a, b) => /\d$/.test(a) && /^\d/.test(b) && (/\p{L}|\S\s+\S/u.test(a) || /\p{L}|\S\s+\S|^\d{3}\s*$/u.test(b));

/**
 * Whether commas can separate cells here: not in "f(a,b)", not in a number, and
 * not one in each of two lines. With one in every line, "12,5" is a number.
 */
function isCsv(text, rows) {
  const plain = text.replace(/"(?:[^"]|"")*"/g, '""');
  if (/[([{][^)\]}\n]*,/.test(plain)) return false;
  if (rows[0].length < 3) return rows.length > 2 && !/\d,\d/.test(plain);
  return !plain.split(/[\r\n]+/).some((line) => line.split(',').some((cell, i, cells) => i > 0 && inNumber(cells[i - 1], cell)));
}

/**
 * Rows from the clipboard when the text is clearly a table: at least two rows
 * with the same number of columns, two or more. Otherwise null, so ordinary
 * sentences with commas and lines of code are pasted as they are.
 */
export function readRows(text) {
  if (text.length > 2_000_000) return null;
  for (const sep of ['\t', ';', ',']) {
    if (!text.includes(sep)) continue;
    const rows = parseDelimited(text, sep);
    const cols = rows[0].length;
    if (rows.length < 2 || cols < 2 || rows.some((r) => r.length !== cols) || (sep === ',' && !isCsv(text, rows))) continue;
    // "Dear Ann, hello" and "Bye, Bob" also have one comma per line.
    const prose = sep === ',' && rows.some((r) => r.slice(1).some((c) => /^ \S/.test(c)));
    // "let a = 1;" and "Dear Sir," only end with one.
    const endings = sep !== '\t' && rows.every((r) => !r.at(-1).trim());
    if (!prose && !endings) return rows;
  }
  return null;
}

const cellText = (s) => s.trim().replace(/\s*\n\s*/g, '<br>').replace(/\\(?=\|)|\|/g, (c) => (c === '|' ? '\\|' : '\\\\'));

/** Source lines of a new table; the first row becomes the header. */
export function rowsToTable(rows, { prefix = '', aligned = true } = {}) {
  const cols = Math.max(...rows.map((r) => r.length));
  const cells = rows.map((r) => fit(r.map(cellText), cols));
  const numeric = (c) => cells.length > 1 && cells.slice(1).every((r) => !r[c] || toNumber(r[c]) !== null) && cells.slice(1).some((r) => r[c]);
  return formatTable({ prefix, aligned, align: Array.from({ length: cols }, (_, c) => (numeric(c) ? 'right' : '')), rows: cells });
}
