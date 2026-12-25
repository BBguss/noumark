import { describe, expect, test } from 'vitest';
import { diffLines, joinEol, merge3, moveOffsets, splitEol } from '../src/lines.js';

const apply = (a, b) => {
  const out = [];
  let at = 0;
  for (const h of diffLines(a, b)) {
    out.push(...a.slice(at, h.a0), ...b.slice(h.b0, h.b1));
    at = h.a1;
  }
  return [...out, ...a.slice(at)];
};

/** Repeatable pseudo-random numbers. */
const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe('diffLines', () => {
  test('finds separate changes', () => {
    expect(diffLines([...'abcdef'], [...'aXcdeYf'])).toEqual([
      { a0: 1, a1: 2, b0: 1, b1: 2 },
      { a0: 5, a1: 5, b0: 5, b1: 6 },
    ]);
    expect(diffLines([...'abc'], [...'abc'])).toEqual([]);
  });

  test('always describes how to get from one text to the other', () => {
    const rnd = random(7);
    const lines = () => Array.from({ length: Math.floor(rnd() * 30) }, () => 'abcd'[Math.floor(rnd() * 4)]);
    for (let i = 0; i < 500; i++) {
      const [a, b] = [lines(), lines()];
      expect(apply(a, b)).toEqual(b);
    }
  });

  test('copes with large, completely different texts', () => {
    const a = Array.from({ length: 5000 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 5000 }, (_, i) => `b${i}`);
    expect(apply(a, b)).toEqual(b);
  });
});

describe('merge3', () => {
  const base = 'one\n\ntwo\n\nthree\n';

  test('combines changes in different places', () => {
    expect(merge3(base, 'ONE\n\ntwo\n\nthree\n', 'one\n\ntwo\n\nthree\n\nfour\n')).toBe('ONE\n\ntwo\n\nthree\n\nfour\n');
    expect(merge3(base, base, 'x')).toBe('x');
    expect(merge3(base, 'x', base)).toBe('x');
  });

  test('takes the same change only once', () => {
    expect(merge3(base, 'one\n\n2\n\nthree\n', 'one\n\n2\n\n3\n')).toBe('one\n\n2\n\n3\n');
  });

  test('gives up when both changed the same or neighbouring lines', () => {
    expect(merge3(base, 'one\n\nmine\n\nthree\n', 'one\n\ntheirs\n\nthree\n')).toBeNull();
    expect(merge3('a\nb\nc', 'A\nb\nc', 'a\nB\nc')).toBeNull();
    expect(merge3(base, 'one\n', 'one\n\ntwo!\n\nthree\n')).toBeNull();
  });
});

describe('line endings', () => {
  const edit = (raw, change) => {
    const { text, eols } = splitEol(raw);
    return joinEol(change(text), text, eols).raw;
  };
  const same = (s) => s;

  test('an unchanged file is written back exactly', () => {
    for (const raw of ['', 'a', 'a\r\nb\r\n', 'a\nb\n', 'a\rb\r', 'a\r\nb\nc\rd', '\n\r\n\n']) expect(edit(raw, same)).toBe(raw);
  });

  test('only edited lines change in a file with mixed endings', () => {
    const raw = 'a\r\nb\nc\r\nd\n';
    expect(edit(raw, (s) => s.replace('b', 'B'))).toBe('a\r\nB\nc\r\nd\n');
    expect(edit(raw, (s) => s.replace('c', 'c1\nc2'))).toBe('a\r\nb\nc1\r\nc2\r\nd\n');
    expect(edit(raw, (s) => s.replace('b\n', ''))).toBe('a\r\nc\r\nd\n');
    expect(edit(raw, (s) => s + 'e\n')).toBe(raw + 'e\n');
  });

  test('the endings it returns fit the text it returns', () => {
    const rnd = random(11);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    for (let i = 0; i < 300; i++) {
      let raw = '';
      for (let n = rnd() * 12; n > 0; n--) raw += pick(['a', 'b', '']) + pick(['\n', '\r\n', '\r']);
      const { text, eols } = splitEol(raw);
      const lines = text.split('\n');
      lines.splice(Math.floor(rnd() * lines.length), Math.floor(rnd() * 3), ...pick([[], ['x'], ['x', 'y']]));
      const next = lines.join('\n');
      const joined = joinEol(next, text, eols);
      expect(joined.raw.replace(/\r\n|\r/g, '\n').length, JSON.stringify(raw)).toBeLessThanOrEqual(next.length);
      expect(joinEol(next, next, joined.eols).raw).toBe(joined.raw);
    }
  });
});

test('the cursor stays at its place in the text', () => {
  const at = (before, after) => {
    const [offset] = moveOffsets(before.replace('|', ''), after, [before.indexOf('|')]);
    return after.slice(0, offset) + '|' + after.slice(offset);
  };
  expect(at('a\nb|c\n', 'new\na\nbc\n')).toBe('new\na\nb|c\n');
  expect(at('a|\nb\nc\n', 'a\nb\nX\nc\n')).toBe('a|\nb\nX\nc\n');
  expect(at('a\nold li|ne\nb', 'a\nnew\nb')).toBe('a\nnew|\nb');
  expect(at('a\nb|', 'a')).toBe('a|');
});
