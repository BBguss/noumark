import { expect, test } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';

test('opens the file from the command line and shows it', async () => {
  const app = await bootApp({ files: { [DOC]: '# Hello\n\nSome *text*.\n' }, open: DOC });
  expect(app.$('#doc h1').textContent).toBe('Hello');
  expect(app.$('#doc-title').textContent).toBe('a.md');
  expect(app.$('#toc a').textContent).toBe('Hello');
  expect(app.$('#btn-mode').title).toBe('Edit source (Ctrl+E)');
});

test('starts in the stored language and switches without losing the document', async () => {
  const app = await bootApp({ files: { [DOC]: 'text\n' }, open: DOC, prefs: { lang: 'id' } });
  expect(document.documentElement.lang).toBe('id');
  expect(app.$('#btn-mode').title).toBe('Edit sumber (Ctrl+E)');
  expect(app.$('#st-words').textContent).toBe('1 kata');
  app.$('#btn-settings').click();
  await until(() => app.$('.set-head'));
  expect(app.$('.set-head').textContent).toContain('Pengaturan');
  app.$('[data-page="general"]').click();
  app.$('[data-set="lang"][data-val="en"]').click();
  expect(app.$('.set-head').textContent).toContain('Settings');
  expect(app.$('#st-words').textContent).toBe('1 words');
  expect(app.$('#doc p').textContent).toBe('text');
  expect(JSON.parse(localStorage.getItem('noumark.lang'))).toBe('en');
});

test('preferences and recent files saved by 0.1.0 still load', async () => {
  const app = await bootApp({ prefs: { theme: 'dark', dark: 'nord', width: 1120, zoom: 120, sidebar: false, recent: ['C:\\x\\old.md'] } });
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#2b303b');
  expect(app.$('#st-width').textContent).toBe('Wide');
  expect(app.$('#app').classList.contains('no-sidebar')).toBe(true);
  expect(app.$('.recent-item').dataset.path).toBe('C:\\x\\old.md');
  expect(document.documentElement.lang).toBe('en');
});

test('every preference of 0.1.0 keeps its value, and the new ones start with their defaults', async () => {
  const old = {
    lang: 'id', theme: 'light', light: 'sepia', dark: 'ember', accent: 'custom', accentCustom: '#aa3355', font: 'serif', fontSize: 18.5,
    lineHeight: 1.6, width: 0, wideBlocks: false, sidebar: false, outline: false, sideW: 300, tocW: 200, zoom: 90,
  };
  const app = await bootApp({ files: { [DOC]: 'text\n' }, open: DOC, prefs: { ...old, recent: [DOC, 'D:\\gone\\b.md'] } });
  const { prefs } = await import('../src/prefs.js');
  expect(prefs).toMatchObject(old);
  expect(prefs).toMatchObject({ spellcheck: true, historyVersions: 50, historyDays: 30, imageFolder: 'assets', updates: false });
  expect(app.state.path).toBe(DOC);
  expect(document.documentElement.style.getPropertyValue('--fs')).toBe('18.5px');
  for (const [key, value] of Object.entries(old)) expect(JSON.parse(localStorage.getItem(`noumark.${key}`))).toBe(value);
});

test('damaged values in the storage do not stop the start', async () => {
  const app = await bootApp({ files: { [DOC]: 'text\n' }, open: DOC, prefs: { recent: 'x', session: [1], pinned: null, update: 'no', export: 3 } });
  expect(app.$('#doc p').textContent).toBe('text');
  localStorage.setItem('noumark.session', '{broken');
  const again = await bootApp({ files: { [DOC]: 'text\n' }, open: DOC, keepStorage: true });
  expect(again.$('#doc p').textContent).toBe('text');
});

test('the command palette lists commands in the chosen language', async () => {
  const app = await bootApp({ prefs: { lang: 'id' } });
  app.key('k', { ctrlKey: true, shiftKey: true });
  await until(() => app.$('.pal-item'));
  expect(app.$('.pal-title').textContent).toBe('File baru');
});
