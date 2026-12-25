// The open dialog.

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openFile } from './document.js';
import { t } from './strings.js';

export async function pickFile() {
  const p = await openDialog({
    multiple: false,
    filters: [{ name: t('open.markdown'), extensions: ['md', 'markdown', 'mdown', 'mkd'] }, { name: t('open.all'), extensions: ['*'] }],
  });
  if (p) openFile(p);
}
