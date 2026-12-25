// A picture or diagram in large: zoom, move, copy and export.

import './viewer.css';
import { errorText, images } from './core/api.js';
import { diagramCode, drawDiagram, pictureToPng, standaloneSvg, svgSize, svgToPng } from './core/diagrams.js';
import { askTarget, saveText } from './core/saveas.js';
import { fitView, mediaList, panView, settle, viewTransform, zoomView } from './core/viewer.js';
import { borrowFocus, docEl, escapeHtml, toast } from './dom.js';
import { icon } from './icons.js';
import { openMenu } from './menu.js';
import { basename, decodeUri, dirname } from './paths.js';
import { state } from './state.js';
import { t } from './strings.js';

const LOCAL = /^(?:https?:\/\/docimg\.localhost|docimg:\/\/localhost)\/([^?#]*)/;

/** What is shown: { el, kind, name, stem, size, view, fitted, mode, leave }. */
let shown = null;

const box = document.createElement('div');
box.id = 'viewer';
box.hidden = true;
box.setAttribute('role', 'dialog');
box.setAttribute('aria-modal', 'true');
document.body.append(box);
const $ = (s) => box.querySelector(s);

// ───────── opening ─────────

const addressOf = (img) => img.currentSrc || img.src;
/** The file a picture comes from, or null for one from the web. */
function fileOf(img) {
  const path = addressOf(img).match(LOCAL)?.[1];
  return path ? decodeUri(path) : null;
}

function describe(el) {
  const list = mediaList(docEl);
  const item = list.find((m) => m.el === el);
  if (item?.kind === 'image') {
    const file = fileOf(el);
    const { width, height } = el.getBoundingClientRect();
    const size = el.naturalWidth ? { width: el.naturalWidth, height: el.naturalHeight } : { width: width || 800, height: height || 600 };
    return { kind: 'image', size, name: item.title || (file ? basename(file) : t('viewer.image')), stem: file ? basename(file).replace(/\.[^.]+$/, '') : t('viewer.image') };
  }
  const svg = el.querySelector('svg');
  if (!svg) return null;
  const all = list.filter((m) => m.kind === 'diagram');
  const n = all.findIndex((m) => m.el === el) + 1;
  const name = all.length > 1 ? t('viewer.diagramNumber', { n }) : t('viewer.diagram');
  const doc = state.path ? basename(state.path).replace(/\.[^.]+$/, '') : t('doc.untitled');
  return { kind: 'diagram', size: svgSize(svg), name, stem: `${doc} ${name}` };
}

/** A copy without the size the document gave it. */
function copyOf(el, { kind, name, size }) {
  if (kind === 'image') {
    const img = new Image();
    img.src = addressOf(el);
    img.alt = name;
    img.draggable = false;
    Object.assign(img, size);
    return img;
  }
  const svg = el.querySelector('svg').cloneNode(true);
  svg.removeAttribute('style');
  for (const k of ['width', 'height']) svg.setAttribute(k, size[k]);
  return svg;
}

export function open(el) {
  const about = describe(el);
  if (!about) return;
  close();
  const { kind, name, size } = about;
  // The page can't read the bytes of a picture from the web.
  const remote = kind === 'image' && !fileOf(el) && !addressOf(el).startsWith('data:');
  box.setAttribute('aria-label', name);
  box.innerHTML =
    `<header class="viewer-head"><div class="viewer-name"><b>${escapeHtml(name)}</b><span>${Math.round(size.width)} × ${Math.round(size.height)}</span></div>` +
    `<button class="btn sm" data-do="copy">${icon('copy', 14)}${t(remote ? 'viewer.copyAddress' : 'code.copy')}</button>` +
    (remote ? '' : `<button class="btn sm" data-do="export" aria-haspopup="menu" aria-expanded="false">${icon('saveAs', 14)}${t('viewer.export')}${icon('down', 11)}</button>`) +
    `<button class="icon-btn" data-do="close" title="${t('find.close')}" aria-label="${t('find.close')}">${icon('x')}</button></header>` +
    `<div class="viewer-stage ${kind}" tabindex="0" role="group" aria-label="${escapeHtml(name)}" aria-description="${t('viewer.keys')}"><div class="viewer-item"></div></div>` +
    `<div class="viewer-bar"><button class="icon-btn sm" data-do="out" title="${t('cmd.zoomOut')}" aria-label="${t('cmd.zoomOut')}">${icon('zoomOut', 16)}</button>` +
    `<button class="text-btn" data-do="fit" title="${t('viewer.fit')}"></button>` +
    `<button class="icon-btn sm" data-do="in" title="${t('cmd.zoomIn')}" aria-label="${t('cmd.zoomIn')}">${icon('zoomIn', 16)}</button></div>`;
  $('.viewer-item').append(copyOf(el, about));
  box.hidden = false;
  shown = { el, ...about, remote, mode: state.mode, leave: borrowFocus($('.viewer-stage')) };
  fit();
}

export function close() {
  if (!shown) return;
  const { leave } = shown;
  shown = null;
  box.hidden = true;
  box.replaceChildren();
  leave();
}

/** The document was rendered again: what is shown may be gone. */
export function refresh() {
  if (shown && (!docEl.contains(shown.el) || shown.mode !== state.mode)) close();
}

// ───────── zoom and moving ─────────

const frame = () => $('.viewer-stage').getBoundingClientRect();

function draw(view, fitted = false) {
  Object.assign(shown, { view, fitted });
  $('.viewer-item').style.transform = viewTransform(view);
  $('[data-do="fit"]').textContent = `${Math.round(view.scale * 100)}%`;
}

const fit = () => draw(fitView(shown.size, frame(), { padding: 48, enlarge: false }), true);

function zoom(factor, at) {
  const room = frame();
  draw(zoomView(shown.view, factor, at ?? { x: room.width / 2, y: room.height / 2 }, shown.size, room));
}

const pan = (dx, dy) => draw(panView(shown.view, dx, dy, shown.size, frame()), shown.fitted);

addEventListener('resize', () => {
  if (!shown) return;
  if (shown.fitted) fit();
  else draw(settle(shown.view, shown.size, frame()));
});

box.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    e.stopPropagation(); // with Ctrl it would change the size of the document
    if (!e.target.closest('.viewer-stage') || !e.deltaY) return;
    const { left, top } = frame();
    zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, { x: e.clientX - left, y: e.clientY - top });
  },
  { passive: false },
);

box.addEventListener('pointerdown', (e) => {
  const stage = e.target.closest('.viewer-stage');
  if (!stage || e.button !== 0) return;
  stage.setPointerCapture(e.pointerId);
  stage.classList.add('moving');
  let { clientX: x, clientY: y } = e;
  const move = (ev) => {
    if (shown) pan(ev.clientX - x, ev.clientY - y);
    ({ clientX: x, clientY: y } = ev);
  };
  const up = () => {
    stage.classList.remove('moving');
    stage.removeEventListener('pointermove', move);
  };
  stage.addEventListener('pointermove', move);
  stage.addEventListener('lostpointercapture', up, { once: true });
});

const KEYS = {
  Escape: close,
  '+': () => zoom(1.25),
  '=': () => zoom(1.25),
  '-': () => zoom(0.8),
  0: fit,
  ArrowLeft: () => pan(60, 0),
  ArrowRight: () => pan(-60, 0),
  ArrowUp: () => pan(0, 60),
  ArrowDown: () => pan(0, -60),
};

// With Ctrl only what concerns the window or the tab goes on to the app.
const PASS = new Set(['w', 'tab', 'pageup', 'pagedown', 's', 't']);

box.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey) {
    if (!PASS.has(e.key.toLowerCase())) {
      e.stopPropagation();
      if (e.key.toLowerCase() === 'c') act.copy();
      e.preventDefault();
    }
    return;
  }
  if (e.altKey) return;
  if (e.key === 'Tab') {
    const all = [...box.querySelectorAll('button, .viewer-stage')];
    all.at((all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)) % all.length).focus();
  } else if (KEYS[e.key]) KEYS[e.key]();
  else return;
  e.preventDefault();
  e.stopPropagation();
});

// ───────── copy and export ─────────

/** The diagram as an SVG that other programs can show, in colours for paper. */
async function diagramSvg({ el }) {
  const code = el.dataset.src && state.rendered === state.source ? diagramCode(state.source, el) : null;
  const markup = code ? await drawDiagram(code) : el.querySelector('svg').outerHTML;
  return standaloneSvg(markup, { background: '#ffffff' });
}

const pictureUri = ({ el }) => (addressOf(el).startsWith('data:') ? addressOf(el) : images.dataUri(fileOf(el)));

async function toPng(what) {
  if (what.kind === 'diagram') return svgToPng(await diagramSvg(what));
  return pictureToPng(await pictureUri(what), what.size);
}

const isSvg = ({ kind, el }) => kind === 'diagram' || /\.svg$/i.test(fileOf(el) ?? '');

async function toSvg(what) {
  if (what.kind === 'diagram') return diagramSvg(what);
  const [, base64] = (await pictureUri(what)).split(',');
  return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
}

async function savePng(what) {
  const path = await askTarget({ dir: state.path ? dirname(state.path) : undefined, name: what.stem, ext: 'png', filter: 'PNG' });
  if (path) await images.savePng(path, await toPng(what));
  return path;
}
const saveSvg = async (what) => saveText(await toSvg(what), { dir: state.path ? dirname(state.path) : undefined, name: what.stem, ext: 'svg', filter: 'SVG' });

async function exportAs(save) {
  try {
    const path = await save(shown);
    if (path) toast(t('viewer.saved', { name: basename(path) }));
  } catch (e) {
    toast(t('viewer.failed', { error: errorText(e) }));
  }
}

const act = {
  close,
  fit,
  in: () => zoom(1.25),
  out: () => zoom(0.8),
  async copy() {
    const what = shown;
    try {
      if (what.remote) await navigator.clipboard.writeText(addressOf(what.el));
      // The picture is still being made: the clipboard only opens for a click.
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(what).then((bytes) => new Blob([bytes], { type: 'image/png' })) })]);
      toast(t(what.remote ? 'viewer.addressCopied' : 'code.copied'));
    } catch (e) {
      toast(t('viewer.failed', { error: errorText(e) }));
    }
  },
  export: (opener) =>
    openMenu(
      [
        { icon: 'image', label: t('viewer.png'), run: () => exportAs(savePng) },
        ...(isSvg(shown) ? [{ icon: 'code', label: t('viewer.svg'), run: () => exportAs(saveSvg) }] : []),
      ],
      { opener, right: true },
    ),
};

box.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b && shown) act[b.dataset.do](b);
});
