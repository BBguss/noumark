// Keyboard, screen reader and contrast.

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { ACCENTS, DARK, LIGHT, accentColor, applyPalette, contrast } from '../src/theme.js';
import { bootApp, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const FILES = { [DOC]: '# One\n\n- [ ] first `x`\n- [ ] second\n\n## Two\n', 'C:\\notes\\b.md': 'b\n', 'C:\\notes\\sub\\c.md': 'c\n', 'C:\\notes\\sub\\d.md': 'd\n' };
const css = ['style.css', 'panel.css'].map((f) => fs.readFileSync(path.join(import.meta.dirname, '../src', f), 'utf8')).join('\n');

const boot = async (o) => {
  const app = await bootApp({ files: FILES, open: DOC, ...o });
  await until(() => app.$('.t-dir') || !app.state.path);
  return app;
};
const press = (app, key, o) => app.key(key, o, document.activeElement);

describe('contrast', () => {
  test('is measured as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  test.each([...Object.entries(LIGHT), ...Object.entries(DARK)])('text can be read in %s', (id, p) => {
    for (const text of ['text', 'text2', 'muted', 'faint']) {
      for (const bg of ['bg', 'surface', 'code']) expect(contrast(p[text], p[bg]), `${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    const root = document.createElement('div');
    for (const accent of [...Object.keys(ACCENTS), '#ffee00', '#000000', '#ffffff']) {
      const dark = id in DARK;
      applyPalette(root, dark, id, accent.startsWith('#') ? accent : accentColor(accent, '', dark));
      const color = root.style.getPropertyValue('--accent-text');
      for (const bg of ['bg', 'surface']) expect(contrast(color, p[bg]), `${accent} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#ffffff', root.style.getPropertyValue('--accent-fill')), `button in ${accent}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Code is coloured by the style sheet, not by the themes.
  test.each([...Object.entries(LIGHT), ...Object.entries(DARK)])('code can be read in %s', (id, p) => {
    const colors = { light: {}, dark: {} };
    for (const [, selectors, color] of css.matchAll(/^((?:\[data-theme='dark'\] )?\.hljs-[^{]*)\{ color: (#\w{6});/gm)) {
      for (const s of selectors.split(',')) colors[s.includes('dark') ? 'dark' : 'light'][s.trim().split(' ').at(-1)] = color;
    }
    expect(Object.keys(colors.light).length).toBeGreaterThan(20);
    for (const [name, light] of Object.entries(colors.light)) {
      const color = id in DARK ? colors.dark[name] : light;
      expect(contrast(color, p.code), `${name} ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('the colours of the first paint are those of the default themes', () => {
    const [light, dark] = [css.match(/:root \{([\s\S]*?)\}/)[1], css.match(/:root\[data-theme='dark'\] \{([\s\S]*?)\}/)[1]];
    for (const [block, p] of [[light, LIGHT.paper], [dark, DARK.graphite]]) {
      for (const k of ['muted', 'faint']) expect(block).toContain(`--${k}: ${p[k]};`);
    }
  });
});

test('every control has a name', async () => {
  const app = await boot({ prefs: { lang: 'id' } });
  app.key(',', { ctrlKey: true });
  app.key('k', { ctrlKey: true });
  app.key('f', { ctrlKey: true });
  const nameOf = (el) => {
    const text = (el.closest('label') ?? el).textContent.replace(/[\uE000-\uF8FF\s]/g, '');
    return el.getAttribute('aria-label') || (el.matches('input, textarea') && !el.closest('label') ? '' : text) || el.title;
  };
  const nameless = [...document.querySelectorAll('button:not([hidden]), input, textarea, a[href], [role="tree"], [role="listbox"], [role="dialog"], [role="toolbar"], [role="separator"][tabindex]')].filter((el) => !nameOf(el)).map((el) => el.outerHTML);
  expect(nameless).toEqual([]);
  // The window buttons show characters of an icon font.
  expect(app.$('#win-close').getAttribute('aria-label')).toBe('Tutup');
  expect(app.$('#toast').getAttribute('role')).toBe('status');
});

test('the file tree works with the keyboard', async () => {
  const app = await boot();
  const at = () => document.activeElement.textContent;
  const items = () => [...app.$('#tree').querySelectorAll('[role="treeitem"]')];
  expect(app.$('#tree').getAttribute('role')).toBe('tree');
  expect(items().filter((i) => i.tabIndex === 0).map((i) => i.textContent)).toEqual(['a']);
  items().find((i) => i.tabIndex === 0).focus();
  press(app, 'Home');
  expect(at()).toBe('sub');
  expect(document.activeElement.getAttribute('aria-expanded')).toBe('false');
  press(app, 'ArrowRight');
  expect(at()).toBe('sub');
  expect(document.activeElement.getAttribute('aria-expanded')).toBe('true');
  press(app, 'ArrowRight');
  press(app, 'ArrowDown');
  expect(at()).toBe('d');
  expect(document.activeElement.getAttribute('aria-level')).toBe('2');
  press(app, 'ArrowLeft');
  expect(at()).toBe('sub');
  press(app, 'ArrowLeft');
  expect(items()).toHaveLength(3);
  press(app, 'End');
  expect(at()).toBe('b');
  press(app, 'Enter');
  await until(() => app.state.path === 'C:\\notes\\b.md');
  await until(() => items().find((i) => i.getAttribute('aria-selected') === 'true')?.textContent === 'b');
  expect(at()).toBe('b');
});

test('the command palette tells which entry is active, and gives the focus back', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  const source = document.activeElement;
  expect(source.id).toBe('source');
  press(app, 'k', { ctrlKey: true });
  const input = document.activeElement;
  expect(input.getAttribute('role')).toBe('combobox');
  const active = () => document.getElementById(input.getAttribute('aria-activedescendant'));
  expect(app.$('#palette-list').getAttribute('role')).toBe('listbox');
  const first = active().textContent;
  expect(active().getAttribute('aria-selected')).toBe('true');
  press(app, 'ArrowDown');
  expect(active().textContent).not.toBe(first);
  press(app, 'Tab');
  expect(document.activeElement).toBe(input);
  press(app, 'Escape');
  expect(document.activeElement).toBe(source);
});

test('settings and find take the focus and give it back', async () => {
  const app = await boot();
  app.$('#btn-settings').focus();
  press(app, ',', { ctrlKey: true });
  await until(() => document.activeElement.closest('.settings-card'));
  expect(app.$('[data-set="theme"][data-val="system"]').getAttribute('aria-pressed')).toBe('true');
  press(app, 'Escape');
  expect(document.activeElement.id).toBe('btn-settings');
  press(app, 'f', { ctrlKey: true });
  expect(document.activeElement.id).toBe('find-input');
  press(app, 'Escape');
  expect(document.activeElement.id).toBe('btn-settings');
});

test('the document has the focus, so the arrow keys scroll it', async () => {
  const app = await boot();
  expect(document.activeElement).toBe(app.$('#scroller'));
  const file = [...app.$('#tree').children].find((i) => i.textContent === 'b');
  file.focus();
  file.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  await until(() => app.state.path.endsWith('b.md'));
  expect(document.activeElement).toBe(app.$('#scroller'));
});

test('the side panels can be resized with the keyboard', async () => {
  const app = await boot({ prefs: { sideW: 300 } });
  const [side, toc] = [app.$('#rz-side'), app.$('#rz-toc')];
  const width = (name) => document.documentElement.style.getPropertyValue(name);
  const now = (el) => ['valuenow', 'valuemin', 'valuemax', 'valuetext'].map((a) => el.getAttribute(`aria-${a}`));
  for (const el of [side, toc]) {
    expect([el.getAttribute('role'), el.getAttribute('aria-orientation'), el.tabIndex]).toEqual(['separator', 'vertical', 0]);
    expect(document.getElementById(el.getAttribute('aria-controls')).contains(el)).toBe(true);
  }
  expect(now(side)).toEqual(['300', '180', '520', '300 px']);
  expect(now(toc)).toEqual(['232', '160', '440', '232 px']);

  side.focus();
  press(app, 'ArrowRight');
  expect([width('--side-w'), now(side)[0], localStorage.getItem('noumark.sideW')]).toEqual(['310px', '310', '310']);
  press(app, 'ArrowLeft');
  press(app, 'ArrowLeft');
  expect(now(side)[3]).toBe('290 px');
  press(app, 'End');
  press(app, 'ArrowRight');
  expect(now(side)[0]).toBe('520');
  press(app, 'Home');
  expect(width('--side-w')).toBe('180px');
  press(app, 'Enter'); // like a double-click
  expect(now(side)[0]).toBe('264');
  expect(document.activeElement).toBe(side);

  // The outline is on the right: its edge goes the other way.
  toc.focus();
  press(app, 'ArrowLeft');
  expect(width('--toc-w')).toBe('242px');
  press(app, 'ArrowRight', { altKey: true }); // "forward", not a size
  expect(now(toc)[0]).toBe('242');
});

test('dragging the edge of a side panel tells its width too', async () => {
  const app = await boot();
  const el = app.$('#rz-side');
  el.setPointerCapture = () => {};
  const at = (type, clientX) => el.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true, cancelable: true }));
  at('pointerdown', 264);
  at('pointermove', 330);
  at('pointerup', 330);
  expect([el.getAttribute('aria-valuenow'), localStorage.getItem('noumark.sideW')]).toEqual(['330', '330']);
});

test('a task can be ticked with the keyboard, again and again', async () => {
  const app = await boot();
  const task = () => app.$('#doc').querySelectorAll('.task')[1];
  expect(app.$('#doc .task').getAttribute('aria-label')).toBe('first x');
  task().focus();
  document.activeElement.click(); // what the space bar does
  expect(task().checked).toBe(true);
  expect(document.activeElement).toBe(task());
  press(app, 'z', { ctrlKey: true });
  expect(task().checked).toBe(false);
});

describe('styles', () => {
  const shows = (el) => getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';

  test('closed panels are out of reach of the Tab key, and switches are not', async () => {
    const app = await boot();
    document.head.insertAdjacentHTML('beforeend', '<style></style>');
    document.head.lastChild.textContent = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    expect([shows(app.$('#side-filter')), shows(app.$('#toc')), shows(app.$('#source'))]).toEqual([true, true, false]);
    app.key('b', { ctrlKey: true });
    app.key('\\', { ctrlKey: true });
    app.key('e', { ctrlKey: true });
    expect([shows(app.$('#side-filter')), shows(app.$('#toc')), shows(app.$('#source'))]).toEqual([false, false, true]);
    expect([shows(app.$('#rz-side')), shows(app.$('#rz-toc'))]).toEqual([false, false]);
    app.key(',', { ctrlKey: true });
    await until(() => app.$('[data-check="sidebar"]'));
    expect(shows(app.$('[data-check="sidebar"]'))).toBe(true);
  });

  const { matchMedia } = globalThis;
  afterEach(() => (globalThis.matchMedia = matchMedia));
  test('less motion, when Windows is set to that', async () => {
    globalThis.matchMedia = (q) => ({ matches: q.includes('reduced-motion'), addEventListener() {} });
    const app = await boot();
    let how;
    app.$('#scroller').scrollTo = (o) => (how = o.behavior);
    app.$('#toc a').click();
    expect(how).toBe('auto');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
