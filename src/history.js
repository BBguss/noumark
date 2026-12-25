// The version history of the open file. The view itself is loaded when it is
// first needed.

import { history } from './core/api.js';
import { commitBlockEdit, fmtbar } from './editing.js';
import { closeFind } from './find.js';
import { closeTable } from './handles.js';
import { current } from './state.js';

/**
 * Stores `text` as a version of its own before a big change, and `before`, the
 * text of the file. Tells which of them are in the history now: it can be
 * switched off (`off`) or fail, and it takes no large texts.
 * @returns {Promise<{text: boolean, before: boolean, off: boolean}>}
 */
export async function keepVersion(path, text, before = null) {
  const done = await history.save(path, text, before, true).catch((e) => console.error(e));
  return { text: done?.text === 'kept', before: done?.before === 'kept', off: done?.text === 'off' };
}

let view = null;

export async function openHistory() {
  const doc = current();
  if (!doc.path) return;
  view ??= await import('./history-view.js');
  if (doc !== current()) return;
  if (doc.blockEdit) commitBlockEdit();
  fmtbar.hide();
  closeFind();
  closeTable();
  return view.open();
}

/** Returns whether it was open. */
export const closeHistory = () => !!view?.close();

/** After the document was rendered: its text may be another one now. */
export const refreshHistory = () => view?.refresh();
