// The command palette: files, headings and commands.

import { invoke } from '@tauri-apps/api/core';
import { pathKey, samePath } from './core/documents.js';
import { loadRecents } from './core/recents.js';
import { openFile, reloadFromDisk } from './document.js';
import { $, borrowFocus, escapeHtml } from './dom.js';
import { copyPath, pickFile, reveal, saveAs } from './files.js';
import { updateToc } from './editing.js';
import { startRename, trashFile } from './fileops.js';
import { openFind } from './find.js';
import { openHistory } from './history.js';
import { icon } from './icons.js';
import { setMode, setZoom, setWidth, cycleWidth, stepWidth, cycleTheme, setPref, toggleFocus, toggleSidebar, toggleOutline } from './layout.js';
import { scrollToId } from './navigation.js';
import { openExport, print } from './output.js';
import { MD_RE, basename, dirname } from './paths.js';
import { prefs } from './prefs.js';
import { isMissing } from './recent.js';
import { openSettings } from './settings.js';
import { searchSide, showSide } from './sidebar.js';
import { state } from './state.js';
import { t, LANGS } from './strings.js';
import { closeTab, newFile, newTab, reopenTab } from './tabs.js';
import { LIGHT, DARK, ACCENTS, FONTS, WIDTHS } from './theme.js';
import { shortTime } from './time.js';
import { refreshTree } from './tree.js';

// Built on every use, so titles follow the language.
const commands = () => [
  { title: t('file.new'), key: 'Ctrl N', icon: 'fileNew', run: newFile },
  { title: t('cmd.open'), key: 'Ctrl O', icon: 'open', run: pickFile },
  { title: t('file.saveAs'), key: 'Ctrl Shift S', icon: 'saveAs', run: saveAs },
  { title: t('history.title'), icon: 'history', run: openHistory },
  { title: t('file.print'), icon: 'print', run: print },
  { title: t('file.exportPdf'), icon: 'page', run: () => openExport('pdf') },
  { title: t('file.exportHtml'), icon: 'globe', run: () => openExport('html') },
  { title: t('file.rename'), icon: 'edit', run: () => state.path && startRename(state.path) },
  { title: t('file.trash'), icon: 'trash', run: () => state.path && trashFile(state.path) },
  { title: t('tab.new'), icon: 'plus', run: newTab },
  { title: t('tab.close'), key: 'Ctrl W', icon: 'x', run: () => closeTab() },
  { title: t('tab.reopen'), key: 'Ctrl Shift T', icon: 'back', run: reopenTab },
  { title: t('cmd.edit'), key: 'Ctrl E', icon: 'edit', run: () => setMode(state.mode === 'edit' ? 'read' : 'edit') },
  { title: t('cmd.sidebar'), key: 'Ctrl B', icon: 'sidebar', run: toggleSidebar },
  { title: t('cmd.outline'), key: 'Ctrl \\', icon: 'outline', run: toggleOutline },
  { title: t('cmd.theme'), key: 'Ctrl T', icon: 'sun', run: cycleTheme },
  { title: t('cmd.focus'), key: 'Ctrl .', icon: 'focus', run: toggleFocus },
  { title: t('cmd.find'), key: 'Ctrl F', icon: 'search', run: () => openFind() },
  { title: t('cmd.replace'), key: 'Ctrl H', icon: 'replace', run: () => openFind({ replace: true }) },
  { title: t('search.placeholder'), key: 'Ctrl Shift F', icon: 'search', run: searchSide },
  { title: t('cmd.links'), icon: 'link', run: () => showSide('links') },
  { title: t('cmd.toc'), icon: 'list', run: updateToc },
  { title: t('cmd.settings'), key: 'Ctrl ,', icon: 'settings', run: () => openSettings() },
  { title: t('cmd.width'), icon: 'width', run: cycleWidth },
  { title: t('cmd.wider'), key: 'Ctrl ]', icon: 'width', run: () => stepWidth(1) },
  { title: t('cmd.narrower'), key: 'Ctrl [', icon: 'width', run: () => stepWidth(-1) },
  ...WIDTHS.map(([id, w]) => ({ title: t('cmd.widthPreset', { name: t(`width.${id}`) }), icon: 'width', run: () => setWidth(w) })),
  ...FONTS.map((f) => ({ title: t('cmd.font', { name: t(`font.${f}`) }), icon: 'type', run: () => setPref('font', f) })),
  ...Object.entries(LIGHT).map(([id, p]) => ({ title: t('cmd.light', p), icon: 'sun', run: () => setPref('light', id, { theme: 'light' }) })),
  ...Object.entries(DARK).map(([id, p]) => ({ title: t('cmd.dark', p), icon: 'moon', run: () => setPref('dark', id, { theme: 'dark' }) })),
  ...Object.keys(ACCENTS).map((a) => ({ title: t('cmd.accent', { name: t(`accent.${a}`) }), icon: 'palette', run: () => setPref('accent', a) })),
  ...Object.entries(LANGS).map(([id, name]) => ({ title: t('cmd.language', { name }), icon: 'type', run: () => setPref('lang', id) })),
  { title: t('cmd.zoomIn'), key: 'Ctrl +', icon: 'zoomIn', run: () => setZoom(prefs.zoom + 10) },
  { title: t('cmd.zoomOut'), key: 'Ctrl -', icon: 'zoomOut', run: () => setZoom(prefs.zoom - 10) },
  { title: t('cmd.zoomReset'), key: 'Ctrl 0', icon: 'search', run: () => setZoom(100) },
  { title: t('cmd.reload'), key: 'F5', icon: 'reload', run: () => (reloadFromDisk({ force: true }), refreshTree({ force: true })) },
  { title: t('cmd.reveal'), icon: 'folder', run: () => state.path && reveal(state.path) },
  { title: t('cmd.copyPath'), icon: 'copy', run: () => state.path && copyPath(state.path) },
  { title: t('cmd.default'), icon: 'star', run: () => invoke('open_external', { target: 'ms-settings:defaultapps' }) },
];

export const palette = { items: [], idx: 0 };

function fuzzy(q, s) {
  const text = s.toLowerCase();
  let qi = 0;
  let score = 0;
  let last = -2;
  for (let i = 0; i < text.length && qi < q.length; i++) {
    if (text[i] !== q[qi]) continue;
    score += i === last + 1 ? 3 : 1;
    if (i === 0 || /[\s/_\-.]/.test(text[i - 1])) score += 2;
    last = i;
    qi++;
  }
  return qi === q.length ? score - text.length * 0.01 : -1;
}

function rank(list, q, key) {
  if (!q) return list.slice(0, 60);
  return list
    .map((x) => ({ x, s: fuzzy(q, key(x)) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 60)
    .map((r) => r.x);
}

function paletteItems(raw) {
  const q = raw.trim().toLowerCase();
  if (q.startsWith('>')) {
    return rank(commands(), q.slice(1).trim(), (c) => c.title).map((c) => ({ icon: c.icon, title: c.title, key: c.key, run: c.run }));
  }
  if (q.startsWith('#')) {
    return rank(state.toc, q.slice(1).trim(), (h) => h.text).map((h) => ({
      icon: 'hash',
      title: h.text,
      sub: `H${h.level}`,
      run: () => scrollToId(h.id),
    }));
  }
  // Recent files come first; the file that is open is not worth a jump.
  const known = loadRecents().filter((r) => !samePath(r.path, state.path));
  const recent = rank(known.filter((r) => !isMissing(r.path)).sort((a, b) => b.time - a.time), q, (r) => basename(r.path)).slice(0, q ? 5 : 60);
  const shown = new Set([...recent.map((r) => r.path), state.path].filter(Boolean).map(pathKey));
  const items = [
    ...section(
      t('recent.title'),
      recent.map((r) => ({
        icon: r.pinned ? 'pin' : 'file',
        title: basename(r.path).replace(MD_RE, ''),
        sub: [basename(dirname(r.path)), shortTime(r.time)].filter(Boolean).join(', '),
        run: () => openFile(r.path),
      })),
    ),
    ...section(
      t('files.all'),
      rank(state.files.filter((f) => !shown.has(pathKey(f.path))), q, (f) => f.rel).map((f) => ({
        icon: 'file',
        title: basename(f.rel).replace(MD_RE, ''),
        sub: f.rel,
        run: () => openFile(f.path),
      })),
    ),
  ];
  if (q) {
    items.push(
      ...section(t('outline.title'), rank(state.toc, q, (h) => h.text).slice(0, 8).map((h) => ({ icon: 'hash', title: h.text, sub: t('palette.heading'), run: () => scrollToId(h.id) }))),
      ...section(t('palette.title'), rank(commands(), q, (c) => c.title).slice(0, 5).map((c) => ({ icon: c.icon, title: c.title, key: c.key, sub: t('palette.command'), run: c.run }))),
    );
  }
  return items;
}

/** The first item of a group carries its heading. */
const section = (head, items) => items.map((it, i) => (i ? it : { ...it, head }));

let leave;
export function openPalette(prefix = '') {
  const p = $('#palette');
  const input = $('#palette-input');
  input.value = prefix;
  if (p.hidden) {
    p.hidden = false;
    leave = borrowFocus(input);
  }
  updatePalette();
}

export function closePalette() {
  $('#palette').hidden = true;
  leave();
}

export function updatePalette() {
  palette.items = paletteItems($('#palette-input').value);
  palette.idx = 0;
  drawPalette();
}

export function drawPalette() {
  const list = $('#palette-list');
  $('#palette-input').setAttribute('aria-activedescendant', palette.items.length ? `pal-${palette.idx}` : '');
  if (!palette.items.length) {
    list.innerHTML = `<div class="pal-empty">${t('palette.empty')}</div>`;
    return;
  }
  list.innerHTML = palette.items
    .map(
      (it, i) =>
        `${it.head ? `<div class="pal-head" role="presentation">${escapeHtml(it.head)}</div>` : ''}<div class="pal-item${i === palette.idx ? ' active' : ''}" id="pal-${i}" role="option" aria-selected="${i === palette.idx}" data-i="${i}">${icon(it.icon, 16)}` +
        `<span class="pal-title">${escapeHtml(it.title)}</span>` +
        `${it.sub ? `<span class="pal-sub">${escapeHtml(it.sub)}</span>` : ''}` +
        `${it.key ? `<kbd>${escapeHtml(it.key)}</kbd>` : ''}</div>`,
    )
    .join('');
  list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

export function runPaletteItem(i) {
  const it = palette.items[i];
  if (!it) return;
  closePalette();
  it.run();
}
