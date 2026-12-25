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
    html += `<div class="t-dir${open ? ' open' : ''}" data-dir="${escapeHtml(d.abs)}" style="--depth:${depth}">${icon('chevron', 14)}<span>${escapeHtml(name)}</span></div>`;
    if (open) html += treeHtml(d, depth + 1);
  }
  for (const f of files) html += fileRow(f, basename(f.rel), depth);
  return html;
}

function fileRow(f, label, depth, sub = '') {
  const active = f.path === state.path ? ' active' : '';
  return `<div class="t-file${active}" data-path="${escapeHtml(f.path)}" style="--depth:${depth}">${icon('file', 14)}<span>${escapeHtml(label.replace(MD_RE, ''))}</span>${sub ? `<em>${escapeHtml(sub)}</em>` : ''}</div>`;
}

export function renderTree() {
  const tree = $('#tree');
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
}
