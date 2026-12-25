// Smart paste: formatted text becomes Markdown, copied cells become a table,
// and an address pasted over selected text makes a link.

import { readRows, rowsToTable } from './tables.js';

const BLOCK = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIV DL DT FIGURE FIGCAPTION FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE UL'.split(' '));
const SKIP = new Set('SCRIPT STYLE TEMPLATE NOSCRIPT HEAD TITLE META LINK BUTTON SELECT TEXTAREA IFRAME OBJECT SVG MATH'.split(' '));

// Only what would change the meaning of plain text is escaped.
const escapeText = (s) => s.replace(/[\\`*[\]<]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&');
const escapeStart = (s) => s.replace(/^(\s*)(#{1,6}(?=\s)|[-+](?=\s)|>|~{3,}|={3,}$|-{3,}$)/gm, '$1\\$2').replace(/^(\s*\d{1,9})([.)])(?=\s)/gm, '$1\\$2');

export const formatUrl = (url) => (/[\s()<>]/.test(url) ? `<${url.replace(/[<>\s]/g, encodeURIComponent)}>` : url);

function linkTarget(raw) {
  const url = (raw ?? '').trim();
  return /^(?:https?:|mailto:|tel:|#)/i.test(url) ? url : null;
}

// Bold and italic of a node, from its tag or its inline style. Google Docs
// wraps everything in <b style="font-weight:normal"> and styles spans instead.
function marksOf(el) {
  const weight = el.style?.fontWeight;
  const styled = weight ? weight === 'bold' || Number(weight) >= 600 : null;
  const slant = el.style?.fontStyle;
  const lines = `${el.style?.textDecoration ?? ''} ${el.style?.textDecorationLine ?? ''}`;
  return {
    bold: styled ?? /^(B|STRONG)$/.test(el.tagName),
    italic: slant ? slant === 'italic' : /^(I|EM|CITE|VAR)$/.test(el.tagName),
    strike: /^(S|DEL|STRIKE)$/.test(el.tagName) || lines.includes('line-through'),
  };
}

// Markdown marks must touch the text they format, so spaces move outside.
function wrap(text, mark) {
  const [, before, inner, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return inner ? before + mark + inner + mark + after : text;
}

function codeSpan(text) {
  const s = text.replace(/\s+/g, ' ');
  if (!s.trim()) return s;
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return fence + pad + s + pad + fence;
}

const isMono = (el) => /^(CODE|KBD|SAMP|TT)$/.test(el.tagName);

function inline(node, ctx) {
  if (node.nodeType === 3) return escapeText(node.data.replace(/[\t\n\r ]+/g, ' ').replaceAll('\u00a0', ' '));
  if (node.nodeType !== 1 || SKIP.has(node.tagName.toUpperCase())) return '';
  const el = node;
  if (el.tagName === 'BR') return ctx.cell ? '<br>' : '\n';
  if (el.tagName === 'IMG') {
    const src = el.getAttribute('src') ?? '';
    const alt = (el.getAttribute('alt') ?? '').replace(/[[\]\n]/g, ' ').trim();
    return /^https?:/i.test(src) ? `![${alt}](${formatUrl(src)})` : escapeText(alt);
  }
  if (el.tagName === 'INPUT') return el.type === 'checkbox' ? `[${el.hasAttribute('checked') ? 'x' : ' '}] ` : '';
  if (isMono(el)) return codeSpan(el.textContent);
  const m = marksOf(el);
  // A mark inside the same mark would close it, so it is only set once.
  const inner = { ...ctx, bold: ctx.bold || m.bold, italic: ctx.italic || m.italic, strike: ctx.strike || m.strike };
  let out = [...el.childNodes].map((c) => inline(c, inner)).join('');
  if (el.tagName === 'A') {
    const url = linkTarget(el.getAttribute('href'));
    if (url && out.trim() && !ctx.link) out = wrapLink(out, url);
  }
  if (m.strike && !ctx.strike) out = wrap(out, '~~');
  if (m.italic && !ctx.italic) out = wrap(out, '*');
  if (m.bold && !ctx.bold) out = wrap(out, '**');
  return out;
}

function wrapLink(text, url) {
  const [, before, inner, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return `${before}[${inner.replace(/\n+/g, ' ')}](${formatUrl(url)})${after}`;
}

const tidy = (s) =>
  s
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim();

const paragraph = (s) => escapeStart(tidy(s)).replace(/\n/g, '  \n');
const indent = (s, by) => s.replace(/\n(?=[^\n])/g, '\n' + ' '.repeat(by));

function fence(el) {
  const text = el.textContent.replace(/\n$/, '');
  const cls = `${el.className} ${el.querySelector('code')?.className ?? ''} ${el.parentElement?.className ?? ''}`;
  const lang = cls.match(/(?:language|lang|highlight-source|brush:)[- ]?([\w+#-]+)/)?.[1] ?? '';
  const ticks = '`'.repeat(Math.max(3, ...(text.match(/^`{3,}/gm) ?? []).map((r) => r.length + 1)));
  return `${ticks}${lang}\n${text}\n${ticks}`;
}

function list(el, ctx) {
  const ordered = el.tagName === 'OL';
  let n = Number(el.getAttribute('start') ?? 1) || 1;
  const items = [];
  for (const li of el.children) {
    if (/^(OL|UL)$/.test(li.tagName)) {
      // Word and Google Docs put a nested list beside its item, not inside it.
      const nested = list(li, ctx).join('\n');
      const by = items.at(-1)?.match(/^(?:\d+\.|-) /)?.[0].length ?? 2;
      if (items.length) items[items.length - 1] += '\n' + ' '.repeat(by) + indent(nested, by);
      else items.push(nested);
      continue;
    }
    if (SKIP.has(li.tagName)) continue;
    const mark = ordered ? `${n++}. ` : '- ';
    const { parts, loose } = blocks(li, ctx, true);
    items.push(mark + indent(parts.join(loose ? '\n\n' : '\n'), mark.length));
  }
  return items;
}

function table(el, ctx) {
  const rows = [...el.querySelectorAll('tr')].filter((tr) => tr.closest('table') === el);
  const cells = rows.map((tr) =>
    [...tr.children]
      .filter((c) => /^T[DH]$/.test(c.tagName))
      .flatMap((c) => {
        const text = [...c.childNodes]
          .map((n) => (BLOCK.has(n.tagName) ? inline(n, { ...ctx, cell: true }) + '<br>' : inline(n, { ...ctx, cell: true })))
          .join('');
        const span = Math.min(Number(c.getAttribute('colspan')) || 1, 50);
        return [tidy(text).replace(/(?:<br>)+$/, ''), ...Array(span - 1).fill('')];
      }),
  );
  if (!cells.length) return '';
  // A table with one cell is only layout.
  if (cells.length === 1 && cells[0].length === 1) return blocks(rows[0].querySelector('td, th'), ctx).parts.join('\n\n');
  const lines = rowsToTable(cells.map((r) => r.map((c) => c.replace(/\\(?=[\\`*[\]<_])/g, '\u0000'))));
  return lines.join('\n').replaceAll('\u0000', '\\');
}

/** The block children of an element as separate pieces of Markdown. */
function blocks(el, ctx, inList = false) {
  const parts = [];
  let loose = false;
  let run = '';
  const flush = () => {
    const text = paragraph(run);
    if (text) parts.push(text);
    run = '';
  };
  const visit = (node) => {
    const tag = node.nodeType === 1 ? node.tagName.toUpperCase() : '';
    if (SKIP.has(tag)) return;
    if (!BLOCK.has(tag)) {
      // An inline element can hold blocks, such as Google Docs' outer <b>.
      if (tag && !isMono(node) && [...node.querySelectorAll('*')].some((d) => BLOCK.has(d.tagName))) return node.childNodes.forEach(visit);
      run += inline(node, ctx);
      return;
    }
    flush();
    if (/^H[1-6]$/.test(tag)) {
      const text = tidy(inline(node, { ...ctx, bold: true })).replace(/\n/g, ' ');
      if (text) parts.push(`${'#'.repeat(Number(tag[1]))} ${text}`);
    } else if (tag === 'HR') parts.push('---');
    else if (tag === 'PRE') parts.push(fence(node));
    else if (tag === 'BLOCKQUOTE') {
      const inner = blocks(node, ctx).parts.join('\n\n');
      if (inner) parts.push(inner.replace(/^/gm, '> ').replace(/^> $/gm, '>'));
    } else if (tag === 'UL' || tag === 'OL') {
      const items = list(node, ctx).join('\n');
      if (items) parts.push(items);
    } else if (tag === 'TABLE') {
      const text = table(node, ctx);
      if (text) parts.push(text);
    } else {
      const inner = blocks(node, ctx, inList).parts;
      if (tag === 'P' && inner.length && parts.length && inList) loose = true;
      parts.push(...inner);
    }
  };
  el.childNodes.forEach(visit);
  flush();
  return { parts, loose };
}

/** Converts HTML from the clipboard. Nothing in it is run or loaded. */
export function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return blocks(doc.body, {})
    .parts.join('\n\n')
    .replace(/[ \t]+$/gm, (m) => (m.length >= 2 ? '  ' : ''))
    .trim();
}

// Whether the HTML says more than its plain text does.
const RICH = 'a[href], b, strong, i, em, s, del, strike, h1, h2, h3, h4, h5, h6, ul, ol, table, blockquote, pre, code, hr, img[src^="http"], [style*="font-weight"], [style*="italic"], [style*="line-through"]';
function isRich(html) {
  return !!new DOMParser().parseFromString(html, 'text/html').body.querySelector(RICH);
}

const LONE_URL = /^(?:https?:\/\/|mailto:)\S+$/i;

/**
 * What to insert instead of the plain text, or null to paste as usual.
 *
 * @param {object} o
 * @param {string} o.text      clipboard text
 * @param {string} [o.html]    clipboard HTML
 * @param {string} [o.selected]  the text that is replaced
 * @param {boolean} [o.inCode]   the caret is in a code block
 * @param {boolean} [o.fromEditor]  copied from a code editor
 * @returns {{ kind: 'link' | 'table' | 'markdown', text: string } | null}
 */
export function smartPaste({ text = '', html = '', selected = '', inCode = false, fromEditor = false }) {
  if (inCode) return null;
  const url = text.trim();
  if (selected.trim() && !selected.includes('\n') && LONE_URL.test(url)) {
    // Replacing one address by another is not a wish for a link.
    if (LONE_URL.test(selected.trim())) return null;
    const [, before, inner, after] = selected.match(/^(\s*)(.*?)(\s*)$/);
    return { kind: 'link', text: `${before}[${inner.replace(/(?<!\\)[[\]]/g, '\\$&')}](${formatUrl(url)})${after}` };
  }
  if (html && !fromEditor && isRich(html)) {
    const markdown = htmlToMarkdown(html);
    const same = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
    if (markdown && !same(markdown, text)) return { kind: /^\|.*\|\n\|[ :|-]+\|(?:\n\|.*\|)*$/.test(markdown) ? 'table' : 'markdown', text: markdown };
    return null;
  }
  const rows = fromEditor ? null : readRows(text);
  return rows && { kind: 'table', text: rowsToTable(rows).join('\n') };
}

/** Whether `offset` is inside a fenced code block. */
export function inFence(source, offset) {
  let open = null;
  for (const line of source.slice(0, offset).split('\n').slice(0, -1)) {
    const m = line.match(/^ {0,3}(?:> ?)*(`{3,}|~{3,})(.*)$/);
    if (!m) continue;
    if (!open) open = m[1];
    else if (m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = null;
  }
  return !!open;
}

/** Reads a paste event. VS Code marks what it puts on the clipboard. */
export function readClipboard(data) {
  return {
    text: data.getData('text/plain'),
    html: data.getData('text/html'),
    fromEditor: [...data.types].includes('vscode-editor-data'),
  };
}
