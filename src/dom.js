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

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export const isDark = () => document.documentElement.dataset.theme === 'dark';
