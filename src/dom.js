// Shared handles to the app window and the fixed elements of the page shell.

import { getCurrentWindow } from '@tauri-apps/api/window';
import { replaceText } from './core/textsteps.js';
import { moveOffsets } from './lines.js';

export const win = getCurrentWindow();
export const $ = (s) => document.querySelector(s);
export const app = $('#app');
export const docEl = $('#doc');
export const scroller = $('#scroller');
export const sourceEl = $('#source');

/** Changes the text of a textarea; the cursor stays at the same place in the text. */
export function setText(ta, text) {
  if (ta.value === text) return;
  const { value, selectionStart, selectionEnd, scrollTop } = ta;
  replaceText(ta, text);
  ta.setSelectionRange(...moveOffsets(value, text, [selectionStart, selectionEnd]));
  ta.scrollTop = scrollTop;
}

export const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The element of the document with this id or anchor name. The sanitiser gives
 * them all a prefix, so they can't collide with the ids of the app itself.
 */
export function docTarget(id) {
  const name = id.startsWith('user-content-') ? id : `user-content-${id}`;
  return document.getElementById(name) ?? document.getElementsByName(name)[0];
}

/** Moves the focus into a panel. The result puts it back where it was. */
export function borrowFocus(el) {
  const before = document.activeElement;
  el.focus();
  return () => (before?.isConnected && before !== document.body ? before.focus() : focusDocument());
}

/** So that the arrow and page keys scroll the document. */
export const focusDocument = () => scroller.focus({ preventScroll: true });

export function selectRange(range) {
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/** How to scroll to a place: Windows can be set to show less motion. */
export const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

let toastTimer;
/** A short message. A longer one stays longer. */
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), Math.max(2600, msg.length * 60));
}

export const isDark = () => document.documentElement.dataset.theme === 'dark';
