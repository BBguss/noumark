// Opening, saving and reloading the document.

import { invoke } from '@tauri-apps/api/core';
import { win, $, app, scroller, sourceEl, toast } from './dom.js';
import { commitBlockEdit } from './editing.js';
import { addRecent } from './files.js';
import { updateNav, scrollToId } from './navigation.js';
import { basename } from './paths.js';
import { renderDoc } from './render.js';
import { state } from './state.js';
import { loadTree } from './tree.js';

export async function openFile(path, opts = {}) {
  let text;
  try {
    text = await invoke('read_file', { path });
  } catch (e) {
    toast(`Cannot open file: ${e}`);
    return;
  }
  if (state.blockEdit) commitBlockEdit();
  await flushSave();

  if (state.path && opts.push !== false && state.path !== path) {
    state.back.push({ path: state.path, scroll: scroller.scrollTop });
    state.fwd = [];
  }
  state.path = path;
  state.eol = text.includes('\r\n') ? '\r\n' : '\n';
  state.source = text.replace(/\r\n/g, '\n');
  state.lastWritten = state.source;
  state.blocks = new Set();
  state.undo = [];
  state.redo = [];
  app.classList.remove('welcome');

  if (state.mode === 'edit') sourceEl.value = state.source;
  renderDoc();
  requestAnimationFrame(() => {
    if (opts.hash) scrollToId(opts.hash, false);
    else scroller.scrollTop = opts.scroll ?? 0;
  });

  const name = basename(path);
  $('#doc-title').textContent = name;
  $('#st-path').textContent = path;
  win.setTitle(`${name} — Noumark`).catch(() => {});
  setSaveState('');
  updateNav();
  addRecent(path);
  invoke('watch_file', { path }).catch(() => {});
  loadTree(path);
}

export function setSaveState(s) {
  const el = $('#save-state');
  el.dataset.state = s;
  el.textContent = { editing: 'Editing…', saved: 'Saved', error: 'Save failed' }[s] || '';
  if (s === 'saved') setTimeout(() => el.dataset.state === 'saved' && setSaveState(''), 1600);
}

export function scheduleSave(immediate = false) {
  clearTimeout(state.saveTimer);
  setSaveState('editing');
  state.saveTimer = setTimeout(save, immediate ? 0 : 600);
}

export async function save() {
  state.saveTimer = null;
  if (!state.path || state.source === state.lastWritten) {
    setSaveState(state.path ? 'saved' : '');
    return;
  }
  const content = state.source;
  try {
    await invoke('write_file', { path: state.path, content: content.replace(/\n/g, state.eol) });
    state.lastWritten = content;
    setSaveState('saved');
  } catch (e) {
    setSaveState('error');
    toast(`Save failed: ${e}`);
  }
}

export async function flushSave() {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    await save();
  }
}

export async function reloadFromDisk() {
  if (!state.path) return;
  if (state.saveTimer || state.blockEdit) {
    state.pendingReload = true;
    return;
  }
  let text;
  try {
    text = await invoke('read_file', { path: state.path });
  } catch {
    return;
  }
  const norm = text.replace(/\r\n/g, '\n');
  state.pendingReload = false;
  if (norm === state.source) return;
  state.source = norm;
  state.lastWritten = norm;
  state.undo = [];
  state.redo = [];
  if (state.mode === 'edit') {
    const { selectionStart, selectionEnd, scrollTop } = sourceEl;
    sourceEl.value = norm;
    sourceEl.setSelectionRange(selectionStart, selectionEnd);
    sourceEl.scrollTop = scrollTop;
  }
  renderDoc({ flash: true });
  toast('Updated — file changed on disk');
}
