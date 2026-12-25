// Recent and pinned files. Nothing here touches the files themselves.
//
// 0.1.0 stored "recent" as a list of paths; that list is still written, so
// going back to 0.1.0 keeps working.

import { invoke } from '@tauri-apps/api/core';
import { store } from '../prefs.js';
import { t } from '../strings.js';
import { movedPath, pathKey } from './documents.js';

export const MAX_RECENT = 30;
export const MAX_PINNED = 50;
const MAX_OLD = 12;

const same = (a, b) => pathKey(a) === pathKey(b);

function trim(list) {
  const pinned = list.filter((r) => r.pinned).slice(0, MAX_PINNED);
  const others = list.filter((r) => !r.pinned).slice(0, MAX_RECENT);
  return [...pinned, ...others];
}

/** [{ path, pinned, time }]: pinned files first, then newest first. `time` is when it was last opened, 0 if unknown. */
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
  const newest = out.toSorted((a, b) => b.time - a.time);
  store.set('recent', newest.map((r) => r.path).slice(0, MAX_OLD));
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

/** Keeps the entries of a file or folder that was renamed. files.rename() in api.js calls this. */
export function renameRecent(from, to) {
  const list = loadRecents().map((r) => ({ ...r, moved: movedPath(r.path, from, to) }));
  // Any other entry with a new path belongs to a file that is gone by now.
  const stale = (r) => !r.moved && list.some((o) => o.moved && same(o.moved, r.path));
  return saveRecents(list.filter((r) => !stale(r)).map(({ moved, ...r }) => ({ ...r, path: moved ?? r.path })));
}

/** Forgets the recent files and keeps the pinned ones. */
export const clearRecents = () => saveRecents(loadRecents().filter((r) => r.pinned));

/**
 * The same list with `missing` for each file: true, false, or null when that
 * is not known, because its drive did not answer or is on another computer.
 * Missing files stay in the list: a drive that is unplugged may come back.
 */
export async function checkMissing(list) {
  const found = await invoke('paths_exist', { paths: list.map((r) => r.path) }).catch(() => []);
  return list.map((r, i) => ({ ...r, missing: typeof found[i] === 'boolean' ? !found[i] : null }));
}

/** Splits a list into [{ id, items }], without empty groups: pinned, today, yesterday, earlier. */
export function groupRecents(list, now = Date.now()) {
  const day = new Date(now);
  const today = day.setHours(0, 0, 0, 0);
  // Not 24 hours before: days are shorter or longer when the clock changes.
  const yesterday = day.setDate(day.getDate() - 1);
  const groups = { pinned: [], today: [], yesterday: [], earlier: [] };
  for (const r of list) {
    groups[r.pinned ? 'pinned' : r.time >= today ? 'today' : r.time >= yesterday ? 'yesterday' : 'earlier'].push(r);
  }
  return Object.entries(groups).flatMap(([id, items]) => (items.length ? [{ id, items }] : []));
}

export const groupLabel = (id) => t(`recents.${id}`);
