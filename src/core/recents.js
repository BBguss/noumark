// Recent and pinned files. 0.1.0 stored "recent" as a list of paths; that list
// is still written, so going back to 0.1.0 keeps working.

import { store } from '../prefs.js';
import { pathKey } from './documents.js';

export const MAX_RECENT = 12;
export const MAX_PINNED = 50;

const same = (a, b) => pathKey(a) === pathKey(b);

function trim(list) {
  const pinned = list.filter((r) => r.pinned).slice(0, MAX_PINNED);
  const others = list.filter((r) => !r.pinned).slice(0, MAX_RECENT);
  return [...pinned, ...others];
}

/** [{ path, pinned, time }]: pinned files first, then newest first. */
export function loadRecents() {
  const stored = store.get('recents', null);
  const out = [];
  const add = (r, pinned, time) => {
    if (typeof r === 'string' && r && !out.some((o) => same(o.path, r))) out.push({ path: r, pinned, time });
  };
  for (const r of Array.isArray(stored) ? stored : []) add(r?.path, r?.pinned === true, Number(r?.time) || 0);
  // Written by 0.1.0, either before the update or after going back to it.
  const old = store.get('recent', []);
  for (const p of Array.isArray(old) ? old : []) add(p, false, 0);
  return trim(out);
}

function saveRecents(list) {
  const out = trim(list);
  store.set('recents', out);
  store.set('recent', out.map((r) => r.path).slice(0, MAX_RECENT));
  return out;
}

export function touchRecent(path, time = Date.now()) {
  const list = loadRecents();
  const old = list.find((r) => same(r.path, path));
  // A pinned file keeps its place, so the list does not jump around.
  if (old?.pinned) return saveRecents(list.map((r) => (r === old ? { ...r, time } : r)));
  return saveRecents([{ path, pinned: false, time }, ...list.filter((r) => r !== old)]);
}

export function setPinned(path, pinned) {
  const list = loadRecents();
  const old = list.find((r) => same(r.path, path)) ?? { path, time: Date.now() };
  const others = list.filter((r) => r !== old);
  if (pinned) {
    const at = others.filter((r) => r.pinned).length;
    return saveRecents(others.toSpliced(at, 0, { ...old, pinned }));
  }
  return saveRecents([...others, { ...old, pinned }].sort((a, b) => b.pinned - a.pinned || (a.pinned ? 0 : b.time - a.time)));
}

export const removeRecent = (path) => saveRecents(loadRecents().filter((r) => !same(r.path, path)));
export const renameRecent = (from, to) =>
  saveRecents(loadRecents().map((r) => (same(r.path, from) ? { ...r, path: to } : r)));
/** Forgets the recent files and keeps the pinned ones. */
export const clearRecents = () => saveRecents(loadRecents().filter((r) => r.pinned));
