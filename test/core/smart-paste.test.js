import { expect, test } from 'vitest';
import { htmlToMarkdown, inFence, readClipboard, smartPaste } from '../../src/core/smart-paste.js';

const md = htmlToMarkdown;

test('headings, paragraphs, marks and links', () => {
  expect(md('<h2>A <b>title</b></h2><p>Some <strong>bold </strong>and <em>slanted</em> <a href="https://x.y/a(b)">link</a>.</p><hr><p>End</p>')).toBe(
    '## A title\n\nSome **bold** and *slanted* [link](<https://x.y/a(b)>).\n\n---\n\nEnd',
  );
  expect(md('one<br>two <del>gone</del> <code>a `b` c</code>')).toBe('one  \ntwo ~~gone~~ ``a `b` c``');
  expect(md('<b>a <strong>b</strong> c</b>')).toBe('**a b c**');
});

test('text that looks like Markdown stays text', () => {
  expect(md('<p>1. not a list * [x] snake_case _a_</p><p># no heading</p><p>- no item</p>')).toBe(
    '1\\. not a list \\* \\[x\\] snake_case \\_a\\_\n\n\\# no heading\n\n\\- no item',
  );
  expect(md('<p>&lt;script&gt; a &amp; b</p>')).toBe('\\<script> a & b');
});

test('nested lists, numbers and tasks', () => {
  expect(md('<ul><li>a<ul><li>b</li></ul></li><li><p>c</p></li></ul>')).toBe('- a\n  - b\n- c');
  expect(md('<ol start="3"><li>x</li><li>y<ul><li>z</li></ul></li></ol>')).toBe('3. x\n4. y\n   - z');
  expect(md('<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>')).toBe('- a\n  - b\n- c');
  expect(md('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul>')).toBe('- [x] done\n- [ ] open');
});

test('code blocks and quotes', () => {
  expect(md('<pre><code class="language-js">a &lt; b\n  c\n</code></pre>')).toBe('```js\na < b\n  c\n```');
  expect(md('<pre>```\nx\n```</pre>')).toBe('````\n```\nx\n```\n````');
  expect(md('<blockquote><p>a</p><p>b</p></blockquote>')).toBe('> a\n>\n> b');
});

test('tables, also with marks, pipes and several lines in a cell', () => {
  expect(md('<table><tr><th>Name</th><th>Qty</th></tr><tr><td><b>a|b</b></td><td>1</td></tr><tr><td><p>x</p><p>y_</p></td><td>2</td></tr></table>')).toBe(
    ['| Name     | Qty |', '| -------- | --: |', '| **a\\|b** |   1 |', '| x<br>y\\_ |   2 |'].join('\n'),
  );
});

test('Google Docs and Word', () => {
  const docs = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700">Bold</span><span style="font-style:italic"> it</span><span style="font-weight:400"> plain</span></p><ul><li><p>one</p></li></ul></b>';
  expect(md(docs)).toBe('**Bold** *it* plain\n\n- one');
  const word = '<html><head><style>p{color:red}</style></head><body><!--StartFragment--><p class=MsoNormal>Hi&nbsp;<b>there</b><o:p></o:p></p><!--EndFragment--></body></html>';
  expect(md(word)).toBe('Hi **there**');
});

test('nothing unsafe comes through', () => {
  expect(md('<a href="javascript:alert(1)">x</a><script>bad()</script><img src="file:///c:/a.png" alt="pic"><img src="https://x.y/a.png" onerror="bad()" alt="ok">')).toBe('xpic![ok](https://x.y/a.png)');
});

test('an address over selected text makes a link', () => {
  const link = (selected, text) => smartPaste({ selected, text })?.text;
  expect(link('the docs ', 'https://x.y')).toBe('[the docs](https://x.y) ');
  expect(link('a [b]', ' https://x.y/(z)\n')).toBe('[a \\[b\\]](<https://x.y/(z)>)');
  expect(link('https://old.example', 'https://x.y')).toBe(undefined);
  expect(link('two\nlines', 'https://x.y')).toBe(undefined);
  expect(link('word', 'not a link')).toBe(undefined);
  expect(link('', 'https://x.y')).toBe(undefined);
});

test('chooses between plain text, Markdown and a table', () => {
  expect(smartPaste({ text: 'hi', html: '<meta><span>hi</span>' })).toBe(null);
  expect(smartPaste({ text: 'hi', html: '<b>hi</b>' })).toEqual({ kind: 'markdown', text: '**hi**' });
  expect(smartPaste({ text: 'hi', html: '<b>hi</b>', inCode: true })).toBe(null);
  expect(smartPaste({ text: 'let a', html: '<pre>let a</pre>', fromEditor: true })).toBe(null);
  expect(smartPaste({ text: 'a\tb\n1\t2' }).kind).toBe('table');
  expect(smartPaste({ text: 'a\tb\n1\t2', html: '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>' }).kind).toBe('table');
  expect(smartPaste({ text: 'a\tb\n1\t2', fromEditor: true })).toBe(null);
});

test('knows when the caret is in a code block', () => {
  const src = 'a\n```js\ncode\n~~~\n```\nafter';
  expect([0, src.indexOf('code'), src.indexOf('~~~') + 3, src.indexOf('after')].map((i) => inFence(src, i))).toEqual([false, true, true, false]);
});

test('reads the clipboard event', () => {
  const data = { types: ['text/plain', 'vscode-editor-data'], getData: (t) => (t === 'text/plain' ? 'x' : '') };
  expect(readClipboard(data)).toEqual({ text: 'x', html: '', fromEditor: true });
});
