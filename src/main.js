// Entry point: wires events to the modules and starts the app.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { openFile, saveNow, scheduleSave, reloadFromDisk } from './document.js';
import { win, $, app, docEl, focusDocument, scroller, sourceEl, toast } from './dom.js';
import { startBlockEdit, stepSource, toggleTask, undo, redo, fmtbar, insertAtCursor, wrapSelection } from './editing.js';
import { initFileMenus } from './fileops.js';
import { openFiles, pickFile, saveAs } from './files.js';
import { openFind, closeFind, replaceEvery, replaceOne, runFind, stepFind, toggleCase, toggleReplace } from './find.js';
import { closeTable, initHandles } from './handles.js';
import { closeHistory } from './history.js';
import { hydrateIcons } from './icons.js';
import { setMode, editorTools, applyShellStrings, applyLayout, setZoom, cycleWidth, stepWidth, applyTheme, cycleTheme, initResizer, toggleFocus, toggleSidebar, toggleOutline } from './layout.js';
import { goBack, goForward, scrollToId, handleLink, followWiki } from './navigation.js';
import { onScroll } from './outline.js';
import { palette, openPalette, closePalette, updatePalette, drawPalette, runPaletteItem } from './palette.js';
import { MD_RE } from './paths.js';
import { prefs } from './prefs.js';
import { checkRecent, initRecent, paintRecent, toggleRecent } from './recent.js';
import { renderDoc, fitWide, previewDelay } from './render.js';
import { closeSettings, toggleSettings } from './settings.js';
import { initSide, searchSide } from './sidebar.js';
import { isOpen, state } from './state.js';
import { t } from './strings.js';
import { fitTabs } from './tabbar.js';
import { closeTab, newFile, reopenTab, settleAll, start, stepTab } from './tabs.js';
import { initNaming, refreshTree, renderTree, toggleAll, toggleDir, treeKey } from './tree.js';
import { RELEASE_PAGE, checkForUpdate } from './updates.js';
import { showWelcome } from './welcome.js';
import './style.css';

let changeTimer;

docEl.addEventListener('click', (e) => {
  // Only on the start screen: a document can contain the same attributes.
  if (app.classList.contains('welcome')) {
    const act = e.target.closest('[data-act]');
    if (act) return { open: pickFile, new: newFile, default: () => invoke('open_external', { target: 'ms-settings:defaultapps' }) }[act.dataset.act]();
    return;
  }

  const cb = e.target.closest('input.task');
  if (cb) {
    e.preventDefault();
    return toggleTask(Number(cb.dataset.line));
  }
  const copy = e.target.closest('.code-block .code-copy');
  if (copy) {
    const code = copy.closest('.code-block').querySelector('code').textContent;
    navigator.clipboard.writeText(code).then(() => {
      copy.textContent = t('code.copied');
      copy.classList.add('done');
      setTimeout(() => {
        copy.textContent = t('code.copy');
        copy.classList.remove('done');
      }, 1400);
    });
    return;
  }
  followLink(e);
});

// Every link goes through handleLink, whichever button or key opens it, so the
// page itself never navigates away.
function followLink(e) {
  const a = e.target.closest('a, area');
  if (!a) return;
  e.preventDefault();
  const newTab = e.ctrlKey || e.button === 1;
  const href = a.getAttribute('href') ?? a.getAttribute('xlink:href');
  if (a.classList.contains('wikilink')) followWiki(href, { newTab });
  else handleLink(href, { newTab });
}
docEl.addEventListener('auxclick', (e) => e.button === 1 && followLink(e));

docEl.addEventListener('dblclick', (e) => {
  if (state.mode !== 'read' || !isOpen()) return;
  if (e.target.closest('a, input, button, .block-editor')) return;
  // Double-clicking a word selects it and shows the formatting toolbar; blocks
  // without editable text (code, diagrams, math, images, HTML) open their Markdown.
  const el = e.target.closest('[data-src]');
  if (!el) return;
  const special = !el.dataset.ln || e.target.closest('.code-block, .mermaid, .katex, pre, img');
  if (!special && window.getSelection()?.toString().trim()) return;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  startBlockEdit(el);
});

let previewTimer;
sourceEl.addEventListener('input', () => {
  state.source = sourceEl.value;
  scheduleSave();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => renderDoc(), previewDelay());
});

sourceEl.addEventListener('keydown', (e) => {
  if (sourceEl.readOnly) return;
  if (e.key === 'Tab' && !e.ctrlKey) {
    e.preventDefault();
    insertAtCursor(sourceEl, '  ');
  } else if (e.ctrlKey && !e.shiftKey && (e.key === 'b' || e.key === 'i')) {
    e.preventDefault();
    e.stopPropagation();
    wrapSelection(sourceEl, e.key === 'b' ? '**' : '*');
  } else if (e.ctrlKey && !e.altKey && /^[zy]$/i.test(e.key)) {
    if (stepSource(e.key.toLowerCase() === 'z' && !e.shiftKey ? -1 : 1)) e.preventDefault();
  }
});

sourceEl.addEventListener('scroll', () => {
  const max = sourceEl.scrollHeight - sourceEl.clientHeight;
  if (max > 0) scroller.scrollTop = (sourceEl.scrollTop / max) * (scroller.scrollHeight - scroller.clientHeight);
});

scroller.addEventListener('scroll', onScroll, { passive: true });
scroller.addEventListener('scroll', () => fmtbar.reposition(), { passive: true });

$('#toc').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  scrollToId(a.dataset.id);
});

$('#tree').addEventListener('click', (e) => {
  const dir = e.target.closest('.t-dir');
  if (dir) return toggleDir(dir.dataset.dir);
  const f = e.target.closest('.t-file');
  if (f && f.dataset.path !== state.path) openFile(f.dataset.path, { newTab: e.ctrlKey });
  // After a click with the mouse, the arrow keys scroll the document. With the
  // keyboard, one can go on through the list.
  if (f && e.detail) focusDocument();
});
$('#tree').addEventListener('auxclick', (e) => {
  const f = e.button === 1 && e.target.closest('.t-file');
  if (f) openFile(f.dataset.path, { newTab: true });
});

$('#tree').addEventListener('keydown', treeKey);

$('#all-files').addEventListener('click', () => toggleAll());
$('#recent-head').addEventListener('click', toggleRecent);

$('#side-filter').addEventListener('input', renderTree);
$('#btn-sidebar').addEventListener('click', toggleSidebar);
$('#btn-outline').addEventListener('click', toggleOutline);
$('#btn-back').addEventListener('click', goBack);
$('#btn-forward').addEventListener('click', goForward);
$('#btn-theme').addEventListener('click', cycleTheme);
$('#btn-settings').addEventListener('click', toggleSettings);
$('#st-width').addEventListener('click', cycleWidth);
$('#st-update').addEventListener('click', () => invoke('open_external', { target: RELEASE_PAGE }));
$('#btn-palette').addEventListener('click', () => openPalette());
$('#btn-mode').addEventListener('click', () => setMode(state.mode === 'edit' ? 'read' : 'edit'));

$('#win-min').addEventListener('click', () => win.minimize());
$('#win-max').addEventListener('click', () => win.toggleMaximize());
$('#win-close').addEventListener('click', () => win.close());

// Every way to close the window ends here: the button, Alt+F4, the taskbar.
let closing = false;
let closeFailed = false;
function onCloseRequested(e) {
  e.preventDefault();
  if (closing) return;
  closing = true;
  return settleAll()
    .catch((error) => {
      // An unexpected error must not make the window impossible to close.
      console.error(error);
      const again = closeFailed;
      closeFailed = true;
      return again;
    })
    .then((ok) => ok && win.destroy())
    .finally(() => (closing = false));
}

win.onResized(async () => {
  const max = await win.isMaximized();
  $('#win-max').innerHTML = max ? '&#xE923;' : '&#xE922;';
  app.classList.toggle('maximized', max);
});

$('#palette-input').addEventListener('input', updatePalette);
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = palette.items.length;
    if (!n) return;
    palette.idx = (palette.idx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    drawPalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runPaletteItem(palette.idx);
  } else if (e.key === 'Tab') {
    e.preventDefault(); // there is nothing else to go to
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closePalette();
  }
});
$('#palette-list').addEventListener('click', (e) => {
  const it = e.target.closest('.pal-item');
  if (it) runPaletteItem(Number(it.dataset.i));
});
$('#palette').addEventListener('mousedown', (e) => {
  if (e.target.id === 'palette') closePalette();
});

$('#find-input').addEventListener('input', () => runFind());
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    stepFind(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeFind();
  }
});
$('#find-prev').addEventListener('click', () => stepFind(-1));
$('#find-next').addEventListener('click', () => stepFind(1));
$('#find-close').addEventListener('click', closeFind);
$('#find-case').addEventListener('click', toggleCase);
$('#find-toggle').addEventListener('click', toggleReplace);
$('#replace-one').addEventListener('click', replaceOne);
$('#replace-all').addEventListener('click', replaceEvery);
$('#replace-input').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (e.ctrlKey) replaceEvery();
  else replaceOne();
});

document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && (k === 'k' || k === 'p')) {
    e.preventDefault();
    return openPalette(e.shiftKey ? '>' : '');
  }
  if (fmtbar.handleKey(e)) return;
  const typing = e.target.closest?.('textarea, input:not([type="checkbox"], [type="range"], [type="color"]), [contenteditable]');
  if (ctrl && !typing && state.mode === 'read' && isOpen() && !app.classList.contains('history')) {
    if (k === 'z' && !e.shiftKey) return e.preventDefault(), undo();
    if (k === 'y' || (k === 'z' && e.shiftKey)) return e.preventDefault(), redo();
  }
  if (ctrl && k === 'o') return e.preventDefault(), pickFile();
  if (ctrl && k === 'e') return e.preventDefault(), setMode(state.mode === 'edit' ? 'read' : 'edit');
  if (ctrl && k === 'b') return e.preventDefault(), toggleSidebar();
  if (ctrl && k === '\\') return e.preventDefault(), toggleOutline();
  if (ctrl && k === 't') return e.preventDefault(), e.shiftKey ? reopenTab() : cycleTheme();
  if (ctrl && k === 'n') return e.preventDefault(), newFile();
  if (ctrl && k === 'w') return e.preventDefault(), closeTab();
  if (ctrl && k === 'tab') return e.preventDefault(), stepTab(e.shiftKey ? -1 : 1);
  if (ctrl && (k === 'pagedown' || k === 'pageup')) return e.preventDefault(), stepTab(k === 'pageup' ? -1 : 1);
  if (ctrl && k === ',') return e.preventDefault(), toggleSettings();
  if (ctrl && k === '[') return e.preventDefault(), stepWidth(-1);
  if (ctrl && k === ']') return e.preventDefault(), stepWidth(1);
  if (ctrl && k === 'f') return e.preventDefault(), e.shiftKey ? searchSide() : openFind();
  if (ctrl && k === 'h') return e.preventDefault(), openFind({ replace: true });
  if (ctrl && k === '.') return e.preventDefault(), toggleFocus();
  if (ctrl && k === 's') return e.preventDefault(), e.shiftKey ? saveAs() : saveNow();
  if (ctrl && (k === '=' || k === '+')) return e.preventDefault(), setZoom(prefs.zoom + 10);
  if (ctrl && k === '-') return e.preventDefault(), setZoom(prefs.zoom - 10);
  if (ctrl && k === '0') return e.preventDefault(), setZoom(100);
  if (e.altKey && e.key === 'ArrowLeft') return e.preventDefault(), goBack();
  if (e.altKey && e.key === 'ArrowRight') return e.preventDefault(), goForward();
  if (e.key === 'F5') return e.preventDefault(), reloadFromDisk({ force: true }), refreshTree({ force: true });
  if (ctrl && (k === 'r' || k === 'g' || k === 'u' || k === 'j')) return e.preventDefault();
  if (e.key === 'Escape') {
    if (fmtbar.visible) return fmtbar.hide(), window.getSelection()?.removeAllRanges();
    if (!$('#palette').hidden) return closePalette();
    if (!$('#settings').hidden) return closeSettings();
    if (closeHistory() || closeTable()) return;
    if (!$('#findbar').hidden) return closeFind();
    if (app.classList.contains('focus')) return toggleFocus();
  }
});

addEventListener('focus', () => {
  refreshTree();
  paintRecent(); // "5 min" is out of date
  checkRecent();
});

document.addEventListener('mouseup', (e) => {
  if (e.button === 3) goBack();
  if (e.button === 4) goForward();
});

document.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(prefs.zoom + (e.deltaY < 0 ? 10 : -10));
  },
  { passive: false },
);

document.addEventListener('contextmenu', (e) => {
  const editable = e.target.closest('textarea, input');
  if (!editable && !window.getSelection()?.toString()) e.preventDefault();
});

// ───────────────────────── boot ─────────────────────────

// Files from outside, such as several chosen in Explorer, come as one event
// each. Every one of them needs its tab, so they wait for each other.
let opening;
const openNext = (path) => (opening = opening.then(() => openFile(path, { newTab: true })).catch(console.error));

async function init() {
  initHandles();
  applyShellStrings();
  hydrateIcons();
  applyLayout();
  applyTheme();
  initRecent();
  initNaming();
  initFileMenus();
  initSide();
  paintRecent();
  initResizer($('#rz-side'), 'sideW', 1, 180, 520);
  initResizer($('#rz-toc'), 'tocW', -1, 160, 440);
  new ResizeObserver(() => fitWide()).observe(scroller);
  new ResizeObserver(() => fitTabs()).observe($('#tabs'));
  let started;
  opening = new Promise((done) => (started = done));
  try {
    win.onCloseRequested(onCloseRequested);
    await listen('open-file', (e) => openNext(e.payload));
    listen('file-changed', (e) => {
      if (e.payload !== state.path) return;
      clearTimeout(changeTimer);
      changeTimer = setTimeout(reloadFromDisk, 120);
    });
    getCurrentWebview().onDragDropEvent((e) => {
      const { type, paths, position } = e.payload;
      app.classList.toggle('dragging', type === 'enter' || type === 'over');
      const files = paths?.filter((x) => MD_RE.test(x) || /\.txt$/i.test(x));
      if (type === 'enter') $('#drop-overlay div').textContent = t(state.mode === 'edit' && !files.length ? 'open.dropInsert' : 'open.drop');
      if (type !== 'drop') return;
      if (files.length) return openFiles(files);
      editorTools()
        .then((m) => isOpen() && m.dropPictures(paths, position))
        .then((done) => done || toast(t('open.dropOther')));
    });

    await start(await invoke('take_pending'));
    checkRecent();
  } catch (e) {
    console.error(e);
    if (!isOpen()) showWelcome();
  }
  started();
  checkForUpdate();
}

init();
