// Printing, and the export as PDF. print.css hides everything but the document.

import { invoke } from '@tauri-apps/api/core';
import './print.css';
import { decodeUri } from '../paths.js';
import { diagramCode, drawDiagram } from './diagrams.js';
import { askTarget } from './saveas.js';

/** Width and height in millimetres. */
export const PAPERS = { a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] };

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
 * @param {HTMLElement} [o.contents]   a list of contents to put first
 * @param {boolean} [o.properties]     false leaves out the block of properties
 * @param {Function} [o.draw]  draws a diagram, for tests
 * @param {Function} [o.still] throws if the page shows another document by now
 */
export async function preparePrint({ doc, source, title, contents, properties = true, draw = drawDiagram }) {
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
  const block = doc.querySelector('.frontmatter');
  if (block && !properties) change(block.style, 'display', 'none');
  if (contents) {
    if (block) block.after(contents);
    else doc.prepend(contents);
    undo.push(() => contents.remove());
  }
  // The ids of the document have a prefix, and here no code follows its links.
  for (const a of doc.querySelectorAll('a[href^="#"]')) {
    const href = a.getAttribute('href');
    const id = `user-content-${decodeUri(href.slice(1))}`;
    if (!document.getElementById(id)) continue;
    a.setAttribute('href', `#${encodeURIComponent(id)}`);
    undo.push(() => a.setAttribute('href', href));
  }
  for (const el of doc.querySelectorAll('details:not([open])')) change(el, 'open', true);
  for (const a of doc.querySelectorAll('a[href^="http"]')) {
    if (!a.textContent.includes(a.getAttribute('href').replace(/^https?:\/\/|\/$/g, ''))) continue;
    a.classList.add('bare');
    undo.push(() => a.classList.remove('bare'));
  }
  return () => undo.splice(0).reverse().forEach((step) => step());
}

/** Shows the print dialog for the open document. */
export async function printDocument({ still, ...options }) {
  const restore = await preparePrint(options);
  addEventListener('afterprint', restore, { once: true });
  try {
    still?.();
    window.print();
  } catch (e) {
    restore();
    throw e;
  }
}

/**
 * Asks where, then writes the document as a PDF. Resolves to the path, or null
 * if the user cancelled. Until then the page shows its light colours; whatever
 * covers it does not get into the PDF.
 * @param {object} o  as for writePdf, and:
 * @param {string} [o.dir]  where the save dialog starts
 */
export async function exportPdf({ dir, ...options }) {
  const path = await askTarget({ dir, name: options.title, ext: 'pdf', filter: 'PDF' });
  if (path) await writePdf(path, options);
  return path;
}

// The print engine numbers the pages itself. WebView2 before version 131 does
// not know this rule and leaves the numbers out.
const NUMBERS = " @bottom-center { content: counter(page); font: 9pt 'Segoe UI', sans-serif; color: #555; }";

/**
 * Writes the document to a place the user chose.
 * @param {string} path
 * @param {object} o  as for preparePrint, and:
 * @param {keyof PAPERS} [o.paper]
 * @param {boolean} [o.landscape]
 * @param {number} [o.margin]     in millimetres
 * @param {boolean} [o.numbers]   page numbers
 */
export async function writePdf(path, { paper = 'a4', landscape = false, margin = 18, numbers = false, still, ...options }) {
  const [width, height] = PAPERS[paper];
  const restore = await preparePrint(options);
  // The page rule of print.css would win over the margin given to WebView2.
  const style = document.createElement('style');
  const room = (landscape ? width : height) - 2 * margin;
  style.textContent = `@page { margin: ${margin}mm;${numbers ? NUMBERS : ''} } :root { --page-room: ${room}mm; }`;
  document.head.append(style);
  try {
    still?.();
    await invoke('export_pdf', { path, paper: { width, height, margin, landscape } });
  } finally {
    style.remove();
    restore();
  }
  // It has a name of its own so far, and gets the chosen one only if no other
  // document came on screen while it was written.
  try {
    still?.();
  } catch (e) {
    await invoke('finish_pdf', { keep: false });
    throw e;
  }
  await invoke('finish_pdf', { keep: true });
}
