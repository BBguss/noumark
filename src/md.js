import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import texmath from 'markdown-it-texmath';
import katex from 'katex';
import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import createDOMPurify from 'dompurify';
import { convertFileSrc } from '@tauri-apps/api/core';
import { decodeUri, joinPath } from './paths.js';
import { t } from './strings.js';
import 'katex/dist/katex.min.css';

hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('nginx', nginx);

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
md.use(footnote);
md.use(texmath, { engine: katex, delimiters: 'dollars' });

const esc = (s) => md.utils.escapeHtml(s);

// Marks what this module generated itself. A document can contain any HTML, so
// attributes such as data-src count only when they start with this key, which
// is different in every session. The sanitiser removes the key again.
const KEY = `k${crypto.getRandomValues(new Uint32Array(2)).join('')}-`;
const own = (value) => KEY + value;
const OWN_ATTRS = new Set(['data-src', 'data-ln', 'data-line', 'data-math']);

export function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

// Tags top-level blocks with their source line range (data-src="start:end")
// so a rendered block can be mapped back to the Markdown it came from.
// Also assigns heading ids, collects the outline and turns "[ ]" list items
// into real checkboxes that know which source line they toggle.
md.core.ruler.push('noumark', (st) => {
  const tokens = st.tokens;
  const seen = new Set();
  const toc = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.level === 0 && tok.map && tok.nesting !== -1) tok.attrSet('data-src', own(`${tok.map[0]}:${tok.map[1]}`));
    // Every rendered block (paragraphs, list items, table rows…) also gets its
    // own line range, which the formatting toolbar uses to locate selections.
    if (tok.map && tok.nesting === 1 && !tok.hidden) tok.attrSet('data-ln', own(`${tok.map[0]}:${tok.map[1]}`));

    if (tok.type === 'heading_open') {
      const text = tokens[i + 1].children
        .filter((c) => c.type === 'text' || c.type === 'code_inline')
        .map((c) => c.content)
        .join('');
      const base = slugify(text) || 'section';
      let slug = base;
      for (let n = 1; seen.has(slug); n++) slug = `${base}-${n}`;
      seen.add(slug);
      tok.attrSet('id', slug);
      toc.push({ level: Number(tok.tag.slice(1)), text, id: slug });
    }

    if (tok.type === 'inline' && tokens[i - 1]?.type === 'paragraph_open' && tokens[i - 2]?.type === 'list_item_open') {
      const m = tok.content.match(/^\[([ xX])\](?:[ \t]|$)/);
      const first = tok.children[0];
      if (m && first?.type === 'text' && first.content.startsWith(m[0].trimEnd())) {
        const li = tokens[i - 2];
        const checked = m[1] !== ' ';
        first.content = first.content.slice(m[0].length);
        const cb = new st.Token('html_inline', '', 0);
        cb.content = `<input type="checkbox" class="task" data-line="${own(li.map[0])}"${checked ? ' checked' : ''}>`;
        tok.children.unshift(cb);
        li.attrJoin('class', checked ? 'task-item done' : 'task-item');
      }
    }
  }
  st.env.toc = toc;
});

md.renderer.rules.fence = (tokens, idx) => {
  const tok = tokens[idx];
  const lang = (tok.info || '').trim().split(/\s+/)[0].toLowerCase();
  const src = tok.attrGet('data-src');
  const srcAttr = src ? ` data-src="${src}"` : '';
  if (lang === 'mermaid') {
    return `<div class="mermaid"${srcAttr}><pre class="mermaid-code">${esc(tok.content)}</pre></div>\n`;
  }
  const body = lang && hljs.getLanguage(lang)
    ? hljs.highlight(tok.content, { language: lang, ignoreIllegals: true }).value
    : esc(tok.content);
  return (
    `<div class="code-block"${srcAttr}>` +
    `<div class="code-head"><span class="code-lang">${esc(lang || 'text')}</span>` +
    `<button class="code-copy" type="button">${t('code.copy')}</button></div>` +
    `<pre><code class="hljs">${body}</code></pre></div>\n`
  );
};

const srcOf = (tok) => (tok.attrGet('data-src') ? ` data-src="${tok.attrGet('data-src')}"` : '');

function math(tex, displayMode) {
  try {
    return katex.renderToString(tex, { displayMode, throwOnError: false, maxSize: 50 });
  } catch (e) {
    return esc(`${tex}: ${e.message}`);
  }
}
const isMath = `data-math="${KEY}"`;
md.renderer.rules.math_inline = (tokens, i) => `<span class="math" ${isMath}>${math(tokens[i].content, false)}</span>`;
md.renderer.rules.math_inline_double = (tokens, i) => `<span class="math" ${isMath}>${math(tokens[i].content, true)}</span>`;
md.renderer.rules.math_block = (tokens, i) => `<div class="math-block"${srcOf(tokens[i])} ${isMath}>${math(tokens[i].content, true)}</div>\n`;
md.renderer.rules.math_block_eqno = (tokens, i) =>
  `<div class="math-block numbered"${srcOf(tokens[i])} ${isMath}>${math(tokens[i].content, true)}<span class="eq-no">(${esc(tokens[i].info)})</span></div>\n`;

const FRONT_MATTER = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\n/;

function renderFrontMatter(yaml, lineCount) {
  const rows = yaml
    .split('\n')
    .map((l) => l.match(/^([\w.-]+)\s*:\s*(.*)$/))
    .filter(Boolean)
    .map(([, k, v]) => `<div class="fm-row"><span class="fm-key">${esc(k)}</span><span class="fm-val">${esc(v.replace(/^["']|["']$/g, ''))}</span></div>`)
    .join('');
  return rows ? `<div class="frontmatter" data-src="${own(`0:${lineCount}`)}">${rows}</div>` : '';
}

// ───────── sanitising ─────────

// An instance of its own: Mermaid uses the shared one, which must not get these hooks.
const DOMPurify = createDOMPurify(window);

// Where the document being rendered lives. Set for the duration of render().
let place = { dir: '' };

const shareOf = (path) => path.replace(/\//g, '\\').match(/^\\\\[^\\?.]+[^\\]*\\+[^\\]+/)?.[0].toLowerCase();

/** The address to load an image from, or null if it must not be loaded. */
function imageUrl(src) {
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  if (src.startsWith('//')) return `https:${src}`;
  const file = decodeUri(src.split(/[?#]/)[0]);
  if (!file) return null;
  const path = joinPath(place.dir, file);
  // On another computer: only from the share the document itself is on. The core
  // checks this once more.
  if (/^[\\/]{2}/.test(path) && (!shareOf(path) || shareOf(path) !== shareOf(place.dir))) return null;
  return convertFileSrc(path, 'docimg');
}

// Parents are cleaned before their children, so a data-math that is still there
// is ours. The element itself isn't checked: its attributes are mid-cleaning.
const inMath = (node) => !!node.parentElement?.closest('[data-math]');

DOMPurify.addHook('uponSanitizeAttribute', (node, attr) => {
  const { attrName: name, attrValue: value } = attr;
  if (OWN_ATTRS.has(name)) {
    if (value.startsWith(KEY)) attr.attrValue = value.slice(KEY.length);
    else attr.keepAttr = false;
  } else if (name === 'style') {
    // Inline styles could cover the app's own controls. Table alignment and the
    // layout KaTeX computes are the only ones needed.
    const known = /^text-align:\s*(left|center|right);?$/.test(value) || inMath(node);
    if (!known) attr.keepAttr = false;
  } else if (value.includes('url(#')) {
    // References inside an inline SVG follow the ids, which get a prefix.
    attr.attrValue = value.replaceAll('url(#', 'url(#user-content-');
  }
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return;
  const src = node.getAttribute('src') || '';
  const url = imageUrl(src);
  if (url) node.setAttribute('src', url);
  else {
    node.removeAttribute('src');
    if (src) node.setAttribute('title', t('image.blocked', { src }));
  }
  node.setAttribute('loading', 'lazy');
});

const SANITIZE = {
  FORBID_TAGS: ['style', 'form'],
  // Gives every id and name a prefix, see docTarget() in dom.js.
  SANITIZE_NAMED_PROPS: true,
};

/**
 * Renders Markdown to sanitised HTML.
 * @param {string} source
 * @param {{dir?: string}} [where]  folder of the document, for its images
 */
export function render(source, where = {}) {
  place = { dir: '', ...where };
  let text = source;
  let head = '';
  const fm = text.match(FRONT_MATTER);
  if (fm) {
    const lineCount = fm[0].split('\n').length - 1;
    head = renderFrontMatter(fm[1], lineCount);
    // Blank the front matter instead of removing it so line numbers stay aligned.
    text = '\n'.repeat(lineCount) + text.slice(fm[0].length);
  }
  const env = {};
  const html = head + md.render(text, env);
  const clean = DOMPurify.sanitize(html, SANITIZE);
  const words = (source.replace(/```[\s\S]*?```/g, '').match(/\S+/g) || []).length;
  return { html: clean, toc: env.toc || [], words };
}
