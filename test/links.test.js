import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const boot = (md, link, commands = {}) =>
  bootApp({ files: { [DOC]: md, 'C:\\notes\\b.md': '# B\n' }, open: DOC, commands: { resolve_link: () => link, ...commands } });
const toastText = (app) => app.$('#toast').textContent;

test('a safe file opens with its app', async () => {
  const app = await boot('[x](x.pdf)', { kind: 'open', path: 'C:\\notes\\x.pdf' });
  app.$('#doc a').click();
  await until(() => app.called('open_path').length);
  expect(app.called('open_path')).toEqual([{ path: 'C:\\notes\\x.pdf' }]);
});

test('a program is only shown in its folder', async () => {
  const app = await boot('[x](x.exe)', { kind: 'reveal', path: 'C:\\notes\\x.exe' });
  app.$('#doc a').click();
  await until(() => toastText(app));
  expect(app.called('reveal')).toEqual([{ path: 'C:\\notes\\x.exe' }]);
  expect(app.called('open_path')).toEqual([]);
  expect(app.called('open_external')).toEqual([]);
  expect(toastText(app)).toBe('Shown in its folder: x.exe');
});

test('a link to another computer is refused', async () => {
  const app = await boot('<a href="//evil/share/x.md">x</a>', { kind: 'network', path: '\\\\evil\\share\\x.md' });
  app.$('#doc a').click();
  await until(() => toastText(app));
  expect(toastText(app)).toContain('another computer');
  expect(app.called('read_document')).toHaveLength(1);
});

test('a middle click takes the same way as a normal click', async () => {
  const app = await boot('[x](b.md)', { kind: 'markdown', path: 'C:\\notes\\b.md' });
  const e = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true });
  app.$('#doc a').dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
  await until(() => app.state.path === 'C:\\notes\\b.md');
  await tick(20);
});

test('refusals of the core are shown in the language of the app', async () => {
  const app = await bootApp({
    files: { [DOC]: '[x](https://example.com)' },
    open: DOC,
    prefs: { lang: 'id' },
    commands: { open_external: () => Promise.reject('refused') },
  });
  app.$('#doc a').click();
  await until(() => toastText(app));
  expect(toastText(app)).toBe('Tidak bisa membuka tautan: Noumark tidak membuka jenis alamat atau file ini');
});
