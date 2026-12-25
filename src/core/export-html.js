// Export as one HTML file that needs nothing else: styles, pictures and diagrams
// are inside, formulas are MathML, and it contains no scripts.

import { escapeHtml } from '../dom.js';
import { slugify } from '../md.js';
import { relativePath } from '../paths.js';
import { images } from './api.js';
import { withExtension } from './saveas.js';
import { splitWiki } from './wikilinks.js';

// Rules of the app's style sheets that shape the document itself.
const DOCUMENT_RULE = /\.markdown|\.hljs|\.code-|\.frontmatter|\.fm-|\.mermaid|\.math|\.eq-no|^kbd$/;
const APP_RULE = /\.sheet|\.focus|\.editing|\.flash|\.lit|\.wide|\.code-copy|\.mermaid-|\.katex|#|::highlight|\[data-src\]/;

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
.contents { margin: 0 0 2em; padding-bottom: 1.2em; border-bottom: 1px solid var(--border); }
.contents p { margin: 0 0 0.4em; font-weight: 600; color: var(--text); }
.contents ul { margin: 0; padding: 0; list-style: none; }
.contents li { margin: 0.2em 0; padding-left: calc(var(--depth) * 1.4em); }
math { font-size: 1.1em; }
math[display="block"] { margin: 1em 0; overflow-x: auto; }
@page { margin: 18mm 16mm; }
@media print { .markdown { max-width: none; padding: 0; } .markdown pre { white-space: pre-wrap; } }`;

// Page addresses of local pictures (see md.js), on their own or in a srcset.
const LOCAL = /(?:https?:\/\/docimg\.localhost|docimg:\/\/localhost)\/([^\s?#]*[^\s?#,])/g;

async function embedImages(doc, load) {
  // Pictures for the other colour scheme are never shown in this file.
  for (const el of doc.querySelectorAll('img[hidden], source[media="not all"]')) el.remove();
  const found = new Map();
  const attrs = [...doc.querySelectorAll('img, source')].flatMap((el) =>
    ['src', 'srcset'].filter((name) => el.hasAttribute(name)).map((name) => ({ el, name, value: el.getAttribute(name) })),
  );
  for (const { value } of attrs) {
    for (const [, path] of value.matchAll(LOCAL)) {
      if (!found.has(path)) found.set(path, await load(decodeURIComponent(path)).catch(() => null));
    }
  }
  for (const { el, name, value } of attrs) {
    // From the web, which stays a link, or a file that could not be read.
    if ([...value.matchAll(LOCAL)].every(([, path]) => found.get(path))) el.setAttribute(name, value.replace(LOCAL, (_, path) => found.get(path)));
    else if (el.nodeName === 'SOURCE') el.remove();
    else el.removeAttribute(name);
  }
  for (const img of doc.querySelectorAll('img')) img.removeAttribute('loading');
  return [...found].filter(([, uri]) => !uri).map(([path]) => decodeURIComponent(path));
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
    a.setAttribute('href', (page && encodeURI(withExtension(page))) + (heading && `#${encodeURIComponent(slugify(heading))}`));
  }
  // What the app adds for its own controls.
  for (const a of doc.querySelectorAll('a.missing')) a.removeAttribute('title');
  for (const el of doc.querySelectorAll('[aria-description]')) for (const name of ['aria-description', 'tabindex']) el.removeAttribute(name);
  for (const box of doc.querySelectorAll('input')) box.setAttribute('disabled', '');
  for (const el of doc.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      if (/^data-(?!label$)|^on/.test(name)) el.removeAttribute(name);
      // The prefix keeps ids apart from those of the app; here links need them bare.
      else if (value.includes('user-content-')) el.setAttribute(name, value.replace(/^user-content-|(?<=url\(#)user-content-/g, ''));
    }
    el.classList.remove('wide', 'flash', 'lit', 'missing', 'picked');
    if (!el.getAttribute('class')) el.removeAttribute('class');
    el.style?.removeProperty('--w');
    if (el.getAttribute('style') === '') el.removeAttribute('style');
  }
}

const csp = (pictures) => `default-src 'none'; img-src data: https: http:${pictures}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;

/** The address of a file for a page in the folder `dir`. */
function linkTo(dir, path) {
  const near = relativePath(dir, path);
  const parts = (near ?? path).split(/[\\/]/).map((s) => (/^[a-z]:$/i.test(s) ? s : encodeURIComponent(s)));
  return near === null ? `file://${/^[\\/]{2}/.test(path) ? parts.slice(2).join('/') : `/${parts.join('/')}`}` : parts.join('/');
}

/**
 * @param {object} o
 * @param {HTMLElement} o.doc  the rendered document, with its diagrams drawn
 * @param {string} o.title
 * @param {string} [o.lang]    language of the text, if known
 * @param {string} [o.css]
 * @param {HTMLElement} [o.root]  carries the palette, reading font and sizes
 * @param {(path: string) => Promise<string>} [o.load]  reads a picture as a data: address
 * @param {string} [o.linkFrom]  the folder of the page, if pictures stay files of their own
 * @param {HTMLElement} [o.contents]   a list of contents to put first
 * @param {boolean} [o.properties]     false leaves out the block of properties
 * @returns {Promise<{html: string, missing: string[]}>} the page, and the
 *   pictures that could not be put inside
 */
export async function exportHtml({ doc, title, lang = '', css = documentCss(), root = document.documentElement, load = images.dataUri, linkFrom, contents, properties = true }) {
  const copy = doc.cloneNode(true);
  const block = copy.querySelector('.frontmatter');
  if (contents && block) block.after(contents);
  else if (contents) copy.prepend(contents);
  if (!properties) block?.remove();
  const missing = await embedImages(copy, linkFrom ? async (path) => linkTo(linkFrom, path) : load);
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
<meta http-equiv="Content-Security-Policy" content="${csp(linkFrom ? " 'self' file:" : '')}">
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
