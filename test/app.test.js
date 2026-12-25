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

test('the command palette lists commands in the chosen language', async () => {
  const app = await bootApp({ prefs: { lang: 'id' } });
  app.key('k', { ctrlKey: true, shiftKey: true });
  await until(() => app.$('.pal-item'));
  expect(app.$('.pal-title').textContent).toBe('File baru');
});
