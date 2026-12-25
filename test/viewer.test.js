// The viewer for pictures and diagrams, and links to pages that don't exist.

import { expect, test, vi } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const FILE = 'C:\\notes\\a.md';
const boot = (text, more = {}) => bootApp({ files: { [FILE]: text }, open: FILE, ...more });

async function view(app, el = app.$('#doc img')) {
  el.dispatchEvent(new Event('pointerover', { bubbles: true }));
  app.$('#handle-figure').click();
  await until(() => app.$('#viewer') && !app.$('#viewer').hidden);
}

test('a picture opens in large and gives the focus back', async () => {
  const app = await boot('Text\n\n![Floor <b>plan</b>](img/plan.png)\n');
  const img = app.$('#doc img');
  expect(img.tabIndex).toBe(0);
  img.focus();
  app.key('Enter', {}, img);
  await until(() => app.$('#viewer') && !app.$('#viewer').hidden);
  expect(app.$('.viewer-name b').textContent).toBe('Floor <b>plan</b>');
  expect(app.$('.viewer-item img').src).toBe(img.src);
  expect(document.activeElement).toBe(app.$('.viewer-stage'));
  const size = app.$('[data-do="fit"]').textContent;
  app.key('+', {}, document.activeElement);
  expect(parseInt(app.$('[data-do="fit"]').textContent)).toBeGreaterThan(parseInt(size));
  app.key('Tab', {}, document.activeElement);
  expect(document.activeElement.dataset.do).toBe('out');
  app.key('Escape', {}, document.activeElement);
  expect(app.$('#viewer').hidden).toBe(true);
  expect(document.activeElement).toBe(img);
});

test('pictures in links and in a line of text have no button', async () => {
  const app = await boot('[![a](a.png)](b.md)\n\nA line with ![b](b.png) inside.\n');
  for (const img of document.querySelectorAll('#doc img')) {
    img.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(app.$('#handle-figure').hidden).toBe(true);
    expect(img.hasAttribute('tabindex')).toBe(false);
  }
});

test('a PNG is saved as it is, where the user says', async () => {
  const saved = [];
  const app = await boot('![Plan](img/plan.png)', {
    commands: {
      image_data: ({ path }) => (path.endsWith('plan.png') ? `data:image/png;base64,${btoa('png bytes')}` : null),
      'plugin:dialog|save': ({ options }) => (saved.push(options.defaultPath), 'C:\\out\\plan.png'),
      save_png: (bytes) => void saved.push(new TextDecoder().decode(bytes)),
    },
  });
  await view(app);
  app.$('[data-do="export"]').click();
  const items = [...document.querySelectorAll('.menu-item')];
  expect(items.map((b) => b.textContent)).toEqual(['Save as PNG…']);
  items[0].click();
  await until(() => app.$('#toast').textContent === 'Saved: plan.png');
  expect(saved).toEqual(['C:\\notes\\plan.png', 'png bytes']);
});

test('of a picture from the web only the address can be copied', async () => {
  const app = await boot('![Logo](https://example.org/logo.png)');
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  await view(app);
  expect(app.$('[data-do="export"]')).toBeNull();
  app.$('[data-do="copy"]').click();
  await until(() => app.$('#toast').textContent === 'Address copied');
  expect(writeText).toHaveBeenCalledWith('https://example.org/logo.png');
  vi.unstubAllGlobals();
});

test('the viewer closes when its picture is gone', async () => {
  const app = await boot('![Plan](plan.png)');
  await view(app);
  app.disk.set(FILE, 'Nothing here');
  await app.emit('file-changed', FILE);
  await until(() => app.$('#viewer').hidden);
});

test('no page is called missing when not every file is listed', async () => {
  for (const [part, marked] of [[{}, 1], [{ truncated: true }, 0], [{ deeper: true }, 0]]) {
    const list = () => ({ truncated: false, deeper: false, files: [{ path: FILE, rel: 'a.md' }], ...part });
    const app = await boot('[[Far away]]', { commands: { list_markdown: list } });
    await until(() => app.$('#tree .t-file'));
    expect(document.querySelectorAll('#doc a.missing'), JSON.stringify(part)).toHaveLength(marked);
  }
});

test('links to pages that do not exist are marked, and a click creates the page', async () => {
  const app = await boot('[[Known]] and [[sub/Deep]] and [[New idea#Part|this]]', { files: { [FILE]: '[[Known]] and [[sub/Deep]] and [[New idea#Part|this]]', 'C:\\notes\\known.md': 'x', 'C:\\notes\\x\\sub\\deep.md': 'x' } });
  await until(() => app.$('#doc a.missing'));
  expect([...document.querySelectorAll('#doc a.missing')].map((a) => a.textContent)).toEqual(['this']);
  const link = app.$('#doc a.missing');
  expect(link.title).toMatch(/Click to create/);
  link.click();
  await until(() => app.disk.has('C:\\notes\\New idea.md'));
  await until(() => app.state.path === 'C:\\notes\\New idea.md' && app.state.mode === 'edit');
  app.$('#tabs [role="tab"]').click();
  await until(() => app.state.path === FILE);
  expect(app.$('#doc a.missing')).toBeNull();
});
