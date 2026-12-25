// The page is brought up to date in place: only what changed is replaced.

import { beforeEach, expect, test, vi } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const mermaid = vi.hoisted(() => ({ calls: [], gate: null }));
vi.mock('mermaid', () => ({
  default: {
    initialize: ({ theme }) => (mermaid.theme = theme),
    async render(id, code) {
      mermaid.calls.push([mermaid.theme, code]);
      await mermaid.gate;
      return { svg: `<svg id="${id}"><text>${code.trim()}</text></svg>` };
    },
  },
}));
beforeEach(() => {
  mermaid.calls = [];
  mermaid.gate = null;
});

const DOC = 'C:\\notes\\a.md';
const boot = (text, o) => bootApp({ files: { [DOC]: text }, open: DOC, ...o });
const diagram = (code) => `\`\`\`mermaid\n${code}\n\`\`\`\n`;

async function edit(app, text) {
  if (app.state.mode !== 'edit') app.key('e', { ctrlKey: true });
  app.type(app.$('#source'), text);
  await until(() => app.state.rendered === text);
}

test('typing leaves the other blocks alone and keeps their line numbers right', async () => {
  const app = await boot('# A\n\n![](x.png)\n\ntext\n\n- [ ] one\n- [ ] two\n');
  const [h, img, p, list] = app.$('#doc').children;
  await edit(app, '# A\n\n![](x.png)\n\ntext, more\n\nnew\n\n- [ ] one\n- [ ] two\n');
  const now = [...app.$('#doc').children];
  expect(now).toHaveLength(5);
  expect([now[0], now[1], now[4]]).toEqual([h, img, list]);
  expect(now[0] === h && now[1] === img && now[4] === list).toBe(true);
  expect(now[2]).not.toBe(p);
  expect(list.dataset.src).toBe('8:10');
  app.$('#doc').querySelectorAll('.task')[1].click();
  expect(app.state.source).toContain('- [x] two');
});

test('after any series of edits the page is the same as a fresh one', async () => {
  const { render } = await import('../src/md.js');
  const app = await boot('start\n');
  const { renderDoc } = await import('../src/render.js');
  const pieces = ['# A', 'text', 'text', '- a\n- b', '> q', '```js\nlet a;\n```', '| a |\n| - |\n| b |', '<div>\n\nin *div*\n\n</div>', '<b>x</b> y', 'data-src="0:1"', '***', '$x$ and [^1]', '[^1]: note'];
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  let blocks = ['start'];
  for (let i = 0; i < 150; i++) {
    const at = random(blocks.length + 1);
    if (random(3) && blocks.length < 14) blocks.splice(at, 0, pieces[random(pieces.length)]);
    else blocks.splice(at, 1);
    app.state.source = blocks.join('\n\n');
    renderDoc();
    const fresh = document.createElement('div');
    fresh.innerHTML = render(app.state.source, { dir: 'C:\\notes', root: 'C:\\notes' }).html;
    expect(app.$('#doc').innerHTML.replace(/ (style|class)=""| tabindex="0"| aria-description="[^"]*"/g, '')).toBe(fresh.innerHTML);
  }
}, 30_000);

test('a diagram is drawn once, and again only when it or the theme changes', async () => {
  const app = await boot(`text\n\n${diagram('graph A')}\n${diagram('graph B')}`);
  const drawn = () => [...app.$('#doc').querySelectorAll('.mermaid svg')].map((s) => s.textContent);
  await until(() => drawn().length === 2);
  await edit(app, `text!\n\n${diagram('graph A')}\n${diagram('graph B')}`);
  await tick(20);
  expect(mermaid.calls).toHaveLength(2);

  let open;
  mermaid.gate = new Promise((r) => (open = r));
  await edit(app, `text!\n\n${diagram('graph A')}\n${diagram('graph C')}`);
  await until(() => mermaid.calls.length === 3);
  expect(drawn()).toEqual(['graph A', 'graph B']); // B stays until C is ready
  open();
  await until(() => drawn()[1] === 'graph C');
  await edit(app, `text!\n\n${diagram('graph A')}\n${diagram('graph B')}`);
  expect(drawn()).toEqual(['graph A', 'graph B']);
  expect(mermaid.calls).toHaveLength(3);

  app.key('t', { ctrlKey: true });
  app.key('t', { ctrlKey: true });
  await until(() => mermaid.calls.length === 5);
  expect(mermaid.calls.slice(3).map(([theme]) => theme)).toEqual(['dark', 'dark']);
});

test('only what an edit changed flashes', async () => {
  const app = await boot('one\n\n- [ ] task\n\ntwo\n');
  app.$('#doc .task').click();
  expect([...app.$('#doc').children].map((e) => e.classList.contains('flash'))).toEqual([false, false, false]);
  app.key('z', { ctrlKey: true });
  expect([...app.$('#doc').children].map((e) => e.classList.contains('flash'))).toEqual([false, true, false]);
});

test('another document starts from scratch', async () => {
  const app = await boot('same\n\n<details><summary>s</summary>x</details>\n', { files: { [DOC]: 'same\n', 'C:\\notes\\b.md': 'same\n' } });
  const p = app.$('#doc p');
  await app.emit('open-file', 'C:\\notes\\b.md');
  expect(app.$('#doc p')).not.toBe(p);
});

test('a huge file is shown as plain text instead of freezing the window', async () => {
  const app = await boot('# <b>Log</b>\n' + 'a line of text\n'.repeat(300_000));
  expect(app.$('#doc h1')).toBeNull();
  expect(app.$('#doc pre').textContent).toBe(app.state.source);
  expect(app.$('#doc p').textContent).toContain('too large');
});
