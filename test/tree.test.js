import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const names = (app) => [...app.$('#tree').querySelectorAll('.t-file span')].map((e) => e.textContent);

test('F5 picks up files that were added or deleted', async () => {
  const app = await bootApp({ files: { [DOC]: 'a\n' }, open: DOC });
  await until(() => names(app).length === 1);
  app.disk.set('C:\\notes\\b.md', 'b\n');
  app.key('F5');
  await until(() => names(app).length === 2);
  app.disk.delete('C:\\notes\\b.md');
  app.key('F5');
  await until(() => names(app).length === 1);
});

test('coming back to the window refreshes the files, but not on every focus', async () => {
  const app = await bootApp({ files: { [DOC]: 'a\n' }, open: DOC });
  await until(() => names(app).length === 1);
  window.dispatchEvent(new Event('focus'));
  await tick(20);
  expect(app.called('list_markdown')).toHaveLength(1);
});

test('says so when the folder was too large to list completely', async () => {
  const app = await bootApp({
    files: { [DOC]: 'a\n' },
    open: DOC,
    commands: { list_markdown: () => ({ truncated: true, files: [{ path: DOC, rel: 'a.md' }] }) },
  });
  await until(() => names(app).length === 1);
  expect(app.$('#tree').textContent).toContain('not all files are listed');
});
