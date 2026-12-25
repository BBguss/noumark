import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';

async function edit(text = '', o = {}) {
  const app = await bootApp({ open: FILE, files: { [FILE]: text }, ...o });
  app.key('e', { ctrlKey: true });
  const { editorTools } = await import('../src/layout.js');
  await editorTools();
  const source = app.$('#source');
  source.setSelectionRange(text.length, text.length);
  /** Whether the app handled the paste itself. */
  const paste = (data, files = []) => {
    const e = new Event('paste', { bubbles: true, cancelable: true });
    e.clipboardData = { getData: (type) => data[type] ?? '', types: Object.keys(data), files };
    source.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return { app, source, paste };
}

const picture = (name = 'image.png') => ({ name, type: 'image/png', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });

test('an address over selected text becomes a link, or only the address', async () => {
  const { app, source, paste } = await edit('See the map today');
  source.setSelectionRange(8, 11);
  expect(paste({ 'text/plain': 'https://example.com/a' })).toBe(true);
  expect(app.state.source).toBe('See the [map](https://example.com/a) today');
  expect(app.$('#pastehint span').textContent).toBe('Pasted as a link');
  app.$('#pastehint .text-btn').click();
  expect(app.state.source).toBe('See the https://example.com/a today');
  expect(app.$('#pastehint')).toBe(null);
});

test('plain text is left to the editor, and so is everything with Ctrl+Shift+V', async () => {
  const { app, source, paste } = await edit('map');
  expect(paste({ 'text/plain': 'some text' })).toBe(false);
  source.setSelectionRange(0, 3);
  app.key('V', { ctrlKey: true, shiftKey: true }, source);
  expect(paste({ 'text/plain': 'https://example.com' })).toBe(false);
  expect(app.state.source).toBe('map');
});

test('copied cells become a table on lines of its own', async () => {
  const { app, source, paste } = await edit('Before');
  expect(paste({ 'text/plain': 'A\tB\r\n1\t2\r\n' })).toBe(true);
  expect(app.state.source).toMatch(/^Before\n\n\| +A \| +B \|\n\|[ :|-]+\|\n\| +1 \| +2 \|$/);
  app.key('Escape', {}, source);
  expect(app.$('#pastehint')).toBe(null);
  expect(app.state.mode).toBe('edit');
});

test('formatted text becomes Markdown and never HTML', async () => {
  const { app, paste } = await edit();
  expect(paste({ 'text/plain': 'Big day', 'text/html': '<b>Big</b> <a href="javascript:alert(1)">day</a><script>x()</script>' })).toBe(true);
  expect(app.state.source).toBe('**Big** day');
});

test('a pasted picture is stored next to the document', async () => {
  const stored = [];
  const { app, paste } = await edit('Look: ', { commands: { save_image: (bytes) => (stored.push([...bytes]), { path: 'C:\\notes\\assets\\x.png', link: 'assets/x.png', created: true }) } });
  expect(paste({}, [picture()])).toBe(true);
  await until(() => app.state.source === 'Look: ![](assets/x.png)');
  expect(stored).toEqual([[1, 2, 3]]);
});

test('a picture is not inserted into another document', async () => {
  let store;
  const { app, paste } = await edit('Look: ', { commands: { save_image: () => new Promise((done) => (store = () => done({ link: 'assets/x.png' }))) } });
  paste({}, [picture()]);
  await until(() => store);
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled);
  store();
  await until(() => app.$('#toast').textContent.startsWith('The picture was stored'));
  expect(app.state.source).toBe('');
  // A document without a file has no place for pictures.
  const event = new Event('paste', { bubbles: true, cancelable: true });
  event.clipboardData = { getData: () => '', types: [], files: [picture()] };
  app.$('#source').dispatchEvent(event);
  expect(app.$('#toast').textContent).toContain('Save the document first');
});

test('dropped pictures are linked in the editor; elsewhere a message tells how', async () => {
  const added = [];
  const { app } = await edit('', { commands: { add_image: ({ source }) => (added.push(source), { link: 'photo%201.jpg' }) } });
  const drop = (paths) => app.emit('tauri://drag-drop', { paths, position: { x: 1, y: 1 } });
  await drop(['D:\\photo 1.jpg']);
  await until(() => app.state.source === '![photo 1](photo%201.jpg)');
  expect(added).toEqual(['D:\\photo 1.jpg']);
  app.key('e', { ctrlKey: true });
  await drop(['D:\\photo 2.jpg']);
  await until(() => app.$('#toast').textContent.includes('Ctrl+E'));
  await drop(['D:\\song.mp3']);
  await until(() => app.$('#toast').textContent === 'Drop a Markdown file to open it');
  await tick();
  expect(added.length).toBe(1);
});
