// Save As, "save a copy" and the name a new document gets.

import { invoke } from '@tauri-apps/api/core';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { basename, dirname, joinPath } from '../paths.js';
import { t } from '../strings.js';
import { files } from './api.js';
import { samePath } from './documents.js';

const MARKDOWN = ['md', 'markdown', 'mdown', 'mkd'];
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A file name, without extension, from the first heading or line of text. */
export function suggestName(source, fallback = t('doc.untitled')) {
  const body = source.replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/, '');
  const lines = body.split('\n').map((l) => l.trim());
  const line = lines.find((l) => /^#{1,6}\s+\S/.test(l)) ?? lines.find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  const name = line
    .replace(/^#{1,6}\s+|\s+#+$|^(?:[-*+>]|\d+[.)])\s+/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>|[*_`~]/g, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return name && !RESERVED.test(name) ? name : fallback;
}

/** Adds `ext` unless the name already ends in one of `accepted`. */
export function withExtension(path, ext = 'md', accepted = ext === 'md' ? [...MARKDOWN, 'txt'] : [ext]) {
  const has = basename(path).match(/\.([^.]+)$/)?.[1].toLowerCase();
  return accepted.includes(has) ? path : `${path}.${ext}`;
}

/** Shows the save dialog. Resolves to a path, or null if it was cancelled. */
export async function askTarget({ dir, name, ext = 'md', filter = t('open.markdown'), title }) {
  const path = await saveDialog({
    title,
    defaultPath: dir ? joinPath(dir, `${name}.${ext}`) : `${name}.${ext}`,
    filters: [{ name: filter, extensions: ext === 'md' ? MARKDOWN : [ext] }],
  });
  return path ? withExtension(path, ext) : null;
}

/**
 * Writes the document to another place. Links and images that are relative to
 * the old folder are rewritten so they still lead to the same files.
 * @returns {Promise<{path: string, source: string, links: number}>}
 *   the text as written, with "\n" line ends, and how many links changed
 */
export async function writeTo(target, { source, path = null, eol = '\n' }) {
  let result = { source, links: 0 };
  if (path && !samePath(dirname(path), dirname(target))) result = await files.rebaseLinks(source, path, target);
  await invoke('write_file', { path: target, content: result.source.replace(/\n/g, eol) });
  return { path: target, ...result };
}

/**
 * Asks where, then writes. "Save As" continues with the returned path as the
 * open document; "save a copy" ignores it. Null means the user cancelled.
 */
export async function saveAs({ source, path = null, eol, title }) {
  const name = path ? basename(path).replace(/\.[^.]+$/, '') : suggestName(source);
  const target = await askTarget({ dir: path ? dirname(path) : undefined, name, title });
  return target && writeTo(target, { source, path, eol });
}
