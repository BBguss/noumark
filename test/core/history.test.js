import { expect, test } from 'vitest';
import { bootApp, until } from '../helpers/app.js';

const FILE = 'C:\\notes\\a.md';

test('every save hands the new and the previous text to the version history', async () => {
  const app = await bootApp({ open: FILE, files: { [FILE]: 'one\r\ntwo\r\n' }, prefs: { recent: ['C:\\notes\\old.md'] } });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'one\n2\n');
  app.key('s', { ctrlKey: true });
  await until(() => app.called('history_save').length);
  expect(app.called('history_save')[0]).toEqual({ path: FILE, content: 'one\n2\n', before: 'one\ntwo\n', manual: false, keep: { versions: 50, days: 30 } });
  expect(app.onDisk(FILE)).toBe('one\r\n2\r\n');
});

test('a history that cannot be written never disturbs saving', async () => {
  const app = await bootApp({ open: FILE, files: { [FILE]: 'one' }, commands: { history_save: () => Promise.reject('disk full') } });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'two');
  app.key('s', { ctrlKey: true });
  await until(() => app.onDisk(FILE) === 'two');
  await until(() => app.$('#save-state').dataset.state === 'saved');
});

test('opened files are remembered together with the list of 0.1.0', async () => {
  await bootApp({ open: FILE, files: { [FILE]: 'x' }, prefs: { recent: ['C:\\notes\\old.md'] } });
  expect(JSON.parse(localStorage.getItem('noumark.recents')).map((r) => r.path)).toEqual([FILE, 'C:\\notes\\old.md']);
  expect(JSON.parse(localStorage.getItem('noumark.recent'))).toEqual([FILE, 'C:\\notes\\old.md']);
});
