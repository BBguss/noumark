// Pictures that are pasted or dropped into a document: the file is stored next
// to it, in the folder the user chose, and the Markdown for it is returned.

import { prefs } from '../prefs.js';
import { images } from './api.js';

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;

const two = (n) => String(n).padStart(2, '0');

/** Pasted pictures have no useful name: browsers call all of them image.png. */
export function imageName(file, now = new Date()) {
  const name = (file.name ?? '').replace(/\.[^.]*$/, '').trim();
  if (name && !/^(image|blob|unnamed)$/i.test(name)) return name;
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `image-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/** The image files in a paste. Empty when it also has text, as from a word processor. */
export function clipboardImages(data) {
  if (data.getData('text/plain').trim()) return [];
  return [...data.files].filter((f) => f.type.startsWith('image/'));
}

export const imagePaths = (paths) => paths.filter((p) => IMAGE_FILE.test(p));

/** `link` is encoded already, the way the core returns it. */
export const imageMarkdown = (link, alt = '') => `![${alt.replace(/[[\]\\]/g, '\\$&').replace(/\s+/g, ' ')}](${link})`;

/**
 * Stores pictures from the clipboard (File objects) or from disk (paths).
 * Resolves to the Markdown to insert and what could not be stored.
 * @returns {Promise<{markdown: string, failed: {name: string, error: unknown}[]}>}
 */
export async function insertImages(document, items, now = new Date()) {
  const lines = [];
  const failed = [];
  for (const item of items) {
    const fromDisk = typeof item === 'string';
    const name = fromDisk ? item.split(/[\\/]/).pop() : imageName(item, now);
    try {
      const { link } = fromDisk
        ? await images.add(document, prefs.imageFolder, item)
        : await images.save(document, prefs.imageFolder, name, new Uint8Array(await item.arrayBuffer()));
      // The time a picture was pasted doesn't describe it.
      const alt = fromDisk || name === (item.name ?? '').replace(/\.[^.]*$/, '').trim() ? name.replace(/\.[^.]*$/, '') : '';
      lines.push(imageMarkdown(link, alt));
    } catch (error) {
      failed.push({ name, error });
    }
  }
  return { markdown: lines.join('\n\n'), failed };
}
