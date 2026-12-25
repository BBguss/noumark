import { expect, test } from 'vitest';
import { applyToTextarea, expand, findAll, isValid, minimalEdit, nearest, replaceAll, replaceNext } from '../../src/core/findreplace.js';

const spans = (text, q) => findAll(text, q).matches.map((m) => text.slice(m.start, m.end) + '@' + m.start);

test('plain text, case and whole words', () => {
  expect(spans('a.b A.B axb', { text: 'a.b' })).toEqual(['a.b@0', 'A.B@4']);
  expect(spans('a.b A.B', { text: 'a.b', caseSensitive: true })).toEqual(['a.b@0']);
  expect(spans('cat concat cat_ cat, kucing', { text: 'cat', wholeWord: true })).toEqual(['cat@0', 'cat@16']);
  expect(spans('élan lan', { text: 'lan', wholeWord: true })).toEqual(['lan@5']);
  expect(spans('C++ and C', { text: 'C++' })).toEqual(['C++@0']);
  expect(findAll('abc', { text: '' }).matches).toEqual([]);
});

test('regular expressions, also empty matches and lenient escapes', () => {
  expect(spans('a1 b22', { text: '\\d+', regex: true })).toEqual(['1@1', '22@4']);
  expect(spans('x\ny\n', { text: '^', regex: true })).toEqual(['@0', '@2', '@4']);
  expect(spans('a-b', { text: 'a\\-b', regex: true })).toEqual(['a-b@0']);
  expect(spans('😀😀', { text: '(?:)', regex: true })).toEqual(['@0', '@2', '@4']);
  expect(isValid({ text: '(', regex: true })).toBe(false);
  expect(isValid({ text: '(' })).toBe(true);
  expect(findAll('aaaa', { text: 'a' }, 2)).toMatchObject({ more: true });
});

test('the nearest match wraps around in both directions', () => {
  const { matches } = findAll('x x x', { text: 'x' });
  expect([nearest(matches, 1), nearest(matches, 5), nearest(matches, 3, true), nearest(matches, 0, true), nearest([], 0)]).toEqual([1, 0, 1, 2, -1]);
});

test('replace all takes text literally and expands groups for a regex', () => {
  expect(replaceAll('a a', { text: 'a' }, '$& \\n')).toEqual({ text: '$& \\n $& \\n', count: 2 });
  expect(replaceAll('john smith', { text: '(\\w+) (\\w+)', regex: true }, '$2, $1$$ $&').text).toBe('smith, john$ john smith');
  expect(replaceAll('2026-12', { text: '(?<y>\\d+)-(?<m>\\d+)', regex: true }, '$<m>/$<y>\\t$<no>').text).toBe('12/2026\t$<no>');
  expect(replaceAll('one\ntwo', { text: '^', regex: true }, '> ').text).toBe('> one\n> two');
  expect(expand('$10 $3', Object.assign(['x', 'y'], {}), true)).toBe('y0 $3');
});

test('replace one at a time moves on and does not match its own result', () => {
  const q = { text: 'a' };
  let r = replaceNext('a b a', q, 'aa', 0, 0);
  expect(r).toMatchObject({ count: 0, selection: [0, 1] });
  r = replaceNext('a b a', q, 'aa', ...r.selection);
  expect(r).toMatchObject({ text: 'aa b a', count: 1, selection: [5, 6] });
  r = replaceNext('x\ny', { text: '^', regex: true }, '- ', 0, 0);
  expect(r).toMatchObject({ text: '- x\ny', selection: [4, 4] });
});

test('the smallest edit never cuts a character in half', () => {
  expect(minimalEdit('hello world', 'hello big world')).toEqual({ start: 6, end: 6, text: 'big ' });
  expect(minimalEdit('aaa', 'aa')).toEqual({ start: 2, end: 3, text: '' });
  expect(minimalEdit('x😀y', 'x😁y')).toEqual({ start: 1, end: 3, text: '😁' });
  for (const [a, b] of [['', 'x'], ['x', ''], ['abcabc', 'abc'], ['same', 'same']]) {
    const e = minimalEdit(a, b);
    expect(a.slice(0, e.start) + e.text + a.slice(e.end)).toBe(b);
  }
});

test('a textarea gets one typed change, or a plain one with an input event', () => {
  const ta = document.body.appendChild(document.createElement('textarea'));
  ta.value = 'one two one';
  let events = 0;
  ta.addEventListener('input', () => events++);
  applyToTextarea(ta, '1 two 1', [0, 1]);
  expect([ta.value, events, ta.selectionStart, ta.selectionEnd]).toEqual(['1 two 1', 1, 0, 1]);

  const typed = [];
  document.execCommand = (cmd, _, text) => {
    typed.push([cmd, text, ta.selectionStart, ta.selectionEnd]);
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    return true;
  };
  applyToTextarea(ta, '1 three 1');
  applyToTextarea(ta, '1 three 1');
  delete document.execCommand;
  expect(typed).toEqual([['insertText', 'hree', 3, 5]]);
  expect(events).toBe(1);
});
