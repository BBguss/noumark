import { expect, test, vi } from 'vitest';
import { diagramCode, drawDiagram, pngScale, standaloneSvg, svgSize } from '../../src/core/diagrams.js';
import { render } from '../../src/md.js';

test('the code of a diagram comes from the document', () => {
  const source = 'Text\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n~~~~mermaid\npie\n';
  document.body.innerHTML = render(source).html;
  const [first, open] = document.querySelectorAll('.mermaid');
  // The page replaces the code with the drawing.
  first.innerHTML = '<svg></svg>';
  expect(diagramCode(source, first)).toBe('graph TD\n  A --> B');
  expect(diagramCode(source, open).trim()).toBe('pie');
});

test('diagrams are drawn without HTML labels', async () => {
  const mermaid = { initialize: vi.fn(), render: vi.fn(async (id) => ({ svg: `<svg id="${id}"></svg>` })) };
  const load = async () => ({ default: mermaid });
  const a = await drawDiagram('graph TD', { load });
  expect(await drawDiagram('graph TD', { load })).not.toBe(a);
  expect(mermaid.initialize.mock.calls[0][0]).toMatchObject({ securityLevel: 'strict', theme: 'neutral', htmlLabels: false });
});

test('a standalone SVG has its own size and background', () => {
  const file = standaloneSvg('<svg viewBox="0 0 120.4 80" width="100%" style="max-width: 120px;"><text>a &amp; b<br></text></svg>', { background: '#fff' });
  const svg = new DOMParser().parseFromString(file, 'image/svg+xml').documentElement;
  expect(svg.nodeName).toBe('svg');
  expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect([svg.getAttribute('width'), svg.getAttribute('height')]).toEqual(['121', '80']);
  expect(svg.getAttribute('style')).toMatch(/background/);
  expect(svg.getAttribute('style')).not.toMatch(/max-width/);
  expect(svgSize(svg)).toEqual({ width: 120.4, height: 80 });
  expect(standaloneSvg('<p>no</p>')).toBeNull();
});

test('huge diagrams are drawn at a smaller scale', () => {
  expect(pngScale({ width: 500, height: 400 })).toBe(2);
  const huge = { width: 20000, height: 9000 };
  const k = pngScale(huge);
  expect(huge.width * k).toBeLessThanOrEqual(8192);
  expect(huge.width * k * huge.height * k).toBeLessThanOrEqual(40e6 + 1);
});
