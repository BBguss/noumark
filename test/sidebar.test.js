import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\sub\\b.md';
const C = 'C:\\other\\c.md';
const files = { [A]: '# A\n', [B]: 'b\n', [C]: 'c\n' };
const HOUR = 3_600_000;

const all = (app, sel) => [...document.querySelectorAll(sel)];
const names = (sel) => all(null, sel).map((e) => e.querySelector('span').textContent);
const row = (sel, name) => all(null, sel).find((e) => e.querySelector('span')?.textContent === name);
const menuItem = (label) => [...document.querySelectorAll('.menu-item')].find((b) => b.querySelector('span').textContent === label);
const menuAt = (el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
const field = () => document.querySelector('#rename');
const enter = (app, name) => {
  field().value = name;
  app.key('Enter', {}, field());
};
const toast = () => document.querySelector('#toast').textContent;

// ───────── recent ─────────

test('recent files are grouped by day, pinned ones first', async () => {
  const now = Date.now();
  const midnight = new Date().setHours(0, 0, 0, 0);
  const recents = [
    { path: C, pinned: true, time: now - 90 * 24 * HOUR },
    { path: A, time: now },
    { path: B, time: midnight - HOUR },
    { path: 'C:\\x\\old.md', time: 0 },
  ];
  await bootApp({ files, prefs: { recents } });
  expect(names('#recents .rc')).toEqual(['c', 'a', 'b', 'old']);
  expect(all(null, '#recents .rc-day').map((e) => e.textContent)).toEqual(['Today', 'Yesterday', 'Earlier']);
  expect(all(null, '#recents .rc time')[1].textContent).toBe('now');
  expect(all(null, '#recents .rc em')[1].textContent).toBe('notes');
  // The start page has the same list.
  expect(names('.hero-recent .rc')).toEqual(['c', 'a', 'b', 'old']);
  await until(() => row('#recents .rc', 'old').classList.contains('gone'));
  expect(row('.hero-recent .rc', 'old').querySelector('em').textContent).toBe('Not found');
});

test('recent files can be opened, pinned, removed and cleared', async () => {
  const app = await bootApp({ files, prefs: { recents: [{ path: B, time: 3 }, { path: C, time: 2 }] }, open: A });
  expect(names('#recents .rc')).toEqual(['a', 'b', 'c']);
  row('#recents .rc', 'c').querySelector('[data-rc="pin"]').click();
  expect(names('#recents .rc')).toEqual(['c', 'a', 'b']);
  expect(app.state.path).toBe(A);

  row('#recents .rc', 'b').focus();
  app.key('Delete', {}, document.activeElement);
  expect(names('#recents .rc')).toEqual(['c', 'a']);
  expect(document.activeElement).toBe(row('#recents .rc', 'a')); // now in its place

  row('#recents .rc', 'c').click();
  await until(() => app.state.path === C);
  app.$('#recent-clear button').click();
  expect(names('#recents .rc')).toEqual(['c']);
  expect(toast()).toContain('pinned files stay');
  expect(app.$('#recent-clear button')).toBeNull();
});

test('a long list is short until asked', async () => {
  const recents = Array.from({ length: 9 }, (_, i) => ({ path: `C:\\n\\${i}.md`, time: 100 - i }));
  await bootApp({ prefs: { recents } });
  expect(names('#recents .rc')).toHaveLength(5);
  document.querySelector('.rc-more').click();
  expect(names('#recents .rc')).toHaveLength(9);
  expect(document.activeElement.textContent).toBe('Show fewer');
  document.querySelector('.rc-more').click();
  expect(names('#recents .rc')).toHaveLength(5);
});

test('a missing recent file offers to find it instead of an error', async () => {
  const gone = 'C:\\notes\\gone.md';
  const app = await bootApp({ files, prefs: { recents: [{ path: gone, time: 5, pinned: true }] }, commands: { 'plugin:dialog|open': () => A } });
  await until(() => row('#recents .rc', 'gone').classList.contains('gone'));
  row('#recents .rc', 'gone').click();
  expect(app.called('read_document')).toHaveLength(0);
  menuItem('Find the file…').click();
  await until(() => app.state.path === A);
  expect(names('#recents .rc')).toEqual(['a']);
  expect(row('#recents .rc', 'a').classList.contains('pinned')).toBe(true);
});

test('a file is not called missing when its drive gives no answer', async () => {
  const recents = [{ path: '\\\\server\\share\\x.md', time: 5 }, { path: A, time: 4 }];
  await bootApp({ prefs: { recents }, commands: { paths_exist: () => [null, false] } });
  await until(() => row('#recents .rc', 'a').classList.contains('gone'));
  expect(row('#recents .rc', 'x').classList.contains('gone')).toBe(false);
});

test('file names in the lists are text, not HTML', async () => {
  const bad = 'C:\\n\\<img src=x onerror=alert(1)>.md';
  const app = await bootApp({ files: { [bad]: 'x\n' }, open: bad });
  await until(() => names('#tree .t-file').length);
  expect(names('#recents .rc')).toEqual(['<img src=x onerror=alert(1)>']);
  expect(app.$('#sidebar img')).toBeNull();
});

test('a document can not press the buttons of the start page', async () => {
  const doc = '<div class="hero-recent"><div class="rc" data-path="C:\\other\\c.md"><button data-rc="clear">x</button></div></div>\n';
  const app = await bootApp({ files: { ...files, [A]: doc }, open: A });
  for (const el of app.$('#doc').querySelectorAll('div, button')) el.click();
  await tick(20);
  expect(app.state.path).toBe(A);
  expect(names('#recents .rc')).toEqual(['a']);
});

test('the palette starts with recent files', async () => {
  const app = await bootApp({ files, prefs: { recents: [{ path: C, time: 3 }] }, open: A });
  await until(() => app.state.files.length);
  app.key('k', { ctrlKey: true });
  expect(all(null, '.pal-head').map((e) => e.textContent)).toEqual(['Recent', 'All files']);
  expect(all(null, '.pal-title').map((e) => e.textContent)).toEqual(['c', 'b']);
});

// ───────── files ─────────

const openTree = async (o = {}) => {
  const app = await bootApp({ files, open: A, ...o });
  await until(() => row('#tree .t-file', 'a'));
  return app;
};

test('F2 renames a file, and its tab, history and pin follow', async () => {
  const app = await openTree({ prefs: { recents: [{ path: A, pinned: true, time: 1 }] } });
  row('#tree .t-file', 'a').focus();
  app.key('F2', {}, document.activeElement);
  expect(field().value).toBe('a');
  enter(app, 'v1.2');
  const to = 'C:\\notes\\v1.2.md';
  await until(() => app.state.path === to);
  expect(app.onDisk(to)).toBe('# A\n');
  expect(app.called('rename_file')[0]).toMatchObject({ path: A, name: 'v1.2.md', updateLinks: false });
  await until(() => row('#tree .t-file.active', 'v1.2'));
  expect(app.$('#doc-title').textContent).toBe('v1.2.md');
  expect(row('#recents .rc.pinned', 'v1.2')).toBeTruthy();
  expect(app.called('watch_file').at(-1).path).toBe(to);
  await until(() => document.activeElement === row('#tree .t-file', 'v1.2'));
});

test('unsaved text is written before the rename, and later text goes to the new name', async () => {
  const app = await openTree();
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'typed\n');
  menuAt(row('#tree .t-file', 'a'));
  menuItem('Rename').click();
  enter(app, 'z');
  await until(() => app.disk.has('C:\\notes\\z.md'));
  expect(app.onDisk('C:\\notes\\z.md')).toBe('typed\n');
  await until(() => !field());
  app.type(app.$('#source'), 'more\n');
  app.key('s', { ctrlKey: true });
  await until(() => app.onDisk('C:\\notes\\z.md') === 'more\n');
  expect(app.disk.has(A)).toBe(false);
});

test('a renamed folder takes its open files along', async () => {
  const D = 'C:\\notes\\sub\\d.md';
  const app = await bootApp({ files: { ...files, [D]: 'd\n', 'C:\\notes\\x.md': '' }, open: B, prefs: { recents: [{ path: D, pinned: true, time: 1 }] }, commands: { workspace_root: () => 'C:\\notes' } });
  await until(() => row('#tree .t-file', 'd'));
  row('#tree .t-file', 'd').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  await until(() => app.state.path === D);
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'typed\n');
  row('#tree .t-dir', 'sub').focus();
  app.key('F2', {}, document.activeElement);
  expect(field().value).toBe('sub');
  enter(app, 'v1.0');
  await until(() => app.state.path === 'C:\\notes\\v1.0\\d.md');
  expect(app.called('rename_file')[0]).toMatchObject({ path: 'C:\\notes\\sub', name: 'v1.0' });
  expect(app.onDisk('C:\\notes\\v1.0\\d.md')).toBe('typed\n');
  await until(() => document.activeElement === row('#tree .t-dir.open', 'v1.0'));
  expect(row('#tree .t-file.active', 'd')).toBeTruthy();
  expect(row('#recents .rc.pinned', 'd').dataset.path).toBe('C:\\notes\\v1.0\\d.md');
  // The other tab follows as well.
  app.key('Tab', { ctrlKey: true });
  await until(() => app.state.path === 'C:\\notes\\v1.0\\b.md');
});

test('a name that is taken keeps the field, and Esc leaves it', async () => {
  const app = await openTree({ files: { ...files, 'C:\\notes\\b.md': '' } });
  row('#tree .t-file', 'a').focus();
  app.key('F2', {}, document.activeElement);
  enter(app, 'b');
  await until(() => toast().includes('already a file'));
  expect(field().value).toBe('b');
  app.key('Escape', {}, field());
  expect(field()).toBeNull();
  expect(app.disk.has(A)).toBe(true);
  expect(document.activeElement).toBe(row('#tree .t-file', 'a'));
});

test('asks before it changes links in other files', async () => {
  const links = [{ path: B, rel: 'sub/b.md', links: 2 }];
  const app = await openTree({ commands: { rename_preview: () => ({ path: 'C:\\notes\\z.md', links, complete: true, unchecked: [] }) } });
  const rename = async (choice) => {
    row('#tree .t-file', 'a').focus();
    app.key('F2', {}, document.activeElement);
    enter(app, 'z');
    await until(() => !app.$('#ask').hidden);
    app.$(`#ask [data-choice="${choice}"]`).click();
    await until(() => !field());
  };
  await rename('');
  expect(app.called('rename_file')).toHaveLength(0);
  await rename('update');
  expect(app.called('rename_file')[0].updateLinks).toBe(true);
});

test('says before a rename when some links are not known', async () => {
  const links = [{ path: B, rel: 'sub/b.md', links: 2 }];
  const big = [{ path: C, rel: 'sub/<b>big</b>.md' }];
  const large = 'This folder is too large to look at every file';
  const unread = 'could not be read, so their links are not known: 1, for example sub/<b>big</b>.md.';
  for (const [answers, texts, buttons] of [
    [{ links: [], complete: false, unchecked: [] }, [large], ['', 'keep']],
    [{ links: [], complete: true, unchecked: big }, [unread], ['', 'keep']],
    [{ links, complete: false, unchecked: big }, ['Links that use the old name: 2, in files: 1.', large, unread], ['', 'update', 'keep']],
  ]) {
    const app = await openTree({ commands: { rename_preview: () => ({ path: 'C:\\notes\\z.md', ...answers }) } });
    row('#tree .t-file', 'a').focus();
    app.key('F2', {}, document.activeElement);
    enter(app, 'z');
    await until(() => !app.$('#ask').hidden);
    for (const text of texts) expect(app.$('#ask-text').textContent).toContain(text);
    expect([...app.$('#ask').querySelectorAll('[data-choice]')].map((b) => b.dataset.choice)).toEqual(buttons);
    app.$('#ask [data-choice="keep"]').click();
    await until(() => app.called('rename_file').length);
    expect(app.called('rename_file')[0].updateLinks).toBe(false);
  }
});

test('a refresh of the list does not disturb typing a name', async () => {
  const app = await openTree();
  row('#tree .t-file', 'a').focus();
  app.key('F2', {}, document.activeElement);
  field().value = 'half';
  app.disk.set('C:\\notes\\new.md', '');
  app.key('F5');
  await until(() => row('#tree .t-file', 'new'));
  expect(field().value).toBe('half');
  expect(document.activeElement).toBe(field());
});

test('new files and folders get their name first', async () => {
  const app = await openTree();
  menuAt(row('#tree .t-file', 'a'));
  menuItem('New folder').click();
  enter(app, 'plans');
  const dir = await until(() => row('#tree .t-dir', 'plans'));
  menuAt(dir);
  menuItem('New file here').click();
  expect(field().value).toBe('new-file');
  enter(app, 'june');
  await until(() => app.state.path === 'C:\\notes\\plans\\june.md');
  await until(() => app.state.mode === 'edit' && document.activeElement === app.$('#source'));
  await until(() => row('#tree .t-file.active', 'june'));
  expect(app.$('#tabs').textContent).toContain('a');

  menuAt(row('#tree .t-file', 'june'));
  menuItem('New file here').click();
  app.key('Escape', {}, field());
  expect(app.called('create_file')).toHaveLength(1);
});

test('Delete moves a file to the Recycle Bin and closes its tab', async () => {
  const app = await openTree();
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'last words\n');
  let atTrash;
  const trash = app.disk.delete.bind(app.disk);
  app.disk.delete = (p) => ((atTrash = app.onDisk(p)), trash(p));
  row('#tree .t-file', 'a').focus();
  app.key('Delete', {}, document.activeElement);
  await until(() => toast().includes('Recycle Bin'));
  expect(atTrash).toBe('last words\n');
  expect(app.state.path).toBeNull();
  expect(names('#recents .rc')).toEqual([]);
  expect(app.$('#ask').hidden).toBe(true);
});

test('a file the user keeps stays open', async () => {
  const app = await openTree({ commands: { trash_file: () => false } });
  row('#tree .t-file', 'a').focus();
  app.key('Delete', {}, document.activeElement);
  await until(() => app.called('trash_file').length);
  await tick(20);
  expect(app.state.path).toBe(A);
  expect(toast()).toBe('');
});

test('both groups can be closed and stay closed', async () => {
  let app = await openTree();
  app.$('#recent-head').click();
  app.$('#all-files').click();
  expect(app.$('#recents').hidden && app.$('#tree').hidden).toBe(true);
  app = await bootApp({ files, open: A, keepStorage: true });
  await until(() => app.state.files.length);
  expect(app.$('#recents').hidden && app.$('#tree').hidden).toBe(true);
  // Searching a name still shows the files.
  app.type(app.$('#side-filter'), 'b');
  expect(app.$('#tree').hidden).toBe(false);
});
