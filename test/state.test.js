import { expect, test } from 'vitest';
import { current, isOpen, newDocument, setCurrent, setSource, state } from '../src/state.js';

test('state has the fields of the document on screen, and work on another one leaves it alone', () => {
  const a = current();
  state.root = 'C:\\notes';
  state.path = 'C:\\notes\\a.md';
  setSource('one');
  expect(a).toMatchObject({ path: 'C:\\notes\\a.md', source: 'one' });

  setCurrent(newDocument());
  expect(state).toMatchObject({ path: null, source: '', root: 'C:\\notes' });
  a.source = 'two';
  expect(state.source).toBe('');
  expect([isOpen(), isOpen(a)]).toEqual([false, true]);

  setCurrent(a);
  expect({ ...state }).toMatchObject({ ...a, source: 'two', root: 'C:\\notes' });
});

test('knows when the user removed all text', () => {
  setSource('\n');
  expect(current().emptied).toBe(true);
  setSource('x\n');
  expect(current().emptied).toBe(false);
});
