// The tree of files in the sidebar, and typing names in it.

import { invoke } from '@tauri-apps/api/core';
import { files } from './core/api.js';
import { pathKey, samePath } from './core/documents.js';
import { $, escapeHtml, toast } from './dom.js';
import { icon } from './icons.js';
import { MD_RE, basename, dirname } from './paths.js';
import { store } from './prefs.js';
import { refreshSide } from './sidebar.js';
import { state } from './state.js';
import { t } from './strings.js';
import { markMissing } from './wikimarks.js';

// Runs in the background: a large folder must never delay showing the document.
export async function loadTree(path) {
  const root = await invoke('workspace_root', { path });
  if (state.path !== path) return;
  for (let d = dirname(path); d.length > root.length; d = dirname(d)) state.openDirs.add(d);
  if (root !== state.root) {
    state.root = root;
    state.files = [];
    state.truncated = state.deeper = false;
    $('#root-name').textContent = basename(root) || root;
    await scanTree();
  }
  renderTree();
}

const scanInfo = { at: 0, took: 0 };

async function scanTree() {
  const { root } = state;
  scanInfo.at = Date.now();
  const [found] = await Promise.all([invoke('list_markdown', { root }), dropGoneDirs()]);
  // Nothing came back: a newer scan took over and will update the tree.
  if (!found || state.root !== root) return false;
  scanInfo.took = Date.now() - scanInfo.at;
  const same = found.files.length === state.files.length && found.files.every((f, i) => f.path === state.files[i].path);
  state.files = found.files;
  state.truncated = found.truncated;
  state.deeper = !!found.deeper;
  markMissing();
  return !same;
}

/** Folders without a file are only known here, so look whether they are still there. */
async function dropGoneDirs() {
  const dirs = [...state.newDirs];
  const there = dirs.length && (await files.exist(dirs).catch(() => null));
  if (there) dirs.forEach((dir, i) => there[i] === false && state.newDirs.delete(dir));
}

/**
 * Picks up files that were added, renamed or deleted since the last scan.
 * Unforced refreshes are spaced out, more so when the folder is slow to scan.
 */
export async function refreshTree({ force = false } = {}) {
  if (!state.root) return;
  if (!force && Date.now() - scanInfo.at < Math.max(3000, scanInfo.took * 20)) return;
  if (force) refreshSide();
  const { size } = state.newDirs;
  if ((await scanTree()) || size !== state.newDirs.size) renderTree();
}

function buildTreeModel() {
  const abs = state.root.replace(/[\\/]$/, '');
  const root = { dirs: new Map(), files: [], abs };
  const folder = (parts) => {
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [], abs: `${node.abs}\\${part}` });
      node = node.dirs.get(part);
    }
    return node;
  };
  for (const f of state.files) folder(f.rel.split('/').slice(0, -1)).files.push(f);
  for (const dir of state.newDirs) if (pathKey(dir).startsWith(`${pathKey(abs)}\\`)) folder(dir.slice(abs.length + 1).split(/[\\/]/));
  return root;
}

function treeHtml(node, depth) {
  const dirs = [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const files = [...node.files].sort((a, b) => basename(a.rel).localeCompare(basename(b.rel)));
  const adding = naming?.dir && samePath(naming.dir, node.abs);
  let html = adding && naming.folder ? nameRow('chevron', 't-dir', depth) : '';
  for (const [name, d] of dirs) {
    if (naming?.path && samePath(naming.path, d.abs)) {
      html += nameRow('chevron', 't-dir', depth);
      continue;
    }
    const open = state.openDirs.has(d.abs);
    html += `<div class="t-dir${open ? ' open' : ''}" role="treeitem" aria-level="${depth + 1}" aria-expanded="${open}" tabindex="-1" data-dir="${escapeHtml(d.abs)}" style="--depth:${depth}">${icon('chevron', 14)}<span>${escapeHtml(name)}</span></div>`;
    if (open) html += treeHtml(d, depth + 1);
  }
  for (const f of files) html += fileRow(f, basename(f.rel), depth);
  return adding && !naming.folder ? html + nameRow('file', 't-file', depth) : html;
}

const nameRow = (ic, cls, depth) =>
  `<div class="${cls} naming" role="none" style="--depth:${depth}">${icon(ic, 14)}<input id="rename" value="${escapeHtml(naming.value)}" aria-label="${t('files.newName')}" spellcheck="false" autocomplete="off"></div>`;

function fileRow(f, label, depth, sub = '') {
  if (naming?.path === f.path) return nameRow('file', 't-file', depth);
  const active = f.path === state.path;
  return `<div class="t-file${active ? ' active' : ''}" role="treeitem" aria-level="${depth + 1}" aria-selected="${active}" tabindex="-1" data-path="${escapeHtml(f.path)}" title="${escapeHtml(f.path)}" style="--depth:${depth}">${icon('file', 14)}<span>${escapeHtml(label.replace(MD_RE, ''))}</span>${sub ? `<em>${escapeHtml(sub)}</em>` : ''}</div>`;
}

const items = () => [...$('#tree').querySelectorAll('[role="treeitem"]')];
const idOf = (item) => item.dataset.dir ?? item.dataset.path;

// The Tab key stops at one item of the tree; the arrow keys go to the others.
function setStop(item) {
  for (const other of items()) other.tabIndex = other === item ? 0 : -1;
}

let naming = null; // the name being typed, see startNaming()
let painting = false;
let shown = null; // the file the list was scrolled to

export function renderTree() {
  painting = true; // taking the name field off the page is not leaving it
  drawTree();
  painting = false;
}

function drawTree() {
  const tree = $('#tree');
  const q = $('#side-filter').value.trim().toLowerCase();
  const all = $('#all-files');
  all.setAttribute('aria-expanded', String(!allShut()));
  $('#side-files').classList.toggle('filtering', !!q);
  tree.hidden = !q && allShut();

  const field = naming && $('#rename');
  const typed = field && [field.value, field.selectionStart, field.selectionEnd];
  const typing = field === document.activeElement;
  const focusedAt = items().indexOf(document.activeElement);
  const focused = focusedAt >= 0 ? idOf(document.activeElement) : null;
  if (!state.files.length && !naming && !state.newDirs.size) {
    tree.innerHTML = `<div class="toc-empty">${t('files.empty')}</div>`;
    return;
  }
  tree.innerHTML = q
    ? state.files
        .filter((f) => f.rel.toLowerCase().includes(q))
        .map((f) => fileRow(f, basename(f.rel), 0, dirname('/' + f.rel).slice(1)))
        .join('') || `<div class="toc-empty">${t('files.noMatches')}</div>`
    : treeHtml(buildTreeModel(), 0);
  if (state.truncated) tree.insertAdjacentHTML('beforeend', `<div class="toc-empty">${t('files.truncated')}</div>`);
  const rows = items();
  const same = focused && rows.find((item) => idOf(item) === focused);
  setStop(same || tree.querySelector('.active') || rows[0]);

  const input = $('#rename');
  if (input) {
    if (typed) {
      input.value = typed[0];
      input.setSelectionRange(typed[1], typed[2]);
      if (typing) input.focus();
    } else {
      input.focus();
      input.select();
      input.scrollIntoView({ block: 'nearest' });
    }
    return;
  }
  if (!naming?.busy) naming = null; // its file is gone
  if (state.path !== shown) tree.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  shown = state.path;
  if (focused) (same || rows[Math.min(focusedAt, rows.length - 1)])?.focus();
}

const allShut = () => store.get('filesShut', false);

export function toggleAll(shut = !allShut()) {
  store.set('filesShut', shut);
  renderTree();
}

/** Opens the folders that lead to a file or folder. */
function openParents(path) {
  for (let d = dirname(path); d.length >= state.root.length; d = dirname(d)) state.openDirs.add(d);
}

export function focusRow(path) {
  const row = items().find((item) => samePath(idOf(item), path));
  if (!row) return;
  setStop(row);
  row.focus();
}

// ───────── typing a name ─────────

/**
 * Shows a field for a name in the tree.
 * @param {object} what
 * @param {string} [what.path]  the file or folder that gets the name, or
 * @param {string} [what.dir]  the folder in which something new gets it
 * @param {boolean} [what.folder]  whether that is a folder
 * @param {string} what.value
 * @param {(name: string) => Promise<false|void|Function>} what.done  resolves to
 *   false when the name can't be used, so the field stays, or to what to do
 *   once the field is gone
 */
export function startNaming(what) {
  naming = { ...what, dir: what.dir?.replace(/[\\/]$/, '') };
  $('#side-filter').value = '';
  if (what.path) openParents(what.path);
  else openParents(`${naming.dir}\\x`);
  toggleAll(false);
}

async function endNaming(commit) {
  const mine = naming;
  const input = $('#rename');
  if (!mine || mine.busy || !input) return;
  const name = input.value.trim();
  let next;
  if (commit && name && !(mine.path && name === mine.value)) {
    mine.busy = true;
    next = await mine.done(name).catch((e) => toast(String(e)));
    mine.busy = false;
    if (naming !== mine) return;
    if (next === false) return $('#rename')?.focus();
  }
  const hadFocus = document.activeElement === $('#rename');
  naming = null;
  renderTree();
  if (next) next();
  else if (hadFocus) mine.path ? focusRow(mine.path) : items().find((item) => item.tabIndex === 0)?.focus();
}

export function initNaming() {
  $('#tree').addEventListener('keydown', (e) => {
    if (e.target.id !== 'rename') return;
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      endNaming(e.key === 'Enter');
    }
  });
  $('#tree').addEventListener('focusout', (e) => {
    // Another window in front is no decision about the name.
    if (e.target.id !== 'rename' || painting || !document.hasFocus()) return;
    endNaming(e.target.value.trim() !== naming?.value);
  });
}

export function toggleDir(dir) {
  state.openDirs.has(dir) ? state.openDirs.delete(dir) : state.openDirs.add(dir);
  renderTree();
}

/** The keys of a tree view, as in Explorer. */
export function treeKey(e) {
  const item = e.target.closest('[role="treeitem"]');
  if (!item || e.ctrlKey || e.altKey || e.metaKey) return;
  const all = items();
  const i = all.indexOf(item);
  const { dir } = item.dataset;
  const open = item.getAttribute('aria-expanded') === 'true';
  const level = (el) => Number(el.getAttribute('aria-level'));
  let to;
  if (e.key === 'ArrowDown') to = all[i + 1];
  else if (e.key === 'ArrowUp') to = all[i - 1];
  else if (e.key === 'Home') to = all[0];
  else if (e.key === 'End') to = all.at(-1);
  else if (e.key === 'ArrowRight' && open) to = all[i + 1];
  else if (e.key === 'ArrowRight' && dir) toggleDir(dir);
  else if (e.key === 'ArrowLeft' && open) toggleDir(dir);
  else if (e.key === 'ArrowLeft') to = all.slice(0, i).reverse().find((el) => level(el) < level(item));
  else if (e.key === 'Enter' || e.key === ' ') item.click();
  else return;
  e.preventDefault();
  if (!to) return;
  setStop(to);
  to.focus();
}
