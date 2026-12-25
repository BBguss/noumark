import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const closed = (app) => app.called('plugin:window|destroy').length > 0;

/** What Alt+F4, the taskbar and the close button all lead to. */
const requestClose = (app) => app.emit('tauri://close-requested', null);

async function boot(commands) {
  const app = await bootApp({ files: { [DOC]: 'one\n' }, open: DOC, commands });
  app.key('e', { ctrlKey: true });
  return app;
}

test('closing saves what was typed a moment ago', async () => {
  const app = await boot();
  app.type(app.$('#source'), 'two\n');
  await requestClose(app);
  expect(app.onDisk(DOC)).toBe('two\n');
  expect(closed(app)).toBe(true);
});

test('closing saves a block that is still being edited', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  app.$('#doc p').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  app.type(app.$('.block-editor textarea'), 'two');
  await requestClose(app);
  expect(app.onDisk(DOC)).toBe('two\n');
  expect(closed(app)).toBe(true);
});

test('closing without changes writes nothing', async () => {
  const app = await boot();
  await requestClose(app);
  expect(app.called('save_document')).toEqual([]);
  expect(closed(app)).toBe(true);
});

test('the window stays open when the text cannot be saved', async () => {
  const app = await boot({
    save_document() {
      throw 'disk full';
    },
  });
  app.type(app.$('#source'), 'two\n');
  requestClose(app);
  await until(() => !app.$('#ask').hidden, 'a question');
  expect(app.$('#ask').textContent).toContain('disk full');
  requestClose(app); // impatient second try
  app.key('Escape');
  await tick(30);
  expect(closed(app)).toBe(false);
  expect(app.$('#ask').hidden).toBe(true);
  expect(app.$('#source').value).toBe('two\n');

  requestClose(app);
  await until(() => !app.$('#ask').hidden, 'a question');
  app.$('#ask [data-choice="discard"]').click();
  await until(() => closed(app));
});

test('the close button asks the window to close, so it takes the same way', async () => {
  const app = await boot();
  app.$('#win-close').click();
  await until(() => app.called('plugin:window|close').length);
});
