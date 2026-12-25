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

test('blocks know their source lines', () => {
  const el = dom('# a\n\ntext\n\n- [ ] task\n');
  expect([...el.children].map((e) => e.dataset.src)).toEqual(['0:1', '2:3', '4:5']);
  expect(el.querySelector('.task').dataset.line).toBe('4');
});
