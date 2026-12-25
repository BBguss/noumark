// Shared handles to the app window and the fixed elements of the page shell.

import { getCurrentWindow } from '@tauri-apps/api/window';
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
  ta.value = text;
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

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export const isDark = () => document.documentElement.dataset.theme === 'dark';
