// The image and diagram viewer without its screen: what can be shown, and the
// arithmetic of fitting, zooming and moving.

/** Pictures and diagrams of a rendered document, in reading order. */
export function mediaList(root) {
  return [...root.querySelectorAll('img[src]:not([hidden]), .mermaid svg')]
    .filter((el) => el.tagName !== 'IMG' || !el.closest('.mermaid'))
    .map((el) => {
      const image = el.tagName === 'IMG';
      const holder = image ? el : el.closest('.mermaid');
      return { kind: image ? 'image' : 'diagram', el: holder, title: image ? el.getAttribute('alt') || el.getAttribute('title') || '' : '' };
    });
}

/** Index of the item `by` places further; it goes round at both ends. */
export const stepMedia = (list, index, by) => (list.length ? (index + by + list.length) % list.length : -1);

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 16;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * A view is { scale, x, y }: the picture is drawn `scale` times its size with
 * its top left corner at x, y inside the frame.
 */
export function fitView(size, frame, { padding = 24, enlarge = false } = {}) {
  const room = (k) => Math.max(1, frame[k] - 2 * padding);
  const scale = Math.min(room('width') / size.width, room('height') / size.height, enlarge ? MAX_SCALE : 1);
  return settle({ scale: clamp(scale, MIN_SCALE, MAX_SCALE), x: 0, y: 0 }, size, frame);
}

/** Keeps a picture that is smaller than the frame centred, and a larger one covering it. */
export function settle(view, size, frame) {
  const axis = (pos, length, room) => (length <= room ? (room - length) / 2 : clamp(pos, room - length, 0));
  return {
    scale: view.scale,
    x: axis(view.x, size.width * view.scale, frame.width),
    y: axis(view.y, size.height * view.scale, frame.height),
  };
}

/** Zooms so that the point of the picture under `at` stays where it is. */
export function zoomView(view, factor, at, size, frame) {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / view.scale;
  return settle({ scale, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }, size, frame);
}

export const panView = (view, dx, dy, size, frame) => settle({ ...view, x: view.x + dx, y: view.y + dy }, size, frame);

export const viewTransform = ({ scale, x, y }) => `translate(${x}px, ${y}px) scale(${scale})`;
