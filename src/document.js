// Opening, saving and reloading the document.
//
// Nobody's work may get lost: every save names the version on disk it is based
// on (the stamp), and the core doesn't write when the file has changed since.
// Then both sets of changes are merged, or the user decides.
//
// Files and answers can take long, and by then the screen can show something
// else. So everything here works on the document it was started for, `doc`, and
// touches the page only while that one is on screen.

import { invoke } from '@tauri-apps/api/core';
import { errorText, history } from './core/api.js';
import { samePath } from './core/documents.js';
import { touchRecent } from './core/recents.js';
import { addStep, noSteps, replaceText } from './core/textsteps.js';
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
import { current, isOpen, newDocument, setCurrent, state } from './state.js';
import { t } from './strings.js';
import { activeTab, addTab, isTurn, nextTurn, placeOf, renameCount, showTab, tabName, tabOf, track } from './tabs.js';
import { loadTree, refreshTree, renderTree } from './tree.js';
import { showWelcome } from './welcome.js';

export const isDirty = (doc = current()) => isOpen(doc) && doc.source !== doc.lastWritten;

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
  const turn = nextTurn();
  const since = renameCount();
  let beside;
  let file;
  let before;
  const asItWas = () =>
    current() === before.doc && before.doc.path === before.path && before.doc.stamp === before.stamp && placeOf(path, since) === before.to && tabOf(before.to)?.id === before.tab;
  do {
    const to = placeOf(path, since);
    const open = tabOf(to);
    if (open && open !== activeTab()) {
      const result = await showTab(open.id, opts);
      return result === 'opened' ? 'elsewhere' : result;
    }
    beside = isOpen() && !open && (opts.newTab || (!state.path && isDirty()));
    // Save first: this may be a link to the document that is open already.
    if (beside) await setAside();
    else if (!(await settle())) return 'unsaved';
    if (!isTurn(turn)) return 'superseded';
    before = { doc: current(), path: state.path, stamp: state.stamp, to, tab: open?.id };
    try {
      file = await readFile(to);
    } catch (e) {
      // It may have got another name while this waited.
      if (isTurn(turn) && placeOf(path, since) !== to) continue;
      toast(t('open.failed', { error: errorText(e) }));
      return 'failed';
    }
    if (!isTurn(turn)) return 'superseded';
    // Not into a tab that shows something else by now, or is still being saved,
    // and not with a text from before this file was saved.
  } while (needsSaving() || (!beside && isDirty()) || !asItWas());
  path = before.to;

  if (beside) addTab();
  else if (state.path && opts.push !== false && !samePath(state.path, path)) {
    state.back.push({ path: state.path, scroll: scroller.scrollTop });
    state.fwd = [];
  }
  clearTimeout(state.saveTimer);
  const { back, fwd } = state;
  const mode = state.path ? state.mode : 'read';
  setCurrent({ ...newDocument(), path, back, fwd, mode, ...fromDisk(file) });
  present(opts);
  return 'opened';
}

/** Draws the current document, or the start screen if there is none. */
export function present({ scroll = 0, hash, place } = {}) {
  const doc = current();
  const { path } = doc;
  closeHistory();
  showMode();
  sourceEl.readOnly = !!state.readOnly;
  if (state.mode === 'edit') {
    // Setting the same text again would end the editor's own undo list.
    if (sourceEl.value !== state.source) {
      replaceText(sourceEl, state.source);
      state.steps.typed = false;
    }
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
    if (current() !== doc) return;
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
export function fromDisk(file) {
  const { text, eols } = splitEol(file.text);
  return {
    source: text,
    emptied: false,
    lastWritten: text,
    eols,
    encoding: file.encoding,
    stamp: file.stamp,
    docRoot: file.root,
    readOnly: file.readOnly,
    pendingReload: false,
  };
}

/** Makes `file` the known version on disk, and `source` the text to go on with. */
function takeOver(doc, file, source) {
  const { emptied } = doc;
  Object.assign(doc, fromDisk(file), source === undefined ? {} : { source, emptied });
  if (doc === current()) sourceEl.readOnly = !!file.readOnly;
}

/** The same, but undo steps survive and the page is drawn again. */
function update(doc, file, source) {
  const before = doc.lastWritten;
  const { text } = splitEol(file.text);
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
    doc.undo = rebase(doc.undo);
    doc.redo = rebase(doc.redo);
    if (doc.mode === 'edit') doc.sessionStart = merge3(before, doc.sessionStart, text) ?? text;
    doc.steps = noSteps();
  }
  takeOver(doc, file, source);
  draw(doc, { flash: true });
}

/** Shows a text that was replaced, if the document is on screen. */
function draw(doc, options) {
  if (doc !== current()) return;
  if (doc.mode === 'edit') setText(sourceEl, doc.source);
  renderDoc(options);
}

// ───────── saving ─────────

function setSaveState(s, doc = current()) {
  if (doc === current()) {
    const el = $('#save-state');
    el.dataset.state = s;
    el.textContent = s ? t(`save.${s}`) : '';
    if (s === 'saved') setTimeout(() => el.dataset.state === 'saved' && setSaveState(''), 1600);
  }
  track(doc);
}

/** The state of a document at rest, for example after switching tabs. */
export function showSaveState() {
  const { path, paused, saveError, readOnly } = state;
  if (!isOpen()) return setSaveState('');
  setSaveState(!path ? 'new' : saveError ? 'error' : paused ? 'paused' : readOnly ? 'readonly' : '');
}

/** Saves a moment after the last change. Text without a file is kept as a draft. */
export function scheduleSave(immediate = false) {
  const doc = current();
  if (!doc.path || doc.paused) return showSaveState(); // until the user decides
  clearTimeout(doc.saveTimer);
  setSaveState('editing');
  doc.saveTimer = setTimeout(() => save(doc), immediate ? 0 : 600);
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
async function save(doc) {
  clearTimeout(doc.saveTimer);
  while (saving) await saving;
  if (!isDirty(doc)) {
    if (doc.path && !doc.readOnly) setSaveState('saved', doc);
    return true;
  }
  if (doc.paused) return false; // the save before this one asked already
  return hold(write(doc));
}

/** Saves until nothing is left to save, asking again about anything undecided. */
export async function flushSave(doc = current()) {
  doc.paused = false;
  do {
    if (!(await save(doc))) return false;
  } while (isDirty(doc));
  return true;
}

/** What Ctrl+S does: also finishes the block being edited, and asks for a file if there is none. */
export function saveNow() {
  if (state.blockEdit) commitBlockEdit();
  const doc = current();
  if (doc.path) return flushSave(doc).then((saved) => keepSaved(doc, saved));
  return isOpen() && saveAs();
}

/** After Ctrl+S: a version of its own, not one that is joined with the next automatic saves. */
function keepSaved(doc, saved) {
  if (saved && !doc.readOnly) history.save(doc.path, doc.source, null, true).catch(console.error);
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
  const doc = current();
  while (saving) await saving;
  if (doc.path && isDirty(doc) && !doc.paused) await save(doc);
}

/** Finishes open edits. Resolves to whether the document can be left without losing any. */
export async function settle(doc = current()) {
  if (doc.blockEdit) commitBlockEdit();
  while (saving) await saving;
  if (!isDirty(doc)) return true;
  if (doc.path && (await flushSave(doc))) return true;
  if (doc.path && !doc.saveError) return false; // the user wants to decide later
  // One question, also when the tab is closed twice.
  if (!leaving.has(doc)) leaving.set(doc, (doc.path ? leaveUnsaved(doc) : leaveNew(doc)).finally(() => leaving.delete(doc)));
  return leaving.get(doc);
}

const leaving = new Map(); // document -> promise of what settle() resolves to

async function leaveUnsaved(doc) {
  const choice = await ask({
    title: t('leave.title', { name: tabName(doc) }),
    text: t('save.failed', { error: doc.saveError }),
    buttons: [['retry', t('leave.retry')], ['discard', t('ask.discard')]],
  });
  if (choice === 'retry') return (await flushSave(doc)) || (!!doc.saveError && leaveUnsaved(doc));
  return choice === 'discard' && discard(doc);
}

async function leaveNew(doc) {
  const choice = await ask({
    title: t('close.title', { name: tabName(doc) }),
    text: t('close.text'),
    buttons: [['save', t('close.save')], ['discard', t('close.discard')]],
    later: t('ask.cancel'),
  });
  if (choice === 'save') return (await saveAs(doc)) && flushSave(doc); // typing went on meanwhile
  return choice === 'discard' && discard(doc);
}

function discard(doc) {
  clearTimeout(doc.saveTimer);
  Object.assign(doc, { source: doc.lastWritten, emptied: false, saveError: null, paused: false });
  draw(doc);
  setSaveState('', doc);
  return true;
}

/** Stops autosave until the next Ctrl+S; the text stays in memory. */
function pause(doc) {
  doc.paused = true;
  setSaveState('paused', doc);
  return false;
}

async function write(doc) {
  if (doc.lastWritten.trim() && !doc.source.trim() && doc.letGo !== doc.lastWritten) {
    // A file only loses its text when the user removed it, here and now. Even
    // then the text goes to the version history first, if that is in use.
    const { text, off } = await keepVersion(doc.path, doc.lastWritten);
    const kept = text || off;
    if (!doc.source.trim() && !(doc.emptied && kept)) return resolveEmpty(doc, kept);
  }
  const { path, source, lastWritten, encoding, stamp } = doc;
  const { raw, eols } = joinEol(source, lastWritten, doc.eols);
  let result;
  try {
    result = await invoke('save_document', { path, text: raw, encoding, base: stamp });
  } catch (e) {
    return failed(doc, e);
  }
  doc.saveError = null;
  if (result.status !== 'saved' && doc.blockEdit) {
    // Another version would move the lines of that block, and a question would
    // interrupt the typing. The next save comes when the block is closed.
    setSaveState('editing', doc);
    return false;
  }
  if (result.status === 'saved') history.save(path, source, lastWritten).catch(console.error);
  if (result.status === 'conflict') return resolveConflict(doc, result.disk);
  if (result.status === 'missing') return resolveMissing(doc);
  if (result.status === 'unencodable') return resolveCharacter(doc, result.character);
  Object.assign(doc, { lastWritten: source, eols, stamp: result.stamp, letGo: null });
  setSaveState(isDirty(doc) ? 'editing' : 'saved', doc);
  refreshSide(1500);
  return true;
}

function failed(doc, error) {
  if (!doc.saveError) toast(t('save.failed', { error: errorText(error) }));
  doc.saveError = errorText(error);
  setSaveState('error', doc);
  // Often a virus scanner or a sync tool that holds the file for a moment.
  clearTimeout(doc.saveTimer);
  if (doc === current()) doc.saveTimer = setTimeout(() => save(doc), 5000);
  return false;
}

/**
 * Goes on with `path` as the file of the document, after `written`, its text at
 * that time, was saved there as `saved` (see writeTo). Call it inside
 * whileNotSaving().
 */
export async function adopt(doc, path, written, saved) {
  const file = await readFile(path);
  const { text } = splitEol(file.text);
  if (doc.blockEdit) commitBlockEdit();
  clearTimeout(doc.saveTimer);
  // What was typed in the meantime is in no file yet. The one just written can
  // have other links, which only matter for lines that were not changed since.
  const merged = doc.source === written ? text : merge3(written, doc.source, text);
  const source = merged ?? doc.source;
  Object.assign(doc, { path, untitled: null, saveError: null, paused: false });
  takeOver(doc, file, source);
  // Another program has been here already, and its text does not fit in with this
  // one. Known is then what was written, so that the next save asks about it.
  if (merged === null && file.stamp !== saved.stamp) {
    const { text: lastWritten, eols } = splitEol(saved.text);
    Object.assign(doc, { lastWritten, eols, stamp: saved.stamp });
  }
  if (doc === current()) {
    if (doc.mode === 'edit') {
      setText(sourceEl, source);
      doc.caret = [sourceEl.selectionStart, sourceEl.selectionEnd, sourceEl.scrollTop];
    }
    present({ scroll: scroller.scrollTop });
  } else track(doc);
  refreshTree({ force: true });
  return file;
}

async function resolveConflict(doc, disk) {
  const theirs = splitEol(disk.text).text;
  const merged = disk.readOnly ? null : merge3(doc.lastWritten, doc.source, theirs);
  if (merged !== null) {
    update(doc, disk, merged);
    toast(t('disk.merged'));
    return isDirty(doc) ? write(doc) : (setSaveState('saved', doc), true);
  }

  const { askConflict } = await import('./conflict.js');
  // Both texts, so that the question can say what will still be there later.
  const stored = doc.source;
  const kept = await keepVersion(doc.path, stored, theirs);
  const name = basename(doc.path);
  const choice = await askConflict({ name, copy: name.replace(/(\.[^.]*)?$/, (ext) => ` (${t('conflict.copyLabel')})${ext}`), mine: doc.source, disk: theirs, kept });
  if (choice === 'mine') {
    takeOver(doc, { ...disk, readOnly: null }, doc.source);
    return write(doc);
  }
  let copied = null;
  if (choice === 'copy') {
    try {
      copied = doc.source;
      const { raw } = joinEol(copied, doc.lastWritten, doc.eols);
      const copy = await invoke('save_copy', { path: doc.path, text: raw, encoding: doc.encoding, label: t('conflict.copyLabel') });
      toast(t('conflict.copied', { name: basename(copy) }));
      refreshTree({ force: true });
    } catch (e) {
      return failed(doc, e);
    }
  }
  if (choice === null) return pause(doc);
  const mine = doc.source;
  // What was typed while the copy was written is not in it, so it goes on here.
  const typed = copied === null || disk.readOnly ? null : merge3(copied, mine, theirs);
  if (typed === null && mine !== (copied ?? stored)) keepVersion(doc.path, mine);
  update(doc, disk, typed ?? theirs);
  // Ctrl+Z brings it back.
  doc.undo.push(mine);
  if (doc.mode === 'edit') doc.steps = addStep(noSteps(), mine, doc.source);
  if (isDirty(doc)) return write(doc);
  setSaveState(disk.readOnly ? 'readonly' : '', doc);
  return true;
}

async function resolveEmpty(doc, kept) {
  const choice = await ask({
    title: t('empty.title', { name: basename(doc.path) }),
    text: [!doc.emptied && t('empty.text'), !kept && t('empty.unkept')].filter(Boolean).join(' '),
    buttons: [['discard', t('empty.discard')], ['save', t('empty.save')]],
  });
  if (choice === 'discard') return discard(doc);
  if (choice === null) return pause(doc);
  Object.assign(doc, { emptied: true, letGo: doc.lastWritten });
  return write(doc);
}

async function resolveMissing(doc) {
  const choice = await ask({
    title: t('missing.title', { name: basename(doc.path) }),
    text: t('missing.text'),
    buttons: [['again', t('missing.again')], ['discard', t('ask.discard')]],
  });
  if (choice === 'discard') return discard(doc);
  if (choice === null) return pause(doc);
  doc.stamp = null;
  return write(doc);
}

async function resolveCharacter(doc, character) {
  const choice = await ask({
    title: t('encoding.title', { character }),
    text: t('encoding.text', { encoding: doc.encoding }),
    buttons: [['convert', t('encoding.convert')], ['discard', t('ask.discard')]],
  });
  if (choice === 'discard') return discard(doc);
  if (choice === null) return pause(doc);
  doc.encoding = 'utf-8';
  return write(doc);
}

// ───────── changes on disk ─────────

/** Shows the version on disk. Unsaved text is never dropped; its save merges both. */
export async function reloadFromDisk({ force = false } = {}) {
  const doc = current();
  if (!doc.path) return;
  if (doc.blockEdit) {
    doc.pendingReload = true;
    return;
  }
  if (isDirty(doc)) return force ? flushSave(doc) : undefined;
  let file;
  let path;
  let stamp;
  do {
    while (saving) await saving;
    ({ path, stamp } = doc);
    try {
      file = await readFile(path);
    } catch {
      return;
    }
    // Read again if the app itself saved or moved the file in the meantime.
  } while (saving || doc.stamp !== stamp || doc.path !== path);
  // When its tab is shown again, the file is looked at again.
  if (doc !== current() || isDirty(doc)) return;
  if (doc.blockEdit) {
    doc.pendingReload = true;
    return;
  }
  doc.pendingReload = false;
  if (file.stamp === doc.stamp && file.readOnly === doc.readOnly) return;
  if (splitEol(file.text).text === doc.source) takeOver(doc, file);
  else {
    update(doc, file);
    toast(t('disk.updated'));
  }
  setSaveState(file.readOnly ? 'readonly' : '');
}
