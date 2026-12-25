import { beforeEach, expect, test } from 'vitest';
import { store } from '../../src/prefs.js';
import { files } from '../../src/core/api.js';
import {
  MAX_RECENT,
  checkMissing,
  clearRecents,
  groupLabel,
  groupRecents,
  loadRecents,
  removeRecent,
  renameRecent,
  setPinned,
  touchRecent,
} from '../../src/core/recents.js';

const paths = () => loadRecents().map((r) => (r.pinned ? '*' : '') + r.path);
beforeEach(() => localStorage.clear());

test('the list of 0.1.0 is taken over and kept up to date for it', () => {
  store.set('recent', ['C:\\a.md', 'C:\\b.md']);
  expect(paths()).toEqual(['C:\\a.md', 'C:\\b.md']);
  touchRecent('C:\\c.md', 5);
  expect(paths()).toEqual(['C:\\c.md', 'C:\\a.md', 'C:\\b.md']);
  expect(store.get('recent')).toEqual(['C:\\c.md', 'C:\\a.md', 'C:\\b.md']);
  store.set('recent', ['C:\\from-old.md', ...store.get('recent')]);
  expect(paths()).toContain('C:\\from-old.md');
});

test('pinned files stay on top in the order they were pinned', () => {
  for (const [i, n] of ['a', 'b', 'c'].entries()) touchRecent(`C:\\${n}.md`, i);
  setPinned('C:\\a.md', true);
  setPinned('c:/B.md', true);
  touchRecent('C:\\b.md', 9);
  expect(paths()).toEqual(['*C:\\a.md', '*C:\\b.md', 'C:\\c.md']);
  setPinned('C:\\a.md', false);
  expect(paths()).toEqual(['*C:\\b.md', 'C:\\c.md', 'C:\\a.md']);
  clearRecents();
  expect(paths()).toEqual(['*C:\\b.md']);
});

test('old entries drop out, pinned ones do not', () => {
  touchRecent('C:\\keep.md', 0);
  setPinned('C:\\keep.md', true);
  for (let i = 1; i <= 40; i++) touchRecent(`C:\\${i}.md`, i);
  expect(loadRecents()).toHaveLength(MAX_RECENT + 1);
  expect(paths().slice(0, 2)).toEqual(['*C:\\keep.md', 'C:\\40.md']);
  // 0.1.0 knows no pinned files and shows twelve.
  expect(store.get('recent')).toHaveLength(12);
  expect(store.get('recent')[0]).toBe('C:\\40.md');
});

test('removing and renaming', () => {
  touchRecent('C:\\a.md', 1);
  touchRecent('C:\\b.md', 2);
  renameRecent('C:\\A.md', 'C:\\z.md');
  removeRecent('C:\\b.md');
  expect(paths()).toEqual(['C:\\z.md']);
});

test('damaged data is ignored', () => {
  store.set('recents', [null, 4, { path: 3 }, { path: 'C:\\ok.md', time: 'x' }]);
  store.set('recent', 'nonsense');
  expect(loadRecents()).toEqual([{ path: 'C:\\ok.md', pinned: false, time: 0 }]);
});

test('the time a file was opened last is kept, one entry per file', () => {
  touchRecent('C:\\Notes\\A.md', 5);
  touchRecent('c:/notes/a.md', 8);
  expect(loadRecents()).toEqual([{ path: 'c:/notes/a.md', pinned: false, time: 8 }]);
  setPinned('C:\\notes\\a.md', true);
  touchRecent('C:\\notes\\a.md', 9);
  expect(loadRecents()).toEqual([{ path: 'c:/notes/a.md', pinned: true, time: 9 }]);
});

test('a file renamed in the app keeps its place, pin and time', async () => {
  window.__TAURI_INTERNALS__ = { invoke: async () => ({ path: 'C:\\new.md', updated: [], failed: [] }) };
  for (const [i, n] of ['new', 'b', 'a'].entries()) touchRecent(`C:\\${n}.md`, i + 1);
  setPinned('C:\\a.md', true);
  await files.rename('C:\\', 'c:/A.md', 'new');
  expect(loadRecents()).toEqual([
    { path: 'C:\\new.md', pinned: true, time: 3 },
    { path: 'C:\\b.md', pinned: false, time: 2 },
  ]);
  // Only upper and lower case changed.
  renameRecent('C:\\new.md', 'C:\\New.md');
  expect(paths()).toEqual(['*C:\\New.md', 'C:\\b.md']);
  renameRecent('C:\\unknown.md', 'C:\\b.md');
  expect(paths()).toHaveLength(2);
});

test('files in a renamed folder keep their entries', () => {
  for (const [i, n] of ['new\\a', 'docs2\\c', 'docs\\sub\\b', 'docs\\a'].entries()) touchRecent(`C:\\${n}.md`, i + 1);
  setPinned('C:\\docs\\a.md', true);
  renameRecent('C:\\docs', 'C:\\new');
  expect(paths()).toEqual(['*C:\\new\\a.md', 'C:\\new\\sub\\b.md', 'C:\\docs2\\c.md']);
});

test('a rename that fails changes nothing', async () => {
  window.__TAURI_INTERNALS__ = { invoke: () => Promise.reject('exists') };
  touchRecent('C:\\a.md', 1);
  await expect(files.rename('C:\\', 'C:\\a.md', 'b')).rejects.toBe('exists');
  expect(paths()).toEqual(['C:\\a.md']);
});

test('missing files are marked and stay in the list', async () => {
  const calls = [];
  let answer = async () => [true, false, null];
  window.__TAURI_INTERNALS__ = { invoke: (cmd, args) => (calls.push([cmd, args]), answer()) };
  for (const [i, n] of ['z', 'e', 'c'].entries()) touchRecent(`${n}:\\a.md`, i);
  const marks = async () => (await checkMissing(loadRecents())).map((r) => r.missing);
  expect(await marks()).toEqual([false, true, null]);
  expect(calls).toEqual([['paths_exist', { paths: ['c:\\a.md', 'e:\\a.md', 'z:\\a.md'] }]]);
  answer = () => Promise.reject('failed');
  expect(await marks()).toEqual([null, null, null]);
  expect(loadRecents()).toHaveLength(3);
  expect(loadRecents()[0]).not.toHaveProperty('missing');
});

test('groups follow the calendar, not 24 hours', () => {
  const at = (day, hour) => new Date(2026, 11, day, hour).getTime();
  const entry = (path, time, pinned = false) => ({ path, time, pinned });
  const list = [
    entry('pin', at(1, 9), true),
    entry('clock was ahead', at(26, 9)),
    entry('just now', at(25, 0)),
    entry('an hour ago', at(24, 23)),
    entry('yesterday', at(24, 0)),
    entry('before', at(23, 23)),
    entry('from 0.1.0', 0),
  ];
  const groups = groupRecents(list, at(25, 0) + 60_000);
  expect(groups.map((g) => [groupLabel(g.id), g.items.map((r) => r.path)])).toEqual([
    ['Pinned', ['pin']],
    ['Today', ['clock was ahead', 'just now']],
    ['Yesterday', ['an hour ago', 'yesterday']],
    ['Earlier', ['before', 'from 0.1.0']],
  ]);
  expect(groupRecents([], at(25, 0))).toEqual([]);
});
