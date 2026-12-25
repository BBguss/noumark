import { expect, test } from 'vitest';
import { fitView, MAX_SCALE, mediaList, panView, stepMedia, viewTransform, zoomView } from '../../src/core/viewer.js';

const frame = { width: 1000, height: 600 };

test('lists pictures and diagrams in reading order', () => {
  document.body.innerHTML =
    '<p><img src="a.png" alt="First"></p><div class="mermaid" id="d"><svg><image href="x"/></svg></div><img alt="blocked"><img src="b.png" title="Second">';
  const list = mediaList(document.body);
  expect(list.map((m) => [m.kind, m.title])).toEqual([['image', 'First'], ['diagram', ''], ['image', 'Second']]);
  expect(list[1].el.id).toBe('d');
  expect([stepMedia(list, 2, 1), stepMedia(list, 0, -1), stepMedia([], 0, 1)]).toEqual([0, 2, -1]);
});

test('fits large pictures and centres small ones at their own size', () => {
  expect(fitView({ width: 200, height: 100 }, frame)).toEqual({ scale: 1, x: 400, y: 250 });
  const large = fitView({ width: 4000, height: 1000 }, frame, { padding: 0 });
  expect(large).toEqual({ scale: 0.25, x: 0, y: 175 });
  expect(fitView({ width: 100, height: 100 }, frame, { padding: 0, enlarge: true }).scale).toBe(6);
});

test('zooming keeps the point under the pointer in place', () => {
  const size = { width: 2000, height: 1200 };
  const start = { scale: 1, x: -300, y: -200 };
  const at = { x: 400, y: 300 };
  const point = (v) => [(at.x - v.x) / v.scale, (at.y - v.y) / v.scale];
  const zoomed = zoomView(start, 1.5, at, size, frame);
  expect(zoomed.scale).toBe(1.5);
  point(zoomed).forEach((v, i) => expect(v).toBeCloseTo(point(start)[i]));
  expect(zoomView(start, 1000, at, size, frame).scale).toBe(MAX_SCALE);
});

test('a picture cannot be moved out of sight', () => {
  const size = { width: 2000, height: 300 };
  const v = { scale: 1, x: 0, y: 150 };
  expect(panView(v, 500, 80, size, frame)).toEqual({ scale: 1, x: 0, y: 150 });
  expect(panView(v, -5000, 0, size, frame).x).toBe(-1000);
  expect(viewTransform({ scale: 2, x: 1, y: -3 })).toBe('translate(1px, -3px) scale(2)');
});
