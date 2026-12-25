// The Windows dialogs for opening and saving, and actions on a file.

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { errorText, files, history } from './core/api.js';
import { samePath } from './core/documents.js';
import { askTarget, suggestName, writeTo } from './core/saveas.js';
import { adopt, flushSave, openFile, readFile, whileNotSaving } from './document.js';
import { toast } from './dom.js';
import { commitBlockEdit } from './editing.js';
import { MD_RE, basename, dirname } from './paths.js';
import { current, isOpen, state } from './state.js';
import { t } from './strings.js';
import { bring, hasTab, openTabs, tabName, tabOf } from './tabs.js';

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
export async function openFiles(paths) {
  if (paths.length > 1) await openTabs(paths);
  else if (paths.length) await openFile(paths[0]);
}

/** Asks for a file and saves the document there. Resolves to whether it did. */
export async function saveAs(doc = current()) {
  if (!isOpen(doc)) return false;
  if (doc.readOnly === 'undecodable') return toast(t('readonly.undecodable')), false;
  if (doc.blockEdit) commitBlockEdit();
  const { path } = doc;
  const name = path ? basename(path).replace(MD_RE, '') : suggestName(doc.source, tabName(doc));
  const target = await askTarget({ dir: path ? dirname(path) : (state.root ?? undefined), name });
  if (!target || !hasTab(doc)) return false;
  if (samePath(target, doc.path)) return flushSave(doc);
  const taken = () => !!tabOf(target) && (toast(t('save.asOpen', { name: basename(target) })), true);
  if (taken()) return false;
  let done;
  try {
    // Until then no other tab can be shown, and nothing goes to the old file.
    done = await whileNotSaving(async () => {
      if (!hasTab(doc) || taken()) return false;
      return bring(target, async () => {
        const replaced = await readFile(target).catch(() => null);
        const { source } = doc;
        const file = await adopt(doc, target, source, await writeTo(target, doc));
        // So that the text that was replaced can still be found.
        history.save(target, file.text, replaced?.text ?? null).catch(console.error);
        return true;
      });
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
