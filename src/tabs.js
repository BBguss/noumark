// The open tabs: switching, closing, and bringing them back the next time the
// app starts. The document on screen lives in `state`; the others wait here.

import { drafts, errorText } from './core/api.js';
import * as D from './core/documents.js';
import { createDraftKeeper, newDraftId, recoverable } from './core/drafts.js';
import { fromDisk, isDirty, isSaveSlow, needsSaving, openFile, present, readFile, reloadFromDisk, setAside, settle } from './document.js';
import { scroller, sourceEl, toast } from './dom.js';
import { scrollToId } from './navigation.js';
import { basename } from './paths.js';
import { showPlace } from './place.js';
import { store } from './prefs.js';
import { isOpen, newDocument, state } from './state.js';
import { t } from './strings.js';
import { paintTabs } from './tabbar.js';

/** An empty tab shows the start screen. */
function withStartTab(s) {
  const next = D.openUntitled(s);
  return D.update(next, next.active, { untitled: null });
}
const isStart = (d) => !d.path && d.untitled === null;

let docs = withStartTab(D.emptyDocuments());
const buffers = new Map(); // tab id -> its document fields
let restored = false; // until then the stored session must stay as it is

export const allTabs = () => docs.docs;
export const activeTab = () => D.activeDoc(docs);
export const tabOf = (path) => D.docByPath(docs, path);
export const canReopen = () => docs.closed.length > 0;

/** The name of a document, as shown to the user. */
export const tabName = (d) => (d.path ? basename(d.path) : d.untitled !== null ? t('tab.untitled', { n: d.untitled }) : t('tab.new'));

function set(next) {
  docs = next;
  saveSession();
  paintTabs();
}

function saveSession() {
  if (restored) store.set('session', D.toSession(docs));
}

// ───────── taking turns ─────────

// Opening and switching wait for files and answers. The latest request wins.
let turn = 0;
export const nextTurn = () => ++turn;
export const isTurn = (mine) => mine === turn;

// ───────── drafts ─────────

const failedDrafts = new Set();
const keeper = createDraftKeeper({
  save: (draft) =>
    drafts.save(draft).then(
      () => failedDrafts.delete(draft.id),
      (e) => {
        failedDrafts.add(draft.id);
        throw e;
      },
    ),
  discard: drafts.discard,
  onError: (error) => toast(t('draft.failed', { error: errorText(error) })),
});

/**
 * Brings the tab and the draft in step with the open document. Runs after every
 * change of its text or save state. A draft exists only for text that isn't on
 * its way into the file: new documents, open questions, failed or slow saves,
 * and a save that waits for the block being edited.
 */
export function track() {
  const dirty = isDirty();
  if (dirty && (!state.path || state.paused || state.saveError || state.blockEdit || isSaveSlow())) {
    state.draft ??= newDraftId();
    const eol = typeof state.eols === 'string' ? state.eols : '\n';
    keeper.update({ id: state.draft, title: tabName(state), path: state.path, eol, content: state.source });
  } else if (!dirty && state.draft) {
    keeper.drop(state.draft);
    state.draft = null;
  }
  const tab = activeTab();
  const { path, untitled, draft } = state;
  const now = { path, untitled, draft, dirty, title: path ? basename(path) : '' };
  if (Object.keys(now).some((k) => now[k] !== tab[k])) set(D.update(docs, tab.id, now));
}

/** Follows a file or folder that got another name, in every tab and its history. */
export function moved(from, to) {
  const follow = (step) => ({ ...step, path: D.movedPath(step.path, from, to) ?? step.path });
  for (const doc of [state, ...buffers.values()]) {
    if (doc.path) doc.path = follow(doc).path;
    doc.back = doc.back.map(follow);
    doc.fwd = doc.fwd.map(follow);
  }
  set(D.renamePath(docs, from, to));
}

// ───────── switching ─────────

const viewOf = ({ mode, scroll, stamp }) => ({ mode, scroll, stamp });

/** Takes the document off the screen. Call setAside() first. */
function stash() {
  clearTimeout(state.saveTimer);
  state.scroll = scroller.scrollTop;
  if (state.mode === 'edit') state.caret = [sourceEl.selectionStart, sourceEl.selectionEnd, sourceEl.scrollTop];
  buffers.set(docs.active, D.takeBuffer(state));
  docs = D.update(docs, docs.active, { view: viewOf(state) });
}

/** Starts an empty tab next to the active one and makes it the active tab. */
export function addTab() {
  stash();
  Object.assign(state, newDocument());
  set(withStartTab(docs));
}

/** Reads the document of a tab that was not shown since the app started. */
async function load({ path, untitled, draft, view }) {
  const kept = draft && (await drafts.load(draft).catch(() => null));
  const file =
    path &&
    (await readFile(path).catch((e) => {
      if (!kept) throw e;
    }));
  const doc = { ...newDocument(), path, untitled, scroll: Number(view.scroll) || 0, ...(file && fromDisk(file)) };
  if (!kept) return doc;
  if (path && file && doc.source === kept.content) {
    drafts.discard(draft).catch(() => {});
    return doc;
  }
  Object.assign(doc, { draft, source: kept.content, mode: 'edit' });
  // The draft was made from the version that is still on disk: just go on.
  if (path && file && file.stamp === view.stamp) return doc;
  // Otherwise there is no telling what changed, so saving asks first.
  return Object.assign(doc, { lastWritten: '', eols: kept.eol || '\n', stamp: path ? '' : null, paused: !!path });
}

/** Returns 'opened', 'failed' or 'superseded'. */
export async function showTab(id, { hash, place } = {}) {
  if (id === docs.active) {
    if (hash) scrollToId(hash);
    if (place) showPlace(place);
    return 'opened';
  }
  const mine = nextTurn();
  const tab = D.docById(docs, id);
  const waited = buffers.has(id);
  let doc;
  do {
    await setAside();
    try {
      doc = buffers.get(id) ?? (await load(tab));
    } catch (error) {
      toast(t('open.failed', { error: errorText(error) }));
      set(D.close(docs, id));
      return 'failed';
    }
    if (!isTurn(mine) || !D.docById(docs, id)) return 'superseded';
  } while (needsSaving());
  stash();
  buffers.delete(id);
  docs = D.activate(docs, id);
  D.putBuffer(state, doc);
  present({ scroll: state.scroll, hash, place });
  set(docs);
  // Another program may have changed the file while its tab was not watched.
  if (waited) reloadFromDisk();
  return 'opened';
}

/** Shows the start screen in a tab of its own. */
export async function newTab() {
  const start = docs.docs.find(isStart);
  if (start) return showTab(start.id);
  const mine = nextTurn();
  do await setAside();
  while (needsSaving());
  if (!isTurn(mine)) return;
  addTab();
  present();
}

/** Starts a document without a file, ready to type in. */
export async function newFile() {
  const mine = nextTurn();
  do await setAside();
  while (needsSaving());
  if (!isTurn(mine)) return;
  if (isOpen()) addTab();
  Object.assign(state, { untitled: D.nextUntitled(docs), mode: 'edit' });
  present();
  sourceEl.focus();
}

export function stepTab(by) {
  return showTab(D.step(docs, by).active);
}

// ───────── closing ─────────

/** Closes a tab. Asks about text that would be lost; resolves to whether it closed. */
export async function closeTab(id = docs.active) {
  const tab = D.docById(docs, id);
  if (!tab) return false;
  if (id !== docs.active && tab.dirty && (await showTab(id)) !== 'opened') return false;
  while (id === docs.active && (state.blockEdit || isDirty())) if (!(await settle())) return false;
  while (id === docs.active) {
    const next = D.close(docs, id).active;
    if (next === null) {
      addTab();
      present();
    } else if ((await showTab(next)) === 'superseded') return false;
  }
  buffers.delete(id);
  set(D.close(docs, id));
  return true;
}

export async function closeOthers(id) {
  if ((await showTab(id)) !== 'opened') return;
  for (const d of docs.docs) if (d.id !== id && !(await closeTab(d.id))) return;
  await showTab(id);
}

/** Opens the tab closed last, where it was. */
export async function reopenTab() {
  const next = D.reopenClosed(docs);
  if (next === docs) return;
  const { active } = docs;
  set({ ...next, active, recent: docs.recent });
  await showTab(next.active);
}

/** Before the window closes. Resolves to whether nothing can get lost. */
export async function settleAll() {
  if (state.path && !(await settle())) return false;
  for (const { id } of docs.docs) {
    const tab = D.docById(docs, id);
    if (!tab?.path || !tab.dirty || id === docs.active) continue;
    if ((await showTab(id)) !== 'opened' || !(await settle())) return false;
  }
  // New documents stay behind as drafts and open again next time.
  if (!state.path) await setAside();
  await keeper.flush();
  for (const { id, draft } of docs.docs) {
    if (!failedDrafts.has(draft)) continue;
    if ((await showTab(id)) !== 'opened' || !(await settle())) return false;
  }
  state.scroll = scroller.scrollTop;
  docs = D.update(docs, docs.active, { view: viewOf(state) });
  saveSession();
  return true;
}

// ───────── starting ─────────

/** Adds tabs from an earlier session without showing or reading them. */
function addQuietly(list) {
  const fresh = list.filter((d) => !d.path || !tabOf(d.path)).map((d, i) => ({ ...d, id: docs.nextId + i }));
  if (!fresh.length) return [];
  docs = { ...docs, docs: [...fresh, ...docs.docs], recent: [...docs.recent, ...fresh.map((d) => d.id)], nextId: docs.nextId + fresh.length };
  return fresh;
}

/**
 * Opens the files the app was started with, then brings back the tabs of the
 * last time. A file comes first on screen: nothing else may hold it up.
 */
export async function start(pending) {
  const stored = store.get('session', null);
  const wanted = pending.at(-1);
  // Its unsaved text from last time has to come along.
  const unsaved = wanted && stored?.docs?.some?.((d) => d?.draft && D.samePath(d.path, wanted));
  if (wanted && !unsaved) await openFile(wanted);

  const list = (await drafts.list().catch(() => null)) ?? [];
  const ids = new Set(list.map((d) => d.id));
  const session = D.fromSession(stored, { hasDraft: (id) => ids.has(id) });
  const lost = recoverable(list, session.docs);
  // One plain file from last time is of no use next to the one that was opened.
  const old = wanted && !unsaved && session.docs.length === 1 && !session.docs[0].draft ? [] : session.docs;
  const last = D.activeDoc(session);

  const back = addQuietly([
    ...old,
    ...lost.map((d) => ({ path: d.path, title: d.title, untitled: null, draft: d.id, dirty: true, view: {} })),
    ...pending.slice(0, -1).map((path) => ({ path, title: basename(path), untitled: null, draft: null, dirty: false, view: {} })),
  ]);
  for (const d of back) if (isStart(d)) docs = D.update(docs, d.id, { untitled: D.nextUntitled(docs) });
  restored = true;
  set(docs);
  if (lost.length) toast(t('draft.recovered', { n: lost.length }));

  if (unsaved) await showTab(tabOf(wanted).id);
  else if (!wanted) {
    // A file that is gone closes its tab; then the next one gets its turn.
    let next = back.find((d) => last && d.path === last.path && d.draft === last.draft) ?? back[0];
    while (next && (await showTab(next.id)) === 'failed') next = docs.docs.find((d) => !isStart(d));
  }
  if (!isOpen()) return present();
  const spare = docs.docs.find((d) => isStart(d) && d.id !== docs.active);
  if (spare) {
    buffers.delete(spare.id);
    set(D.close(docs, spare.id));
  }
}
