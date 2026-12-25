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
import { callouts } from './core/callouts.js';
import { wikiLinks } from './core/wikilinks.js';
import { decodeUri, joinPath } from './paths.js';
import { t } from './strings.js';
import 'katex/dist/katex.min.css';

hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('nginx', nginx);

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
// Only what is clearly an address becomes a link. Guessing from the ending
// would turn README.md or setup.py into links to unrelated web sites.
md.linkify.set({ fuzzyLink: false });
md.linkify.add('www.', {
  validate(text, pos, { re }) {
    re.www ??= new RegExp(`^(?:(?:${re.src_domain})\\.)+${re.src_domain_root}${re.src_port}${re.src_host_terminator}${re.src_path}`, 'i');
    return text.slice(pos).match(re.www)?.[0].length ?? 0;
  },
  normalize: (match) => (match.url = `http://${match.url}`),
});
md.use(footnote);
md.use(texmath, { engine: katex, delimiters: 'dollars' });
md.use(callouts);
md.use(wikiLinks);

const esc = (s) => md.utils.escapeHtml(s);

// Marks what this module generated itself. A document can contain any HTML, so
// attributes such as data-src count only when they start with this key, which
// is different in every session. The sanitiser removes the key again.
const KEY = `k${crypto.getRandomValues(new Uint32Array(2)).join('')}-`;
const own = (value) => KEY + value;
const OWN_ATTRS = new Set(['data-src', 'data-ln', 'data-line', 'data-math', 'data-raw', 'data-copy']);

/** The anchor GitHub gives a heading. */
export const slugify = (text) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-');

// The slug comes from the text as written: the typographer, which runs later,
// turns "--" into a dash that GitHub's anchors don't have.
md.core.ruler.after('inline', 'heading_text', ({ tokens }) => {
  tokens.forEach((tok, i) => {
    if (tok.type !== 'heading_open') return;
    const parts = tokens[i + 1].children.filter((c) => ['text', 'text_special', 'code_inline'].includes(c.type));
    tok.meta = { slug: slugify(parts.map((c) => c.content).join('')) || 'section' };
  });
});

// Tags top-level blocks with their source line range (data-src="start:end")
// so a rendered block can be mapped back to the Markdown it came from.
// Also assigns heading ids, collects the outline and turns "[ ]" list items
// into real checkboxes that know which source line they toggle.
md.core.ruler.push('noumark', (st) => {
  const tokens = st.tokens;
  const lines = st.src.split('\n');
  const seen = new Set();
  const toc = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Lists and quotes claim the blank lines after them.
    if (tok.map) while (tok.map[1] > tok.map[0] + 1 && !lines[tok.map[1] - 1]?.trim()) tok.map[1]--;
    if (tok.level === 0 && tok.map && tok.nesting !== -1) tok.attrSet('data-src', own(`${tok.map[0]}:${tok.map[1]}`));
    // Every rendered block (paragraphs, list items, table rows…) also gets its
    // own line range, which the formatting toolbar uses to locate selections.
    if (tok.map && tok.nesting === 1 && !tok.hidden) tok.attrSet('data-ln', own(`${tok.map[0]}:${tok.map[1]}`));

    if (tok.type === 'heading_open') {
      const text = tokens[i + 1].children
        .filter((c) => c.type === 'text' || c.type === 'code_inline')
        .map((c) => c.content)
        .join('');
      const base = tok.meta.slug;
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
        const label = tok.children.map((c) => (c.type === 'softbreak' ? ' ' : /^(text|text_special|code_inline|math_)/.test(c.type) ? c.content : '')).join('').trim();
        const cb = new st.Token('html_inline', '', 0);
        cb.content = `<input type="checkbox" class="task" data-line="${own(li.map[0])}"${checked ? ' checked' : ''} aria-label="${esc(label)}">`;
        tok.children.unshift(cb);
        li.attrJoin('class', checked ? 'task-item done' : 'task-item');
      }
    }
  }
  st.env.toc = toc;
});

// Highlighting and math take the most time, and from one render to the next
// most blocks stay the same. Keeps what the last render used.
let results = new Map();
let earlier = new Map();
function cached(key, make) {
  const value = results.get(key) ?? earlier.get(key) ?? make();
  results.set(key, value);
  return value;
}

md.renderer.rules.fence = (tokens, idx) => {
  const tok = tokens[idx];
  const lang = (tok.info || '').trim().split(/\s+/)[0].toLowerCase();
  const src = tok.attrGet('data-src');
  const srcAttr = src ? ` data-src="${src}"` : '';
  if (lang === 'mermaid') {
    // The theme is part of the block, so that it's drawn again in the other one.
    return `<div class="mermaid"${srcAttr} data-scheme="${place.dark ? 'dark' : 'light'}"><pre class="mermaid-code">${esc(tok.content)}</pre></div>\n`;
  }
  const body = lang && hljs.getLanguage(lang)
    ? cached(`${lang}\n${tok.content}`, () => hljs.highlight(tok.content, { language: lang, ignoreIllegals: true }).value)
    : esc(tok.content);
  return (
    `<div class="code-block"${srcAttr}>` +
    `<div class="code-head"><span class="code-lang">${esc(lang || 'text')}</span>` +
    `<button class="code-copy" type="button" data-copy="${KEY}">${t('code.copy')}</button></div>` +
    `<pre><code class="hljs">${body}</code></pre></div>\n`
  );
};

const srcOf = (tok) => (tok.attrGet('data-src') ? ` data-src="${tok.attrGet('data-src')}"` : '');

function math(tex, displayMode) {
  try {
    return cached(`$${displayMode}\n${tex}`, () => katex.renderToString(tex, { displayMode, throwOnError: false, maxSize: 50 }));
  } catch (e) {
    return esc(`${tex}: ${e.message}`);
  }
}
const isMath = `data-math="${KEY}"`;
// The source of what looks different on the page, for srcmap.js.
const raw = (source) => `data-raw="${esc(own(source))}"`;
md.renderer.rules.math_inline = (tokens, i) => `<span class="math" ${isMath} ${raw(tokens[i].content)}>${math(tokens[i].content, false)}</span>`;
md.renderer.rules.math_inline_double = (tokens, i) => `<span class="math" ${isMath} ${raw(tokens[i].content)}>${math(tokens[i].content, true)}</span>`;
md.renderer.rules.math_block = (tokens, i) => `<div class="math-block"${srcOf(tokens[i])} ${isMath}>${math(tokens[i].content, true)}</div>\n`;
md.renderer.rules.math_block_eqno = (tokens, i) =>
  `<div class="math-block numbered"${srcOf(tokens[i])} ${isMath}>${math(tokens[i].content, true)}<span class="eq-no">(${esc(tokens[i].info)})</span></div>\n`;

const { footnote_ref: footnoteRef } = md.renderer.rules;
md.renderer.rules.footnote_ref = (tokens, i, ...rest) => {
  const { label } = tokens[i].meta;
  return footnoteRef(tokens, i, ...rest).replace('<sup', `<sup ${raw(label === undefined ? '^[' : `[^${label}]`)}`);
};

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

// Gives complete HTML its source lines, so that it can be edited in place. A
// block with an open tag is only the start or end of a wrapper around others.
md.renderer.rules.html_block = (tokens, i) => {
  const { content } = tokens[i];
  const src = srcOf(tokens[i]);
  if (!src) return content;
  const open = [];
  let complete = true;
  const html = content.replace(TAG, (tag, slash, name, attrs) => {
    if (!name) return tag;
    const key = name.toLowerCase();
    if (slash) {
      if (open.pop() !== key) complete = false;
      return tag;
    }
    const outer = !open.length;
    if (!VOID.has(key) && !attrs.endsWith('/')) open.push(key);
    return outer ? `<${name}${src}${attrs}>` : tag;
  });
  return complete && !open.length ? html : content;
};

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

// Where the document being rendered lives and how it is shown. Set by render().
let place = {};

const shareOf = (path) => path.replace(/\//g, '\\').match(/^\\\\[^\\?.]+[^\\]*\\+[^\\]+/)?.[0].toLowerCase();

/** The address to load an image from, or null if it must not be loaded. */
function imageUrl(src) {
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  if (src.startsWith('//')) return `https:${src}`;
  const file = decodeUri(src.split(/[?#]/)[0]);
  if (!file) return null;
  // Like on GitHub, a leading slash is the root of the repository.
  const path = joinPath(/^[\\/](?![\\/])/.test(file) ? place.root || place.dir : place.dir, file);
  // On another computer: only from the share the document itself is on. The core
  // checks this once more.
  if (/^[\\/]{2}/.test(path) && (!shareOf(path) || shareOf(path) !== shareOf(place.dir))) return null;
  return convertFileSrc(path, 'docimg');
}

// How the document itself looks: the class names of this file, its plugins and
// highlight.js. HTML in a document could use any other to look like a part of
// the app, such as a dialog. The app has no use for them, and neither has it for
// data attributes it doesn't know.
const LOOKS = /^(?:hljs(?:-[\w-]+)?|[a-z]+_+|language-[\w+#.-]+|callout(?:-[a-z]+)?|footnotes?(?:-[a-z]+)?|frontmatter|fm-(?:row|key|val)|code-(?:block|head|lang|copy)|mermaid(?:-code)?|math(?:-block)?|numbered|eq-no|task(?:-item)?|done|wikilink)$/;
const KNOWN_DATA = new Set(['data-scheme', 'data-label']);

// Parents are cleaned before their children, so a data-math that is still there
// is ours. The element itself isn't checked: its attributes are mid-cleaning.
const inMath = (node) => !!node.parentElement?.closest('[data-math]');

DOMPurify.addHook('uponSanitizeAttribute', (node, attr) => {
  const { attrName: name, attrValue: value } = attr;
  if (OWN_ATTRS.has(name)) {
    if (value.startsWith(KEY)) attr.attrValue = value.slice(KEY.length);
    else attr.keepAttr = false;
  } else if (name.startsWith('data-')) {
    if (!KNOWN_DATA.has(name)) attr.keepAttr = false;
  } else if (name === 'class') {
    if (inMath(node)) return;
    attr.attrValue = value.split(/\s+/).filter((c) => LOOKS.test(c)).join(' ');
    if (!attr.attrValue) attr.keepAttr = false;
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

/** Rewrites every address in a srcset; those that map to null are left out. */
function mapSrcset(value, map) {
  const out = [];
  for (let rest = value; (rest = rest.replace(/^[\s,]+/, '')); ) {
    let [url] = rest.match(/^\S+/);
    rest = rest.slice(url.length);
    let size = '';
    if (url.endsWith(',')) url = url.replace(/,+$/, '');
    else {
      [size] = rest.match(/^[^,]*/);
      rest = rest.slice(size.length);
    }
    const to = map(url);
    if (to) out.push(to + size.trimEnd());
  }
  return out.join(', ');
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG' && node.nodeName !== 'SOURCE') return;
  if (node.hasAttribute('srcset')) node.setAttribute('srcset', mapSrcset(node.getAttribute('srcset'), imageUrl));
  if (node.nodeName === 'SOURCE') {
    // "Dark" means the theme of the app, which can differ from that of Windows.
    const scheme = node.getAttribute('media')?.match(/^\s*\(prefers-color-scheme:\s*(dark|light)\)\s*$/)?.[1];
    if (scheme) node.setAttribute('media', (scheme === 'dark') === !!place.dark ? 'all' : 'not all');
    return;
  }
  const only = node.getAttribute('src')?.match(/#gh-(dark|light)-mode-only$/)?.[1];
  if (only) {
    node.setAttribute('data-scheme', only);
    node.toggleAttribute('hidden', (only === 'dark') !== !!place.dark);
  }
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
  FORBID_TAGS: ['style', 'form', 'dialog'],
  // These could open a layer above the app, or press one of its buttons.
  FORBID_ATTR: ['popover', 'popovertarget', 'popovertargetaction', 'command', 'commandfor', 'for'],
  // Gives every id and name a prefix, see docTarget() in dom.js.
  SANITIZE_NAMED_PROPS: true,
};

/**
 * Renders Markdown to sanitised HTML.
 * @param {string} source
 * @param {{dir?: string, root?: string, dark?: boolean}} [where]  folder of the
 *   document and of its repository, and whether the theme is dark, for images
 */
export function render(source, where = {}) {
  place = { dir: '', root: '', ...where };
  let text = source;
  let head = '';
  const fm = text.match(FRONT_MATTER);
  if (fm) {
    const lineCount = fm[0].split('\n').length - 1;
    head = renderFrontMatter(fm[1], lineCount);
    // Blank the front matter instead of removing it so line numbers stay aligned.
    text = '\n'.repeat(lineCount) + text.slice(fm[0].length);
  }
  earlier = results;
  results = new Map();
  const env = {};
  const html = head + md.render(text, env);
  const clean = DOMPurify.sanitize(html, SANITIZE);
  const words = (source.replace(/```[\s\S]*?```/g, '').match(/\S+/g) || []).length;
  return { html: clean, toc: env.toc || [], words };
}
