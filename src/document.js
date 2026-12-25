// Opening, saving and reloading the document.
//
// Nobody's work may get lost: every save names the version on disk it is based
// on (the stamp), and the core doesn't write when the file has changed since.
// Then both sets of changes are merged, or the user decides.

import { invoke } from '@tauri-apps/api/core';
import { errorText, history } from './core/api.js';
import { touchRecent } from './core/recents.js';
import { ask } from './dialog.js';
import { win, $, app, focusDocument, scroller, sourceEl, toast, setText } from './dom.js';
import { beginSession, commitBlockEdit } from './editing.js';
import { joinEol, merge3, splitEol } from './lines.js';
import { updateNav, scrollToId } from './navigation.js';
import { basename } from './paths.js';
import { renderDoc } from './render.js';
import { state } from './state.js';
import { t } from './strings.js';
import { loadTree, refreshTree } from './tree.js';

export const isDirty = () => !!state.path && state.source !== state.lastWritten;

let openSeq = 0;

/** Returns 'opened', 'failed', 'unsaved' (stayed at the current file) or 'superseded'. */
export async function openFile(path, opts = {}) {
  const seq = ++openSeq;
  let doc;
  do {
    // Save first: this may be a link to the document that is open already.
    if (!(await settle())) return 'unsaved';
    try {
      doc = await invoke('read_document', { path });
    } catch (e) {
      toast(t('open.failed', { error: errorText(e) }));
      return 'failed';
    }
    if (seq !== openSeq) return 'superseded';
  } while (state.blockEdit || isDirty());

  if (state.path && opts.push !== false && state.path !== path) {
    state.back.push({ path: state.path, scroll: scroller.scrollTop });
    state.fwd = [];
  }
  clearTimeout(state.saveTimer);
  state.path = path;
  state.undo = [];
  state.redo = [];
  state.paused = false;
  state.saveError = null;
  takeOver(doc);
  app.classList.remove('welcome');

  if (state.mode === 'edit') {
    sourceEl.value = state.source;
    beginSession();
  }
  renderDoc();
  if (document.activeElement === document.body) focusDocument();
  requestAnimationFrame(() => {
    scroller.scrollTop = opts.scroll ?? 0;
    if (opts.hash) scrollToId(opts.hash, false);
  });

  const name = basename(path);
  $('#doc-title').textContent = name;
  $('#st-path').textContent = path;
  win.setTitle(`${name} — Noumark`).catch(() => {});
  setSaveState(doc.readOnly ? 'readonly' : '');
  updateNav();
  touchRecent(path);
  invoke('watch_file', { path }).catch(() => {});
  loadTree(path);
  return 'opened';
}

/** Makes `doc` the known version on disk, and `source` the text to go on with. */
function takeOver(doc, source) {
  const { text, eols } = splitEol(doc.text);
  state.source = source ?? text;
  state.lastWritten = text;
  state.eols = eols;
  state.encoding = doc.encoding;
  state.stamp = doc.stamp;
  state.docRoot = doc.root;
  state.readOnly = doc.readOnly;
  state.pendingReload = false;
  sourceEl.readOnly = !!doc.readOnly;
}

/** The same for a document that is on screen, whose undo steps should survive. */
function update(doc, source) {
  const before = state.lastWritten;
  const { text } = splitEol(doc.text);
  // An undo step is a whole text. Without the other program's changes in it,
  // undoing would silently take those back too.
  const rebase = (steps) => {
    const kept = [];
    for (const step of steps.slice(-20).reverse()) {
      const merged = merge3(before, step, text);
      if (merged === null) break;
      kept.unshift(merged);
    }
    return kept;
  };
  if (text !== before) {
    state.undo = rebase(state.undo);
    state.redo = rebase(state.redo);
    if (state.mode === 'edit') state.sessionStart = merge3(before, state.sessionStart, text) ?? text;
  }
  takeOver(doc, source);
  if (state.mode === 'edit') setText(sourceEl, state.source);
  renderDoc({ flash: true });
}

// ───────── saving ─────────

export function setSaveState(s) {
  const el = $('#save-state');
  el.dataset.state = s;
  el.textContent = s ? t(`save.${s}`) : '';
  if (s === 'saved') setTimeout(() => el.dataset.state === 'saved' && setSaveState(''), 1600);
}

export function scheduleSave(immediate = false) {
  if (state.paused) return; // until the user decides, see pause()
  clearTimeout(state.saveTimer);
  setSaveState('editing');
  state.saveTimer = setTimeout(save, immediate ? 0 : 600);
}

let saving = null;

/** Saves once. Resolves to whether the text is on disk. */
export async function save() {
  clearTimeout(state.saveTimer);
  while (saving) await saving;
  if (!isDirty()) {
    if (!state.readOnly) setSaveState(state.path ? 'saved' : '');
    return true;
  }
  saving = write().finally(() => (saving = null));
  return saving;
}

/** Saves until nothing is left to save, asking again about anything undecided. */
export async function flushSave() {
  state.paused = false;
  do {
    if (!(await save())) return false;
  } while (isDirty());
  return true;
}

/** Finishes open edits. Resolves to whether the document can be left without losing any. */
export async function settle() {
  if (state.blockEdit) commitBlockEdit();
  if (!isDirty() && !saving) return true;
  if (await flushSave()) return true;
  if (!state.saveError) return false; // the user wants to decide later
  const choice = await ask({
    title: t('leave.title'),
    text: t('save.failed', { error: state.saveError }),
    buttons: [['retry', t('leave.retry')], ['discard', t('ask.discard')]],
  });
  if (choice === 'retry') return settle();
  return choice === 'discard' && discard();
}

function discard() {
  clearTimeout(state.saveTimer);
  state.saveError = null;
  state.source = state.lastWritten;
  state.paused = false;
  if (state.mode === 'edit') setText(sourceEl, state.source);
  renderDoc();
  setSaveState('');
  return true;
}

/** Stops autosave until the next Ctrl+S; the text stays in memory. */
function pause() {
  state.paused = true;
  setSaveState('paused');
  return false;
}

async function write() {
  const { path, source, encoding, stamp } = state;
  const { raw, eols } = joinEol(source, state.lastWritten, state.eols);
  let result;
  try {
    result = await invoke('save_document', { path, text: raw, encoding, base: stamp });
  } catch (e) {
    return failed(e);
  }
  state.saveError = null;
  if (result.status === 'saved') history.save(path, source, state.lastWritten).catch(console.error);
  if (result.status === 'conflict') return resolveConflict(result.disk);
  if (result.status === 'missing') return resolveMissing();
  if (result.status === 'unencodable') return resolveCharacter(result.character);
  state.lastWritten = source;
  state.eols = eols;
  state.stamp = result.stamp;
  setSaveState(isDirty() ? 'editing' : 'saved');
  return true;
}

function failed(error) {
  if (!state.saveError) toast(t('save.failed', { error: errorText(error) }));
  state.saveError = errorText(error);
  setSaveState('error');
  // Often a virus scanner or a sync tool that holds the file for a moment.
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(save, 5000);
  return false;
}

async function resolveConflict(disk) {
  const theirs = splitEol(disk.text).text;
  const merged = disk.readOnly ? null : merge3(state.lastWritten, state.source, theirs);
  if (merged !== null) {
    update(disk, merged);
    toast(t('disk.merged'));
    return isDirty() ? write() : (setSaveState('saved'), true);
  }

  const choice = await ask({
    title: t('conflict.title', { name: basename(state.path) }),
    text: t('conflict.text'),
    buttons: [['mine', t('conflict.mine')], ['disk', t('conflict.disk')], ['copy', t('conflict.copy')]],
  });
  if (choice === 'mine') {
    takeOver({ ...disk, readOnly: null }, state.source);
    return write();
  }
  if (choice === 'copy') {
    try {
      const { raw } = joinEol(state.source, state.lastWritten, state.eols);
      const copy = await invoke('save_copy', { path: state.path, text: raw, encoding: state.encoding, label: t('conflict.copyLabel') });
      toast(t('conflict.copied', { name: basename(copy) }));
      refreshTree({ force: true });
    } catch (e) {
      return failed(e);
    }
  }
  if (choice === null) return pause();
  const mine = state.source;
  update(disk);
  state.undo.push(mine); // Ctrl+Z brings it back
  setSaveState(disk.readOnly ? 'readonly' : '');
  return true;
}

async function resolveMissing() {
  const choice = await ask({
    title: t('missing.title', { name: basename(state.path) }),
    text: t('missing.text'),
    buttons: [['again', t('missing.again')], ['discard', t('ask.discard')]],
  });
  if (choice === 'discard') return discard();
  if (choice === null) return pause();
  state.stamp = null;
  return write();
}

async function resolveCharacter(character) {
  const choice = await ask({
    title: t('encoding.title', { character }),
    text: t('encoding.text', { encoding: state.encoding }),
    buttons: [['convert', t('encoding.convert')], ['discard', t('ask.discard')]],
  });
  if (choice === 'discard') return discard();
  if (choice === null) return pause();
  state.encoding = 'utf-8';
  return write();
}

// ───────── changes on disk ─────────

/** Shows the version on disk. Unsaved text is never dropped; its save merges both. */
export async function reloadFromDisk({ force = false } = {}) {
  const { path } = state;
  if (!path) return;
  if (state.blockEdit) {
    state.pendingReload = true;
    return;
  }
  if (isDirty()) return force ? flushSave() : undefined;
  let doc;
  let stamp;
  do {
    while (saving) await saving;
    stamp = state.stamp;
    try {
      doc = await invoke('read_document', { path });
    } catch {
      return;
    }
    // Read again if the app itself saved in the meantime.
  } while (saving || state.stamp !== stamp);
  if (state.path !== path || isDirty()) return;
  if (state.blockEdit) {
    state.pendingReload = true;
    return;
  }
  state.pendingReload = false;
  if (doc.stamp === state.stamp && doc.readOnly === state.readOnly) return;
  if (splitEol(doc.text).text === state.source) takeOver(doc);
  else {
    update(doc);
    toast(t('disk.updated'));
  }
  setSaveState(doc.readOnly ? 'readonly' : '');
}
