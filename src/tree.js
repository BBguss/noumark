// The files sidebar.

import { invoke } from '@tauri-apps/api/core';
import { $, escapeHtml } from './dom.js';
import { icon } from './icons.js';
import { MD_RE, basename, dirname } from './paths.js';
import { state } from './state.js';
import { t } from './strings.js';

// Runs in the background: a large folder must never delay showing the document.
export async function loadTree(path) {
  const root = await invoke('workspace_root', { path });
  if (state.path !== path) return;
  for (let d = dirname(path); d.length > root.length; d = dirname(d)) state.openDirs.add(d);
  if (root !== state.root) {
    state.root = root;
    state.files = [];
    state.truncated = false;
    $('#root-name').textContent = basename(root) || root;
    await scanTree();
  }
  renderTree();
}

const scanInfo = { at: 0, took: 0 };

async function scanTree() {
  const { root } = state;
  scanInfo.at = Date.now();
  const found = await invoke('list_markdown', { root });
  // Nothing came back: a newer scan took over and will update the tree.
  if (!found || state.root !== root) return false;
  scanInfo.took = Date.now() - scanInfo.at;
  const same = found.files.length === state.files.length && found.files.every((f, i) => f.path === state.files[i].path);
  state.files = found.files;
  state.truncated = found.truncated;
  return !same;
}

/**
 * Picks up files that were added, renamed or deleted since the last scan.
 * Unforced refreshes are spaced out, more so when the folder is slow to scan.
 */
export async function refreshTree({ force = false } = {}) {
  if (!state.root) return;
  if (!force && Date.now() - scanInfo.at < Math.max(3000, scanInfo.took * 20)) return;
  if (await scanTree()) renderTree();
}

function buildTreeModel() {
  const root = { dirs: new Map(), files: [] };
  const base = state.root.replace(/[\\/]$/, '');
  for (const f of state.files) {
    const parts = f.rel.split('/');
    let node = root;
    let abs = base;
    for (const part of parts.slice(0, -1)) {
      abs = abs + '\\' + part;
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [], abs });
      node = node.dirs.get(part);
    }
    node.files.push(f);
  }
  return root;
}

function treeHtml(node, depth) {
  const dirs = [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const files = [...node.files].sort((a, b) => basename(a.rel).localeCompare(basename(b.rel)));
  let html = '';
  for (const [name, d] of dirs) {
    const open = state.openDirs.has(d.abs);
    html += `<div class="t-dir${open ? ' open' : ''}" role="treeitem" aria-level="${depth + 1}" aria-expanded="${open}" tabindex="-1" data-dir="${escapeHtml(d.abs)}" style="--depth:${depth}">${icon('chevron', 14)}<span>${escapeHtml(name)}</span></div>`;
    if (open) html += treeHtml(d, depth + 1);
  }
  for (const f of files) html += fileRow(f, basename(f.rel), depth);
  return html;
}

function fileRow(f, label, depth, sub = '') {
  const active = f.path === state.path;
  return `<div class="t-file${active ? ' active' : ''}" role="treeitem" aria-level="${depth + 1}" aria-selected="${active}" tabindex="-1" data-path="${escapeHtml(f.path)}" style="--depth:${depth}">${icon('file', 14)}<span>${escapeHtml(label.replace(MD_RE, ''))}</span>${sub ? `<em>${escapeHtml(sub)}</em>` : ''}</div>`;
}

const items = () => [...$('#tree').querySelectorAll('[role="treeitem"]')];
const idOf = (item) => item.dataset.dir ?? item.dataset.path;

// The Tab key stops at one item of the tree; the arrow keys go to the others.
function setStop(item) {
  for (const other of items()) other.tabIndex = other === item ? 0 : -1;
}

export function renderTree() {
  const tree = $('#tree');
  const focused = tree.contains(document.activeElement) ? idOf(document.activeElement) : null;
  const q = $('#side-filter').value.trim().toLowerCase();
  if (!state.files.length) {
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
  tree.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  const same = focused && items().find((item) => idOf(item) === focused);
  setStop(same || tree.querySelector('.active') || items()[0]);
  if (focused) (same || items()[0])?.focus();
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
