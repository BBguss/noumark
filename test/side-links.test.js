import { expect, test } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const A = 'C:\\notes\\a.md';
const B = 'C:\\notes\\b.md';
const files = { [A]: '# A\n\n[gone](plans/gone.md) and [[New page]]\n', [B]: 'x\n\nSee [the <i>start</i>](a.md).\n' };
const problem = (o) => ({ kind: 'link', reason: 'missingFile', text: 'x', line: 2, column: 7, length: 4, ...o });

const commands = {
  backlinks: ({ path }) => ({
    links: path === A ? [{ path: B, rel: 'b.md', line: 2, kind: 'link', context: 'See [the <i>start</i>](a.md).', text: 'the <i>start</i>' }] : [],
    complete: true,
  }),
  check_folder({ onFile }, disk, send) {
    const problems = [
      problem({ dest: 'plans/gone.md' }),
      problem({ dest: 'New page', kind: 'wiki' }),
      problem({ dest: 'pic.png', kind: 'image', reason: 'missingImage' }),
      problem({ dest: 'data.csv' }),
      problem({ dest: '', reason: 'emptyLink' }),
    ].filter((p) => !disk.has('C:\\notes\\New page.md') || p.kind !== 'wiki');
    send(onFile, 0, { path: A, rel: 'a.md', problems, checked: 5, external: 0 });
    return { problems: problems.length, stopped: null };
  },
  resolve_link: ({ href }) => (href.startsWith('..') ? { kind: 'missing', path: 'C:\\elsewhere.md' } : { kind: 'missing', path: `C:\\notes\\${href.replaceAll('/', '\\')}` }),
};

const all = (sel) => [...document.querySelectorAll(sel)];
const broken = (name) => all('.b-link').find((e) => e.querySelector('b').textContent === name);

async function openLinks(app) {
  app.$('#side-seg [data-side="links"]').click();
  await until(() => all('.b-link').length);
}

test('shows who links to the open file and which links are broken', async () => {
  const app = await bootApp({ files, open: A, commands });
  await openLinks(app);
  expect(app.$('#links-back-head').textContent).toBe('Links to a');
  expect(all('#links-back .s-hit').map((e) => e.textContent)).toEqual(['See the <i>start</i>.']);
  expect(app.$('#links-back mark').textContent).toBe('the <i>start</i>');
  expect(all('.b-link b').map((e) => e.textContent)).toEqual(['plans/gone.md', 'New page', 'pic.png', 'data.csv', '[x]()']);
  expect(broken('New page').querySelector('small').textContent).toBe('a, line 3');
  // Only pages can be created.
  expect(all('.b-link').filter((e) => e.querySelector('.b-make')).map((e) => e.querySelector('b').textContent)).toEqual(['plans/gone.md', 'New page']);

  // It follows the document on screen.
  app.$('#links-back .s-hit').click();
  await until(() => app.state.path === B && app.$('#links-back .side-note'));
  expect(app.$('#links-back-head').textContent).toBe('Links to b');
  expect(app.$('#links-back .side-note').textContent).toBe('No other file links here yet.');
});

test('creates the page a link leads to, with its folder', async () => {
  const app = await bootApp({ files, open: A, commands });
  await openLinks(app);
  broken('New page').querySelector('.b-make').click();
  await until(() => app.state.path === 'C:\\notes\\New page.md');
  expect(app.state.mode).toBe('edit');
  await until(() => !broken('New page'));

  broken('plans/gone.md').querySelector('.b-make').click();
  await until(() => app.state.path === 'C:\\notes\\plans\\gone.md');
  expect(app.called('create_folder')).toEqual([{ dir: 'C:\\notes', name: 'plans' }]);
});

test('creates nothing outside the folder', async () => {
  const outside = { ...commands, check_folder: ({ onFile }, _, send) => (send(onFile, 0, { path: A, rel: 'a.md', problems: [problem({ dest: '../elsewhere.md' })] }), { stopped: null }) };
  const app = await bootApp({ files, open: A, commands: outside });
  await openLinks(app);
  app.$('.b-make').click();
  await until(() => app.$('#toast').textContent.includes('not possible'));
  expect(app.called('create_file')).toEqual([]);
});

test('says so when not every file was looked at', async () => {
  const part = (more = {}) => ({ ...commands, ...more, check_folder: (args, disk, send) => ({ ...(more.check_folder ?? commands.check_folder)(args, disk, send), stopped: 'fileLimit' }), backlinks: (a) => ({ ...commands.backlinks(a), complete: false }) });
  const app = await bootApp({ files, open: A, commands: part() });
  await openLinks(app);
  const notes = (el) => [...app.$(el).querySelectorAll('.side-note')].map((e) => e.textContent);
  await until(() => notes('#links-broken').length);
  expect(notes('#links-back')).toEqual(['Not every file could be looked at, so links can be missing here.']);
  expect(notes('#links-broken')).toEqual(['This folder is too large to check every link.']);
  app.$('#links-back .s-hit').click();
  await until(() => app.state.path === B && !app.$('#links-back .s-hit'));
  await until(() => notes('#links-back')[0] === 'Not every file could be looked at, so links can be missing here.');

  const none = await bootApp({ files, open: A, commands: part({ check_folder: () => ({}) }) });
  none.$('#side-seg [data-side="links"]').click();
  await until(() => none.$('#links-broken .side-note')?.textContent === 'This folder is too large to check every link.');
});

test('says so when every link works, and when the check fails', async () => {
  const app = await bootApp({ files, open: A });
  app.$('#side-seg [data-side="links"]').click();
  await until(() => app.$('#links-broken .side-note')?.textContent === 'Every link works.');
  app.$('#links-broken-head').click();
  expect(app.$('#links-broken').hidden).toBe(true);

  const failing = await bootApp({ files, open: A, commands: { check_folder: () => Promise.reject('denied') } });
  failing.$('#side-seg [data-side="links"]').click();
  await until(() => failing.$('#links-broken .side-note')?.textContent.includes('denied access'));
});
