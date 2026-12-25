// Saving to another file takes a moment on a slow drive, and typing goes on.

import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const OTHER = 'C:\\notes\\b.md';
const NEW = 'C:\\notes\\sub\\new.md';

/** An app that writes NEW when Save as is chosen, and reads it back when `arrive` is called. */
async function boot({ open = DOC, commands = {} } = {}) {
  let arrive;
  const slow = new Promise((r) => (arrive = r));
  const app = await bootApp({
    files: { [DOC]: 'one\n', [OTHER]: 'other\n' },
    open,
    commands: {
      'plugin:dialog|save': () => NEW,
      async read_document({ path }, disk) {
        if (!disk.has(path)) throw 'file not found';
        if (path === NEW) await slow;
        const { text } = { text: disk.get(path), ...disk.get(path) };
        return { text, encoding: 'utf-8', readOnly: null, root: 'C:\\notes', stamp: `stamp of ${JSON.stringify(text)}` };
      },
      ...commands,
    },
  });
  return { app, arrive };
}

async function saveAs(app) {
  app.key('S', { ctrlKey: true, shiftKey: true });
  await until(() => app.disk.has(NEW), 'the new file');
}

test('what is typed meanwhile stays and reaches the new file only', async () => {
  const { app, arrive } = await boot();
  app.key('e', { ctrlKey: true });
  await saveAs(app);
  app.type(app.$('#source'), 'one\ntwo\n');
  app.$('#source').setSelectionRange(5, 5);
  await tick(700); // the time after which it would be saved
  arrive();
  await until(() => app.onDisk(NEW) === 'one\ntwo\n');
  expect(app.state.path).toBe(NEW);
  expect(app.$('#source').value).toBe('one\ntwo\n');
  expect(app.$('#source').selectionStart).toBe(5);
  expect(app.onDisk(DOC)).toBe('one\n');
});

test('also next to a link that was changed for the new folder', async () => {
  const rebase = ({ source }) => ({ source: source.replace('x.md', '../x.md'), links: 1 });
  const { app, arrive } = await boot({ commands: { rebase_links: rebase } });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), '[x](x.md)\n\nend\n');
  await saveAs(app);
  app.type(app.$('#source'), '[x](x.md)\n\nend, and more\n');
  arrive();
  await until(() => app.onDisk(NEW) === '[x](../x.md)\n\nend, and more\n');
  expect(app.$('#source').value).toBe(app.onDisk(NEW));
});

test('a block that is edited meanwhile', async () => {
  const { app, arrive } = await boot();
  await saveAs(app);
  getSelection().removeAllRanges();
  const { startBlockEdit } = await import('../src/editing.js');
  startBlockEdit(app.$('#doc p'));
  app.$('.block-editor textarea').value = 'ONE';
  arrive();
  await until(() => app.state.path === NEW && app.onDisk(NEW) === 'ONE\n');
  expect(app.onDisk(DOC)).toBe('one\n');
});

test('a new document, whose draft goes once the text is in the file', async () => {
  const { app, arrive } = await boot({ open: undefined });
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'one\n');
  await saveAs(app);
  app.type(app.$('#source'), 'one\ntwo\n');
  await until(() => [...app.drafts.values()].some((d) => d.content === 'one\ntwo\n'), 'the draft');
  arrive();
  await until(() => app.onDisk(NEW) === 'one\ntwo\n' && !app.drafts.size);
  expect(app.state.source).toBe('one\ntwo\n');
});

test('another tab is shown afterwards, and keeps its own file', async () => {
  const { app, arrive } = await boot();
  await app.emit('open-file', OTHER);
  await until(() => app.state.path === OTHER);
  await saveAs(app);
  app.key('Tab', { ctrlKey: true });
  await tick(50);
  arrive();
  await until(() => app.state.path === DOC);
  expect(app.state.source).toBe('one\n');
  expect([...document.querySelectorAll('.tab-name')].map((e) => e.textContent.trim())).toEqual(['a', 'new']);
});
