// The table tools of reading mode.

import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const TABLE = '| Name | Price |\n| --- | --- |\n| Tea | 12 |\n| Milk | 9 |';
const boot = (text = `# List\n\n${TABLE}\n\nEnd`, more = {}) => bootApp({ files: { [FILE]: text }, open: FILE, ...more });

async function openTools(app) {
  app.$('#doc table').dispatchEvent(new Event('pointerover', { bubbles: true }));
  app.$('#handle-table').click();
  await until(() => app.$('#tablebar') && !app.$('#tablebar').hidden);
}
const press = (app, cmd) => app.$(`#tablebar [data-cmd="${cmd}"]`).click();
async function pick(app, cmd, label) {
  await tick(310); // a press that closed a menu does not open it again
  press(app, cmd);
  [...document.querySelectorAll('.menu-item')].find((b) => b.textContent === label).click();
}
const table = (app) => app.state.source.split('\n').slice(2, -2).join('\n');
const cell = (app) => app.$('.picked .picked')?.textContent;

test('the handle opens the tools at the first cell, and Esc closes them', async () => {
  const app = await boot();
  expect(app.$('#handle-table').hidden).toBe(true);
  await openTools(app);
  expect(cell(app)).toBe('Tea');
  expect(app.$('#tablebar [role="status"]').textContent).toBe('Row 2, column 1');
  app.key('Escape');
  expect(app.$('#tablebar').hidden).toBe(true);
  expect(app.$('.picked')).toBeNull();
  expect(app.state.source).toContain(TABLE);
});

test('works from the keyboard', async () => {
  const app = await boot();
  const el = app.$('#doc table');
  expect(el.tabIndex).toBe(0);
  el.focus();
  app.key('Enter', {}, el);
  await until(() => app.$('#tablebar') && !app.$('#tablebar').hidden);
  app.key('ArrowRight', {}, el);
  app.key('ArrowDown', {}, el);
  app.key('ArrowDown', {}, el);
  expect(cell(app)).toBe('9');
  app.key('Enter', {}, el);
  expect(document.activeElement.dataset.cmd).toBe('row');
  app.key('ArrowRight', {}, document.activeElement);
  expect(document.activeElement.dataset.cmd).toBe('column');
  app.key('Escape', {}, document.activeElement);
  expect(document.activeElement).toBe(el);
});

test('rows are added, moved and deleted, and the chosen cell follows its text', async () => {
  const app = await boot();
  await openTools(app);
  await pick(app, 'row', 'Move down');
  expect(table(app)).toBe('| Name | Price |\n| --- | --- |\n| Milk | 9 |\n| Tea | 12 |');
  expect(cell(app)).toBe('Tea');
  await pick(app, 'row', 'Insert row below');
  expect(table(app).endsWith('| Tea | 12 |\n|  |  |')).toBe(true);
  expect(cell(app)).toBe('');
  await pick(app, 'row', 'Delete row');
  expect(cell(app)).toBe('Tea');
  app.key('z', { ctrlKey: true });
  app.key('z', { ctrlKey: true });
  app.key('z', { ctrlKey: true });
  expect(app.state.source).toContain(TABLE);
  await until(() => app.$('.picked .picked')); // still open after undoing
});

test('columns are aligned, moved and sorted', async () => {
  const app = await boot();
  await openTools(app);
  app.$('#doc td:nth-child(2)').click();
  expect(cell(app)).toBe('12');
  press(app, 'right');
  expect(table(app)).toContain('| --- | --: |');
  expect(app.$('#tablebar [data-cmd="right"]').getAttribute('aria-pressed')).toBe('true');
  await pick(app, 'sort', 'A to Z, small to large');
  expect(table(app)).toContain('| Milk | 9 |\n| Tea | 12 |');
  await pick(app, 'column', 'Move left');
  expect(table(app)).toContain('| Price | Name |\n| --: | --- |');
  await pick(app, 'column', 'Insert column right');
  expect(table(app)).toContain('| Price | Column | Name |');
});

test('a deleted table comes back with Ctrl+Z', async () => {
  const app = await boot();
  await openTools(app);
  press(app, 'delete');
  expect(app.state.source).toBe('# List\n\nEnd');
  expect(app.$('#tablebar').hidden).toBe(true);
  expect(app.$('#toast').textContent).toMatch(/Ctrl\+Z/);
  app.key('z', { ctrlKey: true });
  expect(app.state.source).toContain(TABLE);
});

test('a table in a quote keeps its marks', async () => {
  const app = await boot(`> [!NOTE]\n> ${TABLE.replaceAll('\n', '\n> ')}\n\nEnd`);
  await openTools(app);
  await pick(app, 'row', 'Delete row');
  expect(app.state.source).toBe('> [!NOTE]\n> | Name | Price |\n> | --- | --- |\n> | Milk | 9 |\n\nEnd');
});

test('what comes right after a table is not a part of it', async () => {
  for (const after of ['# Costs | 2024', '> a | b', '- a | b', '1. a | b', '<div>a | b</div>\n\nmore', '***', '```\na | b\n```']) {
    const app = await boot(`${TABLE}\n${after}`);
    await openTools(app);
    await pick(app, 'sort', 'A to Z, small to large');
    expect(app.state.source, after).toBe(`| Name | Price |\n| --- | --- |\n| Milk | 9 |\n| Tea | 12 |\n${after}`);
    press(app, 'delete');
    expect(app.state.source, after).toBe(after);
  }
}, 20000);

test('a row without a line between its cells is one', async () => {
  const app = await boot('a | b\n--|--\nz | 1\nlast\nb | 2');
  await openTools(app);
  await pick(app, 'sort', 'A to Z, small to large');
  expect(app.state.source).toBe('| a | b |\n| --- | --- |\n| b | 2 |\n| last |  |\n| z | 1 |');
});

test('a table that starts on the line of a list item stays as it is', async () => {
  for (const text of ['1. a | b\n   --|--\n   c | d', '- a | b\n  --|--\n  c | d', '> * a | b\n>   --|--\n>   c | d']) {
    const app = await boot(text);
    app.$('#doc table').dispatchEvent(new Event('pointerover', { bubbles: true }));
    app.$('#handle-table').click();
    await until(() => app.$('#toast').textContent === 'This table can only be changed in the source editor');
    expect(app.$('#tablebar')?.hidden ?? true).toBe(true);
  }
});

test('no tools for read-only files, in the editor and for HTML tables', async () => {
  const app = await boot(undefined, { files: { [FILE]: { text: TABLE, readOnly: 'file' } } });
  app.$('#doc table').dispatchEvent(new Event('pointerover', { bubbles: true }));
  expect(app.$('#handle-table').hidden).toBe(true);
  expect(app.$('#doc table').hasAttribute('tabindex')).toBe(false);

  const other = await boot('<table><tr><td>x</td></tr></table>');
  other.$('#doc table').dispatchEvent(new Event('pointerover', { bubbles: true }));
  expect(other.$('#handle-table').hidden).toBe(true);

  const third = await boot();
  await openTools(third);
  third.key('e', { ctrlKey: true });
  expect(third.$('#tablebar').hidden).toBe(true);
  expect(third.$('#doc table').hasAttribute('tabindex')).toBe(false);
});

test('the table of contents is brought up to date from the palette', async () => {
  const app = await boot('# Title\n\n<!-- toc -->\n\n- [Old](#old)\n\n<!-- /toc -->\n\n## New part\n');
  app.key('k', { ctrlKey: true, shiftKey: true });
  app.type(app.$('#palette-input'), '>update the table');
  app.key('Enter', {}, app.$('#palette-input'));
  await until(() => app.state.source.includes('- [New part](#new-part)'));
  expect(app.state.source).not.toContain('Old');
});
