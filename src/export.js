// The export dialog, and what the menus and the palette call for printing.

import './export.css';
import { errorText } from './core/api.js';
import { contentsNav } from './core/contents.js';
import { documentCss, exportHtml } from './core/export-html.js';
import { PAPERS, printDocument, writePdf } from './core/print.js';
import { askTarget, put, suggestName } from './core/saveas.js';
import { docEl, escapeHtml, toast } from './dom.js';
import { commitBlockEdit } from './editing.js';
import { closeHistory } from './history.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { basename, dirname } from './paths.js';
import { prefs, store } from './prefs.js';
import { diagramsReady, renderDoc } from './render.js';
import { documentChanges, isOpen, state } from './state.js';
import { t } from './strings.js';
import { tabName } from './tabs.js';

const MARGINS = { narrow: 12, normal: 18, wide: 28 }; // millimetres
const PX = 96 / 25.4; // per millimetre
const SCREEN = [250, 300]; // the part of a web page that the preview shows
const DEFAULTS = { paper: 'a4', direction: 'portrait', margins: 'normal', numbers: true, contents: false, properties: false, embed: true };

const documentTitle = () => (state.path ? basename(state.path).replace(/\.[^.]+$/, '') : suggestName(state.source, tabName(state)));

/** A check for later: pictures and dialogs take time, and another file can be opened, and closed again. */
function still(before = documentChanges()) {
  return () => {
    if (documentChanges() !== before) throw new Error(t('export.changed'));
  };
}

/** Brings the page up to date, also while it is only the preview beside the editor. */
function prepare() {
  if (!isOpen()) return false;
  closeHistory();
  if (state.blockEdit) commitBlockEdit();
  if (state.rendered !== state.source) renderDoc();
  return true;
}

export async function print() {
  if (shown?.busy || !prepare()) return;
  const same = still();
  try {
    await diagramsReady();
    same();
    await printDocument({ doc: docEl, source: state.source, title: documentTitle(), still: same });
  } catch (e) {
    toast(t('print.failed', { error: errorText(e) }));
  }
}

let shown = null; // { card, close, of, busy, options }

export function openExport(format) {
  // The page is in its print form now, and only that export can bring it back.
  if (shown?.busy || !prepare()) return;
  shown?.close();
  // Only what is known: the choices are kept between versions of the app.
  const options = { ...DEFAULTS, ...store.get('export', {}), format };
  if (!PAPERS[options.paper]) options.paper = DEFAULTS.paper;
  if (!MARGINS[options.margins]) options.margins = DEFAULTS.margins;
  const mine = { busy: false, options, of: state.source };
  Object.assign(mine, openModal('export', { label: t('export.title'), canClose: () => !mine.busy, onClose: () => (shown = null) }));
  shown = mine;
  mine.card.addEventListener('click', onClick);
  mine.card.addEventListener('change', (e) => set(e.target.dataset.check, e.target.checked));
  paint();
}

function set(key, value) {
  shown.options[key] = value;
  const { format, ...rest } = shown.options;
  store.set('export', rest);
  paint();
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b || shown.busy) return;
  if (b.dataset.set) set(b.dataset.set, b.dataset.val);
  else if (b.dataset.do === 'close') shown.close();
  else if (b.dataset.do === 'go') run();
}

// ───────── painting ─────────

function paint() {
  const { card, options, busy } = shown;
  const pdf = options.format === 'pdf';
  const seg = (key, values) =>
    `<div class="seg" role="group" aria-label="${t(`export.${key}`)}">${values.map(([v, text]) => `<button data-set="${key}" data-val="${v}" class="${options[key] === v ? 'on' : ''}" aria-pressed="${options[key] === v}">${text}</button>`).join('')}</div>`;
  const check = (key) => `<label class="toggle"><span>${t(`export.${key}`)}</span><input type="checkbox" data-check="${key}"${options[key] ? ' checked' : ''}><i></i></label>`;
  const part = (key, values) => `<div><h4>${t(`export.${key}`)}</h4>${seg(key, values.map((v) => [v, t(`export.${v}`)]))}</div>`;
  const { set: key, val, check: box, do: action } = document.activeElement?.dataset ?? {};

  card.innerHTML = `
    <header class="set-head"><span>${icon('saveAs', 16)}${t('export.title')}</span><button class="icon-btn sm" data-do="close" title="${t('find.close')}" aria-label="${t('find.close')}">${icon('x', 15)}</button></header>
    <div class="exp">
      <div class="set-body">
        <h4>${t('export.format')}</h4>${seg('format', [['pdf', 'PDF'], ['html', 'HTML']])}
        ${pdf ? `<h4>${t('export.paper')}</h4>${seg('paper', [['a4', 'A4'], ['a5', 'A5'], ['letter', 'Letter'], ['legal', 'Legal']])}<div class="pair">${part('direction', ['portrait', 'landscape'])}${part('margins', ['narrow', 'normal', 'wide'])}</div>` : ''}
        <div class="checks">${check(pdf ? 'numbers' : 'embed')}${contentsNav(state.toc, '') ? check('contents') : ''}${docEl.querySelector('.frontmatter') ? check('properties') : ''}</div>
        ${pdf ? '' : `<p class="set-hint">${t(options.embed ? 'export.embedHint' : 'export.linkHint')}</p>`}
      </div>
      <figure class="exp-view"><div class="sheet" inert aria-hidden="true"></div><figcaption>${t(pdf ? 'export.firstPage' : 'export.webPage')}</figcaption></figure>
    </div>
    <footer class="set-foot"><button class="btn sm" data-do="close"${busy ? ' disabled' : ''}>${t('ask.cancel')}</button><button class="btn sm primary" data-do="go"${busy ? ' disabled' : ''}>${escapeHtml(t(busy ? 'export.busy' : pdf ? 'file.exportPdf' : 'file.exportHtml'))}</button></footer>`;
  card.setAttribute('aria-busy', busy);
  const same = key ? `[data-set="${key}"][data-val="${val}"]` : box ? `[data-check="${box}"]` : action && !busy ? `[data-do="${action}"]` : null;
  if (same) card.querySelector(same)?.focus();
  else card.focus();
  paintSheet(card.querySelector('.sheet'), options);
}

/** The first blocks of the document, as they come out on paper. */
function paintSheet(sheet, { format, paper, direction, margins, numbers, contents, properties }) {
  const pdf = format === 'pdf';
  let [w, h] = pdf ? PAPERS[paper] : SCREEN;
  if (pdf && direction === 'landscape') [w, h] = [h, w];
  const margin = pdf ? MARGINS[margins] : 14;
  const scale = Math.min(230 / w, 300 / h) / PX;
  sheet.classList.toggle('paper', pdf);
  sheet.dataset.font = prefs.font;
  sheet.style.cssText = `width:${w * PX * scale}px; height:${h * PX * scale}px`;

  const page = document.createElement('article');
  page.className = 'markdown';
  let size = 0;
  for (const el of docEl.children) {
    if (!properties && el.classList.contains('frontmatter')) continue;
    if (size > 6000 || page.childElementCount > 40) break;
    size += el.textContent.length;
    const copy = el.cloneNode(true);
    for (const x of copy.querySelectorAll('button')) x.remove();
    // Ids inside a drawing are used by the drawing itself.
    for (const x of [copy, ...copy.querySelectorAll('[id]')]) if (!x.closest('svg')) x.removeAttribute('id');
    copy.classList.remove('wide', 'flash', 'lit', 'picked');
    page.append(copy);
  }
  const list = contents && contentsNav(state.toc, t('export.contentsTitle'));
  if (list) page.prepend(list);
  page.style.cssText = `width:${(w - 2 * margin) * PX}px; transform:scale(${scale})`;
  const clip = document.createElement('div');
  clip.className = 'sheet-clip';
  clip.style.inset = `${margin * PX * scale}px`;
  clip.append(page);
  sheet.replaceChildren(clip);
  if (pdf && numbers) {
    const no = document.createElement('span');
    no.className = 'sheet-no';
    no.textContent = '1';
    sheet.append(no);
  }
}

// ───────── exporting ─────────

function setBusy(busy) {
  if (!shown) return;
  shown.busy = busy;
  paint();
}

async function run() {
  const mine = shown;
  const { format, paper, direction, margins, numbers, embed, ...options } = mine.options;
  const title = documentTitle();
  const dir = state.path ? dirname(state.path) : (state.root ?? undefined);
  const same = still();
  setBusy(true);
  try {
    const target = await askTarget({ dir, name: title, ext: format, filter: format.toUpperCase() });
    if (!target) return setBusy(false);
    same();
    prepare();
    await diagramsReady();
    same();
    const parts = { doc: docEl, title, properties: options.properties, contents: options.contents ? contentsNav(state.toc, t('export.contentsTitle')) : null };
    let missing = [];
    if (format === 'pdf') await writePdf(target, { ...parts, source: state.source, paper, landscape: direction === 'landscape', margin: MARGINS[margins], numbers, still: same });
    else {
      const page = await exportHtml({ ...parts, css: documentCss(), linkFrom: embed ? undefined : dirname(target) });
      await put(target, page.html);
      missing = page.missing;
    }
    mine.busy = false;
    mine.close();
    const name = basename(target);
    toast(missing.length ? t('export.missing', { name, n: missing.length }) : t('export.done', { name }));
  } catch (e) {
    setBusy(false);
    toast(t('export.failed', { error: errorText(e) }));
  }
}
