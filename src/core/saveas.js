// Save As, "save a copy" and the name a new document gets.

import { invoke } from '@tauri-apps/api/core';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { joinEol } from '../lines.js';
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
    .replace(/^#{1,6}\s+|\s+#+$|^(?:[-*+>]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/g, '')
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
 * Writes a file the user chose in the dialog, which asked about replacing it.
 * Resolves to the stamp of the file as it was written.
 */
export async function put(target, text, encoding = 'utf-8') {
  const existing = await invoke('read_document', { path: target }).catch(() => null);
  const save = (enc) => invoke('save_document', { path: target, text, encoding: enc, base: existing?.stamp ?? null });
  let result = await save(encoding);
  if (result.status === 'unencodable') result = await save('utf-8');
  if (result.status !== 'saved') throw new Error('changed');
  return result.stamp;
}

/** Saves other text, such as an HTML page or a diagram as SVG. Null: cancelled. */
export async function saveText(text, target) {
  const path = await askTarget(target);
  if (path) await put(path, text);
  return path;
}

/**
 * Writes the document to another place. Links and images that are relative to
 * the old folder are rewritten so they still lead to the same files.
 * @param {string} target
 * @param {object} doc  the fields of `state` that describe the document:
 *   { source, path, lastWritten, eols, encoding }; only `source` is needed
 * @returns {Promise<{path: string, links: number, text: string, stamp: string}>}
 *   how many links changed, and what is in the file now
 */
export async function writeTo(target, { source, path = null, lastWritten, eols = '\n', encoding = 'utf-8' }) {
  const { raw } = joinEol(source, lastWritten ?? source, eols);
  let text = raw;
  let links = 0;
  if (path && !samePath(dirname(path), dirname(target))) ({ source: text, links } = await files.rebaseLinks(raw, path, target));
  const stamp = await put(target, text, encoding);
  return { path: target, links, text, stamp };
}

/**
 * Asks where, then writes. "Save As" goes on with openFile(path); "save a copy"
 * only tells the user. Null means the user cancelled.
 */
export async function saveAs(doc, { title } = {}) {
  const { source, path } = doc;
  const name = path ? basename(path).replace(/\.[^.]+$/, '') : suggestName(source);
  const target = await askTarget({ dir: path ? dirname(path) : undefined, name, title });
  return target && writeTo(target, doc);
}
