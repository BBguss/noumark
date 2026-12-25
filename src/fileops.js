// What can be done with the files in the sidebar: new, rename, remove.

import { errorText, files } from './core/api.js';
import { samePath } from './core/documents.js';
import { removeRecent } from './core/recents.js';
import { ask } from './dialog.js';
import { openFile, reloadFromDisk, setAside, settle, showName, whileNotSaving } from './document.js';
import { $, toast } from './dom.js';
import { copyPath, reveal } from './files.js';
import { setMode, setPref } from './layout.js';
import { onContextMenu } from './menu.js';
import { MD_RE, basename, dirname } from './paths.js';
import { prefs } from './prefs.js';
import { paintRecent, pinItem } from './recent.js';
import { state } from './state.js';
import { t } from './strings.js';
import { activeTab, closeTab, moved, showTab, tabOf } from './tabs.js';
import { focusRow, refreshTree, renderTree, startNaming } from './tree.js';

const DOCUMENT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;

/** "C:" alone would mean the current folder of that drive. */
const folderOf = (path) => dirname(path).replace(/^[a-z]:$/i, '$&\\');

function askName(what) {
  if (!prefs.sidebar) setPref('sidebar', true);
  startNaming(what);
}

/** A name that no file or folder in `dir` has, as far as the list shows. */
function freeName(dir, base) {
  const taken = new Set([...state.files.map((f) => f.path), ...state.newDirs].filter((p) => samePath(folderOf(p), dir)).map((p) => basename(p).replace(MD_RE, '').toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  return name;
}

const failed = (e) => (toast(errorText(e)), false);

export function newFileIn(dir) {
  askName({
    dir,
    value: freeName(dir, t('files.newFile')),
    async done(name) {
      let path;
      try {
        path = await files.create(dir, name);
      } catch (e) {
        return failed(e);
      }
      return async () => {
        refreshTree({ force: true });
        if ((await openFile(path, { newTab: true })) === 'opened') setMode('edit');
      };
    },
  });
}

export function newFolderIn(dir) {
  askName({
    dir,
    folder: true,
    value: freeName(dir, t('files.newFolder')),
    async done(name) {
      let path;
      try {
        path = await files.createFolder(dir, name);
      } catch (e) {
        return failed(e);
      }
      state.newDirs.add(path);
      state.openDirs.add(path);
      return () => focusRow(path);
    },
  });
}

// ───────── rename ─────────

export function startRename(path) {
  const value = basename(path).replace(MD_RE, '');
  askName({ path, value, done: (name) => rename(path, name) });
}

/** Resolves to whether other files should be changed too, or to null to stop. */
async function askAboutLinks(list) {
  if (!list.length) return false;
  const choice = await ask({
    title: t('rename.title'),
    text: t('rename.text', { links: list.reduce((n, f) => n + f.links, 0), files: list.length }),
    buttons: [['update', t('rename.update')], ['keep', t('rename.keep')]],
    later: t('ask.cancel'),
  });
  return choice === null ? null : choice === 'update';
}

/** What startNaming() expects of `done`. */
async function rename(path, typed) {
  const ext = /\.[^.]+$/.exec(basename(path))?.[0] ?? '';
  const to = DOCUMENT_RE.test(typed) ? typed : typed + ext;
  if (to === basename(path)) return;
  const { root } = state;
  const tab = tabOf(path);
  let result;
  try {
    if (tab && (tab.dirty || tab === activeTab()) && ((await showTab(tab.id)) !== 'opened' || !(await settle()))) return;
    const update = await askAboutLinks((await files.previewRename(root, path, to)).links);
    if (update === null) return;
    // The document on screen may be one of those that get new links.
    await setAside();
    result = await whileNotSaving(async () => {
      const done = await files.rename(root, path, to, update);
      moved(path, done.path);
      return done;
    });
  } catch (e) {
    return failed(e);
  }
  if (samePath(state.path, result.path)) showName();
  paintRecent();
  reloadFromDisk();
  await refreshTree({ force: true });
  const { updated, failed: kept } = result;
  toast(kept.length ? t('rename.failed', { n: kept.length }) : updated.length ? t('rename.updated', { n: updated.length }) : t('rename.done', { name: basename(result.path) }));
  return () => focusRow(result.path);
}

// ───────── remove ─────────

export async function trashFile(path) {
  const tab = tabOf(path);
  try {
    // What goes to the Recycle Bin has to be complete.
    if (tab && (tab.dirty || (tab === activeTab() && state.blockEdit)) && ((await showTab(tab.id)) !== 'opened' || !(await settle()))) return;
    if (!(await files.trash(path))) return;
  } catch (e) {
    return void failed(e);
  }
  const open = tabOf(path);
  if (open) await closeTab(open.id);
  removeRecent(path);
  paintRecent();
  await refreshTree({ force: true });
  toast(t('files.trashed', { name: basename(path) }));
}

// ───────── menus ─────────

const fileMenu = (path) => [
  { icon: 'plus', label: t('file.openTab'), run: () => openFile(path, { newTab: true }) },
  pinItem(path),
  '|',
  { icon: 'fileNew', label: t('file.newHere'), run: () => newFileIn(folderOf(path)) },
  { icon: 'folderNew', label: t('file.newFolder'), run: () => newFolderIn(folderOf(path)) },
  { icon: 'edit', label: t('file.rename'), key: 'F2', run: () => startRename(path) },
  '|',
  { icon: 'folder', label: t('file.reveal'), run: () => reveal(path) },
  { icon: 'copy', label: t('file.copyPath'), run: () => copyPath(path) },
  '|',
  { icon: 'trash', label: t('file.trash'), key: 'Del', danger: true, run: () => trashFile(path) },
];

const folderMenu = (dir) => [
  { icon: 'fileNew', label: t('file.newHere'), run: () => newFileIn(dir) },
  { icon: 'folderNew', label: t('file.newFolder'), run: () => newFolderIn(dir) },
  '|',
  { icon: 'folder', label: t('file.reveal'), run: () => reveal(dir) },
];

export function initFileMenus() {
  const tree = $('#tree');
  onContextMenu(tree, '.t-file[data-path]', (row) => fileMenu(row.dataset.path));
  onContextMenu(tree, '.t-dir[data-dir]', (row) => folderMenu(row.dataset.dir));
  // The empty space below the files and the folder name stand for the folder.
  onContextMenu($('#side-files'), '.side-list', () => state.root && folderMenu(state.root));
  tree.addEventListener('keydown', (e) => {
    const { path } = e.target.dataset;
    if (!path || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key === 'F2') startRename(path);
    else if (e.key === 'Delete') trashFile(path);
    else return;
    e.preventDefault();
  });
}
