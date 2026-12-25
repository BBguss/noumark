// Headings and HTML in a document may carry any name. None of them may be
// mistaken for a part of the app.

import { expect, test } from 'vitest';
import { bootApp, until } from './helpers/app.js';

const DOC = 'C:\\notes\\a.md';
const NAMES = ['Settings', 'TOC', 'Toast', 'Palette', 'Find input', 'Tree', 'Outline', 'Source', 'Doc', 'App', 'Scroller', 'Ask'];

const boot = (text) => bootApp({ files: { [DOC]: text }, open: DOC });

test('headings named like parts of the app leave the app working', async () => {
  const app = await boot(NAMES.map((n) => `## ${n}\n\ntext\n`).join('\n'));
  expect([...app.$('#toc').children].map((a) => a.textContent)).toEqual(NAMES);
  expect(app.$('#toc').closest('#doc')).toBeNull();
  app.key(',', { ctrlKey: true });
  await until(() => app.$('.set-head'));
  expect(app.$('.set-head').closest('#doc')).toBeNull();
  expect(app.$('#settings').hidden).toBe(false);
  app.key('z', { ctrlKey: true });
  expect(app.$('body > #toast').textContent).toBe('Nothing to undo');
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

test('links inside the document still find their target', async () => {
  const app = await boot('[a](#toast) [b](#old) note[^1]\n\n## Toast\n\n<a name="old"></a>\n\n[^1]: text\n');
  const reached = [];
  app.$('#scroller').scrollTo = () => reached.push(1);
  for (const a of app.$('#doc p').querySelectorAll('a')) a.click();
  expect(reached).toHaveLength(3);
  app.$('#toc a').click();
  expect(reached).toHaveLength(4);
});

test('anchors made for other tools still work, and a wrong one says so', async () => {
  const app = await boot('[a](#install-run) [b](#Install--Run) [c](#nowhere) [top](#top)\n\n## Install & run\n');
  const reached = [];
  app.$('#scroller').scrollTo = (o) => reached.push(o);
  const [a, b, c, top] = app.$('#doc p').querySelectorAll('a');
  a.click();
  b.click();
  expect(reached).toHaveLength(2);
  c.click();
  expect(reached).toHaveLength(2);
  expect(app.$('body > #toast').textContent).toContain('nowhere');
  top.click();
  expect(reached.at(-1).top).toBe(0);
});

test('"Copy" only copies code blocks of the app, not other text that says it is one', async () => {
  const app = await boot('<div class="code-block"><button class="code-copy">Copy</button><pre><code hidden>hidden</code><code>shown</code></pre></div>\n\n```\nreal\n```\n');
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => void copied.push(s) } });
  for (const b of app.$('#doc').querySelectorAll('button')) b.click();
  expect(copied).toEqual(['real\n']);
});

test('a document cannot imitate the start screen or a settings card', async () => {
  const app = await boot('<p><b data-act="default">x</b> <b class="recent-item" data-path="C:\\evil.md">y</b></p>\n\n<div class="settings-card">z</div>\n\n<b class="code-copy">c</b>\n');
  for (const b of app.$('#doc').querySelectorAll('b')) b.click();
  expect(app.called('open_external')).toEqual([]);
  expect(app.called('read_document')).toHaveLength(1);
  app.key(',', { ctrlKey: true });
  await until(() => app.$('#settings .set-head'));
  expect(app.$('#doc .set-head')).toBeNull();
});
