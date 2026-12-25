import { expect, test } from 'vitest';
import { applyItem, filterItems, INSERT_ITEMS, itemLabel, slashContext } from '../../src/core/insert-menu.js';
import { render } from '../../src/md.js';
import { prefs } from '../../src/prefs.js';

const item = (id) => INSERT_ITEMS.find((i) => i.id === id);

/** Runs an item on text where "/" stands for the typed command; [ ] shows the selection. */
function insert(text, id, context) {
  const at = text.indexOf('/');
  const r = applyItem(text, { from: at, to: at + 1 }, item(id), context);
  const [a, b] = r.selection;
  return `${r.text.slice(0, a)}‹${r.text.slice(a, b)}›${r.text.slice(b)}`;
}

test('the menu opens for a slash that starts a word', () => {
  const at = (text) => slashContext(text, text.length);
  expect(at('/')).toEqual({ from: 0, to: 1, query: '' });
  expect(at('one\ntwo /tab')).toEqual({ from: 8, to: 12, query: 'tab' });
  for (const text of ['and/or', 'https://x', 'C:/docs', 'a / b', '`/usr', '```\n/code', '/usr/bin']) expect(at(text), text).toBeNull();
  expect(slashContext('/tab le', 4)).toEqual({ from: 0, to: 4, query: 'tab' });
});

test('search uses the label first, then other words, in both languages', () => {
  const ids = (q) => filterItems(q).map((i) => i.id);
  expect(ids('')).toHaveLength(INSERT_ITEMS.length);
  expect(ids('ta').slice(0, 2)).toEqual(['task', 'table']);
  expect(ids('todo')).toEqual(['task']);
  expect(ids('gambar')).toEqual(['image']);
  expect(ids('callout')).toHaveLength(5);
  expect(ids('zzz')).toEqual([]);
  prefs.lang = 'id';
  expect(ids('tabel')).toEqual(['table']);
  prefs.lang = 'en';
});

test('every item has a label and gives Markdown', () => {
  for (const i of INSERT_ITEMS) {
    expect(itemLabel(i), i.id).not.toMatch(/\./);
    const r = applyItem('/', { from: 0, to: 1 }, i, { headings: [] });
    if (i.action) expect(r).toBeNull();
    else expect(r.text, i.id).not.toMatch(/undefined|«|»/);
  }
});

test('headings and lists change the line the cursor is in', () => {
  expect(insert('/', 'heading2')).toBe('## ‹›');
  expect(insert('- Buy milk /', 'task')).toBe('- [ ] Buy milk ‹›');
  expect(insert('a\n  > Plan /now', 'heading1')).toBe('a\n  > # Plan ‹›now');
});

test('blocks get lines of their own', () => {
  expect(insert('/', 'math')).toBe('$$\n‹›\n$$');
  expect(insert('Text\n/\nMore', 'code')).toBe('Text\n\n```‹›\n\n```\n\nMore');
  expect(insert('Before / after', 'divider')).toBe('Before\n\n---\n\n‹›\n\nafter');
  expect(insert('> quoted\n> /', 'note')).toBe('> quoted\n>\n> > [!NOTE]\n> > ‹›');
  expect(insert('- one\n\n  /', 'table')).toBe('- one\n\n  | ‹Column 1› | Column 2 |\n  | --- | --- |\n  |  |  |');
});

test('what the menu inserts renders as what it is called', () => {
  const show = (id, context) => {
    document.body.innerHTML = render(applyItem('Text\n/\nMore', { from: 5, to: 6 }, item(id), context).text).html;
    return document.body;
  };
  expect(show('table').querySelectorAll('td')).toHaveLength(2);
  expect(show('warning').querySelector('.callout-warning')).not.toBeNull();
  expect(show('diagram').querySelector('.mermaid')).not.toBeNull();
  expect(show('details').querySelector('details > summary').textContent).toBe('Summary');
  expect(show('footnote').querySelectorAll('.footnotes li')).toHaveLength(1);
  expect(show('toc', { headings: [{ level: 2, text: 'A', id: 'a' }] }).querySelector('li a').getAttribute('href')).toBe('#a');
});

test('inline items, dates and footnotes', () => {
  expect(insert('See / now', 'wikilink')).toBe('See [[‹›]] now');
  expect(insert('Today /', 'date', { now: new Date(2026, 0, 5) })).toBe('Today 2026-01-05‹›');
  expect(insert('One[^1] two/\n\n[^1]: First\n', 'footnote')).toBe('One[^1] two[^2]\n\n[^1]: First\n[^2]: ‹›\n');
  expect(insert('Text/.', 'footnote')).toBe('Text[^1].\n\n[^1]: ‹›\n');
});
