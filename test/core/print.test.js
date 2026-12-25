import { expect, test, vi } from 'vitest';
import { exportPdf, preparePrint, printDocument } from '../../src/core/print.js';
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

test('a PDF is written in light colours with the chosen paper, and the page comes back', async () => {
  const doc = page('dark');
  let target = 'C:\\out\\Plan';
  let seen;
  let fail = false;
  const calls = [];
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd !== 'export_pdf') return target;
    seen = [document.documentElement.dataset.theme, document.head.lastElementChild.textContent];
    if (fail) throw 'pdf';
  };
  const options = { doc, source, title: 'Plan', draw, dir: 'C:\\out' };
  expect(await exportPdf({ ...options, landscape: true, margin: 10 })).toBe('C:\\out\\Plan.pdf');
  expect(calls[0][1].options.defaultPath).toBe('C:\\out\\Plan.pdf');
  expect(calls[1]).toEqual(['export_pdf', { path: 'C:\\out\\Plan.pdf', paper: { width: 210, height: 297, margin: 10, landscape: true } }]);
  expect(calls.slice(2)).toEqual([['finish_pdf', { keep: true }]]);
  expect(seen).toEqual(['light', '@page { margin: 10mm; } :root { --page-room: 190mm; }']);
  fail = true;
  await expect(exportPdf(options)).rejects.toBe('pdf');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.head.textContent).not.toContain('page-room');
  target = null;
  calls.length = 0;
  expect(await exportPdf(options)).toBeNull();
  expect(calls).toHaveLength(1);
});
