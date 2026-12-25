// The commands of the Rust core that the new features use, as plain functions.
// Errors reject with a code or a message from Windows; errorText() turns
// either into text for the user.

import { Channel, invoke } from '@tauri-apps/api/core';
import { prefs } from '../prefs.js';
import { STRINGS, t } from '../strings.js';
import { renameRecent } from './recents.js';

export function errorText(error) {
  const code = String(error?.message ?? error);
  // A failed save that left the complete text in another file.
  const [, path, cause] = /^kept:(.*)\n([^]*)$/.exec(code) ?? [];
  if (path) return t('error.kept', { error: errorText(cause), path });
  return `error.${code}` in STRINGS.en ? t(`error.${code}`) : code;
}

export const drafts = {
  save: (draft) => invoke('draft_save', { draft }),
  list: () => invoke('draft_list'),
  load: (id) => invoke('draft_load', { id }),
  discard: (id) => invoke('draft_discard', { id }),
};

// The core applies these at the next save, and to all documents once per start.
const keep = () => ({ versions: prefs.historyVersions, days: prefs.historyDays });

export const history = {
  /** `before` is what the file held before this save. */
  save: (path, content, before = null, manual = false) =>
    invoke('history_save', { path, content, before, manual, keep: keep() }),
  list: (path) => invoke('history_list', { path }),
  read: (path, id) => invoke('history_read', { path, id }),
  forget: (path) => invoke('history_forget', { path }),
  /** Deletes the stored versions of all documents. Can't be undone, so ask first. */
  clear: () => invoke('history_clear'),
};

export const files = {
  create: (dir, name, content = '') => invoke('create_file', { dir, name, content }),
  createFolder: (dir, name) => invoke('create_folder', { dir, name }),
  /** For each path whether it is still there; null when that is not known. */
  exist: (paths) => invoke('paths_exist', { paths }),
  /** For a file or folder. { path, links: [{ path, rel, links }] }: the new path, and the files with links that would break. */
  previewRename: (root, path, name) => invoke('rename_preview', { root, path, name }),
  /** `updateLinks` rewrites other files, so ask the user first. */
  async rename(root, path, name, updateLinks = false) {
    const done = await invoke('rename_file', { root, path, name, updateLinks, keep: keep() });
    renameRecent(path, done.path);
    return done;
  },
  /** Resolves to false when the user kept the file. */
  trash: (path) => invoke('trash_file', { path }),
  reveal: (path) => invoke('reveal', { path }),
  rebaseLinks: (source, from, to) => invoke('rebase_links', { source, from, to }),
};

export const links = {
  backlinks: (root, path) => invoke('backlinks', { root, path }),
  resolveWiki: (root, from, page) => invoke('resolve_wiki', { root, from, page }),
  checkDocument: (root, path, source) => invoke('check_document', { root, path, source }),
};

// Raw bodies carry only bytes, so text goes along in percent-encoded headers.
const raw = (cmd, bytes, headers) =>
  invoke(cmd, bytes, { headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, encodeURIComponent(v)])) });

export const images = {
  /**
   * Saves image bytes in `folder` next to the document: { path, link, created }.
   * An empty folder name means the document's own folder.
   */
  save: (document, folder, name, bytes) => raw('save_image', bytes, { 'x-document': document, 'x-folder': folder, 'x-name': name }),
  /** Links a picture that is on disk; one from elsewhere is copied to `folder`. */
  add: (document, folder, source) => invoke('add_image', { document, folder, source }),
  dataUri: (path) => invoke('image_data', { path }),
  savePng: (path, bytes) => raw('save_png', bytes, { 'x-path': path }),
};

/**
 * Runs folder-wide work that reports file by file. Starting the same kind of
 * job again cancels the one before it, and a cancelled job reports nothing more.
 */
function job(cmd, name, args, onFile) {
  let live = true;
  const channel = new Channel();
  channel.onmessage = (file) => live && onFile(file);
  return {
    done: invoke(cmd, { job: name, onFile: channel, ...args }),
    cancel() {
      live = false;
      return invoke('cancel_job', { job: name });
    },
  };
}

/** query: { text, caseSensitive, wholeWord, regex, allFiles } */
export const searchFolder = (root, query, onFile) => job('search_folder', 'search', { root, query }, onFile);
export const checkFolder = (root, onFile) => job('check_folder', 'check', { root }, onFile);
