import { expect, test } from 'vitest';
import { render } from '../../src/md.js';
import { rangeFromSource } from '../../src/srcmap.js';
import { splitWiki } from '../../src/core/wikilinks.js';
import { bootApp, until } from '../helpers/app.js';

function show(source) {
  document.body.innerHTML = `<article id="doc">${render(source).html}</article>`;
  return document.querySelector('#doc');
}
const found = (source) => [...show(source).querySelectorAll('a.wikilink')].map((a) => [decodeURIComponent(a.getAttribute('href')), a.textContent]);

test('pages, headings and other text', () => {
  expect(found('See [[Page]], [[My notes#Part 2]] and [[a/b|the *notes*]].')).toEqual([
    ['Page', 'Page'],
    ['My notes#Part 2', 'My notes#Part 2'],
    ['a/b', 'the *notes*'],
  ]);
  expect(found('| a |\n|---|\n| [[Page\\|text]] |')).toEqual([['Page', 'text']]);
});

test('Markdown that only looks like a wiki link stays what it was', () => {
  expect(found('`[[code]]` ![[embed.png]] [[1, 2], [3, 4]] [[ ]] [[^1]]')).toEqual([]);
  const link = show('As shown in [[1]](https://example.com).').querySelector('a');
  expect([link.className, link.getAttribute('href'), link.textContent]).toEqual(['', 'https://example.com', '[1]']);
  // Links don't nest: the inner one wins, as with any other link.
  expect(show('[see [[Page]] now](https://example.com)').querySelector('a a')).toBeNull();
});

test('text after a wiki link still maps to the source', () => {
  const source = 'Go to [[target page|there]] and there again';
  const at = source.lastIndexOf('there');
  const range = rangeFromSource(show(source), source, at, at + 5);
  expect(range.toString()).toBe('there');
  expect(range.startContainer.parentElement.tagName).toBe('P');
});

test('splitWiki', () => {
  expect(splitWiki('Page # Part')).toEqual({ page: 'Page', heading: 'Part' });
  expect(splitWiki('#Part')).toEqual({ page: '', heading: 'Part' });
});

test('a click opens the page the core finds, at its heading', async () => {
  const app = await bootApp({
    open: 'C:\\n\\a.md',
    files: { 'C:\\n\\a.md': '[[Other#Part two]]', 'C:\\n\\sub\\Other.md': '# Other\n\n## Part two' },
    commands: { resolve_wiki: () => 'C:\\n\\sub\\Other.md' },
  });
  await until(() => app.state.root, 'the folder');
  app.$('#doc a.wikilink').click();
  await until(() => app.state.path === 'C:\\n\\sub\\Other.md');
  expect(app.called('resolve_wiki')[0]).toEqual({ root: 'C:\\n', from: 'C:\\n\\a.md', page: 'Other' });
  await until(() => app.$('#user-content-part-two').classList.contains('flash'));
});

test('a page that may exist is not created', async () => {
  const app = await bootApp({
    open: 'C:\\n\\a.md',
    files: { 'C:\\n\\a.md': '[[Other]]' },
    commands: {
      resolve_wiki: () => {
        throw 'unsure';
      },
    },
  });
  await until(() => app.state.root, 'the folder');
  app.$('#doc a.wikilink').click();
  await until(() => app.$('#toast').textContent.includes('too large to look at every file'));
  expect(app.called('create_file')).toEqual([]);
});
