// Printing, and the export dialog.

import { expect, test, vi } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

// jsdom doesn't know the rule for page numbers and says so at length.
vi.spyOn(console, 'error').mockImplementation(() => {});

const FILE = 'C:\\notes\\a.md';
const TEXT = '---\nstatus: draft\n---\n\n# Plan\n\n## First & \\<b>\n\nText [down](#second) ![x](img/x%201.png)\n\n## Second\n\nMore\n';

async function boot({ text = TEXT, target = null, ...more } = {}) {
  const saved = [];
  const app = await bootApp({
    files: { [FILE]: text },
    open: FILE,
    ...more,
    commands: {
      'plugin:dialog|save': ({ options }) => (saved.push(options.defaultPath), typeof target === 'function' ? target() : target),
      image_data: ({ path }) => (path.endsWith('x 1.png') ? 'data:image/png;base64,AAAA' : null),
      ...more.commands,
    },
  });
  return { ...app, saved };
}

async function choose(app, label) {
  const item = await until(() => {
    app.$('#btn-file').click();
    return [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.startsWith(label));
  });
  item.click();
}
const dialog = async (app, label) => {
  await choose(app, label);
  await until(() => app.$('.modal-card.export'));
};
function press(app, key, val) {
  const button = app.$(`[data-set="${key}"][data-val="${val}"]`);
  button.focus();
  button.click();
}
const check = (app, key) => app.$(`[data-check="${key}"]`).click();

test('a PDF gets the chosen paper, contents and page numbers, and the page comes back', async () => {
  let page;
  const app = await boot({
    target: 'C:\\out\\Plan',
    commands: {
      export_pdf: () => {
        page = {
          contents: [...document.querySelectorAll('#doc .contents a')].map((a) => [a.textContent, a.getAttribute('href')]),
          link: document.querySelector('#doc p a').getAttribute('href'),
          properties: document.querySelector('.frontmatter').style.display,
          rule: document.head.lastElementChild.textContent,
        };
      },
    },
  });
  const before = app.$('#doc').innerHTML;
  await dialog(app, 'Export as PDF');
  expect(app.$('.modal-card').contains(document.activeElement)).toBe(true);
  press(app, 'paper', 'letter');
  press(app, 'direction', 'landscape');
  press(app, 'margins', 'narrow');
  expect(document.activeElement.dataset.val).toBe('narrow');
  check(app, 'contents');
  expect(app.$('.sheet .contents').textContent).toContain('First & <b>');
  expect(app.$('.sheet').textContent).not.toContain('draft');
  app.$('[data-do="go"]').click();
  await until(() => app.$('#toast').textContent === 'Exported: Plan.pdf');
  expect(app.saved).toEqual(['C:\\notes\\a.pdf']);
  expect(app.called('export_pdf')).toEqual([{ path: 'C:\\out\\Plan.pdf', paper: { width: 215.9, height: 279.4, margin: 12, landscape: true } }]);
  expect(page.contents).toEqual([['First & <b>', '#user-content-first--b'], ['Second', '#user-content-second']]);
  expect(page.link).toBe('#user-content-second');
  expect(page.properties).toBe('none');
  expect(page.rule).toContain('counter(page)');
  expect(app.$('#doc').innerHTML.replace(' style=""', '')).toBe(before);
  expect(app.$('.modal')).toBeNull();

  // The choices are there the next time.
  await dialog(app, 'Export as PDF');
  expect(app.$('[data-set="paper"].on').dataset.val).toBe('letter');
  app.key('Escape');
  expect(app.$('.modal')).toBeNull();
});

test('a web page holds its pictures, or links to them from where it is saved', async () => {
  const app = await boot({ target: 'C:\\out\\Plan.html' });
  await dialog(app, 'Export as HTML');
  app.$('[data-do="go"]').click();
  await until(() => app.$('#toast').textContent === 'Exported: Plan.html');
  let html = app.onDisk('C:\\out\\Plan.html');
  expect(html).toContain('src="data:image/png;base64,AAAA"');
  expect(html).not.toContain('draft');

  await dialog(app, 'Export as HTML');
  check(app, 'embed');
  check(app, 'contents');
  check(app, 'properties');
  app.$('[data-do="go"]').click();
  await until(() => app.onDisk('C:\\out\\Plan.html') !== html);
  html = app.onDisk('C:\\out\\Plan.html');
  expect(html).toContain('src="../notes/img/x%201.png"');
  expect(html).toContain("img-src data: https: http: 'self' file:;");
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.querySelector('.frontmatter + .contents a').getAttribute('href')).toBe('#first--b');
  expect(page.querySelector('#first--b')).not.toBeNull();
});

test('cancelling and failing leave the dialog open', async () => {
  let target = null;
  const app = await boot({ target: () => target, commands: { export_pdf: () => Promise.reject({ kind: 'pdf', message: 'pdf' }) } });
  await dialog(app, 'Export as PDF');
  app.$('[data-do="go"]').click();
  expect(app.$('.modal-card').getAttribute('aria-busy')).toBe('true');
  app.key('Escape');
  expect(app.$('.modal')).not.toBeNull();
  await until(() => app.$('.modal-card').getAttribute('aria-busy') === 'false');
  expect(app.called('export_pdf')).toHaveLength(0);
  target = 'C:\\out\\a.pdf';
  app.$('[data-do="go"]').click();
  await until(() => app.$('#toast').textContent.startsWith('Could not export:'));
  expect(app.$('.modal')).not.toBeNull();
  expect(document.title).not.toBe('a');
});

test('while a PDF is written, no second export and no printing starts', async () => {
  let written;
  const app = await boot({ target: 'C:\\out\\Plan.pdf', commands: { export_pdf: () => new Promise((done) => (written = done)) } });
  window.print = vi.fn();
  const page = () => [app.$('#doc').innerHTML.replaceAll(' style=""', ''), document.title];
  const before = page();
  await dialog(app, 'Export as PDF');
  check(app, 'contents');
  app.$('[data-do="go"]').click();
  await until(() => written);
  const during = page();
  // The title bar stays free, and with it the File menu.
  for (const label of ['Export as PDF', 'Export as HTML', 'Print']) await choose(app, label);
  await tick(50);
  expect(app.$('.modal-card').getAttribute('aria-busy')).toBe('true');
  expect(document.querySelectorAll('.modal-card')).toHaveLength(1);
  expect(window.print).not.toHaveBeenCalled();
  expect(page()).toEqual(during);
  written();
  await until(() => app.$('#toast').textContent === 'Exported: Plan.pdf');
  expect(app.called('export_pdf')).toHaveLength(1);
  expect(app.$('.modal')).toBeNull();
  expect(page()).toEqual(before);
});

test('shortcuts of the app wait while the dialog is open', async () => {
  const app = await boot();
  await dialog(app, 'Export as PDF');
  app.key('e', { ctrlKey: true }, app.$('.modal-card'));
  expect(app.state.mode).toBe('read');
  app.key('Tab', {}, app.$('.modal-card'));
  expect(document.activeElement.dataset.do).toBe('close');
  app.key('Tab', { shiftKey: true }, document.activeElement);
  expect(document.activeElement.dataset.do).toBe('go');
});

test('printing takes the text as it is now, also from the editor', async () => {
  const app = await boot({ text: 'Old\n' });
  window.print = vi.fn(() => expect(app.$('#doc').textContent).toContain('New'));
  app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), 'New\n');
  await choose(app, 'Print');
  await until(() => window.print.mock.calls.length);
  expect(document.title).toBe('a');
  dispatchEvent(new Event('afterprint'));
});

test('a PDF during which another document came on screen does not get the name of this one', async () => {
  const other = 'C:\\notes\\b.md';
  let during = async () => {};
  const app = await boot({ files: { [FILE]: TEXT, [other]: 'Other\n' }, target: 'C:\\out\\Plan.pdf', commands: { export_pdf: () => during() } });
  const show = async (path) => {
    await app.emit('open-file', path); // from Explorer
    await until(() => app.state.path === path);
  };
  const go = async (toast) => {
    app.$('#toast').textContent = '';
    if (!app.$('.modal-card.export')) await dialog(app, 'Export as PDF');
    app.$('[data-do="go"]').click();
    await until(() => app.$('#toast').textContent.startsWith(toast));
  };
  during = () => show(other);
  await go('Could not export: another document');
  expect(app.called('finish_pdf')).toEqual([{ keep: false }]);

  // Also when the first one is back by the end.
  await show(FILE);
  during = async () => {
    await show(other);
    await show(FILE);
  };
  await go('Could not export: another document');
  during = async () => {};
  await go('Exported: Plan.pdf');
  expect(app.called('finish_pdf').map((a) => a.keep)).toEqual([false, false, true]);
});

test('a file that is opened meanwhile does not end up under the name of the other', async () => {
  const other = 'C:\\notes\\b.md';
  const open = async (app, path) => {
    await app.emit('open-file', path); // from Explorer
    await until(() => app.state.path === path);
  };
  let app;
  let decoded;
  HTMLImageElement.prototype.decode = () => new Promise((done) => (decoded = done));
  try {
    app = await boot({ files: { [FILE]: TEXT, [other]: 'Other\n' }, target: 'C:\\out\\Plan.pdf' });
    window.print = vi.fn();
    const slow = () => Object.defineProperty(app.$('#doc img'), 'complete', { value: false });
    await until(() => app.$('#doc img[src]'));
    slow();
    await choose(app, 'Print');
    await until(() => decoded);
    await open(app, other);
    decoded();
    await until(() => app.$('#toast').textContent.startsWith('Could not print: another document'));
    expect(window.print).not.toHaveBeenCalled();

    await open(app, FILE);
    await until(() => app.$('#doc img[src]'));
    slow();
    decoded = null;
    await dialog(app, 'Export as PDF');
    app.$('[data-do="go"]').click();
    await until(() => decoded);
    await open(app, other);
    decoded();
    await until(() => app.$('#toast').textContent.startsWith('Could not export: another document'));
    expect(app.called('export_pdf')).toHaveLength(0);
  } finally {
    delete HTMLImageElement.prototype.decode;
  }
});
