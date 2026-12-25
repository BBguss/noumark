// The command palette: files, headings and commands.

import { invoke } from '@tauri-apps/api/core';
import { openFile, reloadFromDisk } from './document.js';
import { $, escapeHtml, toast } from './dom.js';
import { pickFile } from './files.js';
import { openFind } from './find.js';
import { icon } from './icons.js';
import { setMode, setZoom, setWidth, cycleWidth, stepWidth, cycleTheme, setPref, toggleFocus, toggleSidebar, toggleOutline } from './layout.js';
import { scrollToId } from './navigation.js';
import { MD_RE, basename } from './paths.js';
import { store, prefs } from './prefs.js';
import { openSettings } from './settings.js';
import { state } from './state.js';
import { LIGHT, DARK, ACCENTS, WIDTHS } from './theme.js';

const commands = [
  { id: 'open', title: 'Open file…', key: 'Ctrl O', icon: 'open', run: pickFile },
  { id: 'edit', title: 'Toggle edit source', key: 'Ctrl E', icon: 'edit', run: () => setMode(state.mode === 'edit' ? 'read' : 'edit') },
  { id: 'sidebar', title: 'Toggle file sidebar', key: 'Ctrl B', icon: 'sidebar', run: () => toggleSidebar() },
  { id: 'outline', title: 'Toggle outline', key: 'Ctrl \\', icon: 'outline', run: () => toggleOutline() },
  { id: 'theme', title: 'Cycle theme (system / light / dark)', key: 'Ctrl T', icon: 'sun', run: cycleTheme },
  { id: 'focus', title: 'Focus mode', key: 'Ctrl .', icon: 'focus', run: toggleFocus },
  { id: 'find', title: 'Find in document', key: 'Ctrl F', icon: 'search', run: openFind },
  { id: 'settings', title: 'Settings — themes, fonts & layout', key: 'Ctrl ,', icon: 'settings', run: () => openSettings() },
  { id: 'width', title: 'Cycle content width', icon: 'width', run: cycleWidth },
  { id: 'wider', title: 'Wider content', key: 'Ctrl ]', icon: 'width', run: () => stepWidth(1) },
  { id: 'narrower', title: 'Narrower content', key: 'Ctrl [', icon: 'width', run: () => stepWidth(-1) },
  ...WIDTHS.map(([id, name, w]) => ({ id: `width-${id}`, title: `Content width: ${name}`, icon: 'width', run: () => setWidth(w) })),
  ...['Sans', 'Serif', 'Mono'].map((f) => ({ id: `font-${f}`, title: `Reading font: ${f}`, icon: 'type', run: () => setPref('font', f.toLowerCase()) })),
  ...Object.entries(LIGHT).map(([id, t]) => ({ id: `light-${id}`, title: `Light theme: ${t.name}`, icon: 'sun', run: () => setPref('light', id, { theme: 'light' }) })),
  ...Object.entries(DARK).map(([id, t]) => ({ id: `dark-${id}`, title: `Dark theme: ${t.name}`, icon: 'moon', run: () => setPref('dark', id, { theme: 'dark' }) })),
  ...Object.keys(ACCENTS).map((a) => ({ id: `accent-${a}`, title: `Accent colour: ${a[0].toUpperCase() + a.slice(1)}`, icon: 'palette', run: () => setPref('accent', a) })),
  { id: 'zoomin', title: 'Zoom in', key: 'Ctrl +', icon: 'zoomIn', run: () => setZoom(prefs.zoom + 10) },
  { id: 'zoomout', title: 'Zoom out', key: 'Ctrl -', icon: 'zoomOut', run: () => setZoom(prefs.zoom - 10) },
  { id: 'zoomreset', title: 'Reset zoom', key: 'Ctrl 0', icon: 'search', run: () => setZoom(100) },
  { id: 'reload', title: 'Reload from disk', key: 'F5', icon: 'reload', run: () => reloadFromDisk() },
  { id: 'reveal', title: 'Reveal in File Explorer', icon: 'folder', run: () => state.path && invoke('reveal', { path: state.path }) },
  { id: 'copypath', title: 'Copy file path', icon: 'copy', run: () => state.path && navigator.clipboard.writeText(state.path).then(() => toast('Path copied')) },
  { id: 'default', title: 'Set Noumark as default Markdown app', icon: 'star', run: () => invoke('open_external', { target: 'ms-settings:defaultapps' }) },
];

export const palette = { items: [], idx: 0 };

function fuzzy(q, s) {
  const t = s.toLowerCase();
  let qi = 0;
  let score = 0;
  let last = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    score += i === last + 1 ? 3 : 1;
    if (i === 0 || /[\s/_\-.]/.test(t[i - 1])) score += 2;
    last = i;
    qi++;
  }
  return qi === q.length ? score - t.length * 0.01 : -1;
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
    return rank(commands, q.slice(1).trim(), (c) => c.title).map((c) => ({ icon: c.icon, title: c.title, key: c.key, run: c.run }));
  }
  if (q.startsWith('#')) {
    return rank(state.toc, q.slice(1).trim(), (h) => h.text).map((h) => ({
      icon: 'hash',
      title: h.text,
      sub: `H${h.level}`,
      run: () => scrollToId(h.id),
    }));
  }
  const recent = store.get('recent', []);
  const files = state.files.length ? state.files : recent.map((p) => ({ path: p, rel: p }));
  const ordered = q ? files : [...files].sort((a, b) => {
    const ra = recent.indexOf(a.path);
    const rb = recent.indexOf(b.path);
    return (ra < 0 ? 999 : ra) - (rb < 0 ? 999 : rb);
  });
  const items = rank(ordered, q, (f) => f.rel).map((f) => ({
    icon: 'file',
    title: basename(f.rel).replace(MD_RE, ''),
    sub: f.rel,
    run: () => openFile(f.path),
  }));
  if (q) {
    items.push(
      ...rank(state.toc, q, (h) => h.text).slice(0, 8).map((h) => ({ icon: 'hash', title: h.text, sub: 'Heading', run: () => scrollToId(h.id) })),
      ...rank(commands, q, (c) => c.title).slice(0, 5).map((c) => ({ icon: c.icon, title: c.title, key: c.key, sub: 'Command', run: c.run })),
    );
  }
  return items;
}

export function openPalette(prefix = '') {
  const p = $('#palette');
  p.hidden = false;
  const input = $('#palette-input');
  input.value = prefix;
  input.focus();
  updatePalette();
}

export function closePalette() {
  $('#palette').hidden = true;
}

export function updatePalette() {
  palette.items = paletteItems($('#palette-input').value);
  palette.idx = 0;
  drawPalette();
}

export function drawPalette() {
  const list = $('#palette-list');
  if (!palette.items.length) {
    list.innerHTML = '<div class="pal-empty">Nothing found</div>';
    return;
  }
  list.innerHTML = palette.items
    .map(
      (it, i) =>
        `<div class="pal-item${i === palette.idx ? ' active' : ''}" data-i="${i}">${icon(it.icon, 16)}` +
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
