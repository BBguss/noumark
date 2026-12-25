import { expect, test } from 'vitest';
import { findTocs, refreshTocs, tocBlock } from '../../src/core/toc.js';
import { render } from '../../src/md.js';

const h = (level, text, id = text.toLowerCase()) => ({ level, text, id });

test('nests by level, without the title and deep levels', () => {
  expect(tocBlock([h(1, 'Title'), h(2, 'A'), h(4, 'Deep'), h(3, 'B'), h(2, 'C [x]', 'c-x')])).toBe(
    '<!-- toc -->\n\n- [A](#a)\n  - [B](#b)\n- [C \\[x\\]](#c-x)\n\n<!-- /toc -->',
  );
  // Levels that skip one don't leave a hole.
  expect(tocBlock([h(3, 'A'), h(2, 'B')])).toContain('\n- [A](#a)\n- [B](#b)\n');
  expect(tocBlock([h(1, 'A'), h(1, 'B')])).toContain('- [A](#a)\n- [B](#b)');
  expect(tocBlock([])).toBe('<!-- toc -->\n\n<!-- /toc -->');
});

test('a refresh changes only the block, and nothing when it is up to date', () => {
  const source = '# T\n\n<!-- TOC -->\nold\n<!-- /TOC -->\n\n## One\n\n## Two & *more*\n';
  const next = refreshTocs(source, render(source).toc);
  expect(next).toContain('- [One](#one)\n- [Two & more](#');
  expect(next.startsWith('# T\n\n<!-- toc -->')).toBe(true);
  expect(next.endsWith('\n\n## One\n\n## Two & *more*\n')).toBe(true);
  expect(refreshTocs(next, render(next).toc)).toBe(next);
  // Every entry leads to a heading.
  document.body.innerHTML = render(next).html;
  for (const a of document.querySelectorAll('li a')) expect(document.getElementById(`user-content-${decodeURI(a.getAttribute('href').slice(1))}`)).not.toBeNull();
});

test('an example in code never ends a block that is still open', () => {
  for (const code of ['```html\n<!-- toc -->\n<!-- /toc -->\n```', '```\n<!-- /toc -->\n```', '    <!-- toc -->\n    <!-- /toc -->', 'text\n\n\t<!-- /toc -->']) {
    const source = `<!-- toc -->\n\nmy text\n\n${code}\n\nmore\n`;
    expect(findTocs(source), code).toEqual([]);
    expect(findTocs(source + '<!-- toc -->\n<!-- /toc -->\n'), code).toHaveLength(1);
  }
});

test('comments in code and blocks without an end are left alone', () => {
  const source = '```html\n<!-- toc -->\n<!-- /toc -->\n```\n\n<!-- toc -->\ntext';
  expect(findTocs(source)).toEqual([]);
  expect(refreshTocs(source, [])).toBe(source);
});
