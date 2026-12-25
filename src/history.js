// Opens and closes the version history of the open file. The view itself is
// loaded when it is first needed.

import { commitBlockEdit, fmtbar } from './editing.js';
import { closeFind } from './find.js';
import { closeTable } from './handles.js';
import { state } from './state.js';

let view = null;

export async function openHistory() {
  const { path } = state;
  if (!path) return;
  view ??= await import('./history-view.js');
  if (state.path !== path) return;
  if (state.blockEdit) commitBlockEdit();
  fmtbar.hide();
  closeFind();
  closeTable();
  return view.open();
}

/** Returns whether it was open. */
export const closeHistory = () => !!view?.close();

/** After the document was rendered: its text may be another one now. */
export const refreshHistory = () => view?.refresh();
