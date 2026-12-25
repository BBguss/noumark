import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const TEXT = '- [ ] one\n- [ ] two\n\nlast\n';

const boot = () => bootApp({ files: { [DOC]: TEXT }, open: DOC });
const toggleEditor = (app) => app.key('e', { ctrlKey: true });
const undo = (app) => app.key('z', { ctrlKey: true });

test('a checkbox in the preview and typing in the editor do not overwrite each other', async () => {
  const app = await boot();
  toggleEditor(app);
  const source = app.$('#source');
  source.setSelectionRange(source.value.length, source.value.length);
  app.$('#doc .task').click();
  expect(source.value).toBe(TEXT.replace('[ ] one', '[x] one'));
  expect(source.selectionStart).toBe(source.value.length);
  app.type(source, source.value + 'more\n');
  await until(() => app.onDisk(DOC).includes('more'));
  expect(app.onDisk(DOC)).toBe(TEXT.replace('[ ] one', '[x] one') + 'more\n');
});

test('a checkbox never toggles another task while the preview lags behind', async () => {
  const app = await boot();
  toggleEditor(app);
  app.type(app.$('#source'), '- [ ] zero\n' + TEXT);
  app.$('#doc .task').click(); // still shows "one" as the first task
  expect(app.state.source).not.toContain('[x] zero');
});

test('undo takes back an editor session as one step, and earlier steps after it', async () => {
  const app = await boot();
  app.$('#doc .task').click();
  const first = app.state.source;
  toggleEditor(app);
  app.type(app.$('#source'), first + 'a');
  app.$('#doc .task').click();
  app.type(app.$('#source'), first + 'ab\n');
  toggleEditor(app);
  undo(app);
  expect(app.state.source).toBe(first);
  undo(app);
  expect(app.state.source).toBe(TEXT);
  app.key('y', { ctrlKey: true });
  app.key('y', { ctrlKey: true });
  expect(app.state.source).toBe(first + 'ab\n');
  await tick(10);
});

test('a block that is opened right after typing in the source editor stays open', async () => {
  const app = await boot();
  const { previewDelay } = await import('../src/render.js');
  toggleEditor(app);
  const late = previewDelay();
  app.type(app.$('#source'), 'first\n\nlast\n');
  toggleEditor(app);
  app.$('#doc p').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  app.type(app.$('.block-editor textarea'), 'first and more');
  await tick(late + 50); // now the preview of the source editor would be drawn
  app.key('Enter', { ctrlKey: true }, app.$('.block-editor textarea'));
  await until(() => app.onDisk(DOC) === 'first and more\n\nlast\n');
});

test('an editor session without changes is no undo step', async () => {
  const app = await boot();
  app.$('#doc .task').click();
  toggleEditor(app);
  toggleEditor(app);
  undo(app);
  expect(app.state.source).toBe(TEXT);
});
