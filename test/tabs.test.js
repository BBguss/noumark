import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\b.md';
const C = 'C:\\notes\\sub\\a.md';
const files = { [A]: '# A\n', [B]: '# B\n', [C]: '# Other A\n' };

const names = (app) => [...document.querySelectorAll('.tab-name')].map((e) => e.textContent.trim());
const active = (app) => app.$('.tab.on .tab-name')?.textContent.trim();
const click = (el, o = {}) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...o }));
const row = (path) => [...document.querySelectorAll('#tree .t-file')].find((r) => r.dataset.path === path);
const menuItem = (text) => [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.includes(text));
const answer = async (app, choice) => {
  await until(() => !app.$('#ask').hidden, 'a question');
  app.$(`#ask [data-choice="${choice}"]`).click();
};

async function boot(o = {}) {
  const app = await bootApp({ files, open: A, ...o });
  await until(() => row(A) || !app.state.path, 'the file list');
  return app;
}
async function openInTab(app, path) {
  await app.emit('open-file', path);
  await until(() => app.state.path === path);
}

test('one file has a plain title; tabs appear from the second one on', async () => {
  const app = await boot();
  const bar = app.$('#titlebar');
  expect(bar.classList.contains('one')).toBe(true);
  expect(app.$('#doc-title').textContent).toBe('a.md');
  await openInTab(app, B);
  expect(bar.classList.contains('one')).toBe(false);
  expect(names()).toEqual(['a', 'b']);
  expect(active(app)).toBe('b');
});

test('several files opened from outside at once all get a tab, also while the app starts', async () => {
  const read = ({ path }) => new Promise((done) => setTimeout(() => done({ encoding: 'utf-8', readOnly: null, root: 'C:\\notes', text: files[path], stamp: path }), path === A ? 60 : 20));
  let app;
  app = await bootApp({ files, open: A, commands: { read_document: read } });
  app.emit('open-file', B);
  app.emit('open-file', C);
  await until(() => names().length === 3, 'three tabs');
  await until(() => app.state.path === C);
  expect(names()).toEqual(['a notes', 'b', 'a sub']);
});

test('a click in the file list opens in the same tab, Ctrl+click and the middle button in a new one', async () => {
  const app = await boot();
  click(row(B));
  await until(() => app.state.path === B);
  expect(document.querySelectorAll('.tab')).toHaveLength(0);
  click(row(A), { ctrlKey: true });
  await until(() => app.state.path === A);
  expect(names()).toEqual(['b', 'a']);
  row(C) ?? app.$('.t-dir').click();
  row(C).dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  await until(() => app.state.path === C);
  // Files with the same name show their folder.
  expect(names()).toEqual(['b', 'a notes', 'a sub']);
});

test('a file that is open already is shown, not opened twice', async () => {
  const app = await boot();
  await openInTab(app, B);
  click(row(A));
  await until(() => app.state.path === A);
  expect(names()).toEqual(['a', 'b']);
});

test('text, cursor and undo steps wait in their tab', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), '# A changed\n');
  app.$('#source').setSelectionRange(4, 6);
  await openInTab(app, B);
  expect(app.onDisk(A)).toBe('# A changed\n');
  expect(app.state.mode).toBe('read');
  app.key('Tab', { ctrlKey: true });
  await until(() => app.state.path === A);
  expect(app.state.mode).toBe('edit');
  expect(app.$('#source').value).toBe('# A changed\n');
  expect(app.$('#source').selectionStart).toBe(4);
  app.key('e', { ctrlKey: true });
  app.key('z', { ctrlKey: true });
  await until(() => app.onDisk(A) === '# A\n');
});

test('closing goes back to the tab used before; Ctrl+Shift+T opens it again', async () => {
  const app = await boot();
  await openInTab(app, B);
  app.key('w', { ctrlKey: true });
  await until(() => app.state.path === A);
  expect(app.$('#titlebar').classList.contains('one')).toBe(true);
  app.key('T', { ctrlKey: true, shiftKey: true });
  await until(() => app.state.path === B);
  expect(names()).toEqual(['a', 'b']);
  app.key('w', { ctrlKey: true });
  await until(() => app.state.path === A);
  app.key('w', { ctrlKey: true });
  await until(() => app.$('#app').classList.contains('welcome'));
  expect(app.$('#doc-title').textContent).toBe('Noumark');
});

test('a closed tab does not close another one that took its place', async () => {
  const app = await boot();
  await openInTab(app, B);
  await openInTab(app, C);
  const x = app.$('.tab .tab-x'); // of a, not on screen
  click(x);
  await until(() => names().length === 2);
  expect(names()).toEqual(['b', 'a']);
  expect(app.state.path).toBe(C);
});

test('a new file needs no name; closing it asks once there is text', async () => {
  const app = await boot();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  expect(active(app)).toBe('Untitled 1');
  expect(app.state.mode).toBe('edit');
  app.key('w', { ctrlKey: true });
  await until(() => app.state.path === A);

  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), '# Shopping: list?\n');
  expect(app.$('#save-state').textContent).toBe('Not saved to a file yet');
  expect(app.$('.tab.on').classList.contains('dirty')).toBe(true);
  app.key('w', { ctrlKey: true });
  await answer(app, '');
  await tick(20);
  expect(app.$('#source').value).toBe('# Shopping: list?\n');
  app.key('w', { ctrlKey: true });
  await answer(app, 'discard');
  await until(() => app.state.path === A);
  expect(app.called('save_document')).toEqual([]);
});

test('Ctrl+S on a new file asks for a place, with a name from its heading', async () => {
  const NEW = 'C:\\notes\\list.md';
  const app = await boot({ commands: { 'plugin:dialog|save': () => NEW } });
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), '# Shopping: list?\n');
  app.key('s', { ctrlKey: true });
  await until(() => app.state.path === NEW);
  expect(app.called('plugin:dialog|save')[0].options.defaultPath).toBe('C:\\notes\\Shopping list.md');
  expect(app.onDisk(NEW)).toBe('# Shopping: list?\n');
  expect(active(app)).toBe('list');
  expect(app.state.untitled).toBe(null);
  app.type(app.$('#source'), '# More\n');
  await until(() => app.onDisk(NEW) === '# More\n', 'the file to be saved by itself');
  expect(app.drafts.size).toBe(0);
});

test('Save as writes another file and leaves the first one as it is', async () => {
  const COPY = 'C:\\notes\\sub\\copy.md';
  const app = await boot({
    files: { ...files, [COPY]: 'old text' },
    commands: { 'plugin:dialog|save': () => COPY, rebase_links: ({ source }) => ({ source: source.replace('x.md', '../x.md'), links: 1 }) },
  });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), '[x](x.md)\n');
  app.key('S', { ctrlKey: true, shiftKey: true });
  await until(() => app.state.path === COPY);
  expect(app.onDisk(COPY)).toBe('[x](../x.md)\n');
  expect(app.$('#source').value).toBe('[x](../x.md)\n');
  await tick(50);
  expect(app.onDisk(COPY)).toBe('[x](../x.md)\n');
});

test('Save as refuses a file that is open in another tab', async () => {
  const app = await boot({ commands: { 'plugin:dialog|save': () => B } });
  await openInTab(app, B);
  await openInTab(app, A);
  app.key('S', { ctrlKey: true, shiftKey: true });
  await until(() => app.$('#toast').textContent.includes('another tab'));
  expect(app.onDisk(B)).toBe('# B\n');
});

test('the tabs of the last time come back, read only when they are shown', async () => {
  let app = await boot();
  await openInTab(app, B);
  await openInTab(app, C);
  app.$('.tab').click();
  await until(() => app.state.path === A);
  await app.emit('tauri://close-requested', null);
  app = await bootApp({ files, keepStorage: true });
  await until(() => app.state.path === A);
  expect(names()).toEqual(['a notes', 'b', 'a sub']);
  expect(app.called('read_document').map((c) => c.path)).toEqual([A]);
  app.key('Tab', { ctrlKey: true });
  await until(() => app.state.path === B);
});

test('a file that is gone by now closes its tab', async () => {
  let app = await boot();
  await openInTab(app, B);
  await app.emit('tauri://close-requested', null);
  app = await bootApp({ files: { [A]: '# A\n' }, keepStorage: true });
  await until(() => app.state.path === A);
  expect(app.$('#titlebar').classList.contains('one')).toBe(true);
  expect(app.$('#toast').textContent).toContain('Cannot open file');
});

test('starting with a file shows it first and does not bring back a single old file', async () => {
  let app = await boot();
  app = await bootApp({ files, open: B, keepStorage: true });
  await tick(50);
  expect(app.state.path).toBe(B);
  expect(document.querySelectorAll('.tab')).toHaveLength(0);
});

test('starting with several files opens a tab for each and shows the last', async () => {
  const app = await bootApp({ files, open: B, commands: { take_pending: () => [A, C, B] } });
  await until(() => document.querySelectorAll('.tab').length === 3);
  expect(app.state.path).toBe(B);
  expect(names()).toEqual(['a notes', 'a sub', 'b']);
});

test('closing the window keeps the text of a new file and brings it back', async () => {
  let app = await boot();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'half a thought');
  await app.emit('tauri://close-requested', null);
  expect(app.called('plugin:window|destroy')).toHaveLength(1);
  const drafts = [...app.drafts.values()];
  expect(drafts.map((d) => d.content)).toEqual(['half a thought']);

  app = await bootApp({ files, drafts, keepStorage: true });
  await until(() => app.state.untitled !== null);
  expect(app.$('#source').value).toBe('half a thought');
  expect(active(app)).toBe('Untitled 1');
  expect(app.$('.tab.on').classList.contains('dirty')).toBe(true);
});

test('closing asks when the draft of a new file cannot be kept', async () => {
  const app = await boot({
    commands: {
      draft_save() {
        throw 'disk full';
      },
    },
  });
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'half a thought');
  app.emit('tauri://close-requested', null);
  await answer(app, '');
  await tick(20);
  expect(app.called('plugin:window|destroy')).toHaveLength(0);
});

test('text left behind by a crash comes back as a draft, never into the file by itself', async () => {
  const drafts = [{ id: 'd1', title: 'a.md', path: A, eol: '\n', content: '# A with more\n', savedAt: 1 }];
  const app = await bootApp({ files: { [A]: '# A by someone else\n' }, drafts });
  await until(() => app.state.path === A);
  expect(app.$('#toast').textContent).toContain('brought back');
  expect(app.state.source).toBe('# A with more\n');
  await tick(900);
  expect(app.onDisk(A)).toBe('# A by someone else\n');
  expect(app.$('#save-state').dataset.state).toBe('paused');
  app.key('s', { ctrlKey: true });
  await until(() => app.$('.conflict'), 'a question');
});

test('0.1.0 kept a list of recent files and no tabs: both are fine', async () => {
  const app = await bootApp({ files, prefs: { recent: [B, A] } });
  expect(app.$('#titlebar').classList.contains('one')).toBe(true);
  expect([...document.querySelectorAll('.recent-item')].map((r) => r.dataset.path)).toEqual([B, A]);
});

test('the File menu opens on the logo and works with the keyboard', async () => {
  const app = await boot();
  const logo = app.$('#btn-file');
  logo.focus();
  logo.click();
  expect(logo.getAttribute('aria-expanded')).toBe('true');
  app.key('ArrowDown', {}, document.activeElement);
  expect(document.activeElement.textContent).toContain('New file');
  app.key('Escape', {}, document.activeElement);
  expect(app.$('.menu')).toBe(null);
  expect(document.activeElement).toBe(logo);
  expect(logo.getAttribute('aria-expanded')).toBe('false');
  await tick(310);
  logo.click();
  menuItem('New file').click();
  await until(() => app.state.untitled === 1);
});

test('a tab menu closes the other tabs', async () => {
  const app = await boot();
  await openInTab(app, B);
  await openInTab(app, C);
  app.$('.tab').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  menuItem('Close other tabs').click();
  await until(() => app.$('#titlebar').classList.contains('one'));
  expect(app.state.path).toBe(A);
});

test('the arrow keys move between tabs', async () => {
  const app = await boot();
  await openInTab(app, B);
  app.$('.tab.on').focus();
  app.key('ArrowLeft', {}, document.activeElement);
  await until(() => app.state.path === A);
  await until(() => document.activeElement === app.$('.tab.on'));
  expect(app.$('.tab.on').getAttribute('aria-selected')).toBe('true');
});

test('names from files are shown as text', async () => {
  const BAD = 'C:\\notes\\<img src=x onerror=alert(1)>.md';
  const app = await boot({ files: { ...files, [BAD]: 'x' } });
  await openInTab(app, BAD);
  expect(app.$('.tab img')).toBe(null);
  expect(active(app)).toBe('<img src=x onerror=alert(1)>');
});

test('another program changed a file while its tab was in the background', async () => {
  const app = await boot();
  await openInTab(app, B);
  app.disk.set(A, '# A new\n');
  app.$('.tab').click();
  await until(() => app.$('#doc').textContent.includes('A new'));
});
