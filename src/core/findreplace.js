// Find and replace for the source editor. The search works on plain text; the
// last functions put a result into a textarea as one undo step.

import { replaceText } from './textsteps.js';

const SPECIAL = /[\\^$.*+?()[\]{}|/]/g;
const WORD = '[\\p{L}\\p{N}_]';

/**
 * query: { text, caseSensitive, wholeWord, regex }.
 * Returns a RegExp, null for an empty query, or throws for a bad expression.
 */
export function compile({ text, caseSensitive = false, wholeWord = false, regex = false }) {
  if (!text) return null;
  const flags = `gm${caseSensitive ? '' : 'i'}`;
  const body = regex ? text : text.replace(SPECIAL, '\\$&');
  const build = (word, f) => new RegExp(wholeWord ? `(?<!${word})(?:${body})(?!${word})` : body, f);
  try {
    return build(WORD, flags + 'u');
  } catch (e) {
    // Unicode mode refuses some escapes people are used to, such as "\-".
    if (!regex) throw e;
    return build('\\w', flags);
  }
}

/** Whether a query can be used, for the state of the input field. */
export function isValid(query) {
  try {
    compile(query);
    return true;
  } catch {
    return false;
  }
}

/** { matches: [{ start, end, groups }], more } */
export function findAll(text, query, limit = 10_000) {
  const re = compile(query);
  const matches = [];
  if (!re) return { matches, more: false };
  for (let m; (m = re.exec(text)); ) {
    if (matches.length === limit) return { matches, more: true };
    matches.push({ start: m.index, end: m.index + m[0].length, groups: m });
    // An empty match, such as "^", must not be found again at the same place.
    if (!m[0]) re.lastIndex += text.codePointAt(m.index) > 0xffff ? 2 : 1;
  }
  return { matches, more: false };
}

/** Index of the match at or after `offset`, or before it; wraps around. */
export function nearest(matches, offset, backwards = false) {
  if (!matches.length) return -1;
  if (backwards) {
    const i = matches.findLastIndex((m) => m.end <= offset);
    return i < 0 ? matches.length - 1 : i;
  }
  const i = matches.findIndex((m) => m.start >= offset);
  return i < 0 ? 0 : i;
}

/** Fills in $1, $&, $<name>, $$, \n and \t for a regex; plain text is literal. */
export function expand(replacement, groups, regex) {
  if (!regex) return replacement;
  return replacement.replace(/\\([nt\\])|\$(?:([$&])|<([^>]+)>|(\d{1,2}))/g, (all, esc, sign, name, num) => {
    if (esc) return { n: '\n', t: '\t', '\\': '\\' }[esc];
    if (sign) return sign === '$' ? '$' : groups[0];
    if (name) return groups.groups && name in groups.groups ? (groups.groups[name] ?? '') : all;
    // "$12" means group 1 and a "2" when there are fewer than 12 groups.
    if (Number(num) > 0 && Number(num) < groups.length) return groups[Number(num)] ?? '';
    if (num.length === 2 && Number(num[0]) > 0 && Number(num[0]) < groups.length) return (groups[Number(num[0])] ?? '') + num[1];
    return all;
  });
}

export function replaceAll(text, query, replacement) {
  const { matches } = findAll(text, query, Infinity);
  let out = '';
  let at = 0;
  for (const m of matches) {
    out += text.slice(at, m.start) + expand(replacement, m.groups, query.regex);
    at = m.end;
  }
  return { text: out + text.slice(at), count: matches.length };
}

/**
 * Replaces the selected match and selects the next one. When the selection is
 * not a match, nothing is replaced and the next match is selected.
 */
export function replaceNext(text, query, replacement, start, end) {
  const { matches } = findAll(text, query, Infinity);
  const current = matches.find((m) => m.start === start && m.end === end);
  if (!current) {
    const next = matches[nearest(matches, start)];
    return { text, count: 0, selection: next ? [next.start, next.end] : [start, end] };
  }
  const by = expand(replacement, current.groups, query.regex);
  const out = text.slice(0, start) + by + text.slice(end);
  const after = findAll(out, query, Infinity).matches;
  // An empty match right behind the new text would be the same one again.
  const from = start + by.length + (start === end ? 1 : 0);
  const next = after[nearest(after, from)];
  return { text: out, count: 1, selection: next ? [next.start, next.end] : [start + by.length, start + by.length] };
}

// ───────── textarea ─────────

const isLow = (s, i) => i > 0 && i < s.length && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff;

/** The smallest change from `a` to `b`: replace [start, end) of `a` by `text`. */
export function minimalEdit(a, b) {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  while (start && (isLow(a, start) || isLow(b, start))) start--;
  let tail = 0;
  while (tail < most - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  while (tail && (isLow(a, a.length - tail) || isLow(b, b.length - tail))) tail--;
  return { start, end: a.length - tail, text: b.slice(start, b.length - tail) };
}

/**
 * Changes the text of a textarea so that one Ctrl+Z takes it back. Setting
 * `value` would end the undo history, so the change goes in as typed text.
 * Returns false if that was not possible: then the undo history is gone.
 */
export function applyToTextarea(ta, next, selection) {
  const { start, end, text } = minimalEdit(ta.value, next);
  let undoable = true;
  if (start !== end || text) {
    ta.focus();
    ta.setSelectionRange(start, end);
    // Typing works line by line, so a long text would block the window.
    const long = text.length > 200_000 || text.split('\n', 2001).length > 2000;
    const typed = long ? false : text ? document.execCommand?.('insertText', false, text) : document.execCommand?.('delete');
    undoable = !!typed && ta.value === next;
    if (!undoable) {
      replaceText(ta, next);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  if (selection) ta.setSelectionRange(...selection);
  return undoable;
}
