// What can be done with the files in the sidebar: new, rename, remove.

import { invoke } from '@tauri-apps/api/core';
import { errorText, files } from './core/api.js';
import { movedPath, pathKey, samePath } from './core/documents.js';
import { removeRecent } from './core/recents.js';
import { splitWiki } from './core/wikilinks.js';
import { ask } from './dialog.js';
import { openFile, reloadFromDisk, setAside, settle, showName, whileNotSaving } from './document.js';
import { $, toast } from './dom.js';
import { copyPath, reveal } from './files.js';
import { openHistory } from './history.js';
import { setMode } from './layout.js';
import { onContextMenu } from './menu.js';
import { MD_RE, basename, decodeUri, dirname } from './paths.js';
import { paintRecent, pinItem } from './recent.js';
import { showSide } from './sidebar.js';
import { state } from './state.js';
import { t } from './strings.js';
import { activeTab, allTabs, closeTab, moved, showTab, tabOf } from './tabs.js';
import { focusRow, refreshTree, renderTree, startNaming } from './tree.js';

const DOCUMENT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;

/** "C:" alone would mean the current folder of that drive. */
const folderOf = (path) => dirname(path).replace(/^[a-z]:$/i, '$&\\');

function askName(what) {
  showSide('files');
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

// ───────── pages that a link expects ─────────

/** Whether a broken link leads to a page that can be made. `problem` comes from the core. */
export function canCreate({ reason, kind, dest }) {
  if (reason !== 'missingFile') return false;
  if (kind === 'wiki') return !!splitWiki(dest).page;
  const name = basename(decodeUri(dest.split('#')[0]));
  return !!name && (!name.includes('.') || MD_RE.test(name));
}

/** Where a broken link in the file `from` leads, or null when that is not in the open folder. */
async function targetOf(from, dest, wiki) {
  const root = state.root.replace(/[\\/]$/, '');
  let path;
  if (wiki) {
    const page = splitWiki(dest).page.replaceAll('/', '\\');
    path = `${page.includes('\\') ? root : dirname(from)}\\${page}`;
  } else {
    const link = await invoke('resolve_link', { from, href: dest.split('#')[0] });
    if (link.kind !== 'missing') return null;
    path = link.path;
  }
  const inside = pathKey(path).startsWith(`${pathKey(root)}\\`) && !/(^|[\\/])\.\.([\\/]|$)/.test(path);
  return inside ? path : null;
}

/** Creates the page a broken link in the file `from` leads to, and opens it. */
export async function createLinked(from, dest, wiki = false) {
  const { root } = state;
  try {
    const path = await targetOf(from, dest, wiki);
    if (!path) throw 'invalid';
    const parents = [];
    for (let d = dirname(path); d.length > root.length; d = dirname(d)) parents.unshift(d);
    const there = parents.length ? await files.exist(parents) : [];
    for (const [i, dir] of parents.entries()) if (there[i] === false) await files.createFolder(folderOf(dir), basename(dir));
    const made = await files.create(folderOf(path), basename(path));
    refreshTree({ force: true });
    if ((await openFile(made, { newTab: true })) === 'opened') setMode('edit');
    toast(t('links.created', { name: basename(made) }));
    return true;
  } catch (e) {
    return failed(e);
  }
}

// ───────── rename ─────────

export function startRename(path, folder = false) {
  const name = basename(path);
  const ext = folder ? '' : (/\.[^.]+$/.exec(name)?.[0] ?? '');
  askName({
    path,
    value: folder ? name : name.replace(MD_RE, ''),
    done: (typed) => rename(path, folder || DOCUMENT_RE.test(typed) ? typed : typed + ext),
  });
}

/** Resolves to whether other files should be changed too, or to null to stop. */
async function askAboutLinks({ links, complete, unchecked }) {
  const text = [
    links.length && t('rename.text', { links: links.reduce((n, f) => n + f.links, 0), files: links.length }),
    !complete && t('rename.tooLarge'),
    unchecked.length && t('rename.unchecked', { n: unchecked.length, file: unchecked[0].rel }),
  ].filter(Boolean);
  if (!text.length) return false;
  const choice = await ask({
    title: t(links.length ? 'rename.title' : 'rename.unsure'),
    text: text.join(' '),
    buttons: links.length ? [['update', t('rename.update')], ['keep', t('rename.keep')]] : [['keep', t('rename.keep')]],
    later: t('ask.cancel'),
  });
  return choice === null ? null : choice === 'update';
}

/** What startNaming() expects of `done`. */
async function rename(path, to) {
  if (to === basename(path)) return;
  const { root } = state;
  let result;
  try {
    // Text that is on its way into a file has to arrive before the file moves.
    for (const { id } of allTabs().filter((tab) => movedPath(tab.path, path, path) && (tab.dirty || tab === activeTab()))) {
      if ((await showTab(id)) !== 'opened' || !(await settle())) return;
    }
    const update = await askAboutLinks(await files.previewRename(root, path, to));
    if (update === null) return;
    // The document on screen may be one of those that get new links.
    await setAside();
    result = await whileNotSaving(async () => {
      const done = await files.rename(root, path, to, update);
      moved(path, done.path);
      for (const dirs of [state.openDirs, state.newDirs]) {
        for (const dir of [...dirs]) {
          const next = movedPath(dir, path, done.path);
          if (next && dirs.delete(dir)) dirs.add(next);
        }
      }
      return done;
    });
  } catch (e) {
    return failed(e);
  }
  if (movedPath(state.path, result.path, result.path)) showName();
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

async function historyOf(path) {
  const tab = tabOf(path);
  await (tab ? showTab(tab.id) : openFile(path));
  if (samePath(state.path, path)) openHistory();
}

// ───────── menus ─────────

const fileMenu = (path) => [
  { icon: 'plus', label: t('file.openTab'), run: () => openFile(path, { newTab: true }) },
  pinItem(path),
  '|',
  { icon: 'fileNew', label: t('file.newHere'), run: () => newFileIn(folderOf(path)) },
  { icon: 'folderNew', label: t('file.newFolder'), run: () => newFolderIn(folderOf(path)) },
  { icon: 'edit', label: t('file.rename'), key: 'F2', run: () => startRename(path) },
  { icon: 'history', label: t('history.title'), run: () => historyOf(path) },
  '|',
  { icon: 'folder', label: t('file.reveal'), run: () => reveal(path) },
  { icon: 'copy', label: t('file.copyPath'), run: () => copyPath(path) },
  '|',
  { icon: 'trash', label: t('file.trash'), key: 'Del', danger: true, run: () => trashFile(path) },
];

const folderMenu = (dir) => [
  { icon: 'fileNew', label: t('file.newHere'), run: () => newFileIn(dir) },
  { icon: 'folderNew', label: t('file.newFolder'), run: () => newFolderIn(dir) },
  ...(samePath(dir, state.root) ? [] : [{ icon: 'edit', label: t('file.rename'), key: 'F2', run: () => startRename(dir, true) }]),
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
    const { path, dir } = e.target.dataset;
    if ((!path && !dir) || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key === 'F2') startRename(path ?? dir, !path);
    else if (e.key === 'Delete' && path) trashFile(path);
    else return;
    e.preventDefault();
  });
}
