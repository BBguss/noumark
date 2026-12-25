import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import texmath from 'markdown-it-texmath';
import katex from 'katex';
import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import DOMPurify from 'dompurify';
import { t } from './strings.js';
import 'katex/dist/katex.min.css';

hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('nginx', nginx);

const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
md.use(footnote);
md.use(texmath, { engine: katex, delimiters: 'dollars', katexOptions: { throwOnError: false } });

const esc = (s) => md.utils.escapeHtml(s);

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
    if (tok.level === 0 && tok.map && tok.nesting !== -1) tok.attrSet('data-src', `${tok.map[0]}:${tok.map[1]}`);
    // Every rendered block (paragraphs, list items, table rows…) also gets its
    // own line range, which the formatting toolbar uses to locate selections.
    if (tok.map && tok.nesting === 1 && !tok.hidden) tok.attrSet('data-ln', `${tok.map[0]}:${tok.map[1]}`);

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
        cb.content = `<input type="checkbox" class="task" data-line="${li.map[0]}"${checked ? ' checked' : ''}>`;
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

const FRONT_MATTER = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\n/;

function renderFrontMatter(yaml, lineCount) {
  const rows = yaml
    .split('\n')
    .map((l) => l.match(/^([\w.-]+)\s*:\s*(.*)$/))
    .filter(Boolean)
    .map(([, k, v]) => `<div class="fm-row"><span class="fm-key">${esc(k)}</span><span class="fm-val">${esc(v.replace(/^["']|["']$/g, ''))}</span></div>`)
    .join('');
  return rows ? `<div class="frontmatter" data-src="0:${lineCount}">${rows}</div>` : '';
}

export function render(source) {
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
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style'] });
  const words = (source.replace(/```[\s\S]*?```/g, '').match(/\S+/g) || []).length;
  return { html: clean, toc: env.toc || [], words };
}
