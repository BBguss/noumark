// Open documents (tabs) as plain data. Every function takes a state and
// returns a new one, so the screen can simply draw the result.
//
// A document is { id, path, title, untitled, draft, dirty, view }:
//   path      the file, or null for a new document
//   untitled  the number in "Untitled 1"; null once it has a file
//   draft     id of the draft that keeps unsaved text safe
//   view      what to restore when the tab is shown: { mode, scroll }

import { basename } from '../paths.js';

export const SESSION_VERSION = 1;
const MAX_CLOSED = 20;

/** Windows paths differ only by case or slash direction and are one file. */
export const pathKey = (p) => p.replaceAll('/', '\\').toLowerCase();
export const samePath = (a, b) => !!a && !!b && pathKey(a) === pathKey(b);

export const emptyDocuments = () => ({ docs: [], active: null, recent: [], closed: [], nextId: 1 });

export const activeDoc = (s) => s.docs.find((d) => d.id === s.active) ?? null;
export const docById = (s, id) => s.docs.find((d) => d.id === id) ?? null;
export const docByPath = (s, path) => s.docs.find((d) => samePath(d.path, path)) ?? null;

export function activate(s, id) {
  if (!docById(s, id)) return s;
  return { ...s, active: id, recent: [id, ...s.recent.filter((r) => r !== id)] };
}

function add(s, doc) {
  const at = s.docs.findIndex((d) => d.id === s.active) + 1 || s.docs.length;
  const id = s.nextId;
  const full = { path: null, untitled: null, draft: null, dirty: false, view: {}, ...doc, id };
  return activate({ ...s, docs: s.docs.toSpliced(at, 0, full), nextId: id + 1 }, id);
}

/** Opens a file next to the active tab, or goes to its tab when it is open. */
export function openPath(s, path, view = {}) {
  const open = docByPath(s, path);
  if (open) return activate(s, open.id);
  return add(s, { path, title: basename(path), view });
}

/** The lowest number no open document uses. */
export function nextUntitled(s) {
  const used = new Set(s.docs.map((d) => d.untitled));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/** Opens a new document, or a recovered draft that has no file. */
export function openUntitled(s, { draft = null, title = '', dirty = false } = {}) {
  return add(s, { untitled: nextUntitled(s), draft, title, dirty });
}

export function update(s, id, patch) {
  return { ...s, docs: s.docs.map((d) => (d.id === id ? { ...d, ...patch, id } : d)) };
}

/** After Save As. */
export function setPath(s, id, path) {
  return update(s, id, { path, title: basename(path), untitled: null });
}

/** The new place of `path` after `from` was renamed; null if it is neither that file nor in that folder. */
export function movedPath(path, from, to) {
  if (samePath(path, from)) return to;
  return path && pathKey(path).startsWith(pathKey(from) + '\\') ? to + path.slice(from.length) : null;
}

/** After a file or folder was renamed: moves its tabs along, also the closed ones. */
export function renamePath(s, from, to) {
  const follow = (d) => {
    const path = movedPath(d.path, from, to);
    return path ? { ...d, path, ...('title' in d && { title: basename(path) }) } : d;
  };
  return { ...s, docs: s.docs.map(follow), closed: s.closed.map(follow) };
}

export function move(s, id, to) {
  const from = s.docs.findIndex((d) => d.id === id);
  if (from < 0) return s;
  const docs = s.docs.toSpliced(from, 1);
  return { ...s, docs: docs.toSpliced(Math.max(0, Math.min(to, docs.length)), 0, s.docs[from]) };
}

/** Closes tabs. The one used before the active tab becomes active. */
export function close(s, ...ids) {
  const gone = s.docs.filter((d) => ids.includes(d.id));
  if (!gone.length) return s;
  const docs = s.docs.filter((d) => !ids.includes(d.id));
  const recent = s.recent.filter((r) => !ids.includes(r));
  const closed = [
    ...gone.flatMap((d) => (d.path ? [{ path: d.path, view: d.view, at: s.docs.indexOf(d) }] : [])).reverse(),
    ...s.closed,
  ].slice(0, MAX_CLOSED);
  const active = ids.includes(s.active) ? (recent[0] ?? docs[0]?.id ?? null) : s.active;
  return { ...s, docs, recent, closed, active };
}

export const closeOthers = (s, id) => close(s, ...s.docs.map((d) => d.id).filter((d) => d !== id));
export const closeToTheRight = (s, id) => close(s, ...s.docs.slice(s.docs.findIndex((d) => d.id === id) + 1).map((d) => d.id));

/** Opens the tab closed last, at the place it had. */
export function reopenClosed(s) {
  const [last, ...closed] = s.closed;
  if (!last) return s;
  const next = openPath({ ...s, closed }, last.path, last.view);
  return move(next, next.active, last.at);
}

/** The neighbour of the active tab; wraps around. */
export function step(s, by) {
  const n = s.docs.length;
  if (!n) return s;
  const at = s.docs.findIndex((d) => d.id === s.active);
  return activate(s, s.docs[(((at + by) % n) + n) % n].id);
}

/** For Ctrl+Tab: tabs in the order they were last used, the active one first. */
export const byRecent = (s) => {
  const seen = s.recent.map((id) => docById(s, id)).filter(Boolean);
  return [...seen, ...s.docs.filter((d) => !seen.includes(d))];
};

// ───────── session ─────────

/** What to store so the same tabs open next time. Texts are not part of it. */
export function toSession(s) {
  const docs = s.docs
    .filter((d) => d.path || d.draft)
    .map(({ path, title, untitled, draft, view }) => ({ path, title, untitled, draft, view }));
  const active = activeDoc(s);
  return {
    v: SESSION_VERSION,
    docs,
    active: active ? docs.findIndex((d) => d.path === active.path && d.draft === active.draft) : -1,
  };
}

/**
 * Builds a state from a stored session. Anything unusable is skipped, because
 * a damaged session must never keep the app from starting. 0.1.0 stored no
 * session, which gives an empty state.
 */
export function fromSession(data, { hasDraft = () => true } = {}) {
  let s = emptyDocuments();
  if (data?.v !== SESSION_VERSION || !Array.isArray(data.docs)) return s;
  const ids = [];
  for (const d of data.docs) {
    const path = typeof d?.path === 'string' && d.path ? d.path : null;
    const draft = typeof d?.draft === 'string' && hasDraft(d.draft) ? d.draft : null;
    if ((!path && !draft) || (path && docByPath(s, path))) {
      ids.push(null);
      continue;
    }
    const view = d.view && typeof d.view === 'object' ? d.view : {};
    s = path ? openPath(s, path, view) : openUntitled(s, { title: String(d.title ?? '') });
    s = update(s, s.active, { draft, dirty: !!draft, view });
    ids.push(s.active);
  }
  const wanted = ids[data.active] ?? s.docs[0]?.id;
  return wanted ? { ...activate(s, wanted), recent: [wanted] } : s;
}

// ───────── buffers ─────────

// Fields of the shared app state (state.js) that belong to the window; all
// others describe the open document and move with its tab.
export const WINDOW_FIELDS = ['files', 'truncated', 'deeper', 'root', 'openDirs', 'newDirs'];

/** Takes the open document out of the app state. Flush pending saves first. */
export function takeBuffer(app) {
  return Object.fromEntries(Object.entries(app).filter(([k]) => !WINDOW_FIELDS.includes(k)));
}

export function putBuffer(app, buffer) {
  Object.assign(app, buffer);
}
