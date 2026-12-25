// Opening, saving and reloading the document.
//
// Nobody's work may get lost: every save names the version on disk it is based
// on (the stamp), and the core doesn't write when the file has changed since.
// Then both sets of changes are merged, or the user decides.

import { invoke } from '@tauri-apps/api/core';
import { errorText, history } from './core/api.js';
import { samePath } from './core/documents.js';
import { touchRecent } from './core/recents.js';
import { addStep, noSteps } from './core/textsteps.js';
import { ask } from './dialog.js';
import { win, $, app, focusDocument, scroller, sourceEl, toast, setText } from './dom.js';
import { beginSession, commitBlockEdit } from './editing.js';
import { saveAs } from './files.js';
import { closeHistory, keepVersion } from './history.js';
import { showMode } from './layout.js';
import { joinEol, merge3, splitEol } from './lines.js';
import { updateNav, scrollToId } from './navigation.js';
import { basename } from './paths.js';
import { showPlace } from './place.js';
import { paintRecent } from './recent.js';
import { renderDoc } from './render.js';
import { refreshSide } from './sidebar.js';
import { isOpen, newDocument, state } from './state.js';
import { t } from './strings.js';
import { activeTab, addTab, isTurn, nextTurn, showTab, tabName, tabOf, track } from './tabs.js';
import { loadTree, refreshTree, renderTree } from './tree.js';
import { showWelcome } from './welcome.js';

export const isDirty = () => isOpen() && state.source !== state.lastWritten;

export const readFile = (path) => invoke('read_document', { path });

/**
 * Opens a file in the tab on screen, or in a new tab next to it when asked to
 * (`newTab`) or when the tab holds text that has no file yet. A file that is
 * open already is only shown.
 *
 * Returns 'opened', 'failed', 'unsaved' (stayed at the current file),
 * 'superseded', or 'elsewhere' (shown in the tab it was open in).
 */
export async function openFile(path, opts = {}) {
  const open = tabOf(path);
  if (open && open !== activeTab()) {
    const result = await showTab(open.id, opts);
    return result === 'opened' ? 'elsewhere' : result;
  }
  const beside = isOpen() && !open && (opts.newTab || (!state.path && isDirty()));
  const turn = nextTurn();
  let doc;
  do {
    // Save first: this may be a link to the document that is open already.
    if (beside) await setAside();
    else if (!(await settle())) return 'unsaved';
    try {
      doc = await readFile(path);
    } catch (e) {
      toast(t('open.failed', { error: errorText(e) }));
      return 'failed';
    }
    if (!isTurn(turn)) return 'superseded';
  } while (state.blockEdit || (beside ? needsSaving() : isDirty()));

  if (beside) addTab();
  else if (state.path && opts.push !== false && !samePath(state.path, path)) {
    state.back.push({ path: state.path, scroll: scroller.scrollTop });
    state.fwd = [];
  }
  clearTimeout(state.saveTimer);
  const { back, fwd } = state;
  const mode = state.path ? state.mode : 'read';
  Object.assign(state, newDocument(), { path, back, fwd, mode }, fromDisk(doc));
  present(opts);
  return 'opened';
}

/** Puts the document in `state` on screen, or the start screen if there is none. */
export function present({ scroll = 0, hash, place } = {}) {
  const { path } = state;
  closeHistory();
  showMode();
  sourceEl.readOnly = !!state.readOnly;
  if (state.mode === 'edit') {
    // Setting the same text again would empty the editor's own undo list.
    if (sourceEl.value !== state.source) sourceEl.value = state.source;
    if (state.sessionStart === null) beginSession();
    if (state.caret) {
      sourceEl.setSelectionRange(state.caret[0], state.caret[1]);
      sourceEl.scrollTop = state.caret[2];
    }
  }
  app.classList.toggle('welcome', !isOpen());
  if (isOpen()) renderDoc();
  else showWelcome();
  if (document.activeElement === document.body) focusDocument();
  requestAnimationFrame(() => {
    if (state.path !== path) return;
    scroller.scrollTop = scroll;
    if (hash) scrollToId(hash, false);
    if (place) showPlace(place, false);
  });

  showName();
  showSaveState();
  updateNav();
  refreshSide();
  if (isDirty() && !state.paused) scheduleSave();
  if (!path) return renderTree();
  touchRecent(path);
  paintRecent();
  loadTree(path);
}

/** Shows where the open file is, and watches that place. */
export function showName() {
  const { path } = state;
  const name = isOpen() ? tabName(state) : '';
  $('#st-path').textContent = path ?? '';
  win.setTitle(name ? `${name} — Noumark` : 'Noumark').catch(() => {});
  if (path) invoke('watch_file', { path }).catch(() => {});
}

/** The document fields that describe the version on disk. */
export function fromDisk(doc) {
  const { text, eols } = splitEol(doc.text);
  return {
    source: text,
    lastWritten: text,
    eols,
    encoding: doc.encoding,
    stamp: doc.stamp,
    docRoot: doc.root,
    readOnly: doc.readOnly,
    pendingReload: false,
  };
}

/** Makes `doc` the known version on disk, and `source` the text to go on with. */
function takeOver(doc, source) {
  Object.assign(state, fromDisk(doc), source === undefined ? {} : { source });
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
    state.steps = noSteps();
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
  track();
}

/** The state of a document at rest, for example after switching tabs. */
export function showSaveState() {
  const { path, paused, saveError, readOnly } = state;
  if (!isOpen()) return setSaveState('');
  setSaveState(!path ? 'new' : saveError ? 'error' : paused ? 'paused' : readOnly ? 'readonly' : '');
}

/** Saves a moment after the last change. Text without a file is kept as a draft. */
export function scheduleSave(immediate = false) {
  if (!state.path || state.paused) return showSaveState(); // until the user decides
  clearTimeout(state.saveTimer);
  setSaveState('editing');
  state.saveTimer = setTimeout(save, immediate ? 0 : 600);
}

let saving = null;
let slow = false;
/** Whether a save has not come back for a while, for example from a drive that is gone. */
export const isSaveSlow = () => slow;

/** Nothing else is saved until `work` is done. */
function hold(work) {
  const timer = setTimeout(() => {
    slow = true;
    track();
  }, 1000);
  saving = work.finally(() => {
    clearTimeout(timer);
    slow = false;
    saving = null;
  });
  return saving;
}

/** Saves once. Resolves to whether the text is on disk. */
export async function save() {
  clearTimeout(state.saveTimer);
  while (saving) await saving;
  if (!isDirty()) {
    if (state.path && !state.readOnly) setSaveState('saved');
    return true;
  }
  return hold(write());
}

/** Saves until nothing is left to save, asking again about anything undecided. */
export async function flushSave() {
  state.paused = false;
  do {
    if (!(await save())) return false;
  } while (isDirty());
  return true;
}

/** What Ctrl+S does: also finishes the block being edited, and asks for a file if there is none. */
export function saveNow() {
  if (state.blockEdit) commitBlockEdit();
  if (state.path) return flushSave().then(keepSaved);
  return isOpen() && saveAs();
}

/** After Ctrl+S: a version of its own, not one that is joined with the next automatic saves. */
function keepSaved(saved) {
  if (saved && state.path && !state.readOnly) history.save(state.path, state.source, null, true).catch(console.error);
  return saved;
}

/** Does `work` while nothing is saved, for example because the file moves. */
export async function whileNotSaving(work) {
  while (saving) await saving;
  const done = work();
  hold(done.catch(() => {}));
  return done.finally(() => isDirty() && scheduleSave());
}

/** Whether text of the open document would still reach its file by itself. */
export const needsSaving = () => !!saving || !!state.blockEdit || (!!state.path && isDirty() && !state.paused && !state.saveError);

/**
 * Before another tab is shown. Saves what can be saved. The rest stays in the
 * tab and as a draft, so there is nothing to ask.
 */
export async function setAside() {
  if (state.blockEdit) commitBlockEdit();
  while (saving) await saving;
  if (state.path && isDirty() && !state.paused) await save();
}

/** Finishes open edits. Resolves to whether the document can be left without losing any. */
export async function settle() {
  if (state.blockEdit) commitBlockEdit();
  while (saving) await saving;
  if (!isDirty()) return true;
  if (!state.path) return settleNew();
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

async function settleNew() {
  const choice = await ask({
    title: t('close.title', { name: tabName(state) }),
    text: t('close.text'),
    buttons: [['save', t('close.save')], ['discard', t('close.discard')]],
    later: t('ask.cancel'),
  });
  if (choice === 'save') return (await saveAs()) && settle(); // typing went on meanwhile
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
  if (result.status !== 'saved' && state.blockEdit) {
    // Another version would move the lines of that block, and a question would
    // interrupt the typing. The next save comes when the block is closed.
    setSaveState('editing');
    return false;
  }
  if (result.status === 'saved') history.save(path, source, state.lastWritten).catch(console.error);
  if (result.status === 'conflict') return resolveConflict(result.disk);
  if (result.status === 'missing') return resolveMissing();
  if (result.status === 'unencodable') return resolveCharacter(result.character);
  state.lastWritten = source;
  state.eols = eols;
  state.stamp = result.stamp;
  setSaveState(isDirty() ? 'editing' : 'saved');
  refreshSide(1500);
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

/**
 * Goes on with `path` as the file of this tab, after `written`, the text of the
 * document at that time, was saved there. Call it inside whileNotSaving().
 */
export async function adopt(path, written) {
  const doc = await readFile(path);
  const { text } = splitEol(doc.text);
  if (state.blockEdit) commitBlockEdit();
  clearTimeout(state.saveTimer);
  // What was typed in the meantime is in no file yet. The one just written can
  // have other links, which only matter for lines that were not changed since.
  const source = state.source === written ? text : (merge3(written, state.source, text) ?? state.source);
  Object.assign(state, { path, untitled: null, saveError: null, paused: false });
  takeOver(doc, source);
  if (state.mode === 'edit') {
    setText(sourceEl, source);
    state.caret = [sourceEl.selectionStart, sourceEl.selectionEnd, sourceEl.scrollTop];
  }
  present({ scroll: scroller.scrollTop });
  refreshTree({ force: true });
  return doc;
}

async function resolveConflict(disk) {
  const theirs = splitEol(disk.text).text;
  const merged = disk.readOnly ? null : merge3(state.lastWritten, state.source, theirs);
  if (merged !== null) {
    update(disk, merged);
    toast(t('disk.merged'));
    return isDirty() ? write() : (setSaveState('saved'), true);
  }

  const { askConflict } = await import('./conflict.js');
  // Both texts, so that the question can say what will still be there later.
  const stored = state.source;
  const kept = await keepVersion(state.path, stored, theirs);
  const name = basename(state.path);
  const choice = await askConflict({ name, copy: name.replace(/(\.[^.]*)?$/, (ext) => ` (${t('conflict.copyLabel')})${ext}`), mine: state.source, disk: theirs, kept });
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
  if (choice === 'disk' && mine !== stored) keepVersion(state.path, mine);
  update(disk);
  // Ctrl+Z brings it back.
  state.undo.push(mine);
  if (state.mode === 'edit') state.steps = addStep(noSteps(), mine, state.source);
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
