// Export as one HTML file that needs nothing else: styles, pictures and diagrams
// are inside, formulas are MathML, and it contains no scripts.

import { escapeHtml } from '../dom.js';
import { images } from './api.js';
import { withExtension } from './saveas.js';
import { splitWiki } from './wikilinks.js';

// Rules of the app's style sheets that shape the document itself.
const DOCUMENT_RULE = /\.markdown|\.hljs|\.code-|\.frontmatter|\.fm-|\.mermaid|\.math|\.eq-no|^kbd$/;
const APP_RULE = /\.focus|\.editing|\.flash|\.lit|\.wide|\.code-copy|\.mermaid-|\.katex|#|::highlight|\[data-src\]/;

/** The part of the loaded style sheets that a document needs, as text. */
export function documentCss(sheets = document.styleSheets) {
  const out = [];
  for (const sheet of sheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a style sheet of another origin
    }
    for (const rule of rules) {
      if (!rule.selectorText) continue;
      const root = /^:root(\[data-theme='?"?dark'?"?\])?$/.test(rule.selectorText);
      if (root || (DOCUMENT_RULE.test(rule.selectorText) && !APP_RULE.test(rule.selectorText))) out.push(rule.cssText);
    }
  }
  return out.join('\n');
}

const PAGE_CSS = `* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; }
.markdown { animation: none; cursor: auto; padding-bottom: 96px; }
.markdown a { transition: none; }
math { font-size: 1.1em; }
math[display="block"] { margin: 1em 0; overflow-x: auto; }
@page { margin: 18mm 16mm; }
@media print { .markdown { max-width: none; padding: 0; } .markdown pre { white-space: pre-wrap; } }`;

/** The file a page address of a local picture stands for (see md.js), or null. */
function localPath(src) {
  const m = src.match(/^(?:https?:\/\/docimg\.localhost|docimg:\/\/localhost)\/([^?#]*)/);
  return m && decodeURIComponent(m[1]);
}

async function embedImages(doc, load) {
  const missing = [];
  const cache = new Map();
  for (const img of doc.querySelectorAll('img')) {
    img.removeAttribute('loading');
    const path = localPath(img.getAttribute('src') ?? '');
    if (!path) continue; // from the web, which stays a link, or blocked
    if (!cache.has(path)) cache.set(path, await load(path).catch(() => null));
    const uri = cache.get(path);
    if (uri) img.setAttribute('src', uri);
    else {
      img.removeAttribute('src');
      if (!missing.includes(path)) missing.push(path);
    }
  }
  return missing;
}

/** Leaves only what a reader needs of the rendered document. */
function clean(doc) {
  for (const el of doc.querySelectorAll('.code-copy, .mermaid-code, .block-editor')) el.remove();
  for (const katex of doc.querySelectorAll('.katex')) {
    const math = katex.querySelector('math');
    if (!math) continue;
    // The sanitiser unwraps the TeX source that KaTeX stores in the formula.
    for (const node of [...math.childNodes]) if (node.nodeType === Node.TEXT_NODE) node.remove();
    (katex.closest('.katex-display') ?? katex).replaceWith(math);
  }
  for (const a of doc.querySelectorAll('a.wikilink')) {
    const { page, heading } = splitWiki(decodeURIComponent(a.getAttribute('href')));
    a.setAttribute('href', (page && encodeURI(withExtension(page))) + (heading && `#${encodeURIComponent(heading)}`));
  }
  for (const box of doc.querySelectorAll('input')) box.setAttribute('disabled', '');
  for (const el of doc.querySelectorAll('*')) {
    for (const { name } of [...el.attributes]) if (/^data-(?!label$)|^on/.test(name)) el.removeAttribute(name);
    el.classList.remove('wide', 'flash', 'lit');
    if (!el.getAttribute('class')) el.removeAttribute('class');
    el.style?.removeProperty('--w');
    if (el.getAttribute('style') === '') el.removeAttribute('style');
  }
}

const CSP = "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

/**
 * @param {object} o
 * @param {HTMLElement} o.doc  the rendered document, with its diagrams drawn
 * @param {string} o.title
 * @param {string} [o.lang]    language of the text, if known
 * @param {string} [o.css]
 * @param {HTMLElement} [o.root]  carries the palette, reading font and sizes
 * @param {(path: string) => Promise<string>} [o.load]  reads a picture as a data: address
 * @returns {Promise<{html: string, missing: string[]}>} the page, and the
 *   pictures that could not be put inside
 */
export async function exportHtml({ doc, title, lang = '', css = documentCss(), root = document.documentElement, load = images.dataUri }) {
  const copy = doc.cloneNode(true);
  const missing = await embedImages(copy, load);
  clean(copy);
  const theme = root.dataset.theme === 'dark' ? 'dark' : 'light';
  const font = document.querySelector('[data-font]')?.dataset.font ?? 'sans';
  // The browser has its own zoom, and there are no side panels.
  const style = Array.from(root.style)
    .filter((p) => /^--(?!zoom|side-w|toc-w)/.test(p))
    .map((p) => `${p}: ${root.style.getPropertyValue(p)}`)
    .join('; ');
  const attrs = `${lang ? ` lang="${escapeHtml(lang)}"` : ''} data-theme="${theme}" style="${escapeHtml(style)}"`;
  const html = `<!doctype html>
<html${attrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="generator" content="Noumark">
<title>${escapeHtml(title)}</title>
<style>
${css.replace(/<\/(?=style)/gi, '<\\/')}
${PAGE_CSS}
</style>
</head>
<body data-font="${escapeHtml(font)}">
<main class="markdown">
${copy.innerHTML.trim()}
</main>
</body>
</html>
`;
  return { html, missing };
}
