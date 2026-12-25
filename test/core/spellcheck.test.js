import { expect, test } from 'vitest';
import { bootApp } from '../helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const options = { open: FILE, files: { [FILE]: 'Some text' } };

test('spelling is checked in both editors until the user turns it off', async () => {
  const app = await bootApp(options);
  const { setPref } = await import('../../src/layout.js');
  const { startBlockEdit } = await import('../../src/editing.js');
  const source = app.$('#source');
  expect(source.spellcheck).toBe(true);
  setPref('spellcheck', false);
  expect(source.spellcheck).toBe(false);
  startBlockEdit(app.$('#doc [data-src]'));
  expect(app.$('.block-editor textarea').spellcheck).toBe(false);
});

test('the choice is kept for the next start', async () => {
  const app = await bootApp({ ...options, prefs: { spellcheck: false } });
  expect(app.$('#source').spellcheck).toBe(false);
});
