// The Windows dialogs for opening and saving, and actions on a file.

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { errorText, files, history } from './core/api.js';
import { samePath } from './core/documents.js';
import { askTarget, suggestName, writeTo } from './core/saveas.js';
import { adopt, flushSave, openFile, readFile, whileNotSaving } from './document.js';
import { toast } from './dom.js';
import { commitBlockEdit } from './editing.js';
import { MD_RE, basename, dirname } from './paths.js';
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

/** Asks for one file. Resolves to its path, or null. */
export const pickOne = (dir) => openDialog({ defaultPath: dir, filters: [MARKDOWN(), { name: t('open.all'), extensions: ['*'] }] });

/** Opens one file in the tab on screen, and several in a tab each. */
export async function openFiles(paths, opts = {}) {
  for (const path of paths) await openFile(path, { newTab: paths.length > 1, ...opts });
}

/** Asks for a file and saves the open document there. Resolves to whether it did. */
export async function saveAs() {
  if (!isOpen()) return false;
  if (state.readOnly === 'undecodable') return toast(t('readonly.undecodable')), false;
  if (state.blockEdit) commitBlockEdit();
  const tab = activeTab().id;
  const { path } = state;
  const name = path ? basename(path).replace(MD_RE, '') : suggestName(state.source, tabName(state));
  const target = await askTarget({ dir: path ? dirname(path) : (state.root ?? undefined), name });
  if (!target || activeTab().id !== tab) return false;
  if (samePath(target, state.path)) return flushSave();
  if (tabOf(target)) return toast(t('save.asOpen', { name: basename(target) })), false;
  let done;
  try {
    // Until then no other tab can be shown, and nothing goes to the old file.
    done = await whileNotSaving(async () => {
      if (activeTab().id !== tab) return false;
      const replaced = await readFile(target).catch(() => null);
      const { source } = state;
      await writeTo(target, state);
      const doc = await adopt(target, source);
      // So that the text that was replaced can still be found.
      history.save(target, doc.text, replaced?.text ?? null).catch(console.error);
      return true;
    });
  } catch (e) {
    toast(t('save.failed', { error: errorText(e) }));
    return false;
  }
  if (done) toast(t('save.asDone', { name: basename(target) }));
  return done;
}

export const reveal = (path) => files.reveal(path).catch((e) => toast(t('link.failed', { error: errorText(e) })));

export const copyPath = (path) => navigator.clipboard.writeText(path).then(() => toast(t('cmd.pathCopied')));
