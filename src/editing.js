// Editing from reading mode: block editor, tasks, undo and the format toolbar.

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { applyToTextarea } from './core/findreplace.js';
import { addStep, takeStep } from './core/textsteps.js';
import { isDirty, scheduleSave, reloadFromDisk } from './document.js';
import { docEl, setText, sourceEl, toast } from './dom.js';
import { createFormatBar } from './format.js';
import { moveOffsets } from './lines.js';
import { dirname } from './paths.js';
import { prefs } from './prefs.js';
import { renderDoc } from './render.js';
import { current, isOpen, setSource, state, sourceLines } from './state.js';
import { t } from './strings.js';

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 2 + 'px';
}

/** Edits to a read-only file could not be saved, so they don't start. */
export function refused() {
  if (state.readOnly) toast(t(`readonly.${state.readOnly}`));
  return !!state.readOnly;
}

export function startBlockEdit(el) {
  if (refused()) return;
  if (state.blockEdit) commitBlockEdit();
  // A block of raw HTML can consist of several elements.
  const parts = [...docEl.querySelectorAll(`[data-src="${el.dataset.src}"]`)];
  const [a, b] = el.dataset.src.split(':').map(Number);
  const original = sourceLines().slice(a, b).join('\n');
  const wrap = document.createElement('div');
  wrap.className = 'block-editor';
  const ta = document.createElement('textarea');
  ta.spellcheck = prefs.spellcheck;
  ta.value = original;
  const hint = document.createElement('div');
  hint.className = 'block-hint';
  hint.innerHTML = `<span>${t('editor.block')}</span><span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> ${t('editor.save')} · <kbd>Esc</kbd> ${t('editor.cancel')}</span>`;
  wrap.append(ta, hint);
  parts[0].before(wrap);
  parts.forEach((part) => part.remove());
  state.blockEdit = { a, b, original, ta, wrap, parts };

  autosize(ta);
  ta.addEventListener('input', () => autosize(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelBlockEdit();
    } else if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      commitBlockEdit();
    } else if (e.key === 'Tab' && !e.ctrlKey) {
      e.preventDefault();
      insertAtCursor(ta, '  ');
    }
  });
  ta.addEventListener('blur', () => {
    setTimeout(() => {
      if (state.blockEdit?.ta === ta && document.activeElement !== ta) commitBlockEdit();
    }, 120);
  });
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function finishBlockEdit() {
  state.blockEdit = null;
  if (state.pendingReload) reloadFromDisk();
  if (isDirty()) scheduleSave(true); // a save may have waited for this
}

export function commitBlockEdit() {
  const be = state.blockEdit;
  if (!be) return;
  if (be.ta.value === be.original) {
    be.wrap.replaceWith(...be.parts);
    finishBlockEdit();
    return;
  }
  const lines = sourceLines();
  const text = be.ta.value.split('\n');
  // Never over other lines, should they not be the ones that were opened.
  if (lines.slice(be.a, be.b).join('\n') === be.original) lines.splice(be.a, be.b - be.a, ...text);
  else lines.splice(be.a, 0, ...text, '');
  state.blockEdit = null;
  commitSource(lines.join('\n'), { flash: true });
  finishBlockEdit();
}

export function cancelBlockEdit() {
  const be = state.blockEdit;
  if (!be) return;
  be.wrap.replaceWith(...be.parts);
  finishBlockEdit();
}

export function toggleTask(line) {
  if (refused()) return;
  // The preview may lag behind the editor, and then the line number is wrong.
  if (state.rendered !== state.source) return renderDoc();
  const lines = sourceLines();
  const m = lines[line]?.match(/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/);
  if (!m) return;
  lines[line] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + lines[line].slice(m[0].length);
  const focused = document.activeElement.matches('input.task');
  commitSource(lines.join('\n'));
  if (focused) docEl.querySelector(`input.task[data-line="${line}"]`)?.focus({ preventScroll: true });
}

/** Makes `previous` the text that the next undo goes back to. */
function remember(previous) {
  state.undo.push(previous);
  if (state.undo.length > 200) state.undo.shift();
  state.redo = [];
}

// Everything done in the source editor, including clicks in its preview, is one
// undo step in reading mode.
export function beginSession() {
  state.sessionStart = state.source;
}
export function endSession() {
  if (state.source !== state.sessionStart) remember(state.sessionStart);
}

/** Changes the text in the source editor so that Ctrl+Z takes it back. */
export function changeSource(next, selection) {
  const before = sourceEl.value;
  if (!applyToTextarea(sourceEl, next, selection)) state.steps = addStep(state.steps, before, next);
}

/** The same from elsewhere: cursor, scroll position and focus stay. */
function changeSourceInPlace(next) {
  const { value, selectionStart, selectionEnd, scrollTop } = sourceEl;
  const focused = document.activeElement;
  changeSource(next, moveOffsets(value, next, [selectionStart, selectionEnd]));
  sourceEl.scrollTop = scrollTop;
  if (focused !== sourceEl) focused.focus({ preventScroll: true });
}

/** Undo (-1) or redo (1) in the source editor, if the last change replaced the whole text. */
export function stepSource(by) {
  const { value } = sourceEl;
  const next = takeStep(state.steps, value, by);
  if (!next) return false;
  if (state.steps.typed) {
    // Typed and deleted again. Once that is undone too, nothing changes here.
    document.execCommand?.(by < 0 ? 'undo' : 'redo');
    if (sourceEl.value !== value) return true;
  }
  setText(sourceEl, next.texts[next.at]);
  sourceEl.dispatchEvent(new Event('input', { bubbles: true }));
  state.steps = next;
  return true;
}

// Every edit made in the rendered document goes through here so it can be undone.
export function commitSource(next, { flash = false } = {}) {
  if (next === state.source) return;
  if (state.mode === 'edit') changeSourceInPlace(next);
  else remember(state.source);
  setSource(next);
  scheduleSave(true);
  renderDoc({ flash });
}

/** Writes the headings as they are now into the table of contents in the text. */
export async function updateToc() {
  if (!isOpen() || refused()) return;
  const doc = current();
  const { findTocs, refreshTocs } = await import('./core/toc.js');
  if (doc !== current() || refused()) return;
  if (state.rendered !== state.source) renderDoc(); // finds the headings
  const { source } = state;
  if (!findTocs(source).length) return toast(t('toc.none'));
  const next = refreshTocs(source, state.toc);
  if (next === source) return toast(t('toc.same'));
  commitSource(next);
  toast(t('toc.updated'));
}

function stepHistory(from, to, nothing) {
  if (refused()) return;
  const prev = from.pop();
  if (prev === undefined) return toast(t(nothing));
  to.push(state.source);
  setSource(prev);
  scheduleSave(true);
  renderDoc({ flash: true });
}

export const undo = () => stepHistory(state.undo, state.redo, 'undo.nothing');
export const redo = () => stepHistory(state.redo, state.undo, 'redo.nothing');

/** Asks for an image file. Resolves to its path, or null. */
export const pickImage = () =>
  openDialog({
    multiple: false,
    directory: false,
    defaultPath: state.path ? dirname(state.path) : undefined,
    filters: [{ name: t('open.images'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'avif'] }],
  }).catch(() => null);

export const fmtbar = createFormatBar({
  docEl,
  enabled: () => state.mode === 'read' && isOpen() && !state.blockEdit && !state.readOnly,
  getSource: () => state.source,
  commit: (next) => commitSource(next),
  docDir: () => state.path && dirname(state.path),
  pickImage,
  editBlock: (el) => startBlockEdit(el),
  toast,
});

export function insertAtCursor(ta, text) {
  const { selectionStart: s, selectionEnd: e } = ta;
  ta.setRangeText(text, s, e, 'end');
  ta.dispatchEvent(new Event('input'));
}

export function wrapSelection(ta, mark) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e);
  ta.setRangeText(mark + sel + mark, s, e, 'select');
  if (!sel) ta.setSelectionRange(s + mark.length, s + mark.length);
  ta.dispatchEvent(new Event('input'));
}
