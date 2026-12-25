import { expect, test } from 'vitest';
import { collapse, diffLines, diffStats } from '../../src/core/diff.js';

const SIGN = { same: ' ', add: '+', del: '-' };
const show = (a, b) => diffLines(a, b).map((r) => SIGN[r.type] + r.text);
const rebuild = (rows, skip) => rows.filter((r) => r.type !== skip).map((r) => r.text).join('\n');

test('shows removed and added lines around what stayed', () => {
  expect(show('a\nb\nc\nd', 'a\nB\nc\nnew\nd')).toEqual([' a', '-b', '+B', ' c', '+new', ' d']);
  expect(show('', 'x')).toEqual(['-', '+x']);
  expect(show('a\na\nb', 'a\nb')).toEqual([' a', '-a', ' b']);
  expect(diffLines('same\n', 'same\n').every((r) => r.type === 'same')).toBe(true);
});

test('line numbers point into each version', () => {
  const rows = diffLines('a\nb\nc', 'a\nc\nd');
  expect(rows.map((r) => [r.a, r.b])).toEqual([[0, 0], [1, null], [2, 1], [null, 2]]);
  expect(diffStats(rows)).toEqual({ added: 1, removed: 1 });
});

test('both versions can be rebuilt from any diff', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 200; i++) {
    const make = () => Array.from({ length: rnd(12) }, () => 'abcd'[rnd(4)]).join('\n');
    const [a, b] = [make(), make()];
    const rows = diffLines(a, b);
    expect([rebuild(rows, 'add'), rebuild(rows, 'del')]).toEqual([a, b]);
  }
});

test('a complete rewrite of a long document stays fast', () => {
  const a = Array.from({ length: 6000 }, (_, i) => `old ${i}`).join('\n');
  const b = Array.from({ length: 6000 }, (_, i) => `new ${i}`).join('\n');
  const started = performance.now();
  expect(diffStats(diffLines(a, b))).toEqual({ added: 6000, removed: 6000 });
  expect(performance.now() - started).toBeLessThan(1500);
});

test('long equal parts fold away', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `l${i}`);
  const rows = collapse(diffLines(lines.join('\n'), lines.with(15, 'changed').join('\n')), 2);
  expect(rows.map((r) => (r.type === 'skip' ? r.count : SIGN[r.type] + r.text))).toEqual([13, ' l13', ' l14', '-l15', '+changed', ' l16', ' l17', 12]);
});
