// Turns the Markdown source into the document on screen.

import { convertFileSrc } from '@tauri-apps/api/core';
import { $, docEl, scroller, escapeHtml, isDark } from './dom.js';
import { fmtbar } from './editing.js';
import { runFind } from './find.js';
import { render } from './md.js';
import { buildToc, onScroll } from './outline.js';
import { dirname, joinPath } from './paths.js';
import { prefs } from './prefs.js';
import { state, sourceLines, blockText } from './state.js';
import { t } from './strings.js';

export function renderDoc({ flash = false } = {}) {
  if (!state.path) return;
  fmtbar?.hide();
  const { html, toc, words } = render(state.source);
  docEl.innerHTML = html;
  state.toc = toc;

  const lines = sourceLines();
  const next = new Set();
  for (const el of docEl.querySelectorAll(':scope > [data-src]')) {
    const text = blockText(el, lines);
    next.add(text);
    if (flash && !state.blocks.has(text)) el.classList.add('flash');
  }
  state.blocks = next;

  fixImages();
  renderMermaid();
  buildToc();
  fitWide();
  if (!$('#findbar').hidden) runFind(false);

  const minutes = Math.max(1, Math.round(words / 230));
  $('#st-words').textContent = t('status.words', { n: words.toLocaleString() });
  $('#st-time').textContent = t('status.minutes', { n: minutes });
  onScroll();
}

function fixImages() {
  const dir = dirname(state.path);
  for (const img of docEl.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    img.loading = 'lazy';
    if (!/^(https?:|data:|asset:|blob:)/i.test(src)) {
      let rel = src;
      try {
        rel = decodeURI(src);
      } catch {}
      img.src = convertFileSrc(joinPath(dir, rel));
    }
  }
}

let mermaid;
let mermaidSeq = 0;
async function renderMermaid() {
  const nodes = [...docEl.querySelectorAll('.mermaid:not([data-done])')];
  if (!nodes.length) return;
  mermaid ??= (await import('mermaid')).default;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: isDark() ? 'dark' : 'neutral',
    fontFamily: '"Segoe UI Variable Text", "Segoe UI", sans-serif',
  });
  for (const n of nodes) {
    const code = n.querySelector('.mermaid-code')?.textContent ?? '';
    n.dataset.done = '1';
    try {
      const { svg } = await mermaid.render(`mmd-${++mermaidSeq}`, code);
      n.innerHTML = svg;
    } catch (e) {
      n.innerHTML = `<pre class="mermaid-error">${escapeHtml(String(e?.message || e))}</pre>`;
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
  if (!prefs.wideBlocks || !state.path || !els.length) return;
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
