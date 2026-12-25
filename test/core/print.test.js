import { expect, test, vi } from 'vitest';
import { preparePrint, printDocument } from '../../src/core/print.js';
import { render } from '../../src/md.js';

window.__TAURI_INTERNALS__ = { convertFileSrc: (path) => `docimg://localhost/${encodeURIComponent(path)}` };

const source = '```mermaid\npie\n```\n\n<details><summary>More</summary>Hidden</details>\n\n<https://example.com/> and [text](https://example.com)\n\n![](a.png#gh-dark-mode-only) ![](b.png#gh-light-mode-only) <picture><source media="(prefers-color-scheme: dark)" srcset="d.png"><img></picture>';

function page(theme) {
  document.documentElement.dataset.theme = theme;
  document.title = 'Noumark';
  document.body.innerHTML = `<article id="doc">${render(source, { dark: theme === 'dark' }).html}</article>`;
  const doc = document.querySelector('#doc');
  doc.querySelector('.mermaid').innerHTML = '<svg id="dark"></svg>';
  return doc;
}
const draw = vi.fn(async () => '<svg id="light"></svg>');

test('a dark page prints in light colours and comes back as it was', async () => {
  const doc = page('dark');
  const before = doc.cloneNode(true);
  const restore = await preparePrint({ doc, source, title: 'Plan', draw });
  expect(draw).toHaveBeenCalledWith('pie');
  expect(doc.querySelector('#light')).not.toBeNull();
  expect([document.title, document.documentElement.dataset.theme]).toEqual(['Plan', 'light']);
  expect(doc.querySelector('details').open).toBe(true);
  expect([...doc.querySelectorAll('img')].map((i) => i.hidden)).toEqual([true, false, false]);
  expect(doc.querySelector('source').media).toBe('not all');
  expect([...doc.querySelectorAll('a')].map((a) => a.classList.contains('bare'))).toEqual([true, false]);
  restore();
  for (const el of doc.querySelectorAll('[class=""]')) el.removeAttribute('class');
  expect(doc.isEqualNode(before)).toBe(true);
  expect([document.title, document.documentElement.dataset.theme]).toEqual(['Noumark', 'dark']);
});

test('the page is restored when the dialog closes, or fails to open', async () => {
  const doc = page('light');
  window.print = vi.fn();
  await printDocument({ doc, source, title: 'Plan' });
  expect(document.title).toBe('Plan');
  dispatchEvent(new Event('afterprint'));
  expect(document.title).toBe('Noumark');
  window.print = () => {
    throw new Error('blocked');
  };
  await expect(printDocument({ doc, source, title: 'Plan' })).rejects.toThrow('blocked');
  expect(document.title).toBe('Noumark');
});
