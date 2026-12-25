import { beforeEach, expect, test } from 'vitest';
import { store } from '../../src/prefs.js';
import { MAX_RECENT, clearRecents, loadRecents, removeRecent, renameRecent, setPinned, touchRecent } from '../../src/core/recents.js';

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
  for (let i = 1; i <= 30; i++) touchRecent(`C:\\${i}.md`, i);
  expect(loadRecents()).toHaveLength(MAX_RECENT + 1);
  expect(paths().slice(0, 2)).toEqual(['*C:\\keep.md', 'C:\\30.md']);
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
