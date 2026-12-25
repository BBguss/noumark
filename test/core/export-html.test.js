import { expect, test } from 'vitest';
import { bootApp } from '../helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const text = [
  '# Title <b>&</b>',
  '![one](img/a%20b.png) ![web](https://example.com/w.png) ![gone](gone.png)',
  '```js\nlet x = 1;\n```',
  '- [x] done',
  '$x^2$ and [[My page#Part one|there]] and [b](b.md)',
  '> [!TIP]\n> Text',
  '[up](#title-)',
  '<picture><source media="(prefers-color-scheme: dark)" srcset="dark.png 2x"><source media="(prefers-color-scheme: light)" srcset="light.png"><img src="light.png" alt="logo"></picture>',
].join('\n\n');

async function exported(o = {}) {
  const app = await bootApp({ open: FILE, files: { [FILE]: text }, prefs: { theme: 'dark' } });
  const { exportHtml } = await import('../../src/core/export-html.js');
  const load = async (path) => (path.includes('gone') ? Promise.reject('gone') : `data:image/png;base64,${btoa(path)}`);
  const result = await exportHtml({ doc: app.$('#doc'), title: 'A <title>', css: '.markdown { color: red }', load, ...o });
  return { app, ...result, page: new DOMParser().parseFromString(result.html, 'text/html') };
}

test('the page has everything inside and says what is missing', async () => {
  const { page, missing, app } = await exported();
  const [one, web, gone] = page.querySelectorAll('img');
  expect(atob(one.getAttribute('src').split(',')[1])).toBe('C:\\notes\\img\\a b.png');
  expect(web.getAttribute('src')).toBe('https://example.com/w.png');
  expect([gone.hasAttribute('src'), gone.alt]).toEqual([false, 'gone']);
  expect(missing).toHaveLength(1);
  expect(page.title).toBe('A <title>');
  expect(page.documentElement.dataset.theme).toBe('dark');
  expect(page.documentElement.style.getPropertyValue('--bg')).toBe('#121215');
  // Of a picture for two colour schemes, only the one on the page is taken.
  const sources = page.querySelectorAll('source');
  expect(sources).toHaveLength(1);
  expect(sources[0].getAttribute('srcset')).toMatch(/^data:image\/png;base64,\S+ 2x$/);
  // The open document itself is not touched.
  expect(app.$('#doc .code-copy')).not.toBeNull();
});

test('controls, source marks and scripts of the app are gone', async () => {
  const { page, html } = await exported();
  expect(page.querySelector('button, script, [data-src], [data-ln], [data-line]')).toBeNull();
  expect(page.querySelector('input').hasAttribute('disabled')).toBe(true);
  expect(page.querySelector('.callout-title').dataset.label).toBe('Tip');
  expect(html).toContain("default-src 'none'");
});

test('formulas become MathML, and links between pages keep working', async () => {
  const { page } = await exported();
  const math = page.querySelector('math');
  expect(math.textContent.replace(/\s/g, '')).toBe('x2');
  expect(page.querySelector('.katex')).toBeNull();
  expect(page.getElementById('title-').tagName).toBe('H1');
  expect([...page.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['My%20page.md#part-one', 'b.md', '#title-']);
});

test('addresses that are not valid are exported as they are', async () => {
  const { exportHtml } = await import('../../src/core/export-html.js');
  const { render } = await import('../../src/md.js');
  const doc = document.createElement('div');
  doc.innerHTML = render('<a class="wikilink" href="%">a</a> [[100% done]] <img src="http://docimg.localhost/%zz">').html;
  const { html, missing } = await exportHtml({ doc, title: 'a', css: '', load: () => Promise.reject('gone') });
  expect(html).toContain('href="100%25%20done.md"');
  expect(missing).toEqual(['%zz']);
});

test('only the rules for documents are taken from the style sheets', async () => {
  const { documentCss } = await import('../../src/core/export-html.js');
  const style = document.createElement('style');
  style.textContent = ':root { --bg: #fff } #app { color: red } .markdown h1 { color: blue } .focus .markdown > * { opacity: 0 } .hljs-string { color: green } .icon-btn { width: 1px }';
  document.head.append(style);
  const css = documentCss([style.sheet]);
  expect(css).toMatch(/:root/);
  expect(css).toMatch(/\.markdown h1/);
  expect(css).toMatch(/\.hljs-string/);
  expect(css).not.toMatch(/#app|focus|icon-btn/);
});

test('marks and hints for the controls of the app are not exported', async () => {
  const { app } = await exported();
  const { exportHtml } = await import('../../src/core/export-html.js');
  app.$('#doc a.wikilink').classList.add('missing');
  app.$('#doc a.wikilink').title = 'Click to create it';
  expect(app.$('#doc .mermaid, #doc [aria-description]')).not.toBeNull();
  const { html } = await exportHtml({ doc: app.$('#doc'), title: 'a', css: '', load: async () => 'data:,' });
  expect(html).not.toMatch(/missing|Click to create|aria-description|tabindex/);
});
