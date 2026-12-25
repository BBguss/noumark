// The Windows dialogs for opening and saving, and actions on a file.

import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { errorText, files } from './core/api.js';
import { samePath } from './core/documents.js';
import { flushSave, openFile, writeAs } from './document.js';
import { toast } from './dom.js';
import { commitBlockEdit } from './editing.js';
import { basename, dirname, joinPath } from './paths.js';
import { isOpen, state } from './state.js';
import { t } from './strings.js';
import { activeTab, tabName, tabOf } from './tabs.js';

const MARKDOWN = () => ({ name: t('open.markdown'), extensions: ['md', 'markdown', 'mdown', 'mkd'] });

export async function pickFile() {
  const picked = await openDialog({
    multiple: true,
    defaultPath: state.path ? dirname(state.path) : (state.root ?? undefined),
    filters: [MARKDOWN(), { name: t('open.all'), extensions: ['*'] }],
  });
  await openFiles([picked ?? []].flat());
}

/** Opens one file in the tab on screen, and several in a tab each. */
export async function openFiles(paths, opts = {}) {
  for (const path of paths) await openFile(path, { newTab: paths.length > 1, ...opts });
}

/** A file name made from the first heading or line of a text. */
export function nameFor(source) {
  const line = source.match(/^#{1,6}[ \t]+(.+)$/m)?.[1] ?? source.match(/\S.*/)?.[0] ?? '';
  const name = line
    .replace(/[\p{C}\\/:*?"<>|#*_`~[\]()]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  return name;
}

/** Asks for a file and saves the open document there. Resolves to whether it did. */
export async function saveAs() {
  if (!isOpen()) return false;
  if (state.readOnly === 'undecodable') return toast(t('readonly.undecodable')), false;
  if (state.blockEdit) commitBlockEdit();
  const tab = activeTab().id;
  const name = `${nameFor(state.source) || tabName(state)}.md`;
  const path = await saveDialog({
    defaultPath: state.path ?? (state.root ? joinPath(state.root, name) : name),
    filters: [MARKDOWN(), { name: t('open.all'), extensions: ['*'] }],
  });
  if (!path || activeTab().id !== tab) return false;
  if (samePath(path, state.path)) return flushSave();
  if (tabOf(path)) return toast(t('save.asOpen', { name: basename(path) })), false;
  try {
    await writeAs(path);
  } catch (e) {
    toast(t('save.failed', { error: errorText(e) }));
    return false;
  }
  toast(t('save.asDone', { name: basename(path) }));
  return true;
}

export const reveal = (path) => files.reveal(path).catch((e) => toast(t('link.failed', { error: errorText(e) })));

export const copyPath = (path) => navigator.clipboard.writeText(path).then(() => toast(t('cmd.pathCopied')));
