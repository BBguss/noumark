import { expect, test } from 'vitest';
import { bootApp } from '../helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const options = { open: FILE, files: { [FILE]: 'Some text' } };

test('spelling is not checked until the user asks for it', async () => {
  const app = await bootApp(options);
  const { setPref } = await import('../../src/layout.js');
  const { startBlockEdit } = await import('../../src/editing.js');
  const source = app.$('#source');
  expect(source.spellcheck).toBe(false);
  setPref('spellcheck', true);
  expect(source.spellcheck).toBe(true);
  startBlockEdit(app.$('#doc [data-src]'));
  expect(app.$('.block-editor textarea').spellcheck).toBe(true);
});

test('the choice is kept for the next start', async () => {
  const app = await bootApp({ ...options, prefs: { spellcheck: true } });
  expect(app.$('#source').spellcheck).toBe(true);
});
