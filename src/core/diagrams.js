// Diagrams outside the page: as a standalone SVG, as a PNG, and in light colours
// for paper.

import { sliceOf } from '../srcmap.js';

let seq = 0;

/** The Mermaid code of a rendered diagram, read from the document's source. */
export function diagramCode(source, el) {
  const lines = sliceOf(source, el).text.split('\n');
  const fence = lines[0]?.match(/^\s*(`{3,}|~{3,})/)?.[1];
  if (!fence) return null;
  const closed = lines.length > 1 && lines.at(-1).trim().startsWith(fence);
  return lines.slice(1, closed ? -1 : undefined).join('\n');
}

/**
 * Draws a diagram for use outside the page. Labels become SVG text instead of
 * HTML, because other programs and the canvas can't show HTML inside an SVG.
 */
export async function drawDiagram(code, { theme = 'neutral', load = () => import('mermaid') } = {}) {
  const mermaid = (await load()).default;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme,
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: '"Segoe UI", Arial, sans-serif',
  });
  return (await mermaid.render(`mmd-out-${++seq}`, code)).svg;
}

/** Width and height in pixels, from the viewBox or the attributes. */
export function svgSize(svg) {
  const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) return { width: box[2], height: box[3] };
  const [width, height] = ['width', 'height'].map((k) => parseFloat(svg.getAttribute(k)));
  return width > 0 && height > 0 ? { width, height } : { width: 800, height: 600 };
}

/** An SVG file: with a size of its own, a name space and a background. */
export function standaloneSvg(markup, { background = null } = {}) {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const svg = holder.querySelector('svg');
  if (!svg) return null;
  const { width, height } = svgSize(svg);
  svg.setAttribute('width', String(Math.ceil(width)));
  svg.setAttribute('height', String(Math.ceil(height)));
  svg.style.maxWidth = '';
  if (background) svg.style.background = background;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`;
}

const MAX_SIDE = 8192;
const MAX_AREA = 40e6;

/** The scale to draw at: `wanted`, or less if the picture would be too large. */
export function pngScale({ width, height }, wanted = 2) {
  return Math.min(wanted, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
}

/** Turns a standalone SVG into the bytes of a PNG. */
export function svgToPng(svgText, { scale = 2, background = '#ffffff' } = {}) {
  const size = svgSize(new DOMParser().parseFromString(svgText, 'image/svg+xml').documentElement);
  return draw(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`, size, scale, background);
}

/** Turns a picture, given as a data: address, into the bytes of a PNG. */
export async function pictureToPng(uri, size) {
  const base64 = uri.match(/^data:image\/png;base64,(.*)$/)?.[1];
  if (base64) return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return draw(uri, size, 1, null);
}

async function draw(uri, size, scale, background) {
  const k = pngScale(size, scale);
  const img = new Image();
  img.src = uri;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(size.width * k));
  canvas.height = Math.max(1, Math.round(size.height * k));
  const g = canvas.getContext('2d');
  if (background) {
    g.fillStyle = background;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) throw new Error('invalid');
  return new Uint8Array(await blob.arrayBuffer());
}
