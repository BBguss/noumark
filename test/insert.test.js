import { expect, test } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';

async function edit(text = '', files = {}) {
  const app = await bootApp({ open: FILE, files: { [FILE]: text, ...files } });
  app.key('e', { ctrlKey: true });
  const { editorTools } = await import('../src/layout.js');
  await editorTools();
  const source = app.$('#source');
  source.setSelectionRange(text.length, text.length);
  const write = (s) => {
    source.setRangeText(s, source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const rows = () => [...document.querySelectorAll('#insert-menu .menu-item span')].map((r) => r.textContent);
  return { app, source, write, rows, key: (k, o) => app.key(k, o, source) };
}

test('"/" lists what can be inserted, and Enter takes the marked one', async () => {
  const { app, source, write, rows, key } = await edit('Text\n\n');
  write('/');
  expect(rows().length).toBeGreaterThan(20);
  expect(source.getAttribute('aria-activedescendant')).toBe('insert-0');
  write('head');
  expect(rows()).toEqual(['Heading 1', 'Heading 2', 'Heading 3']);
  key('ArrowDown');
  expect(app.$('#insert-1').getAttribute('aria-selected')).toBe('true');
  key('Enter');
  expect(app.state.source).toBe('Text\n\n## ');
  expect(source.selectionStart).toBe(app.state.source.length);
  expect(app.$('#insert-menu')).toBe(null);
  expect(source.hasAttribute('aria-activedescendant')).toBe(false);
});

test('a slash in an address or a path is only text', async () => {
  const { write, rows } = await edit();
  write('https:/');
  expect(rows()).toEqual([]);
  write('/x');
  expect(rows()).toEqual([]);
});

test('Esc closes the menu for this word and leaves the text alone', async () => {
  const { app, write, rows, key } = await edit();
  write('/');
  key('Escape');
  expect(rows()).toEqual([]);
  write('ta');
  expect(rows()).toEqual([]);
  expect(app.state.source).toBe('/ta');
  write(' /ta');
  expect(rows()).toContain('Table');
  expect(app.state.mode).toBe('edit');
});

test('the menu closes when the cursor or the mode moves on', async () => {
  const { app, source, write, rows, key } = await edit('Text ');
  write('/');
  source.setSelectionRange(1, 1);
  source.dispatchEvent(new KeyboardEvent('keyup', { key: 'Home', bubbles: true }));
  expect(rows()).toEqual([]);
  source.setSelectionRange(6, 6);
  source.dispatchEvent(new Event('input', { bubbles: true }));
  expect(rows()).not.toEqual([]);
  app.key('e', { ctrlKey: true });
  await until(() => !rows().length);
  key('Enter');
  expect(app.state.source).toBe('Text /');
});

test('"[[" lists pages; the folder tells pages with the same name apart', async () => {
  const { app, write, rows } = await edit('', {
    'C:\\notes\\Plan.md': '',
    'C:\\notes\\trip\\Budget.md': '',
    'C:\\notes\\work\\Budget.md': '',
    'C:\\notes\\<b>.md': '',
  });
  await until(() => app.state.files.length === 5);
  write('See [[');
  expect(rows()).toEqual(expect.arrayContaining(['Plan', 'Budget', 'Budget', '<b>']));
  expect(rows()).not.toContain('a');
  write('bud');
  expect(rows()).toEqual(['Budget', 'Budget']);
  expect([...document.querySelectorAll('#insert-menu em')].map((e) => e.textContent)).toEqual(['trip', 'work']);
  app.$('#insert-1').click();
  expect(app.state.source).toBe('See [[work/Budget]]');
});

test('"Link to a page" goes on with the pages and closes the brackets once', async () => {
  const { app, source, write, rows, key } = await edit('', { 'C:\\notes\\Plan.md': '' });
  await until(() => app.state.files.length === 2);
  write('/page');
  key('Enter');
  expect(source.value).toBe('[[]]');
  expect(rows()).toEqual(['Plan']);
  key('Tab');
  expect(app.state.source).toBe('[[Plan]]');
  expect(source.selectionStart).toBe(8);
});
