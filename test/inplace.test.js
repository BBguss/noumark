// Selecting and double-clicking in the rendered document must reach the right
// place in the Markdown, whatever surrounds it.

import { describe, expect, test } from 'vitest';
import { bootApp, tick } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const boot = (text) => bootApp({ files: { [DOC]: text }, open: DOC });

function textPoint(el, idx) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode()); idx -= n.data.length) if (idx <= n.data.length) return [n, idx];
}

/** Selects `word` in the element, as the mouse would, and returns the toolbar. */
async function select(app, el, word) {
  Range.prototype.getBoundingClientRect = () => ({ top: 300, bottom: 320, left: 100, right: 200, width: 100, height: 20 });
  const at = el.textContent.indexOf(word);
  const r = document.createRange();
  r.setStart(...textPoint(el, at));
  r.setEnd(...textPoint(el, at + word.length));
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  document.dispatchEvent(new Event('mouseup'));
  await tick(5);
  return app.$('#fmtbar');
}

async function bold(text, word, selector = '#doc p, #doc h1, #doc td, #doc li') {
  const app = await boot(text);
  const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.includes(word));
  const bar = await select(app, el, word);
  if (bar.hidden) return 'no toolbar';
  const button = bar.querySelector('[data-cmd="bold"]');
  if (button.disabled) return 'no bold';
  button.click();
  return app.state.source;
}

/** Double-clicks and returns the Markdown that opens, or null. */
async function open(app, el) {
  getSelection().removeAllRanges();
  el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await tick();
  return app.$('.block-editor textarea')?.value ?? null;
}

describe('the toolbar formats text', () => {
  test.each([
    ['in an HTML wrapper', '<div align="center">\n\n# Big title\n\n</div>\n', 'title', '<div align="center">\n\n# Big **title**\n\n</div>\n'],
    ['in a <details>', '<details><summary>More</summary>\n\nsome text\n\n</details>\n', 'text', '<details><summary>More</summary>\n\nsome **text**\n\n</details>\n'],
    ['after a formula', 'Let $x^2$ and $y_1$ be x and y.\n', 'be x', 'Let $x^2$ and $y_1$ **be x** and y.\n'],
    ['after a display formula', 'So $$a+b$$ gives a sum.\n', 'gives a', 'So $$a+b$$ **gives a** sum.\n'],
    ['around a formula', 'Let $x^2$ be.\n', null, 'Let **$x^2$ be**.\n'],
    ['after a named footnote', 'One[^note] two[^note] three[^1].\n\n[^note]: n\n[^1]: o\n', 'three', 'One[^note] two[^note] **three**[^1].\n\n[^note]: n\n[^1]: o\n'],
    ['after an inline footnote', 'One^[a [b] three] and three.\n', 'three', 'One^[a [b] three] and **three**.\n'],
    ['after a comment', 'One <!-- three --> three\n', 'three', 'One <!-- three --> **three**\n'],
    ['after code that looks like HTML', 'Use `<div>` or `![a](b)` or `<!-- x -->` with a div\n', 'with a div', 'Use `<div>` or `![a](b)` or `<!-- x -->` **with a div**\n'],
    ['after a reference image', '![words][pic] words\n\n[pic]: a.png\n', 'words', '![words][pic] **words**\n\n[pic]: a.png\n'],
    ['in a table cell with a formula', '| a | b |\n| - | - |\n| $x$ | an x |\n', 'an x', '| a | b |\n| - | - |\n| $x$ | **an x** |\n'],
  ])('%s', async (_, before, word, after) => {
    if (word) return expect(await bold(before, word)).toBe(after);
    const app = await boot(before);
    const p = app.$('#doc p');
    const all = p.textContent;
    const bar = await select(app, p, all.slice(4, -1));
    expect(bar.querySelector('[data-cmd="code"]').disabled).toBe(true);
    bar.querySelector('[data-cmd="bold"]').click();
    expect(app.state.source).toBe(after);
  });

  test('but not HTML, whose Markdown it would break', async () => {
    expect(await bold('<p align="center">some text</p>\n', 'text')).toBe('no toolbar');
  });
});

describe('a double-click opens the Markdown of', () => {
  test.each([
    ['a block in an HTML wrapper', '<div>\n\n![](a.png)\n\n</div>\n', 'img', '![](a.png)'],
    ['a formula', 'a\n\n$$\nx^2\n$$\n\nb\n', '.math-block span', '$$\nx^2\n$$'],
    ['a block of HTML', 'a\n\n<p align="center">\n  <img src="a.png">\n</p>\n\nb\n', 'img', '<p align="center">\n  <img src="a.png">\n</p>'],
    ['a list, without the blank lines after it', '- a\n\n  ```\n  x\n  ```\n\n\ntext\n', 'ul pre', '- a\n\n  ```\n  x\n  ```'],
    ['a quote, without the blank lines after it', '> ![](a.png)\n\n\ntext\n', 'img', '> ![](a.png)'],
  ])('%s', async (_, text, selector, block) => {
    const app = await boot(text);
    expect(await open(app, app.$('#doc').querySelector(selector))).toBe(block);
  });

  test('HTML with several parts, as one block', async () => {
    const text = '<h1 align="center">T</h1>\n<p align="center">\n  <img src="a.png">\n</p>\n\nb\n';
    const app = await boot(text);
    const page = () => app.$('#doc').textContent.replace(/\s+/g, ' ').trim();
    const before = page();
    expect(await open(app, app.$('#doc img'))).toBe(text.split('\n\n')[0]);
    expect(app.$('#doc h1')).toBeNull();
    app.key('Escape', {}, app.$('.block-editor textarea'));
    expect(page()).toBe(before);
    expect(app.$('#doc h1 + p img')).toBeTruthy();
    await open(app, app.$('#doc img'));
    app.$('.block-editor textarea').value = 'new';
    app.key('Enter', { ctrlKey: true }, app.$('.block-editor textarea'));
    expect(app.state.source).toBe('new\n\nb\n');
    expect(page()).toBe('new b');
  });

  test('nothing for a wrapper that other blocks sit in', async () => {
    const app = await boot('<div>\n\ntext\n\n</div>\n');
    expect(await open(app, app.$('#doc > div'))).toBeNull();
  });
});
