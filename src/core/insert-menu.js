// The insert menu ("/" in the editor): what it offers, when it opens and what
// ends up in the text. The menu on screen only draws this.

import { t } from '../strings.js';
import { CALLOUTS } from './callouts.js';
import { inFence } from './smart-paste.js';
import { tocBlock } from './toc.js';

// «» marks where the cursor goes, and «text» what gets selected.
//   line   turns the line into something, such as a heading
//   block  goes on lines of its own
//   text   goes where the cursor is
// `words` are extra search terms in both languages.
const heading = (n) => ({ id: `heading${n}`, line: `${'#'.repeat(n)} `, words: `h${n} title judul` });

export const INSERT_ITEMS = [
  heading(1),
  heading(2),
  heading(3),
  { id: 'list', line: '- ', words: 'bullet unordered ul poin' },
  { id: 'numbered', line: '1. ', words: 'ordered ol nomor' },
  { id: 'task', line: '- [ ] ', words: 'todo checkbox tugas' },
  { id: 'quote', line: '> ', words: 'blockquote kutipan' },
  ...CALLOUTS.map((kind) => ({ id: kind, group: 'callout', block: `> [!${kind.toUpperCase()}]\n> «»`, words: 'callout alert admonition kotak' })),
  { id: 'code', block: '```«»\n\n```', words: 'fence snippet kode' },
  { id: 'table', block: () => `| «${t('fmt.column')} 1» | ${t('fmt.column')} 2 |\n| --- | --- |\n|  |  |`, words: 'grid tabel' },
  { id: 'math', block: '$$\n«»\n$$', words: 'formula equation latex katex rumus' },
  { id: 'diagram', block: '```mermaid\nflowchart LR\n  «A --> B»\n```', words: 'mermaid flowchart bagan alur' },
  { id: 'divider', block: '---\n\n«»', words: 'line rule hr garis' },
  { id: 'details', block: () => `<details>\n<summary>«${t('insert.summary')}»</summary>\n\n\n\n</details>`, words: 'collapse fold lipat' },
  { id: 'toc', block: ({ headings }) => `${tocBlock(headings ?? [])}\n\n«»`, words: 'contents outline daftar isi' },
  { id: 'link', text: '[«»](https://)', words: 'url tautan' },
  { id: 'wikilink', text: '[[«»]]', words: 'page note halaman' },
  { id: 'footnote', footnote: true, words: 'reference catatan kaki' },
  { id: 'date', text: ({ now = new Date() }) => `${localDate(now)}«»`, words: 'today hari ini tanggal' },
  // The app asks for the file and inserts it with core/images.js.
  { id: 'image', action: 'image', words: 'picture photo gambar foto' },
];

const localDate = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

export const itemLabel = (item) => (item.group === 'callout' ? t(`callout.${item.id}`) : t(`insert.${item.id}`));

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Items for what was typed after "/", best matches first. */
export function filterItems(query, items = INSERT_ITEMS) {
  const q = fold(query.trim());
  if (!q) return items;
  const score = (item) => {
    const name = fold(itemLabel(item));
    if (name.startsWith(q)) return 0;
    if (name.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (fold(`${item.id} ${item.words}`).split(/\s+/).some((w) => w.startsWith(q))) return 2;
    return name.includes(q) ? 3 : 9;
  };
  return items
    .map((item) => ({ item, s: score(item) }))
    .filter((x) => x.s < 9)
    .sort((a, b) => a.s - b.s)
    .map((x) => x.item);
}

/**
 * The "/word" before the cursor: { from, to, query }, or null when the menu
 * should be closed. A slash inside a word, an address, a path or code is text.
 */
export function slashContext(value, caret) {
  const line = value.slice(value.lastIndexOf('\n', caret - 1) + 1, caret);
  const m = line.match(/(?:^|[\s(])\/([\p{L}\p{N}]{0,20})$/u);
  if (!m || (line.match(/`/g)?.length ?? 0) % 2 || inFence(value, caret)) return null;
  return { from: caret - m[1].length - 1, to: caret, query: m[1] };
}

const MARK = /«([^»]*)»/;
const BLOCK_PREFIX = /^(?:#{1,6}|[-*+](?: \[[ xX]\])?|\d+[.)])[ \t]+/;

/** Puts `text` between `before` and `after` and finds the cursor mark in it. */
function join(before, text, after) {
  const m = text.match(MARK);
  const at = before.length + (m ? m.index : text.length);
  return { text: before + (m ? text.replace(MARK, () => m[1]) : text) + after, selection: [at, at + (m ? m[1].length : 0)] };
}

function insertFootnote(before, after) {
  const used = new Set([...(before + after).matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1])));
  let n = 1;
  while (used.has(n)) n++;
  const body = `${before}[^${n}]${after}`.trimEnd();
  // Definitions stay together at the end.
  const gap = /^\[\^[^\]]+\]:/.test(body.slice(body.lastIndexOf('\n') + 1)) ? '\n' : '\n\n';
  return join(body, `${gap}[^${n}]: «»\n`, '');
}

/**
 * The document after choosing `item`, with the range { from, to } (the "/word")
 * replaced. Null for items that need the app to do something first.
 * @param {{headings?: object[], now?: Date}} [context]  headings: `toc` of render()
 * @returns {{text: string, selection: [number, number]} | null}
 */
export function applyItem(source, { from, to }, item, context = {}) {
  if (item.action) return null;
  const before = source.slice(0, from);
  const after = source.slice(to);
  if (item.footnote) return insertFootnote(before, after);
  const get = (v) => (typeof v === 'function' ? v(context) : v);
  if (item.text) return join(before, get(item.text), after);

  const lineStart = before.lastIndexOf('\n') + 1;
  const above = before.slice(0, lineStart);
  // Quote marks and indentation in front of the line stay, also for new lines.
  const [margin] = before.slice(lineStart).match(/^[ \t]*(?:>[ \t]?)*/);
  const written = before.slice(lineStart + margin.length);

  if (item.line) return join(`${above}${margin}${item.line}${written.replace(BLOCK_PREFIX, '')}`, '', after);

  const bare = margin.trimEnd();
  const block = get(item.block).split('\n').map((l) => (l ? margin + l : bare)).join('\n');
  const [rest] = after.match(/^[^\n]*/);
  const below = after.slice(rest.length);
  const lastAbove = above.split('\n').at(-2) ?? '';
  let start = above;
  if (written.trim()) start = `${above}${margin}${written.trimEnd()}\n${bare}\n`;
  else if (lastAbove.slice(margin.length).trim()) start = `${above}${bare}\n`;
  const next = below.slice(1).split('\n')[0];
  const end = rest.trim() ? `\n${bare}\n${margin}${rest.trimStart()}` : next.trim() ? `\n${bare}` : '';
  return join(start, block, end + below);
}
