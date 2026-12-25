import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';

// The same walk as Tauri's own drag.js (tauri 2.12, src/window/scripts/drag.js):
// decides from the clicked element upwards whether a press drags the window.
// A double-click maximizes in exactly the same places.
const CLICKABLE = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY']);
const ROLES = new Set(['button', 'link', 'menuitem', 'tab', 'checkbox', 'radio', 'switch', 'option']);

function isClickable(el) {
  return (
    CLICKABLE.has(el.tagName) ||
    (el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false') ||
    (el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1') ||
    ROLES.has(el.getAttribute('role'))
  );
}

function drags(target) {
  for (let el = target; el; el = el.parentElement) {
    const attr = el.getAttribute('data-tauri-drag-region');
    if (isClickable(el) && attr === null) return false;
    if (attr === null) continue;
    if (attr === 'false') return false;
    if (attr === 'deep') return true;
    if (attr === '' || attr === 'true') return el === target;
  }
  return false;
}

const read = (file) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');

let doc;
let bar;
beforeAll(() => {
  doc = new DOMParser().parseFromString(read('index.html'), 'text/html');
  bar = doc.querySelector('#titlebar');
});

describe('dragging the window by its title bar', () => {
  test('works on the bar, both button groups, the title and the strip behind the tabs', () => {
    expect(drags(bar)).toBe(true);
    const groups = [...bar.querySelectorAll(':scope > .tb-group')];
    expect(groups).toHaveLength(2);
    for (const el of [...groups, ...bar.querySelectorAll('#tabs, #doc-title, .tabs-scroll, .drag-gap')]) {
      expect(drags(el), el.id || el.className).toBe(true);
    }
  });

  test('never starts on a button or anything inside one', () => {
    const inside = [...bar.querySelectorAll('button, button *')];
    expect(inside.length).toBeGreaterThan(10);
    for (const el of inside) expect(drags(el), el.id || el.outerHTML).toBe(false);
    // Back and Forward start out disabled and block the drag all the same.
    expect(bar.querySelector('#btn-back').disabled).toBe(true);
  });

  test('never starts on a tab, but a strip behind the tabs always stays free', () => {
    const tab = doc.createElement('div');
    tab.setAttribute('role', 'tab');
    tab.append(doc.createElement('span'));
    bar.querySelector('.tabs-scroll').append(tab);
    expect(drags(tab)).toBe(false);
    expect(drags(tab.firstChild)).toBe(false);
    tab.remove();
    expect(read('src/style.css')).toMatch(/\.drag-gap \{ flex: 1 0 120px;/);
  });

  test('stays possible while Settings is open: the panel starts below the bar', () => {
    const css = read('src/style.css');
    expect(css).toMatch(/#settings \{[^}]*inset: var\(--tb-h\) 0 0 0;/);
  });
});
