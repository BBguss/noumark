// The version history of the open file.

import { expect, test, vi } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const lines = (n, change = {}) => Array.from({ length: n }, (_, i) => change[i] ?? `Line ${i}`).join('\n');

/** An app with a history like the one of the core: newest first. */
async function boot({ text = 'New\n', versions = [], ...more } = {}) {
  const now = Date.now();
  const store = versions.map(([ago, content, kind = 'auto'], i) => ({ id: `${i}-${kind}.md`, time: now - ago, kind, size: content.length, content }));
  const app = await bootApp({
    files: { [FILE]: text, 'C:\\notes\\b.md': 'Other\n' },
    open: FILE,
    ...more,
    commands: {
      history_list: () => store.map(({ content, ...v }) => v),
      history_read: ({ id }) => store.find((v) => v.id === id)?.content ?? Promise.reject({ kind: 'gone', message: 'gone' }),
      history_save({ content, manual }) {
        store.unshift({ id: `new${store.length}.md`, time: Date.now(), kind: manual ? 'manual' : 'auto', size: content.length, content });
        return { text: 'kept', before: null };
      },
      ...more.commands,
    },
  });
  return { ...app, store };
}

const rows = () => [...document.querySelectorAll('.ver[data-id]')];
const diff = (type) => [...document.querySelectorAll(`.diff-row.${type} code`)].map((el) => el.textContent);

async function open(app) {
  // A menu that was just closed doesn't open again at once.
  const item = await until(() => {
    app.$('#btn-file').click();
    return [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.startsWith('Version history'));
  });
  item.click();
  await until(() => app.$('.diff, .hist-empty'));
}

test('shows what changed since a version, and hides the version that is on screen', async () => {
  const app = await boot({
    text: lines(30, { 10: 'New line <b>10</b>' }),
    versions: [[MIN, lines(30, { 10: 'New line <b>10</b>' })], [10 * MIN, lines(30)], [DAY + 11 * MIN, 'First\r\n', 'original']],
  });
  await open(app);
  expect(app.$('#app').classList.contains('history')).toBe(true);
  expect(app.$('#st-mode').textContent).toBe('Version history');
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).toBe(rows()[0]);
  expect(diff('del')).toEqual(['Line 10']);
  expect(diff('add')).toEqual(['New line <b>10</b>']);
  expect(diff('same')).toHaveLength(6);
  await until(() => rows()[0].querySelector('.ver-n').textContent === '+1 −1');
  await until(() => rows()[1].querySelector('.ver-n').textContent === '+30 −2');
  expect(rows()[1].querySelector('small').textContent).toBe('Before it was changed here');

  // The hidden lines, one group of them and then all.
  app.$('.diff-skip').click();
  expect(diff('same')).toHaveLength(13);
  app.$('[data-do="whole"]').click();
  expect(diff('same')).toHaveLength(29);
  expect(app.$('.diff-skip')).toBeNull();

  app.key('ArrowDown', {}, rows()[0]);
  expect(document.activeElement).toBe(rows()[1]);
  rows()[1].click();
  await until(() => diff('del').join() === 'First, ');
  app.key('Escape');
  expect(app.$('#app').classList.contains('history')).toBe(false);
  expect(app.$('#versions').childElementCount).toBe(0);
  expect(app.$('#st-mode').textContent).toBe('Reading');
});

test('restoring keeps the text from before as a version', async () => {
  const app = await boot({ versions: [[5 * MIN, 'Old\n']] });
  await open(app);
  app.$('[data-do="restore"]').click();
  await until(() => app.onDisk(FILE) === 'Old\n');
  expect(app.store.some((v) => v.kind === 'manual' && v.content === 'New\n')).toBe(true);
  expect(app.$('#doc').textContent).toContain('Old');
  expect(app.$('#app').classList.contains('history')).toBe(false);
  expect(app.$('#toast').textContent).toMatch(/^Restored the version from Today, \d\d:\d\d$|^Restored the version from Yesterday/);
  app.key('z', { ctrlKey: true });
  await until(() => app.onDisk(FILE) === 'New\n');
});

test('restoring in the source editor can be undone, and says when no version was kept', async () => {
  for (const history_save of [() => ({ text: 'off', before: null }), () => Promise.reject('disk full')]) {
    const app = await boot({ versions: [[5 * MIN, 'Old\n']], commands: { history_save } });
    app.key('e', { ctrlKey: true });
    await open(app);
    app.$('[data-do="restore"]').click();
    await until(() => app.onDisk(FILE) === 'Old\n');
    expect(app.$('#toast').textContent).toMatch(/\. The text from before is not in the version history, only Ctrl\+Z brings it back\.$/);
    expect(document.activeElement).toBe(app.$('#source'));
    app.key('z', { ctrlKey: true }, app.$('#source'));
    expect(app.$('#source').value).toBe('New\n');
    await until(() => app.onDisk(FILE) === 'New\n');
  }
});

test('says that a file is too large for versions', async () => {
  const app = await boot({ text: `${'x'.repeat(1023)}\n`.repeat(5 * 1024 + 1) });
  await open(app);
  expect(app.$('.hist-empty').textContent).toContain('No versions are kept of files over 5 MB.');
}, 20000);

test('a read-only file can be compared but not changed', async () => {
  const app = await boot({ files: { [FILE]: { text: 'New\n', readOnly: 'attribute' } }, versions: [[5 * MIN, 'Old\n']] });
  await open(app);
  app.$('[data-do="restore"]').click();
  await vi.dynamicImportSettled();
  expect(app.state.source).toBe('New\n');
  expect(app.called('save_document')).toHaveLength(0);
});

test('says so when there is nothing to show', async () => {
  const app = await boot({ versions: [[MIN, 'New\n']] });
  await open(app);
  expect(app.$('.hist-empty').textContent).toContain('No earlier versions yet');
  expect(app.$('[data-do="restore"]')).toBeNull();
  app.$('[data-do="close"]').click();
  expect(app.$('#app').classList.contains('history')).toBe(false);
});

test('a version that is gone shows a message instead', async () => {
  const app = await boot({ versions: [[MIN, 'New\n'], [9 * MIN, 'Old\n']], commands: { history_read: ({ id }) => (id.startsWith('0') ? 'New\n' : Promise.reject({ kind: 'gone', message: 'gone' })) } });
  await open(app);
  expect(app.$('.hist-empty').textContent).toContain('The versions could not be read');
  expect(app.$('[data-do="restore"]').disabled).toBe(true);
});

test('follows changes to the file, and closes with another document or mode', async () => {
  const app = await boot({ versions: [[9 * MIN, 'Old\n']] });
  await open(app);
  app.disk.set(FILE, 'Newer\n');
  await app.emit('file-changed', FILE);
  await until(() => diff('add').join() === 'Newer');
  app.key('e', { ctrlKey: true });
  expect(app.$('#app').classList.contains('history')).toBe(false);
  expect(app.state.mode).toBe('edit');
  app.key('e', { ctrlKey: true });

  await open(app);
  await until(() => document.querySelector('.t-file[data-path$="b.md"]')).then((el) => el.click());
  await until(() => app.state.path.endsWith('b.md'));
  expect(app.$('#app').classList.contains('history')).toBe(false);
});

test('Ctrl+S keeps a version of its own', async () => {
  const app = await boot();
  app.key('s', { ctrlKey: true });
  await until(() => app.called('history_save').some((a) => a.manual && a.content === 'New\n'));
});
