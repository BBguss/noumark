// Printing. "Save as PDF" is a printer in the same dialog, so this is the PDF
// export too. print.css hides everything but the document.

import './print.css';
import { diagramCode, drawDiagram } from './diagrams.js';

const within = (ms, work) => Promise.race([work, new Promise((done) => setTimeout(done, ms))]);

/** Makes sure every picture is there, also those that were never scrolled to. */
async function loadImages(doc) {
  const waiting = [...doc.querySelectorAll('img[src]')].map((img) => {
    img.loading = 'eager';
    return img.complete ? null : img.decode?.().catch(() => {});
  });
  await within(5000, Promise.all(waiting));
}

/**
 * Prepares the page for printing and returns a function that puts it back.
 * @param {object} o
 * @param {HTMLElement} o.doc  the rendered document
 * @param {string} o.source    its Markdown
 * @param {string} o.title     becomes the suggested name of the PDF
 * @param {Function} [o.draw]  draws a diagram, for tests
 */
export async function preparePrint({ doc, source, title, draw = drawDiagram }) {
  const undo = [];
  const change = (target, key, value) => {
    const old = target[key];
    target[key] = value;
    undo.push(() => (target[key] = old));
  };
  const root = document.documentElement;
  const dark = root.dataset.theme === 'dark';
  if (dark) {
    // Pictures made for one colour scheme: md.js chose the dark ones.
    for (const img of doc.querySelectorAll('img[data-scheme]')) change(img, 'hidden', !img.hidden);
    for (const s of doc.querySelectorAll('source')) if (/^(not )?all$/.test(s.media)) change(s, 'media', s.media === 'all' ? 'not all' : 'all');
  }
  await loadImages(doc);
  if (dark) {
    // Diagrams carry their own colours, so dark ones are drawn again.
    for (const el of doc.querySelectorAll('.mermaid')) {
      const code = el.querySelector('svg') && diagramCode(source, el);
      if (!code) continue;
      const light = await draw(code).catch(() => null);
      if (!light) continue;
      const shown = [...el.childNodes];
      el.innerHTML = light;
      undo.push(() => el.replaceChildren(...shown));
    }
    change(root.dataset, 'theme', 'light');
  }
  change(document, 'title', title);
  for (const el of doc.querySelectorAll('details:not([open])')) change(el, 'open', true);
  for (const a of doc.querySelectorAll('a[href^="http"]')) {
    if (!a.textContent.includes(a.getAttribute('href').replace(/^https?:\/\/|\/$/g, ''))) continue;
    a.classList.add('bare');
    undo.push(() => a.classList.remove('bare'));
  }
  return () => undo.splice(0).reverse().forEach((step) => step());
}

/** Shows the print dialog for the open document. */
export async function printDocument(options) {
  const restore = await preparePrint(options);
  addEventListener('afterprint', restore, { once: true });
  try {
    window.print();
  } catch (e) {
    restore();
    throw e;
  }
}
