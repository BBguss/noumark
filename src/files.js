// The open dialog and the list of recent files.

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openFile } from './document.js';
import { store } from './prefs.js';
import { t } from './strings.js';

export async function pickFile() {
  const p = await openDialog({
    multiple: false,
    filters: [{ name: t('open.markdown'), extensions: ['md', 'markdown', 'mdown', 'mkd'] }, { name: t('open.all'), extensions: ['*'] }],
  });
  if (p) openFile(p);
}

export function addRecent(path) {
  const recent = store.get('recent', []).filter((p) => p !== path);
  recent.unshift(path);
  store.set('recent', recent.slice(0, 12));
}
