import { expect, test } from 'vitest';
import * as D from '../../src/core/documents.js';
import { state } from '../../src/state.js';

const titles = (s) => s.docs.map((d) => d.title).join(' ');
const open = (...names) => names.reduce((s, n) => D.openPath(s, `C:\\n\\${n}.md`), D.emptyDocuments());
const id = (s, name) => s.docs.find((d) => d.title === `${name}.md`).id;

test('a file opens next to the active tab and only once', () => {
  let s = open('a', 'b', 'c');
  s = D.activate(s, id(s, 'a'));
  s = D.openPath(s, 'C:\\n\\d.md');
  expect(titles(s)).toBe('a.md d.md b.md c.md');
  s = D.openPath(s, 'c:/N/B.md');
  expect(s.docs).toHaveLength(4);
  expect(D.activeDoc(s).title).toBe('b.md');
});

test('closing the active tab goes back to the one used before it', () => {
  let s = open('a', 'b', 'c');
  s = D.activate(s, id(s, 'a'));
  s = D.activate(s, id(s, 'c'));
  s = D.close(s, s.active);
  expect(D.activeDoc(s).title).toBe('a.md');
  s = D.close(s, id(s, 'b'));
  expect(D.activeDoc(s).title).toBe('a.md');
  s = D.close(s, s.active);
  expect([s.docs, s.active]).toEqual([[], null]);
  s = D.reopenClosed(D.reopenClosed(D.reopenClosed(D.reopenClosed(s))));
  expect(titles(s)).toBe('a.md b.md c.md');
});

test('close others, close to the right, move and step', () => {
  const s = open('a', 'b', 'c', 'd');
  expect(titles(D.closeOthers(s, id(s, 'b')))).toBe('b.md');
  expect(titles(D.closeToTheRight(s, id(s, 'b')))).toBe('a.md b.md');
  expect(titles(D.move(s, id(s, 'd'), 0))).toBe('d.md a.md b.md c.md');
  expect(titles(D.move(s, id(s, 'a'), 99))).toBe('b.md c.md d.md a.md');
  expect(D.activeDoc(D.step(s, 1)).title).toBe('a.md');
  expect(D.activeDoc(D.step(D.step(s, 1), -1)).title).toBe('d.md');
  expect(D.byRecent(D.activate(s, id(s, 'b'))).map((d) => d.title)).toEqual(['b.md', 'd.md', 'c.md', 'a.md']);
});

test('new documents get the lowest free number and a path after Save As', () => {
  let s = D.openUntitled(D.openUntitled(D.emptyDocuments()));
  expect(s.docs.map((d) => d.untitled)).toEqual([1, 2]);
  s = D.setPath(s, s.docs[0].id, 'C:\\n\\saved.md');
  expect(s.docs[0]).toMatchObject({ title: 'saved.md', untitled: null });
  expect(D.nextUntitled(s)).toBe(1);
  s = D.renamePath(s, 'c:\\N\\SAVED.md', 'C:\\n\\new.md');
  expect(s.docs[0].title).toBe('new.md');
});

test('tabs follow a renamed folder, closed ones too', () => {
  let s = open('docs\\a', 'docs\\sub\\b', 'docs2\\c');
  s = D.close(s, id(s, 'a'));
  s = D.renamePath(s, 'c:/n/DOCS', 'C:\\n\\new');
  expect(s.docs.map((d) => d.path)).toEqual(['C:\\n\\new\\sub\\b.md', 'C:\\n\\docs2\\c.md']);
  expect(D.activeDoc(D.reopenClosed(s)).path).toBe('C:\\n\\new\\a.md');
  expect(D.movedPath(null, 'C:\\n', 'C:\\m')).toBeNull();
});

test('a session restores tabs, order, active tab and drafts', () => {
  let s = open('a', 'b');
  s = D.update(s, id(s, 'a'), { view: { mode: 'edit', scroll: 40 } });
  s = D.openUntitled(s, { draft: 'x1', title: 'Plan' });
  s = D.openUntitled(s);
  s = D.activate(s, id(s, 'a'));
  const stored = JSON.parse(JSON.stringify(D.toSession(s)));
  expect(stored.docs).toHaveLength(3);
  const r = D.fromSession(stored);
  expect(r.docs.map((d) => d.title)).toEqual(['a.md', 'b.md', 'Plan']);
  expect(D.activeDoc(r)).toMatchObject({ title: 'a.md', view: { mode: 'edit', scroll: 40 } });
  expect(r.docs[2]).toMatchObject({ draft: 'x1', dirty: true, untitled: 1 });
  expect(D.fromSession(stored, { hasDraft: () => false }).docs).toHaveLength(2);
});

test('a missing or damaged session gives an empty state', () => {
  for (const bad of [undefined, null, 5, [], {}, { v: 2, docs: [] }, { v: 1 }, { v: 1, docs: [null, 3, {}, { path: 7 }], active: 9 }]) {
    expect(D.fromSession(bad)).toEqual(D.emptyDocuments());
  }
  const s = D.fromSession({ v: 1, docs: [{ path: 'C:\\a.md' }, { path: 'c:/A.md' }], active: 1 });
  expect(titles(s)).toBe('a.md');
});

test('a buffer moves everything that belongs to the document', () => {
  const app = { ...state, path: 'C:\\a.md', source: 'text', root: 'C:\\' };
  const buffer = D.takeBuffer(app);
  expect(Object.keys(buffer).concat(D.WINDOW_FIELDS).sort()).toEqual(Object.keys(state).sort());
  Object.assign(app, { path: 'C:\\b.md', source: 'other', root: 'C:\\new' });
  D.putBuffer(app, buffer);
  expect(app).toMatchObject({ path: 'C:\\a.md', source: 'text', root: 'C:\\new' });
});
