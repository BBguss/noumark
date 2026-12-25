import { beforeAll, describe, expect, test } from 'vitest';

let render;
beforeAll(async () => {
  window.__TAURI_INTERNALS__ = { convertFileSrc: (p, protocol) => `http://${protocol}.localhost/${encodeURIComponent(p)}` };
  ({ render } = await import('../src/md.js'));
});

const dom = (md, where = { dir: 'C:\\repo\\docs' }) => {
  const el = document.createElement('div');
  el.innerHTML = render(md, where).html;
  return el;
};
const srcs = (md, where) => [...dom(md, where).querySelectorAll('img')].map((i) => i.getAttribute('src'));
const file = (p) => `http://docimg.localhost/${encodeURIComponent(p)}`;

describe('images', () => {
  test('are loaded from the folder of the document', () => {
    expect(srcs('![](img/a%20b.png)')).toEqual([file('C:\\repo\\docs\\img\\a b.png')]);
    expect(srcs('<img src="../x.png">')).toEqual([file('C:\\repo\\x.png')]);
    expect(srcs('![](https://a.b/x.png) ![](//a.b/x.png)')).toEqual(['https://a.b/x.png', 'https://a.b/x.png']);
  });

  test('on another computer are never requested', () => {
    for (const src of ['\\\\evil\\share\\x.png', '%5C%5Cevil%5Cshare%5Cx.png', '\\/evil/share/x.png', '\\\\?\\UNC\\evil\\share\\x.png']) {
      const img = dom(`<img alt="a" src="${src}">`).querySelector('img');
      expect(img.hasAttribute('src'), src).toBe(false);
      expect(img.title).toContain('not loaded');
    }
  });

  test('work for a document that is on a network share itself, within that share', () => {
    const where = { dir: '\\\\nas\\docs\\a' };
    expect(srcs('![](x.png)', where)).toEqual([file('\\\\nas\\docs\\a\\x.png')]);
    expect(srcs('![](../../../../evil/x.png)', where)).toEqual([file('\\\\nas\\docs\\evil\\x.png')]);
    expect(srcs('<img src="\\\\evil\\docs\\x.png">', where)).toEqual([null]);
  });
});

describe('HTML in a document', () => {
  test('keeps no inline styles, forms or scripts', () => {
    const el = dom('<div style="position:fixed;inset:0" onclick="x()">a</div>\n\n<form action="https://a.b"><button>go</button></form>\n\n<script>x()</script>');
    expect(el.innerHTML).not.toMatch(/style=|onclick|<form|<script/);
  });

  test('can still align table cells, and formulas keep the layout KaTeX gives them', () => {
    expect(dom('| a |\n| :-: |\n| b |').querySelector('td').style.textAlign).toBe('center');
    expect(dom('$x^2$').querySelector('.katex [style]')).toBeTruthy();
    expect(dom('$$\nx^2\n$$').querySelector('.math-block .katex-display')).toBeTruthy();
  });

  test('cannot pretend to be a formula or an editable block', () => {
    const el = dom('<div class="math" data-math="1" style="position:fixed"><b style="position:fixed">x</b></div>\n\n<p data-src="a.png" data-ln="0:9">y</p>\n\n<input type="checkbox" class="task" data-line="0">');
    expect(el.innerHTML).not.toMatch(/style=|data-math|data-src="a|data-ln="0:9|data-line/);
  });
});

test('only real addresses become links, not file names', () => {
  const links = (md) => [...dom(md).querySelectorAll('a')].map((a) => a.getAttribute('href'));
  expect(links('See README.md, setup.py, main.rs, run.sh, e.g. node.js or example.com.')).toEqual([]);
  expect(links('https://a.b/x_y?z=1. www.example.com/a, me@example.com')).toEqual(['https://a.b/x_y?z=1', 'http://www.example.com/a', 'mailto:me@example.com']);
  expect(links('awww.example.com www. www.x')).toEqual([]);
});

describe('GitHub conventions', () => {
  const slugs = (md) => render(md).toc.map((h) => h.id);

  test('heading anchors are the ones GitHub makes', () => {
    expect(slugs('# snake_case_name')).toEqual(['snake_case_name']);
    expect(slugs('# Install & run')).toEqual(['install--run']);
    expect(slugs('# 🚀 Start')).toEqual(['-start']);
    expect(slugs('# a -- b "quoted"')).toEqual(['a----b-quoted']);
    expect(slugs('# What\'s `new()` in *v1.2*?')).toEqual(['whats-new-in-v12']);
    expect(slugs('# Same\n# Same\n# Same 1')).toEqual(['same', 'same-1', 'same-1-1']);
    expect(slugs('# Über größe')).toEqual(['über-größe']);
  });

  test('a leading slash means the root of the repository', () => {
    const where = { dir: 'C:\\repo\\docs', root: 'C:\\repo' };
    expect(srcs('![](/img/a.png)', where)).toEqual([file('C:\\repo\\img\\a.png')]);
  });

  test('srcset is resolved like src', () => {
    const el = dom('<picture><source srcset="d.png, d%202.png 2x"><img src="l.png" srcset="https://a.b/x.png 1x, \\\\evil\\s\\y.png 2x"></picture>');
    expect(el.querySelector('source').getAttribute('srcset')).toBe(`${file('C:\\repo\\docs\\d.png')}, ${file('C:\\repo\\docs\\d 2.png')} 2x`);
    expect(el.querySelector('img').getAttribute('srcset')).toBe('https://a.b/x.png 1x');
  });

  test('images for the dark or light theme follow the theme of the app', () => {
    const md = '![](a.png#gh-dark-mode-only) ![](b.png#gh-light-mode-only)\n\n<picture><source media="(prefers-color-scheme: dark)" srcset="d.png"><img src="l.png"></picture>';
    const shown = (dark) => [...dom(md, { dir: 'C:\\r', dark }).querySelectorAll('p > img')].map((i) => !i.hidden);
    const media = (dark) => dom(md, { dir: 'C:\\r', dark }).querySelector('source').media;
    expect(shown(true)).toEqual([true, false]);
    expect(shown(false)).toEqual([false, true]);
    expect([media(true), media(false)]).toEqual(['all', 'not all']);
  });
});

test('blocks know their source lines', () => {
  const el = dom('# a\n\ntext\n\n- [ ] task\n');
  expect([...el.children].map((e) => e.dataset.src)).toEqual(['0:1', '2:3', '4:5']);
  expect(el.querySelector('.task').dataset.line).toBe('4');
});
