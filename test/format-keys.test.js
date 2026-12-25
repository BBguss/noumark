// The formatting toolbar without a mouse.

import { expect, test } from 'vitest';
import { bootApp, tick } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const boot = (text) => bootApp({ files: { [DOC]: text }, open: DOC });
const focused = () => document.activeElement;
const cmd = () => focused().dataset.cmd;
const press = (app, key, o) => app.key(key, o, focused());
const goTo = (app, name) => {
  for (let i = 0; i < 12 && cmd() !== name; i++) press(app, 'ArrowRight');
  expect(cmd()).toBe(name);
};
const selection = () => getSelection().toString();

/** Selects a word the way the keyboard does: find it, close the bar, tap Shift. */
async function select(app, word) {
  Range.prototype.getBoundingClientRect = () => ({ top: 300, bottom: 320, left: 100, right: 200, width: 100, height: 20 });
  app.key('f', { ctrlKey: true });
  app.type(app.$('#find-input'), word);
  press(app, 'Escape');
  expect(selection()).toBe(word);
  expect(app.$('#fmtbar').hidden).toBe(true); // not in the way of who only looked for it
  focused().dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
  expect(app.$('#fmtbar').hidden).toBe(false);
}

test('Tab goes to it, the arrows along it, Esc back to the text', async () => {
  const app = await boot('Some words here.\n');
  await select(app, 'words');
  expect(focused()).toBe(app.$('#scroller'));
  press(app, 'Tab');
  expect(cmd()).toBe('bold');
  const stops = () => [...app.$('#fmtbar').querySelectorAll('.fb-main button')].filter((b) => b.tabIndex === 0).map((b) => b.dataset.cmd);
  expect(stops()).toEqual(['bold']);
  press(app, 'ArrowRight');
  expect(cmd()).toBe('italic');
  press(app, 'End');
  expect(cmd()).toBe('edit');
  press(app, 'ArrowRight');
  expect(cmd()).toBe('bold');
  press(app, 'ArrowLeft');
  press(app, 'ArrowLeft');
  expect(cmd()).toBe('table');
  press(app, 'Home');
  press(app, 'ArrowRight');
  expect(stops()).toEqual(['italic']);

  press(app, 'Escape');
  expect(focused()).toBe(app.$('#scroller'));
  expect([selection(), app.$('#fmtbar').hidden]).toEqual(['words', false]);
  press(app, 'Tab');
  expect(cmd()).toBe('italic'); // where it was
  press(app, 'Tab', { shiftKey: true });
  expect(focused()).toBe(app.$('#scroller'));
  press(app, 'Escape');
  expect([selection(), app.$('#fmtbar').hidden]).toEqual(['', true]);
});

test('the focus stays on the button, so that formats can be combined', async () => {
  const app = await boot('Some words here.\n');
  await select(app, 'words');
  press(app, 'Tab');
  focused().click(); // what Enter and the space bar do
  expect(app.state.source).toBe('Some **words** here.\n');
  expect([cmd(), focused().getAttribute('aria-pressed'), selection()]).toEqual(['bold', 'true', 'words']);
  press(app, 'ArrowRight');
  focused().click();
  expect(app.state.source).toBe('Some ***words*** here.\n');
  expect(cmd()).toBe('italic');
  press(app, 'z', { ctrlKey: true });
  expect(app.state.source).toBe('Some **words** here.\n');
  expect(focused()).toBe(app.$('#scroller')); // the toolbar is gone
});

test('buttons that do nothing here are skipped', async () => {
  const app = await boot('- one item\n');
  await select(app, 'one item');
  press(app, 'Tab');
  press(app, 'End');
  const seen = [];
  for (let i = 0; i < 10; i++) {
    seen.push(cmd());
    press(app, 'ArrowLeft');
  }
  expect(seen).not.toContain('heading');
  expect(seen).toContain('quote');
});

test('its menus work with the keyboard, and choosing gives the focus to the text', async () => {
  const app = await boot('Some words here.\n');
  await select(app, 'words');
  press(app, 'Tab');
  goTo(app, 'heading');
  expect([focused().getAttribute('aria-haspopup'), focused().getAttribute('aria-expanded')]).toEqual(['menu', 'false']);
  focused().click();
  expect(app.$('[data-cmd="heading"]').getAttribute('aria-expanded')).toBe('true');
  press(app, 'Escape');
  expect(cmd()).toBe('heading');
  await tick(310); // a second click right after closing would only close it
  focused().click();
  press(app, 'ArrowDown');
  press(app, 'ArrowDown');
  expect(focused().textContent).toBe('Heading 2');
  press(app, 'Enter');
  expect(app.state.source).toBe('## Some words here.\n');
  expect(focused()).toBe(app.$('#scroller'));
});

test('a menu that was opened with the mouse stays open', async () => {
  const app = await boot('Some words here.\n');
  await select(app, 'words');
  const button = app.$('[data-cmd="heading"]');
  button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  button.click();
  await tick(5);
  const item = [...document.querySelectorAll('[role="menuitemradio"]')].find((i) => i.textContent === 'Heading 1');
  expect(item).toBeTruthy();
  // A press on it must not take the selection away.
  expect(item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  item.click();
  expect(app.state.source).toBe('# Some words here.\n');
});

test('the field for a link gives the focus back', async () => {
  const app = await boot('Some words here.\n');
  await select(app, 'words');
  press(app, 'Tab');
  goTo(app, 'link');
  focused().click();
  expect(focused()).toBe(app.$('.fb-form input'));
  app.$('[data-form="ok"]').focus();
  press(app, 'Escape');
  expect([cmd(), selection()]).toEqual(['link', 'words']);
  focused().click();
  focused().value = 'b.md';
  press(app, 'Enter');
  expect(app.state.source).toBe('Some [words](b.md) here.\n');
  expect([cmd(), app.$('#fmtbar').hidden]).toEqual(['link', false]);
});

test('Tab goes its usual way without the toolbar, and from other places', async () => {
  const app = await boot('Some words here.\n');
  const usual = () => focused().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(usual()).toBe(true);
  await select(app, 'words');
  app.$('#btn-settings').focus();
  expect(usual()).toBe(true);
});
