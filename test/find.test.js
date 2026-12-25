import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const boot = (text, o = {}) => bootApp({ open: FILE, files: { [FILE]: text }, ...o });
const search = (app, text) => app.type(app.$('#find-input'), text);
const selected = (app) => {
  const s = app.$('#source');
  return [s.selectionStart, s.selectionEnd];
};

test('while reading, only the page is searched, with or without case', async () => {
  const app = await boot('Tea and **tea**, [x](https://tea.example)\n');
  app.key('f', { ctrlKey: true });
  search(app, 'tea');
  expect(app.$('#find-count').textContent).toBe('1 / 2');
  app.$('#find-case').click();
  expect(app.$('#find-case').getAttribute('aria-pressed')).toBe('true');
  expect(app.$('#find-count').textContent).toBe('1 / 1');
  expect(app.$('#replace-row').hidden).toBe(true);
});

test('while editing, the Markdown is searched from the cursor on', async () => {
  const app = await boot('tea [x](https://tea.example)\n\ntea\n');
  app.key('e', { ctrlKey: true });
  app.$('#source').setSelectionRange(5, 5);
  app.key('f', { ctrlKey: true });
  search(app, 'tea');
  expect(app.$('#find-count').textContent).toBe('2 / 3');
  expect(selected(app)).toEqual([16, 19]);
  app.key('Enter', {}, app.$('#find-input'));
  expect(selected(app)).toEqual([30, 33]);
  app.key('Enter', {}, app.$('#find-input'));
  expect(app.$('#find-count').textContent).toBe('1 / 3');
  // The marks lie on a copy of the text, which goes away with the search.
  expect(app.$('.source-copy.marks').textContent).toBe(app.state.source);
  app.key('Escape', {}, app.$('#find-input'));
  expect(app.$('.source-copy')).toBe(null);
  expect(document.activeElement).toBe(app.$('#source'));
  expect(selected(app)).toEqual([0, 3]);
});

test('Ctrl+H opens the editor to replace, one by one', async () => {
  const app = await boot('one two one two one\n');
  app.key('h', { ctrlKey: true });
  expect(app.state.mode).toBe('edit');
  expect(app.$('#replace-row').hidden).toBe(false);
  expect(document.activeElement.id).toBe('find-input');
  expect(app.$('#replace-one').disabled).toBe(true);
  app.$('#source').setSelectionRange(0, 0);
  search(app, 'one');
  const by = app.$('#replace-input');
  by.focus();
  by.value = 'three';
  app.key('Enter', {}, by);
  expect(app.state.source).toBe('three two one two one\n');
  expect(app.$('#find-count').textContent).toBe('1 / 2');
  expect(selected(app)).toEqual([10, 13]);
  expect(document.activeElement).toBe(by);
  app.$('#replace-one').click();
  expect(app.state.source).toBe('three two three two one\n');
});

test('"Replace all" keeps a version and reaches the file', async () => {
  const saved = [];
  const app = await boot('a.b a.b axb\n', { commands: { history_save: (v) => void saved.push(v) } });
  app.key('h', { ctrlKey: true });
  search(app, 'a.b');
  app.$('#replace-input').value = '$&';
  app.$('#replace-all').click();
  expect(app.state.source).toBe('$& $& axb\n');
  expect(app.$('#toast').textContent).toBe('Matches replaced: 2');
  expect(app.$('#find-count').textContent).toBe('No results');
  expect(app.$('#replace-all').disabled).toBe(true);
  expect(saved[0]).toMatchObject({ path: FILE, content: 'a.b a.b axb\n', manual: true });
  await until(() => app.onDisk(FILE) === '$& $& axb\n');
});

test('nothing is replaced in a read-only file', async () => {
  const app = await boot({ text: 'one\n', readOnly: 'attribute' });
  app.key('h', { ctrlKey: true });
  search(app, 'one');
  expect(app.$('#find-count').textContent).toBe('1 / 1');
  expect(app.$('#replace-one').disabled).toBe(true);
  app.key('Enter', {}, app.$('#replace-input'));
  app.key('Enter', { ctrlKey: true }, app.$('#replace-input'));
  expect(app.state.source).toBe('one\n');
});

test('matches follow what is typed, and the replace row leaves with the editor', async () => {
  const app = await boot('one\n');
  app.key('h', { ctrlKey: true });
  search(app, 'one');
  app.type(app.$('#source'), 'one one\n');
  expect(app.$('#find-count').textContent).toBe('1 / 2');
  app.key('e', { ctrlKey: true });
  expect(app.$('#replace-row').hidden).toBe(true);
  expect(app.$('#find-count').textContent).toBe('1 / 2');
  app.$('#find-toggle').click();
  expect(app.state.mode).toBe('edit');
  expect(document.activeElement.id).toBe('replace-input');
  await tick();
});
