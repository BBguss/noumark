// What is on screen after a start: the tabs of last time, text that never got
// into its file, and the files the app was started with.

import { expect, test } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\b.md';
const C = 'C:\\notes\\c.md';
const GONE = 'C:\\notes\\gone.md';
const files = { [A]: '# A\n', [B]: '# B\n', [C]: '# C\n' };
const AUTOSAVE = 700;

const tab = (path, more = {}) => ({ path, title: '', untitled: null, draft: null, view: {}, ...more });
const lastTime = (docs, active = 0) => ({ session: { v: 1, active, docs } });
const draft = (id, content, path = A) => ({ id, title: 'a.md', path, eol: '\n', content, savedAt: 1 });

async function boot({ pending = [], ...options }) {
  const app = await bootApp({ files, open: pending.at(-1), ...options, commands: { take_pending: () => pending, ...options.commands } });
  const tabs = await import('../src/tabs.js');
  // Which files have a tab, and which of them unsaved text.
  const all = () => tabs.allTabs().map((d) => `${d.path}${d.dirty ? ' unsaved' : ''}`);
  await tick(30);
  return { ...app, tabs, all };
}
/** Starts again after a crash. */
const again = (app) => boot({ files: Object.fromEntries(app.disk), drafts: [...app.drafts.values()], keepStorage: true });
const recovered = (app) => app.$('#toast').textContent.includes('brought back');

// ───────── text that a crash left behind ─────────

test('unsaved text gets into the tab its file had last time', async () => {
  let app = await boot({ prefs: lastTime([tab(B), tab(A)], 1), drafts: [draft('d1', '# mine\n')] });
  expect(app.all()).toEqual([B, `${A} unsaved`]);
  expect(app.state).toMatchObject({ path: A, source: '# mine\n', draft: 'd1' });
  expect(recovered(app)).toBe(true);
  // What changed since then is not known, so nothing is written without asking.
  await tick(AUTOSAVE);
  expect(app.onDisk(A)).toBe('# A\n');
  expect(app.$('#save-state').dataset.state).toBe('paused');
  // From now on it belongs to that tab.
  app = await again(app);
  expect(app.all()).toEqual([B, `${A} unsaved`]);
  expect(app.state.source).toBe('# mine\n');
  expect(recovered(app)).toBe(false);
});

test('and a tab of its own when that one has other unsaved text', async () => {
  const view = { stamp: 'stamp of "# A\\n"' };
  let app = await boot({ prefs: lastTime([tab(A, { draft: 'd1', view }), tab(B)]), drafts: [draft('d1', '# mine\n'), draft('d2', '# mine too\n')], commands: { save_document: () => Promise.reject('in use') } });
  expect(app.all()).toEqual([`${A} unsaved`, B, `${A} unsaved`]);
  expect(app.state.source).toBe('# mine\n');
  expect(recovered(app)).toBe(true);
  const other = () => app.tabs.showTab(app.tabs.allTabs().find((d) => d.draft === 'd2').id);
  await other();
  expect(app.state).toMatchObject({ path: A, source: '# mine too\n', paused: true });
  expect(app.onDisk(A)).toBe('# A\n');

  app = await again(app);
  expect(app.all()).toEqual([`${A} unsaved`, B, `${A} unsaved`]);
  expect(recovered(app)).toBe(false);
  await other();
  expect(app.state.source).toBe('# mine too\n');
});

test('the same when the app is started with that file', async () => {
  for (const [name, docs, all] of [
    ['no tabs from last time', [], [`${A} unsaved`]],
    ['tabs of other files', [tab(B), tab(C)], [B, C, `${A} unsaved`]],
    ['one tab of another file', [tab(B)], [`${A} unsaved`]],
    ['a tab of that file', [tab(A), tab(B)], [`${A} unsaved`, B]],
    ['only a tab of that file', [tab(A)], [`${A} unsaved`]],
  ]) {
    const app = await boot({ pending: [A], prefs: lastTime(docs), drafts: [draft('d1', '# mine\n')] });
    expect(app.all(), name).toEqual(all);
    expect(app.state, name).toMatchObject({ path: A, source: '# mine\n', paused: true });
    expect(recovered(app), name).toBe(true);
    expect(app.onDisk(A), name).toBe('# A\n');
  }
});

test('and also when that is not the file on screen', async () => {
  const app = await boot({ pending: [A, B], drafts: [draft('d1', '# mine\n')] });
  expect(app.all()).toEqual([`${A} unsaved`, B]);
  expect(app.state.path).toBe(B);
  await app.tabs.showTab(app.tabs.tabOf(A).id);
  expect(app.state.source).toBe('# mine\n');
});

test('an empty draft does not hide a file that changed since', async () => {
  const last = (stamp, disk = files) => boot({ files: disk, prefs: lastTime([tab(A, { draft: 'd1', view: { stamp } }), tab(B)]), drafts: [draft('d1', ' \n')] });
  let app = await last('stamp of an older text');
  expect(app.state).toMatchObject({ path: A, source: '# A\n', draft: null });
  expect(app.all()).toEqual([A, B]);
  expect(app.drafts.size).toBe(0);
  // Nor one that is gone.
  app = await last('stamp of "# A\\n"', { [B]: '# B\n' });
  expect(app.all()).toEqual([B]);
  expect(app.drafts.size).toBe(0);
});

// ───────── files the app was started with ─────────

test('files that were open last time get no second tab', async () => {
  const app = await boot({ pending: [A, B], prefs: lastTime([tab(B), tab(A), tab(C)], 2) });
  expect(app.all()).toEqual([B, A, C]);
  expect(app.state).toMatchObject({ path: B, source: '# B\n' });
});

test('when the file is gone, the tabs of last time are shown', async () => {
  for (const [name, session, all, path] of [
    ['one tab', lastTime([tab(A)]), [A], A],
    ['several tabs', lastTime([tab(A), tab(B)], 1), [A, B], B],
    ['that file was one of them', lastTime([tab(GONE), tab(A)]), [A], A],
  ]) {
    const app = await boot({ pending: [GONE], prefs: session });
    expect(app.all(), name).toEqual(all);
    expect(app.state.path, name).toBe(path);
    expect(app.$('#toast').textContent, name).toContain('Cannot open file');
  }
});
