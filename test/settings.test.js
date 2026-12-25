// The three pages of the settings.

import { expect, test } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const stored = (key) => JSON.parse(localStorage.getItem(`noumark.${key}`));

async function boot(page, o = {}) {
  const app = await bootApp({ files: { [DOC]: 'text\n' }, open: DOC, ...o });
  app.key(',', { ctrlKey: true });
  await until(() => app.$('.set-head'));
  if (page) app.$(`[data-page="${page}"]`).click();
  return app;
}
const change = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

test('three pages; the last one used comes back, and a page is one key press away', async () => {
  const app = await boot();
  const pages = [...document.querySelectorAll('[data-page]')];
  expect(pages.map((b) => b.textContent)).toEqual(['Look', 'Editing', 'General']);
  expect(pages[0].getAttribute('aria-pressed')).toBe('true');
  expect(app.$('[data-set="theme"]')).toBeTruthy();
  app.$('[data-page="editing"]').focus();
  app.$('[data-page="editing"]').click();
  expect(app.$('[data-set="theme"]')).toBeNull();
  expect(document.activeElement.dataset.page).toBe('editing');
  app.key('Escape');
  expect(app.$('#settings').hidden).toBe(true);
  app.key(',', { ctrlKey: true });
  await until(() => !app.$('#settings').hidden);
  expect(app.$('[data-page="editing"]').getAttribute('aria-pressed')).toBe('true');
});

test('spellcheck applies at once', async () => {
  const app = await boot('editing');
  expect(app.$('#source').spellcheck).toBe(true);
  app.$('[data-check="spellcheck"]').click();
  expect(app.$('#source').spellcheck).toBe(false);
  expect(stored('spellcheck')).toBe(false);
});

test('the folder for pictures takes only a name Windows allows', async () => {
  const app = await boot('editing');
  const input = app.$('[data-text="imageFolder"]');
  const hint = () => app.$('#set-folder-hint').textContent;
  expect(input.value).toBe('assets');
  for (const bad of ['..\\up', 'a/b', 'C:', 'x.', 'con', 'NUL.txt', '..']) {
    input.value = bad;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(input.value).toBe('assets');
    expect(input.getAttribute('aria-invalid')).toBe('false');
  }
  change(input, ' <b>pics</b> ');
  expect(input.value).toBe('assets');
  change(input, ' my pics ');
  expect(stored('imageFolder')).toBe('my pics');
  expect(hint()).toContain('my pics');
  change(input, '');
  expect(stored('imageFolder')).toBe('');
  expect(hint()).toContain('right next to');
});

test('version history: how many, how long, and deleting all of them only after asking', async () => {
  let cleared = 0;
  const app = await boot('editing', { commands: { history_clear: () => void cleared++ } });
  const out = () => app.$('[data-out="historyVersions"]').textContent;
  expect(out()).toBe('50');
  change(app.$('[data-range="historyVersions"]'), 0);
  expect(out()).toBe('Off');
  expect(stored('historyVersions')).toBe(0);
  app.$('[data-set="historyDays"][data-val="90"]').click();
  expect(stored('historyDays')).toBe(90);

  app.$('[data-do="forget"]').click();
  await until(() => !app.$('#ask').hidden);
  app.key('Escape');
  await until(() => app.$('#ask').hidden);
  expect(app.$('#settings').hidden).toBe(false);
  expect(cleared).toBe(0);
  app.$('[data-do="forget"]').click();
  await until(() => !app.$('#ask').hidden);
  app.$('#ask [data-choice="delete"]').click();
  await until(() => cleared === 1);
});

test('"Reset" puts back the page it is on', async () => {
  const app = await boot('look', { prefs: { lang: 'en', dark: 'nord', theme: 'dark', fontSize: 20, spellcheck: false, historyVersions: 10, updates: true, update: { at: Date.now(), version: '' } } });
  app.$('[data-do="reset"]').click();
  expect([stored('theme'), stored('dark'), stored('fontSize')]).toEqual(['system', 'graphite', 16]);
  expect(stored('spellcheck')).toBe(false);
  app.$('[data-page="editing"]').click();
  app.$('[data-do="reset"]').click();
  expect([stored('spellcheck'), stored('historyVersions')]).toEqual([true, 50]);
  app.$('[data-page="general"]').click();
  expect(app.$('[data-do="reset"]')).toBeNull();
  expect(stored('updates')).toBe(true);
});
