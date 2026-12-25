import { expect, test } from 'vitest';
import { render } from '../../src/md.js';
import { rangeFromSource } from '../../src/srcmap.js';

function show(source) {
  document.body.innerHTML = `<article id="doc">${render(source).html}</article>`;
  return document.querySelector('#doc');
}

test('all five kinds of GitHub callouts', () => {
  for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
    const quote = show(`> [!${kind.toUpperCase()}]\n> Text`).querySelector('blockquote');
    expect(quote.className).toBe(`callout callout-${kind}`);
    expect(quote.dataset.src).toBe('0:2');
    expect(quote.firstElementChild.dataset.label.toLowerCase()).toBe(kind);
    expect(quote.textContent.trim()).toBe('Text');
  }
});

test('the marker has to be alone on the first line', () => {
  for (const source of ['> [!NOTE] and more', '> Text\n> [!NOTE]', '[!NOTE]\ntext', '> [!OTHER]\n> text', '> \\[!NOTE]\n> text']) {
    expect(show(source).querySelector('.callout'), source).toBeNull();
  }
});

test('lists, code and paragraphs work inside a callout', () => {
  const quote = show('> [!TIP]\n> - one\n> - two\n>\n> ```js\n> 1\n> ```').querySelector('.callout-tip');
  expect(quote.querySelectorAll('li')).toHaveLength(2);
  expect(quote.querySelector('.code-block')).not.toBeNull();
  expect(show('> [!TIP]\n>\n> Later').querySelector('.callout').textContent.trim()).toBe('Later');
});

test('text in a callout maps back to its own source line', () => {
  const source = '> [!NOTE]\n> Not every **note** is important';
  const doc = show(source);
  expect(doc.querySelector('p[data-ln]').dataset.ln).toBe('1:2');
  const at = source.indexOf('note**');
  expect(rangeFromSource(doc, source, at, at + 4).toString()).toBe('note');
  // Also from the quote as a whole.
  doc.querySelector('p[data-ln]').removeAttribute('data-ln');
  expect(rangeFromSource(doc, source, at, at + 4).toString()).toBe('note');
});
