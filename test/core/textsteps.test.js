import { expect, test } from 'vitest';
import { addStep, noSteps, takeStep } from '../../src/core/textsteps.js';

const shown = (s) => s.texts[s.at];

test('goes back and forward through whole texts', () => {
  let s = addStep(noSteps(), 'a', 'b');
  s = addStep(s, 'b', 'c');
  expect(takeStep(s, 'c', 1)).toBeNull();
  s = takeStep(s, 'c', -1);
  expect(shown(s)).toBe('b');
  s = takeStep(s, 'b', -1);
  expect(shown(s)).toBe('a');
  expect(takeStep(s, 'a', -1)).toBeNull();
  expect(shown(takeStep(s, 'a', 1))).toBe('b');
});

test('what was typed in between is a step too, and waits for the undo of the field', () => {
  let s = addStep(noSteps(), 'a', 'b');
  expect(takeStep(s, 'b typed', -1)).toBeNull();
  s = addStep(s, 'b typed', 'c');
  s = takeStep(s, 'c', -1);
  expect(shown(s)).toBe('b typed');
  expect(shown(takeStep(s, 'b typed', -1))).toBe('b');
});

test('a new change after going back drops the steps forward, and old texts go', () => {
  let s = addStep(noSteps(), 'a', 'b');
  s = addStep(takeStep(s, 'b', -1), 'a', 'c');
  expect(s.texts).toEqual(['a', 'c']);
  expect(takeStep(noSteps(), '', -1)).toBeNull();
  for (let i = 0; i < 30; i++) s = addStep(s, s.texts.at(-1), String(i));
  expect(s.texts).toHaveLength(10);
  expect(shown(s)).toBe('29');
});
