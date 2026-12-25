// Files can answer late. What was started for one document must never change
// another one that is on screen, or in the same tab, by the time it ends.

import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\b.md';
const C = 'C:\\notes\\c.md';
const NEW = 'C:\\notes\\new.md';
const files3 = { [A]: 'one\n', [B]: 'other\n', [C]: 'third\n' };
const AUTOSAVE = 700; // a little more than the time after which a change is saved

/**
 * An app in which single answers of the core can be held back:
 * later('read_document', B) keeps the next answer until give() is called. What
 * it says, and what it did to the files, is from the moment it was asked.
 */
async function boot({ files = { [A]: 'one\n', [B]: 'other\n' }, ...options } = {}) {
  const app = await bootApp({ files, open: A, ...options, commands: { 'plugin:dialog|save': () => NEW, ...options.commands } });
  const held = [];
  const { invoke } = window.__TAURI_INTERNALS__;
  window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}, ...rest) => {
    const at = held.findIndex((h) => h.cmd === cmd && (!h.path || h.path === args.path));
    if (at < 0) return invoke(cmd, args, ...rest);
    const [h] = held.splice(at, 1);
    const answer = invoke(cmd, args, ...rest);
    answer.catch(() => {});
    h.asked = true;
    await h.wait;
    return answer;
  };
  const later = (cmd, path) => {
    const h = { cmd, path, asked: false };
    h.wait = new Promise((give) => (h.give = give));
    held.push(h);
    return h;
  };
  const document = await import('../src/document.js');
  const tabs = await import('../src/tabs.js');
  return { ...app, later, openFile: document.openFile, tabs, asked: (h) => until(() => h.asked, h.cmd) };
}

const names = () => [...document.querySelectorAll('.tab-name')].map((e) => e.textContent.trim());
const tabTo = async (app, path) => {
  await app.tabs.showTab(app.tabs.tabOf(path).id);
  await until(() => app.state.path === path);
};
/** Two tabs, with A on screen. */
async function bootTwo(options) {
  const app = await boot(options);
  await app.openFile(B, { newTab: true });
  await tabTo(app, A);
  return app;
}
/** Two tabs from last time, of which only the first was read. */
const bootCold = (options = {}) =>
  boot({ open: undefined, ...options, prefs: { session: { v: 1, active: 0, docs: [A, B].map((path) => ({ path, title: '', untitled: null, draft: null, view: {} })) } } });
const answer = async (app, choice) => {
  await until(() => !app.$('#ask').hidden, 'a question');
  app.$(`#ask [data-choice="${choice}"]`).click();
};

// ───────── Save as ─────────

test('closing the only tab while Save as still writes', async () => {
  const app = await boot();
  const written = app.later('save_document', NEW);
  app.key('S', { ctrlKey: true, shiftKey: true });
  await app.asked(written);
  app.key('w', { ctrlKey: true });
  await tick(30);
  written.give();
  await until(() => app.$('#app').classList.contains('welcome'));
  await tick(AUTOSAVE);
  expect(app.onDisk(NEW)).toBe('one\n');
  expect(app.onDisk(A)).toBe('one\n');
  expect(app.state.path).toBe(null);
});

test('Save as while a file is on its way into the tab', async () => {
  const app = await boot();
  const read = app.later('read_document', B);
  const written = app.later('save_document', NEW);
  const opening = app.openFile(B);
  await app.asked(read);
  app.key('S', { ctrlKey: true, shiftKey: true });
  await app.asked(written);
  read.give();
  await tick(30);
  written.give();
  expect(await opening).toBe('opened');
  await tick(AUTOSAVE);
  expect(app.onDisk(NEW)).toBe('one\n');
  expect(app.onDisk(B)).toBe('other\n');
  expect(app.state).toMatchObject({ path: B, source: 'other\n' });
  expect(app.state.back.map((step) => step.path)).toEqual([NEW]);
});

test('Save as for a document that another one has replaced on screen', async () => {
  let choose;
  const app = await boot({ commands: { 'plugin:dialog|save': () => new Promise((r) => (choose = r)) } });
  app.key('S', { ctrlKey: true, shiftKey: true });
  await until(() => choose);
  await app.emit('open-file', B); // from Explorer
  await until(() => app.state.path === B);
  choose(NEW);
  await until(() => app.disk.has(NEW), 'the new file');
  await until(() => names().join() === 'new,b');
  expect(app.onDisk(NEW)).toBe('one\n');
  expect(app.state).toMatchObject({ path: B, source: 'other\n' });
  await tabTo(app, NEW);
  expect(app.state.source).toBe('one\n');
});

test('Save as to a file that another program changes right away', async () => {
  const app = await boot();
  app.key('S', { ctrlKey: true, shiftKey: true });
  const written = app.later('save_document', NEW);
  await app.asked(written);
  app.disk.set(NEW, 'theirs\n');
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'mine\n');
  written.give();
  await until(() => app.$('.conflict [data-choice="mine"]'), 'a question');
  expect(app.onDisk(NEW)).toBe('theirs\n');
  expect(app.state).toMatchObject({ path: NEW, source: 'mine\n' });
});

test('Save as refuses a file that was opened while the dialog was open', async () => {
  let choose;
  const app = await boot({ files: { [A]: 'one\n', [NEW]: 'old\n' }, commands: { 'plugin:dialog|save': () => new Promise((r) => (choose = r)) } });
  app.key('S', { ctrlKey: true, shiftKey: true });
  await until(() => choose);
  await app.emit('open-file', NEW);
  await until(() => app.state.path === NEW);
  choose(NEW);
  await until(() => app.$('#toast').textContent.includes('another tab'));
  await tick(AUTOSAVE);
  expect(app.onDisk(NEW)).toBe('old\n');
  expect(names()).toEqual(['a', 'new']);
});

test('a file that Save as is writing gets no second tab', async () => {
  const ways = {
    'Ctrl+Shift+T': (app) => app.key('T', { ctrlKey: true, shiftKey: true }),
    'the file list': (app) => void app.openFile(NEW, { newTab: true }),
    Explorer: (app) => void app.emit('open-file', NEW),
  };
  for (const [name, open] of Object.entries(ways)) {
    const app = await boot({ files: { [A]: 'one\n', [NEW]: 'old\n' } });
    await app.openFile(NEW, { newTab: true });
    await app.tabs.closeTab();
    const written = app.later('save_document', NEW);
    app.key('S', { ctrlKey: true, shiftKey: true });
    await app.asked(written);
    open(app);
    await tick(30);
    written.give();
    await until(() => app.$('#toast').textContent.includes('Saved as'));
    await tick(50);
    expect(app.tabs.allTabs().map((d) => d.path), name).toEqual([NEW]);
    expect(app.state, name).toMatchObject({ path: NEW, source: 'one\n' });
  }
});

test('and is opened when Save as could not write it', async () => {
  const app = await boot({ files: { [A]: 'one\n', [NEW]: 'old\n' }, commands: { save_document: () => Promise.reject('in use') } });
  const written = app.later('save_document', NEW);
  app.key('S', { ctrlKey: true, shiftKey: true });
  await app.asked(written);
  void app.emit('open-file', NEW);
  written.give();
  await until(() => app.state.path === NEW);
  expect(names()).toEqual(['a', 'new']);
  expect(app.state.source).toBe('old\n');
});

test('nor does it come on top of a file that was asked for later', async () => {
  for (const [name, asked, open] of [
    ['one file each', [[NEW], [B]], [NEW, B]],
    ['both wait', [[NEW], [NEW, B]], [NEW, B]],
    ['with others', [[NEW, C], [B]], [NEW, B, C]],
  ]) {
    const app = await boot({ files: { ...files3, [NEW]: 'old\n' } });
    const written = app.later('save_document', NEW);
    app.key('S', { ctrlKey: true, shiftKey: true });
    await app.asked(written);
    for (const paths of asked) void app.tabs.openTabs(paths);
    await tick(30);
    written.give();
    await until(() => app.state.path === B, name);
    await tick(50);
    expect(app.state, name).toMatchObject({ path: B, source: 'other\n' });
    expect(app.tabs.allTabs().map((d) => d.path).sort(), name).toEqual([...open].sort());
    expect(JSON.parse(localStorage.getItem('noumark.recents')).map((r) => r.path), name).toEqual(expect.arrayContaining(open));
  }
});

test('Save as keeps the line endings for a question about that file', async () => {
  const app = await boot({ files: { [A]: 'one\r\n' } });
  const written = app.later('save_document', NEW);
  app.key('S', { ctrlKey: true, shiftKey: true });
  await app.asked(written);
  app.disk.set(NEW, 'theirs\n');
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'mine\n');
  written.give();
  (await until(() => app.$('.conflict [data-choice="copy"]'), 'a question')).click();
  await until(() => app.called('save_copy').length);
  expect(app.called('save_copy')[0].text).toBe('mine\r\n');
});

// ───────── a drive that does not answer ─────────

/** Opening a file from Explorer. */
const explorer = (app, path) => void app.emit('open-file', path);
const never = (path) => {
  let give;
  const read = (args, disk) => (args.path !== path ? { encoding: 'utf-8', readOnly: null, root: 'C:\\notes', text: disk.get(args.path), stamp: args.path } : new Promise((r) => (give = () => r({ encoding: 'utf-8', readOnly: null, root: 'C:\\notes', text: disk.get(path), stamp: path }))));
  return { read, answer: () => give() };
};

test('a file from Explorer that does not arrive only holds up its own tab', async () => {
  const app = await boot({ files: files3 });
  const read = app.later('read_document', B);
  explorer(app, B);
  await app.asked(read);
  explorer(app, C);
  await until(() => app.state.path === C);
  expect(names()).toEqual(['a', 'b', 'c']);
  read.give();
  await tick(30);
  expect(app.state.path).toBe(C);
  await tabTo(app, B);
  expect(app.state.source).toBe('other\n');
  expect(JSON.parse(localStorage.getItem('noumark.recents')).map((r) => r.path)).toEqual([B, C, A]);
});

test('files from Explorer are all in Recent, but not the one on screen once it was removed', async () => {
  const app = await boot({ files: files3 });
  const recent = () => JSON.parse(localStorage.getItem('noumark.recents')).map((r) => r.path);
  (await import('../src/core/recents.js')).removeRecent(A);
  expect(recent()).toEqual([]);
  const read = app.later('read_document', B);
  explorer(app, B);
  await app.asked(read);
  explorer(app, C);
  await until(() => app.state.path === C);
  expect(recent()).toEqual([C, B]);
  read.give();
});

test('a tab from last time that does not arrive does not hold up a file from Explorer', async () => {
  const slow = never(A);
  const session = { v: 1, active: 0, docs: [A, B].map((path) => ({ path, title: '', untitled: null, draft: null, view: {} })) };
  // The start screen shows up when it takes too long.
  const app = await boot({ files: files3, open: undefined, prefs: { session }, commands: { read_document: slow.read } });
  expect(names()).toEqual(['a', 'b', 'New tab']);
  explorer(app, C);
  await until(() => app.state.path === C);
  expect(names()).toEqual(['a', 'b', 'c']);
  slow.answer();
  await tick(30);
  expect(app.state).toMatchObject({ path: C, source: 'third\n' });
  expect(names()).toEqual(['a', 'b', 'c']);
});

test('the file the app was started with does not hold up the others', async () => {
  const slow = never(A);
  const session = { v: 1, active: 0, docs: [B, C].map((path) => ({ path, title: '', untitled: null, draft: null, view: {} })) };
  const app = await boot({ files: { ...files3, [NEW]: 'new\n' }, open: undefined, prefs: { session }, commands: { read_document: slow.read, take_pending: () => [A] } });
  explorer(app, NEW);
  explorer(app, NEW);
  await until(() => app.state.path === NEW);
  expect(names()).toEqual(['b', 'c', 'a', 'new']);
  slow.answer();
  await tick(30);
  expect(app.state.path).toBe(NEW);
  expect(app.tabs.allTabs()).toHaveLength(4);
});

test('a question about text that cannot be saved does not hold up files from Explorer', async () => {
  const app = await boot({ files: files3, commands: { save_document: () => Promise.reject({ kind: 'busy', message: 'in use' }) } });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'mine\n');
  await until(() => app.$('#save-state').dataset.state === 'error');
  explorer(app, A);
  explorer(app, B);
  explorer(app, C);
  await until(() => app.state.path === C);
  expect(names()).toEqual(['a', 'b', 'c']);
  expect(app.$('#ask').hidden).toBe(true);
  await until(() => [...app.drafts.values()].some((d) => d.content === 'mine\n'), 'the draft');
  await tabTo(app, A);
  expect(app.state.source).toBe('mine\n');
});

test('several files that are dropped or picked do not wait for each other', async () => {
  const app = await boot({ files: files3, open: undefined, commands: { 'plugin:dialog|open': () => [A, B, C] } });
  const read = app.later('read_document', A);
  app.key('o', { ctrlKey: true });
  await until(() => app.state.path === C);
  expect(names()).toEqual(['a', 'b', 'c']);
  expect([read.asked, app.called('read_document').length]).toEqual([false, 1]);
});

test('the question about a new document is about that one, whatever is on screen', async () => {
  for (const choice of ['save', 'discard']) {
    const app = await boot();
    app.key('n', { ctrlKey: true });
    await until(() => app.state.untitled === 1);
    app.type(app.$('#source'), 'my notes\n');
    app.key('w', { ctrlKey: true });
    await until(() => !app.$('#ask').hidden, 'a question');
    await app.emit('open-file', B);
    await until(() => app.state.path === B);
    await answer(app, choice);
    await until(() => names().join() === 'a,b', choice);
    await tick(AUTOSAVE);
    expect(app.onDisk(B)).toBe('other\n');
    expect(app.state).toMatchObject({ path: B, source: 'other\n' });
    expect(app.disk.has(NEW) && app.onDisk(NEW)).toBe(choice === 'save' && 'my notes\n');
    expect(app.drafts.size).toBe(0);
  }
});

test('a tab is gone when it is closed, also while the next one does not arrive', async () => {
  const app = await bootCold();
  const read = app.later('read_document', B);
  const closing = app.tabs.closeTab();
  await app.asked(read);
  await until(() => names().join() === 'New tab,b');
  expect(app.$('#app').classList.contains('welcome')).toBe(true);
  read.give();
  expect(await closing).toBe(true);
  expect(app.state.path).toBe(B);
  expect(app.tabs.allTabs().map((d) => d.path)).toEqual([B]);
  expect(app.state.source).toBe('other\n');
});

test('what is asked for while a closing tab is saved is shown, not the tab beside it', async () => {
  const ways = { Explorer: explorer, 'a click on its tab': (app, path) => void app.tabs.showTab(app.tabs.tabOf(path).id) };
  for (const [name, show] of Object.entries(ways)) {
    // The file of C was not read yet.
    const docs = [A, B, C].map((path) => ({ path, title: '', untitled: null, draft: null, view: {} }));
    const app = await boot({ files: files3, open: undefined, prefs: { session: { v: 1, active: 1, docs } } });
    await until(() => app.state.path === B);
    await tabTo(app, A);
    app.key('e', { ctrlKey: true });
    app.type(app.$('#source'), 'two\n');
    const written = app.later('save_document', A);
    const closing = app.tabs.closeTab();
    await app.asked(written);
    show(app, C);
    await tick(30);
    written.give();
    expect(await closing, name).toBe(true);
    await tick(30);
    expect(app.state, name).toMatchObject({ path: C, source: 'third\n' });
    expect(app.tabs.allTabs().map((d) => d.path).sort(), name).toEqual([B, C]);
    expect(app.onDisk(A), name).toBe('two\n');
  }
});

test('closing one tab and the others at the same moment comes to an end', async () => {
  const app = await bootTwo();
  const { id } = app.tabs.tabOf(A);
  // Each of them shows the tab that the other one closes.
  await Promise.all([app.tabs.closeTab(id), app.tabs.closeOthers(id)]);
  expect(app.tabs.allTabs()).toHaveLength(1);
  expect(app.tabs.activeTab().path).toBe(app.state.path);
});

test('a tab that is closed twice asks once', async () => {
  const app = await boot();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'my notes\n');
  const { id } = app.tabs.activeTab();
  const closing = [app.tabs.closeTab(id), app.tabs.closeTab(id)];
  await answer(app, 'discard');
  await Promise.all(closing);
  await tick(30);
  expect(app.$('#ask').hidden).toBe(true);
  expect(app.state).toMatchObject({ path: A, source: 'one\n' });
});

// ───────── opening ─────────

test('a file that was saved while it was read again', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  const read = app.later('read_document', A);
  const opening = app.openFile(A); // a link to itself
  await app.asked(read);
  app.type(app.$('#source'), 'one\ntwo\n');
  await until(() => app.onDisk(A) === 'one\ntwo\n');
  read.give();
  await opening;
  expect(app.state.source).toBe('one\ntwo\n');
  expect(app.$('#source').value).toBe('one\ntwo\n');
});

test('a file that got another name while it was read', async () => {
  const app = await bootCold();
  const read = app.later('read_document', B);
  const showing = app.tabs.showTab(app.tabs.tabOf(B).id);
  await app.asked(read);
  app.disk.set(NEW, app.disk.get(B));
  app.disk.delete(B);
  app.tabs.moved(B, NEW);
  read.give();
  await showing;
  expect(app.state).toMatchObject({ path: NEW, source: 'other\n' });
  expect(app.called('watch_file').at(-1).path).toBe(NEW);
});

test('a file in a folder that is just getting another name', async () => {
  const app = await boot();
  const { whileNotSaving } = await import('../src/document.js');
  let rename;
  const renaming = whileNotSaving(async () => {
    await new Promise((r) => (rename = r));
    app.disk.set(NEW, app.disk.get(B));
    app.disk.delete(B);
    app.tabs.moved(B, NEW);
  });
  const opening = app.openFile(B);
  await until(() => rename);
  rename();
  await renaming;
  expect(await opening).toBe('opened');
  expect(app.state).toMatchObject({ path: NEW, source: 'other\n' });
  expect(app.$('#toast').textContent).not.toContain('Cannot open');
});

test('a failure that comes when the tab is shown already', async () => {
  let fail;
  let reads = 0;
  const app = await bootCold({
    commands: {
      read_document({ path }, disk) {
        if (path === B && ++reads === 1) return new Promise((_, no) => (fail = () => no('timeout')));
        return { text: disk.get(path), encoding: 'utf-8', readOnly: null, root: 'C:\\notes', stamp: disk.get(path) };
      },
    },
  });
  const { id } = app.tabs.tabOf(B);
  const first = app.tabs.showTab(id);
  await until(() => fail);
  expect(await app.tabs.showTab(id)).toBe('opened');
  fail();
  expect(await first).toBe('superseded');
  expect(app.tabs.activeTab()).toMatchObject({ id, path: B });
  expect(app.state.path).toBe(B);
  expect(names()).toEqual(['a', 'b']);
});

test('text typed into a tab that is being closed is asked about', async () => {
  const app = await bootCold();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  await app.tabs.closeTab(app.tabs.tabOf(A).id);
  const read = app.later('read_document', B);
  const closing = app.tabs.closeTab();
  await app.asked(read);
  app.type(app.$('#source'), 'my notes\n');
  read.give();
  await until(() => !app.$('#ask').hidden, 'a question');
  expect(app.state.source).toBe('my notes\n');
  app.key('Escape');
  expect(await closing).toBe(false);
  expect(app.state.source).toBe('my notes\n');
  expect(names()).toHaveLength(2);
});

// ───────── closing the window ─────────

/** What the files and drafts hold at the moment the window goes. */
function atTheEnd(app) {
  const { invoke } = window.__TAURI_INTERNALS__;
  let end = null;
  window.__TAURI_INTERNALS__.invoke = (cmd, ...rest) => {
    if (cmd === 'plugin:window|destroy') end = { a: app.onDisk(A), drafts: [...app.drafts.values()].map((d) => d.content) };
    return invoke(cmd, ...rest);
  };
  return () => until(() => end, 'the window to close');
}

test('closing the window takes along what is typed until it is gone', async () => {
  const app = await boot();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'my');
  const end = atTheEnd(app);
  const stored = app.later('draft_save');
  app.emit('tauri://close-requested', null);
  await app.asked(stored);
  app.type(app.$('#source'), 'my notes');
  stored.give();
  expect((await end()).drafts).toEqual(['my notes']);
});

test('the same for text that has a file', async () => {
  const app = await boot();
  app.key('n', { ctrlKey: true });
  await until(() => app.state.untitled === 1);
  app.type(app.$('#source'), 'my notes');
  await tabTo(app, A);
  app.key('e', { ctrlKey: true });
  const end = atTheEnd(app);
  const stored = app.later('draft_save');
  app.emit('tauri://close-requested', null);
  await app.asked(stored);
  app.type(app.$('#source'), 'one\ntwo\n');
  stored.give();
  expect(await end()).toEqual({ a: 'one\ntwo\n', drafts: ['my notes'] });
});

test('a file that does not answer keeps its unsaved text for the next start, and the window closes', async () => {
  const unsaved = (path, draft, was) => ({ path, title: '', untitled: null, draft, view: { stamp: `stamp of ${JSON.stringify(was)}` } });
  const docs = [unsaved(A, 'd1', 'one\n'), unsaved(C, 'd2', 'third\n'), unsaved(B, null, 'other\n')];
  const drafts = [['d1', A, 'mine\n'], ['d2', C, 'mine too\n']].map(([id, path, content]) => ({ id, title: '', path, eol: '\n', content, savedAt: 1 }));
  const app = await boot({ files: files3, open: undefined, prefs: { session: { v: 1, active: 2, docs } }, drafts });
  await until(() => app.state.path === B);
  const read = app.later('read_document', A);
  app.emit('tauri://close-requested', null);
  await app.asked(read);
  await until(() => app.called('plugin:window|destroy').length, 'the window to close');
  const kept = () => ({ a: app.onDisk(A), c: app.onDisk(C), drafts: [...app.drafts.values()].map((d) => d.content) });
  expect(kept()).toEqual({ a: 'one\n', c: 'mine too\n', drafts: ['mine\n'] });
  const session = JSON.parse(localStorage.getItem('noumark.session')).docs;
  expect(session.map((d) => [d.path, d.draft])).toEqual([[A, 'd1'], [C, null], [B, null]]);
  expect(session[0].view).toEqual(docs[0].view);
  // An answer that comes after all changes nothing.
  read.give();
  await tick(30);
  expect(app.state.path).not.toBe(A);
  expect(kept()).toEqual({ a: 'one\n', c: 'mine too\n', drafts: ['mine\n'] });
});

// ───────── other late answers ─────────

test('Ctrl+S keeps a version of the document it was pressed in', async () => {
  const app = await bootTwo();
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'one\ntwo\n');
  const written = app.later('save_document', A);
  app.key('s', { ctrlKey: true });
  await app.asked(written);
  const switching = tabTo(app, B);
  await tick(20);
  written.give();
  await switching;
  await until(() => app.called('history_save').some((v) => v.manual));
  expect(app.called('history_save').filter((v) => v.manual)).toMatchObject([{ path: A, content: 'one\ntwo\n' }]);
});

test('a save that waited does not ask what was just answered', async () => {
  const app = await boot({ commands: { save_document: () => ({ status: 'missing' }) } });
  app.key('e', { ctrlKey: true });
  const written = app.later('save_document', A);
  app.type(app.$('#source'), 'two\n');
  await app.asked(written);
  app.type(app.$('#source'), 'three\n');
  await tick(AUTOSAVE);
  written.give();
  await until(() => !app.$('#ask').hidden, 'a question');
  app.key('Escape'); // decide later
  await tick(50);
  expect(app.$('#ask').hidden).toBe(true);
  expect(app.$('#save-state').dataset.state).toBe('paused');
});

test('what is typed while a copy is written goes on in the document', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  app.disk.set(A, 'theirs\n');
  app.type(app.$('#source'), 'mine\n');
  app.key('s', { ctrlKey: true });
  const copied = app.later('save_copy');
  (await until(() => app.$('.conflict [data-choice="copy"]'))).click();
  await app.asked(copied);
  app.type(app.$('#source'), 'mine\n\nand more\n');
  copied.give();
  await until(() => app.onDisk(A) === 'theirs\n\nand more\n');
  expect(app.$('#source').value).toBe('theirs\n\nand more\n');
  expect([...app.disk].find(([path]) => path.includes('('))[1].text).toBe('mine\n');
});

test('a link leads nowhere once another document is on screen', async () => {
  const link = '[next](c.md) [[c]]\n';
  const C = 'C:\\notes\\c.md';
  const app = await bootTwo({ files: { [A]: link, [B]: 'other\n', [C]: 'third\n' }, commands: { resolve_link: () => ({ kind: 'markdown', path: C }), resolve_wiki: () => C } });
  for (const [cmd, selector] of [['resolve_link', 'a:not(.wikilink)'], ['resolve_wiki', 'a.wikilink']]) {
    await tabTo(app, A);
    await until(() => app.state.root);
    const resolved = app.later(cmd);
    (await until(() => app.$(`#doc ${selector}`))).click();
    await app.asked(resolved);
    await tabTo(app, B);
    resolved.give();
    await tick(50);
    expect(app.state.path).toBe(B);
    expect(names()).toEqual(['a', 'b']);
  }
});

test('the table of contents is brought up to date where that was asked for', async () => {
  const text = '<!-- toc -->\n<!-- /toc -->\n\n## One\n';
  const app = await bootTwo({ files: { [A]: text, [B]: text } });
  const { updateToc } = await import('../src/editing.js');
  const updating = updateToc();
  const switching = tabTo(app, B);
  await Promise.all([updating, switching]);
  await tick(AUTOSAVE);
  expect(app.onDisk(B)).toBe(text);
});

test('a picture arrives although the text was changed meanwhile, but not in another file of the tab', async () => {
  for (const [meanwhile, text] of [
    [(app) => app.type(app.$('#source'), 'Look: '), 'Look: ![x](assets/x.png)'],
    [(app) => app.openFile(B), 'other\n'],
  ]) {
    const app = await boot({ commands: { add_image: () => ({ link: 'assets/x.png' }) } });
    app.key('e', { ctrlKey: true });
    const { insertPictures } = await import('../src/paste.js');
    const stored = app.later('add_image');
    const inserting = insertPictures(['D:\\x.png']);
    await app.asked(stored);
    await meanwhile(app);
    app.$('#source').setSelectionRange(99, 99);
    stored.give();
    await inserting;
    expect(app.state.source).toBe(text);
  }
});

test('restoring a version keeps the text that is there by then', async () => {
  const app = await boot({
    commands: { history_list: () => [{ id: '1.md', time: Date.now() - 60_000, kind: 'auto', size: 4 }], history_read: () => 'old\n' },
  });
  const { openHistory } = await import('../src/history.js');
  await openHistory();
  await until(() => app.$('.diff'));
  const kept = app.later('history_save');
  app.$('[data-do="restore"]').click();
  await app.asked(kept);
  app.disk.set(A, 'newer\n');
  await app.emit('file-changed', A);
  await until(() => app.state.source === 'newer\n');
  kept.give();
  await until(() => app.onDisk(A) === 'old\n');
  expect(app.called('history_save').filter((v) => v.manual).map((v) => v.content)).toEqual(['one\n', 'newer\n']);
});

// ───────── a file never loses its text by itself ─────────

test('a tab that is empty for another reason than the user asks before its file is emptied', async () => {
  const view = { stamp: 'stamp of "one\\n"' };
  const last = () =>
    boot({
      open: undefined,
      drafts: [{ id: 'd1', title: 'a.md', path: A, eol: '\n', content: '' }],
      prefs: { session: { v: 1, active: 0, docs: [{ path: A, title: 'a.md', untitled: null, draft: 'd1', view }] } },
    });
  let app = await last();
  await answer(app, 'discard');
  await until(() => app.$('#source').value === 'one\n');
  await tick(AUTOSAVE);
  expect(app.onDisk(A)).toBe('one\n');
  expect(app.called('save_document')).toEqual([]);

  app = await last();
  await until(() => !app.$('#ask').hidden, 'a question');
  app.key('Escape'); // decide later
  await tick(AUTOSAVE);
  expect(app.onDisk(A)).toBe('one\n');
  expect(app.$('#save-state').dataset.state).toBe('paused');
  app.key('s', { ctrlKey: true });
  await answer(app, 'save');
  await until(() => app.onDisk(A) === '');
  expect(app.called('history_save')[0]).toMatchObject({ path: A, content: 'one\n', manual: true });
});

test('a file that the user empties keeps its text as a version first', async () => {
  const app = await boot();
  app.key('e', { ctrlKey: true });
  const kept = app.later('history_save');
  app.type(app.$('#source'), '');
  await app.asked(kept);
  expect(app.called('history_save')).toMatchObject([{ path: A, content: 'one\n', manual: true }]);
  await tick(30);
  expect(app.onDisk(A)).toBe('one\n');
  kept.give();
  await until(() => app.onDisk(A) === '');
  expect(app.$('#ask').hidden).toBe(true);
});

test('and the user is asked when that text cannot be kept', async () => {
  const empty = async (history_save) => {
    const app = await boot({ commands: { history_save } });
    app.key('e', { ctrlKey: true });
    app.type(app.$('#source'), '');
    return app;
  };
  for (const [name, fails] of [
    ['no place left', () => Promise.reject('disk full')],
    ['too large', () => ({ text: 'tooLarge', before: null })],
  ]) {
    let app = await empty(fails);
    await answer(app, 'discard');
    expect(app.$('#ask-text').textContent, name).toContain('version history');
    expect(app.$('#ask-text').textContent, name).not.toContain('you did not delete it');
    await until(() => app.$('#source').value === 'one\n');
    await tick(AUTOSAVE);
    expect(app.onDisk(A), name).toBe('one\n');

    app = await empty(fails);
    await answer(app, 'save');
    await until(() => app.onDisk(A) === '');
    await tick(30);
    expect(app.$('#ask').hidden, name).toBe(true);
  }
  // That is what the user wanted.
  const app = await empty(() => ({ text: 'off', before: null }));
  await until(() => app.onDisk(A) === '');
  expect(app.$('#ask').hidden).toBe(true);
});

test('a save that fails after that question does not ask it again', async () => {
  let writes = 0;
  const app = await boot({
    commands: {
      history_save: () => Promise.reject('disk full'),
      save_document: () => (writes++, Promise.reject('in use')),
    },
  });
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), '');
  await answer(app, 'save');
  await until(() => writes === 1);
  app.key('s', { ctrlKey: true });
  await until(() => writes === 2);
  expect(app.$('#ask').hidden).toBe(true);
});

test('a block edit or an undo that leaves nothing counts as emptied by the user', async () => {
  const app = await boot();
  app.$('#doc p').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  app.type(app.$('.block-editor textarea'), '');
  app.key('Enter', { ctrlKey: true }, app.$('.block-editor textarea'));
  await until(() => app.onDisk(A).trim() === '');
  app.key('z', { ctrlKey: true });
  await until(() => app.onDisk(A) === 'one\n');
  app.key('y', { ctrlKey: true });
  await until(() => app.onDisk(A).trim() === '');
  expect(app.$('#ask').hidden).toBe(true);
});
