import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\sub\\b.md';
const files = {
  [A]: '# Alpha\n\nThe **quick** fox.\n\n- quick notes\n',
  [B]: 'nothing here\n\n> Quick & <b>dirty</b>\n',
};

const all = (sel) => [...document.querySelectorAll(sel)];
const group = (name) => all('#side-search .t-dir').find((e) => e.querySelector('span').textContent === name);
const hits = () => all('#side-search .s-hit');
const note = () => document.querySelector('#side-search .side-note').textContent;

async function search(app, text) {
  app.key('F', { ctrlKey: true, shiftKey: true });
  const input = await until(() => app.$('#search-input'));
  app.type(input, text);
  app.key('Enter', {}, input);
  await until(() => /^(Results|No matches)/.test(note()));
  return input;
}

test('Ctrl+Shift+F searches the folder and shows the results by file', async () => {
  const app = await bootApp({ files, open: A });
  const input = await search(app, 'quick');
  expect(document.activeElement).toBe(input);
  expect(app.$('#side-files').hidden).toBe(true);
  expect(note()).toBe('Results: 3 · Files: 2');
  expect(group('a').querySelector('em').textContent).toBe('2');
  expect(group('b').querySelector('small').textContent).toBe('sub');
  // Text from files is never read as HTML, and the match is marked.
  expect(hits().map((h) => h.textContent)).toEqual(['The **quick** fox.', 'quick notes', 'Quick & <b>dirty</b>']);
  expect(hits()[2].innerHTML).toContain('<mark>Quick</mark> &amp; &lt;b&gt;dirty');

  group('a').click();
  expect(hits()).toHaveLength(1);
  expect(group('a').getAttribute('aria-expanded')).toBe('false');
});

test('a result opens its file at the line', async () => {
  const app = await bootApp({ files, open: A });
  await search(app, 'quick');
  hits()[2].click();
  await until(() => app.state.path === B);
  await until(() => app.$('#doc .flash, #doc blockquote p'));

  // In the editor the match is selected.
  app.key('e', { ctrlKey: true });
  hits()[2].click();
  const { selectionStart, selectionEnd, value } = app.$('#source');
  expect(value.slice(selectionStart, selectionEnd)).toBe('Quick');
  expect(document.activeElement).toBe(app.$('#source'));
});

test('a result opens in a new tab with Ctrl', async () => {
  const app = await bootApp({ files, open: A });
  await search(app, 'dirty');
  hits()[0].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  await until(() => app.state.path === B);
  expect(all('.tab')).toHaveLength(2);
});

test('the case button is remembered', async () => {
  const app = await bootApp({ files, open: A });
  await search(app, 'Quick');
  expect(hits()).toHaveLength(3);
  app.$('#side-search .case-btn').click();
  await until(() => hits().length === 1);
  expect(app.$('#side-search .case-btn').getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem('noumark.searchCase'))).toBe(true);
});

test('only the latest search counts, and an error is shown', async () => {
  const waiting = [];
  const app = await bootApp({
    files,
    open: A,
    commands: {
      search_folder: ({ query, onFile }, _, send) =>
        query.text === '(' ? Promise.reject('badRegex') : new Promise((done) => waiting.push(() => {
          send(onFile, 0, { path: A, rel: 'a.md', matches: [{ line: 0, column: 0, length: 1, preview: query.text, previewStart: 0, previewLength: 1 }], more: true });
          done({ stopped: 'matchLimit' });
        })),
    },
  });
  app.key('F', { ctrlKey: true, shiftKey: true });
  const input = await until(() => app.$('#search-input'));
  for (const text of ['one', 'two']) {
    app.type(input, text);
    app.key('Enter', {}, input);
    await until(() => waiting.length === (text === 'one' ? 1 : 2));
  }
  waiting[1]();
  await until(() => hits().length);
  waiting[0]();
  await tick(120);
  expect(hits().map((h) => h.textContent)).toEqual(['two']);
  expect(group('a').querySelector('em').textContent).toBe('1+');
  expect(note()).toContain('There is more');

  app.type(input, '(');
  app.key('Enter', {}, input);
  await until(() => note().includes('not valid'));
});

test('it says why the search did not see everything', async () => {
  let answer;
  const app = await bootApp({ files, open: A, commands: { search_folder: () => answer } });
  const says = async (stopped, text) => {
    answer = { matches: 0, stopped };
    await search(app, stopped ?? 'all');
    await until(() => note() === text, text);
  };
  // Typing more only helps when there are too many results.
  await says('depthLimit', 'No matches · Some folders lie too deep and were not searched.');
  await says('timeLimit', 'No matches · This folder is very large; not all files were searched.');
  await says(null, 'No matches');
  await says('fileLimit', 'No matches · This folder is very large; not all files were searched.');
});

test('without a file there is nothing to search', async () => {
  const app = await bootApp({ files });
  app.key('F', { ctrlKey: true, shiftKey: true });
  await until(() => app.$('#search-input'));
  expect(note()).toContain('Open a file');
  app.$('#side-seg [data-side="files"]').click();
  expect(app.$('#side-search').hidden).toBe(true);
  expect(app.$('#side-files').hidden).toBe(false);
});
