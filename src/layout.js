// Reading / editing mode, theme, zoom, widths and side panels.

import { invoke } from '@tauri-apps/api/core';
import { showSaveState } from './document.js';
import { win, $, app, docEl, sourceEl, toast } from './dom.js';
import { beginSession, commitBlockEdit, endSession, fmtbar } from './editing.js';
import { runFind } from './find.js';
import { refreshHandles } from './handles.js';
import { closeHistory } from './history.js';
import { icon } from './icons.js';
import { onScroll } from './outline.js';
import { THEMES, DEFAULTS, prefs, savePref } from './prefs.js';
import { paintRecent } from './recent.js';
import { renderDoc, fitWide } from './render.js';
import { rebuildSettings, syncSettings } from './settings.js';
import { repaintSide } from './sidebar.js';
import { isOpen, state } from './state.js';
import { t, applyStrings } from './strings.js';
import { WIDTHS, WIDTH_MIN, WIDTH_MAX, applyPalette, accentColor } from './theme.js';
import { paintTabs } from './tabbar.js';
import { renderTree } from './tree.js';
import { checkForUpdate } from './updates.js';
import { showWelcome } from './welcome.js';

let tools = null;
/** The helpers of the source editor. They take no time until it is first used. */
export const editorTools = () => (tools ??= import('./source.js'));

export function setMode(mode) {
  if (!isOpen()) return;
  if (state.blockEdit) commitBlockEdit();
  fmtbar.hide();
  closeHistory();
  state.mode = mode;
  showMode();
  if (mode === 'edit') {
    beginSession();
    sourceEl.value = state.source;
    sourceEl.focus();
    if (state.readOnly) toast(t(`readonly.${state.readOnly}`));
    if (!$('#findbar').hidden) runFind(false);
  } else {
    endSession();
    renderDoc();
  }
}

/** Shows whether the document is being read or edited. */
export function showMode() {
  const editing = state.mode === 'edit';
  app.classList.toggle('editing', editing);
  tools?.then((m) => m.closeFloats());
  if (editing) editorTools();
  refreshHandles();
  const btn = $('#btn-mode');
  btn.disabled = !isOpen();
  btn.innerHTML = icon(editing ? 'read' : 'edit');
  btn.title = t(editing ? 'bar.read' : 'bar.edit');
  $('#st-mode').textContent = isOpen() ? t(editing ? 'status.editing' : 'status.reading') : '';
}

export function widthLabel() {
  const preset = WIDTHS.find(([, w]) => w === prefs.width);
  return preset ? t(`width.${preset[0]}`) : `${prefs.width}px`;
}

export function applyLayout() {
  const root = document.documentElement.style;
  app.classList.toggle('no-sidebar', !prefs.sidebar);
  app.classList.toggle('no-outline', !prefs.outline);
  app.dataset.font = prefs.font;
  sourceEl.spellcheck = prefs.spellcheck;
  root.setProperty('--zoom', prefs.zoom / 100);
  root.setProperty('--fs', `${prefs.fontSize}px`);
  root.setProperty('--lh', prefs.lineHeight);
  root.setProperty('--content-w', prefs.width ? `${prefs.width}px` : '100vw');
  root.setProperty('--side-w', `${prefs.sideW}px`);
  root.setProperty('--toc-w', `${prefs.tocW}px`);
  for (const [id, key] of [['#rz-side', 'sideW'], ['#rz-toc', 'tocW']]) {
    $(id).setAttribute('aria-valuenow', prefs[key]);
    $(id).setAttribute('aria-valuetext', `${prefs[key]} px`);
  }
  $('#st-zoom').textContent = prefs.zoom === 100 ? '' : `${prefs.zoom}%`;
  $('#st-width').innerHTML = `${icon('width', 13)}${widthLabel()}`;
  requestAnimationFrame(fitWide);
}

export function setZoom(z) {
  savePref('zoom', Math.min(200, Math.max(60, z)));
  applyLayout();
}

export function setWidth(w) {
  setPref('width', w === 0 || w > WIDTH_MAX ? 0 : Math.max(WIDTH_MIN, Math.round(w / 10) * 10));
}

export function cycleWidth() {
  const i = WIDTHS.findIndex(([, w]) => w === prefs.width);
  setWidth(WIDTHS[(i + 1) % WIDTHS.length][1]);
  toast(t('width.changed', { width: widthLabel() }));
}

export function stepWidth(dir) {
  const cur = prefs.width || WIDTH_MAX + 80;
  const next = cur + dir * 80;
  setWidth(next > WIDTH_MAX ? 0 : next);
  toast(t('width.changed', { width: widthLabel() }));
}

const systemDark = matchMedia('(prefers-color-scheme: dark)');
export function applyTheme() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemDark.matches);
  const changed = document.documentElement.dataset.theme !== (dark ? 'dark' : 'light');
  const bg = applyPalette(document.documentElement, dark, dark ? prefs.dark : prefs.light, accentColor(prefs.accent, prefs.accentCustom, dark));
  const btn = $('#btn-theme');
  btn.innerHTML = icon({ system: 'system', light: 'sun', dark: 'moon' }[prefs.theme]);
  btn.title = t('bar.theme', { theme: t(`theme.${prefs.theme}`) });
  win.setTheme(prefs.theme === 'system' ? null : prefs.theme).catch(() => {});
  invoke('set_background', { color: bg }).catch(() => {});
  if (changed && state.blockEdit) commitBlockEdit();
  if (changed && docEl.querySelector('.mermaid, picture, [data-scheme]')) renderDoc();
}
systemDark.addEventListener('change', applyTheme);

export function cycleTheme() {
  setPref('theme', THEMES[(THEMES.indexOf(prefs.theme) + 1) % THEMES.length]);
  toast(t('theme.changed', { theme: t(`theme.${prefs.theme}`) }));
}

const THEME_KEYS = new Set(['theme', 'light', 'dark', 'accent', 'accentCustom']);

/** Updates one or more preferences and re-applies whatever they affect. */
export function setPref(key, value, extra = {}) {
  const changes = { [key]: value, ...extra };
  for (const [k, v] of Object.entries(changes)) savePref(k, v);
  if (Object.keys(changes).some((k) => THEME_KEYS.has(k))) applyTheme();
  applyLayout();
  if ('lang' in changes) applyLanguage();
  syncSettings();
}

/** Rewrites every visible text after the language changed. */
function applyLanguage() {
  if (state.blockEdit) commitBlockEdit();
  applyShellStrings();
  applyTheme();
  rebuildSettings();
  if (state.root) renderTree();
  paintRecent();
  repaintSide();
  if (isOpen()) renderDoc();
  else showWelcome();
  paintTabs();
  showSaveState();
  checkForUpdate();
}

/** The texts of the fixed page shell. */
export function applyShellStrings() {
  applyStrings();
  showMode();
  if (!state.root) $('#root-name').textContent = t('files.none');
}

/**
 * The edge of a side panel: drag it, or move it with the arrow keys.
 * @param {1 | -1} dir  1 if the panel is on the left of its edge
 */
export function initResizer(el, key, dir, min, max) {
  const clamp = (w) => Math.round(Math.min(max, Math.max(min, w)));
  const reset = () => setPref(key, DEFAULTS[key]);
  el.setAttribute('aria-valuemin', min);
  el.setAttribute('aria-valuemax', max);
  el.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const to = { ArrowLeft: prefs[key] - 10 * dir, ArrowRight: prefs[key] + 10 * dir, Home: min, End: max }[e.key];
    if (to !== undefined) setPref(key, clamp(to));
    else if (e.key === 'Enter') reset();
    else return;
    e.preventDefault();
  });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = prefs[key];
    app.classList.add('resizing');
    const move = (ev) => {
      prefs[key] = clamp(w0 + (ev.clientX - x0) * dir);
      document.documentElement.style.setProperty(key === 'sideW' ? '--side-w' : '--toc-w', `${prefs[key]}px`);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      app.classList.remove('resizing');
      setPref(key, prefs[key]);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  el.addEventListener('dblclick', reset);
}

export function toggleFocus() {
  app.classList.toggle('focus');
  onScroll();
  if (app.classList.contains('focus')) toast(t('focus.on'));
}

export function toggleSidebar() {
  setPref('sidebar', !prefs.sidebar);
}
export function toggleOutline() {
  setPref('outline', !prefs.outline);
}
