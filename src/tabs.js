// The open tabs: switching, closing, and bringing them back the next time the
// app starts. The documents that are not on screen wait here.

import { drafts, errorText } from './core/api.js';
import * as D from './core/documents.js';
import { createDraftKeeper, newDraftId, recoverable } from './core/drafts.js';
import { touchRecent } from './core/recents.js';
import { fromDisk, isDirty, isSaveSlow, needsSaving, present, readFile, reloadFromDisk, setAside, settle } from './document.js';
import { scroller, sourceEl, toast } from './dom.js';
import { scrollToId } from './navigation.js';
import { basename } from './paths.js';
import { showPlace } from './place.js';
import { store } from './prefs.js';
import { current, isOpen, newDocument, setCurrent, state } from './state.js';
import { t } from './strings.js';
import { paintTabs } from './tabbar.js';

/** An empty tab shows the start screen. */
function withStartTab(s) {
  const next = D.openUntitled(s);
  return D.update(next, next.active, { untitled: null });
}
const isStart = (d) => !d.path && d.untitled === null;

let docs = withStartTab(D.emptyDocuments());
const buffers = new Map(); // tab id -> its document, for tabs that are not on screen
let restored = false; // until then the stored session must stay as it is

export const allTabs = () => docs.docs;
export const activeTab = () => D.activeDoc(docs);
export const tabOf = (path) => D.docByPath(docs, path);
export const canReopen = () => docs.closed.length > 0;

const idOf = (doc) => (doc === current() ? docs.active : [...buffers].find(([, d]) => d === doc)?.[0]);
/** Whether a document still has a tab, on screen or not. */
export const hasTab = (doc) => idOf(doc) !== undefined;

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
 * Brings the tab and the draft of a document in step with it. Runs after every
 * change of its text or save state. A draft exists only for text that isn't on
 * its way into the file: new documents, open questions, failed or slow saves,
 * a save that waits for the block being edited, and tabs that are not on screen.
 */
export function track(doc = current()) {
  const id = idOf(doc);
  if (id === undefined) return;
  const dirty = isDirty(doc);
  if (dirty && (!doc.path || doc.paused || doc.saveError || doc.blockEdit || doc !== current() || isSaveSlow())) {
    doc.draft ??= newDraftId();
    const eol = typeof doc.eols === 'string' ? doc.eols : '\n';
    keeper.update({ id: doc.draft, title: tabName(doc), path: doc.path, eol, content: doc.source });
  } else if (!dirty && doc.draft) {
    keeper.drop(doc.draft);
    doc.draft = null;
  }
  const tab = D.docById(docs, id);
  const { path, untitled, draft } = doc;
  const now = { path, untitled, draft, dirty, title: path ? basename(path) : '' };
  if (Object.keys(now).some((k) => now[k] !== tab[k])) set(D.update(docs, id, now));
}

const renames = []; // [from, to], everything that got another name since the start
export const renameCount = () => renames.length;
/** Where a file is now that was at `path` when renameCount() was `since`. */
export const placeOf = (path, since) => renames.slice(since).reduce((p, [from, to]) => D.movedPath(p, from, to) ?? p, path);

/** Follows a file or folder that got another name, in every tab and its history. */
export function moved(from, to) {
  renames.push([from, to]);
  const follow = (step) => ({ ...step, path: D.movedPath(step.path, from, to) ?? step.path });
  for (const doc of [current(), ...buffers.values()]) {
    if (doc.path) doc.path = follow(doc).path;
    doc.back = doc.back.map(follow);
    doc.fwd = doc.fwd.map(follow);
  }
  set(D.renamePath(docs, from, to));
}

let coming = null; // { path, end, last } of the file that Save as is writing; `last` are the files that wait for it

/** Does `work`, which gives `path` a tab. Until then no other tab opens it. */
export function bring(path, work) {
  const done = work();
  coming = { path, end: done.catch(() => {}).then(() => (coming = null)) };
  return done;
}
const isComing = (path) => !!coming && D.samePath(path, coming.path);

// ───────── switching ─────────

const viewOf = ({ mode, scroll, stamp }) => ({ mode, scroll, stamp });

/** Takes the document off the screen. Call setAside() first. */
function stash() {
  const doc = current();
  clearTimeout(doc.saveTimer);
  doc.scroll = scroller.scrollTop;
  if (doc.mode === 'edit') doc.caret = [sourceEl.selectionStart, sourceEl.selectionEnd, sourceEl.scrollTop];
  buffers.set(docs.active, doc);
  docs = D.update(docs, docs.active, { view: viewOf(doc) });
}

/** Starts an empty tab next to the active one and makes it the active tab. */
export function addTab() {
  stash();
  setCurrent(newDocument());
  set(withStartTab(docs));
}

/** Reads the document of a tab that was not shown since the app started. */
async function load({ path, untitled, draft, view }) {
  const kept = draft && (await drafts.load(draft).catch(() => null));
  let problem;
  const file = path && (await readFile(path).catch((e) => void (problem = e)));
  const doc = { ...newDocument(), path, untitled, scroll: Number(view.scroll) || 0, ...(file && fromDisk(file)) };
  // That a file was emptied says nothing about one that changed since or is gone.
  const useless = path && kept && (file ? doc.source === kept.content || (!kept.content.trim() && file.stamp !== view.stamp) : !kept.content.trim());
  if (useless) drafts.discard(draft).catch(() => {});
  if (problem && (!kept || useless)) throw problem;
  if (!kept || useless) return doc;
  Object.assign(doc, { draft, source: kept.content, mode: 'edit' });
  // The draft was made from the version that is still on disk: just go on.
  if (path && file && file.stamp === view.stamp) return doc;
  // Otherwise there is no telling what changed, so saving asks first.
  return Object.assign(doc, { lastWritten: '', eols: kept.eol || '\n', stamp: path ? '' : null, paused: !!path });
}

let going = null; // { id, turn, outside } of the last tab that was asked for
/** That tab, while it is on its way to the screen. */
const onItsWay = () => going && going.id !== docs.active && isTurn(going.turn) && D.docById(docs, going.id);

/**
 * Returns 'opened', 'failed' or 'superseded'. With `replace` the tab takes the
 * place of a start screen; `outside` is for a file from another program.
 */
export async function showTab(id, { hash, place, replace = false, outside = false } = {}) {
  if (id === docs.active) {
    if (hash) scrollToId(hash);
    if (place) showPlace(place);
    return 'opened';
  }
  const mine = nextTurn();
  going = { id, turn: mine, outside };
  const waited = buffers.has(id);
  // Null once something else was asked for, or the tab was closed.
  const tabNow = () => (isTurn(mine) ? D.docById(docs, id) : null);
  let doc;
  let tab;
  do {
    await setAside();
    tab = tabNow();
    if (!tab) return 'superseded';
    let error = null;
    doc = buffers.get(id) ?? (await load(tab).catch((e) => ((error = e), null)));
    const now = tabNow();
    if (!now) return 'superseded';
    // The file may have got another name while it was read.
    if (now.path !== tab.path) doc = null;
    else if (!doc) {
      toast(t('open.failed', { error: errorText(error) }));
      set(D.close(docs, id));
      return 'failed';
    }
  } while (!doc || needsSaving());
  const start = replace && !isOpen() ? docs.active : null;
  stash();
  buffers.delete(id);
  docs = D.activate(docs, id);
  if (start !== null) {
    buffers.delete(start);
    docs = D.close(docs, start);
  }
  setCurrent(doc);
  present({ scroll: doc.scroll, hash, place });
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
  if (!D.docById(docs, id)) return false;
  const drop = () => {
    buffers.delete(id);
    set(D.close(docs, id));
  };
  const showStart = () => {
    addTab();
    present();
  };
  // Typing can go on while a save is under way or the next tab is read, so
  // after every step the tab is looked at again.
  for (let tab; (tab = D.docById(docs, id)); ) {
    if (id !== docs.active) {
      if (!tab.dirty) break;
      if ((await showTab(id)) !== 'opened') return false;
    } else if (needsSaving() || isDirty()) {
      if (!(await settle())) return false;
    } else {
      // What was asked for during the save comes next, not the tab used before.
      const asked = onItsWay();
      const next = asked ? asked.id : D.close(docs, id).active;
      if (next === null) {
        showStart();
        continue;
      }
      const showing = showTab(next, { replace: true, outside: !!asked && going.outside });
      const mine = turn;
      // Its file can take long, and the closed tab should not stay for that.
      // Until then the start screen is shown.
      const slow = setTimeout(() => {
        if (!isTurn(mine) || needsSaving() || isDirty()) return;
        showStart();
        drop();
      }, 300);
      const shown = await showing;
      clearTimeout(slow);
      if (shown === 'superseded') return !D.docById(docs, id);
    }
  }
  drop();
  return true;
}

export async function closeOthers(id) {
  if ((await showTab(id)) !== 'opened') return;
  for (const d of docs.docs) if (d.id !== id && !(await closeTab(d.id))) return;
  await showTab(id);
}

/** Opens the tab closed last, where it was. */
export async function reopenTab() {
  if (isComing(docs.closed[0]?.path)) await coming.end;
  const next = D.reopenClosed(docs);
  if (next === docs) return;
  const { active } = docs;
  set({ ...next, active, recent: docs.recent });
  await showTab(next.active);
}

/** Before the window closes. Resolves to whether nothing can get lost. */
export async function settleAll() {
  const silent = new Set(); // tabs whose file doesn't answer: their drafts stay for the next start
  const next = () => (state.path && (needsSaving() || isDirty()) ? activeTab() : docs.docs.find((d) => !silent.has(d.id) && ((d.path && d.dirty) || failedDrafts.has(d.draft))));
  const show = async (id) => {
    const unread = id !== docs.active && !buffers.has(id);
    const showing = showTab(id);
    if (!unread) return showing;
    const mine = turn;
    let timer;
    const late = new Promise((done) => (timer = setTimeout(done, silent.size ? 500 : 3000, 'late')));
    const shown = await Promise.race([showing, late]);
    clearTimeout(timer);
    if (shown !== 'late') return shown;
    if (!isTurn(mine)) return 'superseded';
    nextTurn(); // it must not come on screen any more
    silent.add(id);
    return shown;
  };
  // One can go on typing until the window is gone.
  do {
    for (let tab; (tab = next()); ) {
      const shown = await show(tab.id);
      if (shown !== 'late' && (shown !== 'opened' || !(await settle()))) return false;
    }
    // New documents stay behind as drafts and open again next time.
    await setAside();
    await keeper.flush();
  } while (next() || needsSaving() || keeper.pending);
  state.scroll = scroller.scrollTop;
  docs = D.update(docs, docs.active, { view: viewOf(state) });
  saveSession();
  return true;
}

// ───────── starting ─────────

const fileTab = (path) => ({ path, title: basename(path), untitled: null, draft: null, dirty: false, view: {} });

/**
 * Adds tabs without showing or reading them. A file that is open already gets
 * no other, except for unsaved text, which must always be in a tab.
 */
function addQuietly(list, at = 0) {
  const known = (d, i) => d.path && !d.draft && (tabOf(d.path) || list.slice(0, i).some((e) => D.samePath(e.path, d.path)));
  const fresh = list.filter((d, i) => !known(d, i)).map((d, i) => ({ ...d, id: docs.nextId + i }));
  if (!fresh.length) return [];
  docs = { ...docs, docs: docs.docs.toSpliced(at, 0, ...fresh), recent: [...docs.recent, ...fresh.map((d) => d.id)], nextId: docs.nextId + fresh.length };
  return fresh;
}

/** Goes to the tab of a file from outside. The next file may overtake it. */
const arrive = (id) => showTab(id, { replace: true, outside: true });

/**
 * Gives every file a tab of its own at once, and shows the last one. No file
 * waits for another: a drive that doesn't answer only holds up its own tab, and
 * the question about text that can't be saved is not in the way.
 */
export async function openTabs(paths) {
  let late = false;
  if (paths.some(isComing)) {
    const save = coming;
    const asked = turn;
    save.last = paths;
    await save.end;
    // Something else was asked for since, or other files that waited as well.
    late = save.last !== paths || !isTurn(asked);
  }
  // Files from Explorer come one by one, and this may overtake the one before.
  const before = going?.outside && onItsWay();
  addQuietly(paths.map(fileTab), docs.docs.indexOf(before || activeTab()) + 1);
  // The last one gets into the recent files when it is shown.
  for (const path of [before?.path, ...(late ? paths : paths.slice(0, -1))]) if (path) touchRecent(path);
  set(docs);
  if (late) return 'superseded';
  const { id } = tabOf(paths.at(-1));
  if (id === docs.active) {
    nextTurn(); // a file asked for before stays in its tab
    reloadFromDisk();
    return 'opened';
  }
  return arrive(id);
}

/**
 * Opens the files the app was started with, and brings back the tabs of the
 * last time. A file comes first on screen: no other file may hold it up.
 * `pending` is a promise of their paths. `ready` is called when all of them
 * have a tab, before waiting for a file.
 */
export async function start(pending, ready) {
  // While the first file takes long, the window should not stay empty.
  const slow = setTimeout(() => isOpen() || present(), 1000);
  await restore(pending, ready).finally(() => clearTimeout(slow));
  if (!isOpen()) return present();
  const spare = docs.docs.find((d) => isStart(d) && d.id !== docs.active);
  if (spare) {
    buffers.delete(spare.id);
    set(D.close(docs, spare.id));
  }
}

async function restore(pending, ready) {
  const listed = drafts.list().catch(() => null);
  const files = await pending;
  const list = (await listed) ?? [];
  const ids = new Set(list.map((d) => d.id));
  const session = D.fromSession(store.get('session', null), { hasDraft: (id) => ids.has(id) });
  const wanted = files.at(-1);

  // One plain file from last time is of no use next to the one that was opened.
  const spare = wanted && session.docs.length === 1 && !session.docs[0].draft ? session.docs : [];
  const tabs = spare.length ? [] : [...session.docs];
  for (const path of files) if (!tabs.some((d) => D.samePath(d.path, path))) tabs.push(fileTab(path));
  // Text that a crash left behind goes into the tab of its file, or into one of
  // its own when that has other unsaved text. Without the stamp of last time,
  // because the file may have changed since: saving asks first.
  const lost = recoverable(list, session.docs);
  for (const { id, path, title } of lost) {
    const unsaved = { draft: id, dirty: true, view: {} };
    const at = tabs.findIndex((d) => !d.draft && D.samePath(d.path, path));
    if (at < 0) tabs.push({ path, title, untitled: null, ...unsaved });
    else tabs[at] = { ...tabs[at], ...unsaved };
  }
  const last = tabs.find((d) => d.id === session.active);

  for (const d of addQuietly(tabs)) if (isStart(d)) docs = D.update(docs, d.id, { untitled: D.nextUntitled(docs) });
  restored = true;
  set(docs);
  if (lost.length) toast(t('draft.recovered', { n: lost.length }));
  ready();

  if (wanted) {
    if ((await arrive(tabOf(wanted).id)) !== 'failed') return;
    addQuietly(spare.filter((d) => !D.samePath(d.path, wanted)));
    set(docs);
  }
  // A file that is gone closes its tab; then the next one gets its turn.
  const first = () => docs.docs.find((d) => !isStart(d));
  let next = docs.docs.find((d) => last && d.path === last.path && d.draft === last.draft) ?? first();
  while (next && (await showTab(next.id)) === 'failed') next = first();
}
