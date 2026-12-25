import { expect, test, vi } from 'vitest';
import { preparePrint, printDocument } from '../../src/core/print.js';
import { render } from '../../src/md.js';

const source = '```mermaid\npie\n```\n\n<details><summary>More</summary>Hidden</details>\n\n<https://example.com/> and [text](https://example.com)';

function page(theme) {
  document.documentElement.dataset.theme = theme;
  document.title = 'Noumark';
  document.body.innerHTML = `<article id="doc">${render(source).html}</article>`;
  const doc = document.querySelector('#doc');
  doc.querySelector('.mermaid').innerHTML = '<svg id="dark"></svg>';
  return doc;
}
const draw = vi.fn(async () => '<svg id="light"></svg>');

test('a dark page prints in light colours and comes back as it was', async () => {
  const doc = page('dark');
  const before = doc.innerHTML;
  const restore = await preparePrint({ doc, source, title: 'Plan', draw });
  expect(draw).toHaveBeenCalledWith('pie');
  expect(doc.querySelector('#light')).not.toBeNull();
  expect([document.title, document.documentElement.dataset.theme]).toEqual(['Plan', 'light']);
  expect(doc.querySelector('details').open).toBe(true);
  expect([...doc.querySelectorAll('a')].map((a) => a.classList.contains('bare'))).toEqual([true, false]);
  restore();
  expect(doc.innerHTML.replaceAll(' class=""', '')).toBe(before);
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
