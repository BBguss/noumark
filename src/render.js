// Turns the Markdown source into the document on screen.

import { $, docEl, scroller, escapeHtml, isDark } from './dom.js';
import { fmtbar } from './editing.js';
import { runFind } from './find.js';
import { refreshHandles } from './handles.js';
import { refreshHistory } from './history.js';
import { render } from './md.js';
import { buildToc, onScroll } from './outline.js';
import { dirname } from './paths.js';
import { prefs } from './prefs.js';
import { isOpen, state } from './state.js';
import { t } from './strings.js';
import { markMissing } from './wikimarks.js';

// Beyond this many characters, laying out the page would freeze the window.
const PLAIN_FROM = 4_000_000;
const plain = (source) => ({
  html: `<p class="plain-note">${escapeHtml(t('doc.tooLarge'))}</p><pre class="plain">${escapeHtml(source)}</pre>`,
  toc: [],
});

let shown = null; // the document on the page
let cost = 0;

/** How long to wait after a keystroke, so that a slow preview doesn't slow down typing. */
export const previewDelay = () => Math.min(2000, Math.max(140, cost * 4));

export function renderDoc({ flash = false } = {}) {
  if (!isOpen()) return;
  const began = performance.now();
  fmtbar?.hide();
  const { html, toc, words } =
    state.source.length > PLAIN_FROM
      ? plain(state.source)
      : render(state.source, { dir: state.path ? dirname(state.path) : '', root: state.docRoot, dark: isDark() });
  const now = state.path ?? state.untitled;
  if (shown !== now) docEl.replaceChildren();
  shown = now;
  patch(html, flash);
  state.rendered = state.source;
  state.toc = toc;

  drawing = renderMermaid();
  buildToc();
  fitWide();
  markMissing();
  refreshHandles();
  refreshHistory();
  if (!$('#findbar').hidden) runFind(false);

  $('#st-words').textContent = words === undefined ? '' : t('status.words', { n: words.toLocaleString() });
  $('#st-time').textContent = words === undefined ? '' : t('status.minutes', { n: Math.max(1, Math.round(words / 230)) });
  onScroll();
  cost = performance.now() - began;
}

// ───────── updating the page ─────────

const LINES = ['data-src', 'data-ln', 'data-line'];
const withLines = (node) => (node.nodeType === 1 ? [node, ...node.querySelectorAll('*')].filter((el) => LINES.some((a) => el.hasAttribute(a))) : []);

// What a block looked like when it was made, apart from its line numbers.
// Diagrams and wide blocks change afterwards, so this can't be read from the page.
const looks = new WeakMap();
function lookOf(node) {
  if (node.nodeType !== 1) return node.data;
  const copy = node.cloneNode(true);
  for (const el of withLines(copy)) for (const a of LINES) el.removeAttribute(a);
  return copy.outerHTML;
}

function copyLines(from, to) {
  const target = withLines(to);
  withLines(from).forEach((el, i) => {
    for (const a of LINES) if (el.hasAttribute(a)) target[i].setAttribute(a, el.getAttribute(a));
  });
}

/**
 * Shows `html`. Blocks that look the same stay on the page, so typing doesn't
 * redraw diagrams, reload images or lose the selection in the rest.
 */
function patch(html, flash) {
  const parsed = document.createElement('template');
  parsed.innerHTML = html;

  const reusable = new Map();
  for (const node of docEl.childNodes) {
    const look = looks.get(node);
    if (look === undefined) continue;
    if (!reusable.has(look)) reusable.set(look, []);
    reusable.get(look).push(node);
  }
  const next = [...parsed.content.childNodes].map((node) => {
    const look = lookOf(node);
    const old = reusable.get(look)?.shift();
    if (old) {
      copyLines(node, old);
      return old;
    }
    looks.set(node, look);
    if (flash) node.classList?.add('flash');
    return node;
  });

  const keep = new Set(next);
  const gone = [...docEl.childNodes].filter((node) => !keep.has(node));
  // Until a changed diagram is ready, the one it replaces stays visible.
  const drawings = gone.flatMap((node) => [...(node.querySelectorAll?.('.mermaid > svg') ?? []), ...(node.matches?.('.mermaid') ? node.querySelectorAll(':scope > svg') : [])]);
  gone.forEach((node) => node.remove());

  let at = docEl.firstChild;
  for (const node of next) {
    if (node === at) at = at.nextSibling;
    else docEl.insertBefore(node, at);
  }
  for (const el of docEl.querySelectorAll('.mermaid')) {
    if (el.querySelector('.mermaid-code') && !el.querySelector('svg') && drawings.length) el.append(drawings.shift());
  }
}

let drawing = null;
/** Resolves when the diagrams of the document are drawn. */
export const diagramsReady = async () => drawing;

let mermaid;
let mermaidSeq = 0;
const drawn = new Map(); // theme and code -> SVG

async function renderMermaid() {
  const theme = isDark() ? 'dark' : 'neutral';
  const waiting = [];
  for (const el of docEl.querySelectorAll('.mermaid:not([data-done])')) {
    const code = el.querySelector('.mermaid-code')?.textContent;
    if (code === undefined) continue;
    el.dataset.done = '1';
    const key = `${theme}\n${code}`;
    if (drawn.has(key)) el.innerHTML = drawn.get(key);
    else waiting.push([el, code, key]);
  }
  if (!waiting.length) return;
  mermaid ??= (await import('mermaid')).default;
  for (const [el, code, key] of waiting) {
    if (!el.isConnected) continue; // replaced by a newer version
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: '"Segoe UI Variable Text", "Segoe UI", sans-serif',
    });
    try {
      const { svg } = await mermaid.render(`mmd-${++mermaidSeq}`, code);
      drawn.set(key, svg);
      if (drawn.size > 100) drawn.delete(drawn.keys().next().value);
      el.innerHTML = svg;
    } catch (e) {
      el.innerHTML = `<pre class="mermaid-error">${escapeHtml(String(e?.message || e))}</pre>`;
    }
  }
  fitWide();
}

// Lets tables, code and diagrams that are wider than the text column use the
// free space on both sides of it instead of scrolling inside a narrow column.
const WIDE_SEL = ':scope > table, :scope > .code-block, :scope > pre, :scope > .mermaid';
function naturalWidth(el) {
  if (el.classList.contains('mermaid')) {
    const svg = el.querySelector('svg');
    return svg ? (parseFloat(svg.style.maxWidth) || svg.getBoundingClientRect().width) + 38 : 0;
  }
  if (el.tagName === 'TABLE') {
    // A constrained table wraps its cells instead of overflowing, so measure
    // it unconstrained.
    el.style.maxWidth = 'none';
    const w = el.offsetWidth;
    el.style.maxWidth = '';
    return w;
  }
  const inner = el.classList.contains('code-block') ? el.querySelector('pre') : el;
  return inner ? inner.scrollWidth + 2 : 0;
}
export function fitWide() {
  const els = [...docEl.querySelectorAll(WIDE_SEL)];
  for (const el of els) {
    el.classList.remove('wide');
    el.style.removeProperty('--w');
  }
  if (!prefs.wideBlocks || !isOpen() || !els.length) return;
  const cs = getComputedStyle(docEl);
  const col = docEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const avail = scroller.clientWidth - 56;
  if (avail <= col + 8) return;
  for (const el of els) {
    const w = Math.min(naturalWidth(el), avail);
    if (w > col + 4) {
      el.style.setProperty('--w', `${Math.ceil(w)}px`);
      el.classList.add('wide');
    }
  }
}
