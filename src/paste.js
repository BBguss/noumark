// Pasting into the source editor: addresses become links, tables and formatted
// text become Markdown, and pictures are stored next to the document.

import { errorText } from './core/api.js';
import { applyToTextarea } from './core/findreplace.js';
import { clipboardImages, imagePaths, insertImages } from './core/images.js';
import { inFence, readClipboard, smartPaste } from './core/smart-paste.js';
import { sourceEl, toast } from './dom.js';
import { pickImage } from './editing.js';
import { floatAt } from './float.js';
import { icon } from './icons.js';
import { state } from './state.js';
import { t } from './strings.js';
import { activeTab } from './tabs.js';

function put(from, to, text) {
  const { value } = sourceEl;
  const end = from + text.length;
  applyToTextarea(sourceEl, value.slice(0, from) + text + value.slice(to), [end, end]);
  return end;
}

// ───────── text ─────────

let plainUntil = 0; // Ctrl+Shift+V pastes the text as it is

sourceEl.addEventListener('paste', (e) => {
  if (sourceEl.readOnly || performance.now() < plainUntil) return;
  const pictures = clipboardImages(e.clipboardData);
  if (pictures.length) {
    e.preventDefault();
    return void insertPictures(pictures);
  }
  const { selectionStart: from, selectionEnd: to, value } = sourceEl;
  const plain = readClipboard(e.clipboardData);
  const smart = smartPaste({ ...plain, selected: value.slice(from, to), inCode: inFence(value, from) });
  if (!smart) return;
  e.preventDefault();
  let { text } = smart;
  if (smart.kind === 'table') {
    // A table needs lines of its own.
    if (value.slice(value.lastIndexOf('\n', from - 1) + 1, from).trim()) text = `\n\n${text}`;
    if (value.slice(to).split('\n', 1)[0].trim()) text += '\n\n';
  }
  const end = put(from, to, text);
  showHint(smart.kind, end, () => put(from, end, plain.text.replace(/\r\n?/g, '\n')));
});

// ───────── "Pasted as a link" ─────────

const KINDS = { link: ['link', 'paste.link', 'paste.address'], table: ['table', 'paste.table', 'paste.plain'], markdown: ['type', 'paste.markdown', 'paste.plain'] };
let hint = null;

function showHint(kind, pos, plain) {
  const [sign, title, undo] = KINDS[kind];
  const el = document.createElement('div');
  el.id = 'pastehint';
  el.setAttribute('role', 'status');
  el.innerHTML =
    `${icon(sign, 15)}<span>${t(title)}</span><button class="text-btn">${t(undo)}</button>` +
    `<button class="icon-btn sm" title="${t('paste.close')}">${icon('x', 13)}</button>`;
  el.addEventListener('mousedown', (e) => e.preventDefault()); // the text keeps the focus
  const [as, close] = el.querySelectorAll('button');
  as.addEventListener('click', () => {
    closeHint();
    plain();
  });
  close.addEventListener('click', closeHint);
  hint = floatAt(el, pos, { centre: true });
}

export function closeHint() {
  hint?.();
  hint = null;
}

sourceEl.addEventListener('input', closeHint);
sourceEl.parentElement.addEventListener(
  'keydown',
  (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') plainUntil = performance.now() + 500;
    if (e.key !== 'Escape' || !hint) return;
    e.preventDefault();
    e.stopPropagation();
    closeHint();
  },
  true,
);

// ───────── pictures ─────────

/** Stores pictures next to the document and links them where the cursor is. */
export async function insertPictures(items) {
  if (!state.path) return toast(t('paste.saveFirst'));
  const tab = activeTab();
  const { markdown, failed } = await insertImages(state.path, items);
  if (markdown) {
    if (activeTab() === tab && state.mode === 'edit') put(sourceEl.selectionStart, sourceEl.selectionEnd, markdown);
    else toast(t('paste.elsewhere'));
  }
  if (failed.length) toast(t('paste.failed', { name: failed[0].name, error: errorText(failed[0].error) }));
}

export async function choosePicture() {
  const path = await pickImage();
  if (path) await insertPictures([path]);
  sourceEl.focus();
}

/**
 * Pictures dropped on the window. Resolves to false when there are none.
 * @param {{x: number, y: number}} at  in physical pixels
 */
export async function dropPictures(paths, at) {
  const pictures = imagePaths(paths);
  if (!pictures.length) return false;
  if (state.mode !== 'edit') return toast(t('open.dropPicture')), true;
  if (sourceEl.readOnly) return toast(t(`readonly.${state.readOnly}`)), true;
  const spot = document.caretPositionFromPoint?.(at.x / devicePixelRatio, at.y / devicePixelRatio);
  if (spot?.offsetNode === sourceEl) sourceEl.setSelectionRange(spot.offset, spot.offset);
  await insertPictures(pictures);
  return true;
}
