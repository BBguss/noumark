// The title bar: the File menu on the logo, and the tabs.
//
// One open file shows its name in the middle, as a plain title. Tabs appear
// from the second one on. After them a strip always stays free (.drag-gap), so
// there is a place to take hold of the window.

import { saveAs, copyPath, pickFile, reveal } from './files.js';
import { $, escapeHtml, win } from './dom.js';
import { openHistory } from './history.js';
import { icon } from './icons.js';
import { onContextMenu, openMenu } from './menu.js';
import { openExport, print } from './output.js';
import { MD_RE, basename, dirname } from './paths.js';
import { pinItem } from './recent.js';
import { openSettings } from './settings.js';
import { state } from './state.js';
import { t } from './strings.js';
import { activeTab, allTabs, canReopen, closeOthers, closeTab, newFile, newTab, reopenTab, showTab, tabName } from './tabs.js';

const bar = $('#titlebar');
const strip = $('#tabs .tabs-scroll');

/** The folder of files that share their name with another open file. */
function hintFor(tab, tabs) {
  const name = tab.path && basename(tab.path).toLowerCase();
  const twins = name && tabs.filter((d) => d.path && basename(d.path).toLowerCase() === name);
  return twins && twins.length > 1 ? basename(dirname(tab.path)) : '';
}

export function paintTabs() {
  const tabs = allTabs();
  const active = activeTab();
  bar.classList.toggle('one', tabs.length === 1);
  const title = $('#doc-title');
  title.textContent = active.path || active.untitled !== null ? tabName(active) : 'Noumark';
  title.title = active.path ?? '';
  title.classList.toggle('dirty', active.dirty);
  if (tabs.length === 1) return strip.replaceChildren();

  const focused = strip.contains(document.activeElement);
  strip.innerHTML = tabs
    .map((d) => {
      const on = d.id === active.id;
      const hint = hintFor(d, tabs);
      const tip = d.path ?? (d.untitled !== null ? t('save.new') : tabName(d));
      return (
        `<div class="tab${on ? ' on' : ''}${d.dirty ? ' dirty' : ''}" role="tab" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-tab="${d.id}" title="${escapeHtml(tip)}">` +
        `<span class="tab-name">${escapeHtml(tabName(d).replace(MD_RE, ''))}${hint ? ` <small>${escapeHtml(hint)}</small>` : ''}</span>` +
        `<span class="tab-end"><i class="tab-dot"></i><button class="tab-x" tabindex="-1" title="${t('tab.close')}" aria-label="${t('tab.close')}">${icon('x', 13)}</button></span></div>`
      );
    })
    .join('');
  fitTabs();
  if (focused) strip.querySelector('.on').focus({ preventScroll: true });
}

/** Shows the list button when not all tabs fit, and brings the active one into view. */
export function fitTabs() {
  const box = $('#tabs');
  box.classList.remove('over');
  box.classList.toggle('over', strip.scrollWidth > strip.clientWidth + 1);
  const on = strip.querySelector('.on');
  if (!on) return;
  const left = on.offsetLeft - strip.offsetLeft;
  if (left < strip.scrollLeft) strip.scrollLeft = left - 4;
  else if (left + on.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = left + on.offsetWidth - strip.clientWidth + 4;
}

const tabId = (e) => Number(e.target.closest('.tab')?.dataset.tab) || null;

strip.addEventListener('click', (e) => {
  const id = tabId(e);
  if (!id) return;
  if (e.target.closest('.tab-x')) closeTab(id);
  else showTab(id);
});
strip.addEventListener('auxclick', (e) => {
  const id = tabId(e);
  if (id && e.button === 1) e.preventDefault(), closeTab(id);
});
// The middle button would start scrolling the strip.
strip.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());
strip.addEventListener('keydown', async (e) => {
  const id = tabId(e);
  if (!id) return;
  const ids = allTabs().map((d) => d.id);
  const at = ids.indexOf(id);
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: ids.length - 1 }[e.key];
  if (to !== undefined) {
    e.preventDefault();
    await showTab(ids[(to + ids.length) % ids.length]);
    strip.querySelector('.on')?.focus();
  } else if (e.key === 'Delete') {
    e.preventDefault();
    closeTab(id);
  }
});
onContextMenu(strip, '.tab', (tab) => tabMenu(Number(tab.dataset.tab)));
strip.addEventListener('wheel', (e) => !e.ctrlKey && (strip.scrollLeft += e.deltaY || e.deltaX), { passive: true });

$('#btn-new-tab').addEventListener('click', newTab);
$('#btn-all-tabs').addEventListener('click', (e) => {
  const active = activeTab();
  const items = allTabs().map((d) => ({
    icon: d === active ? 'check' : 'file',
    on: d === active,
    label: tabName(d).replace(MD_RE, ''),
    key: d.path ? basename(dirname(d.path)) : '',
    run: () => showTab(d.id),
  }));
  openMenu(items, { opener: e.currentTarget, right: true });
});

function tabMenu(id) {
  const tab = allTabs().find((d) => d.id === id);
  const items = [
    { icon: 'x', label: t('tab.close'), key: 'Ctrl W', run: () => closeTab(id) },
    { icon: 'dots', label: t('tab.closeOthers'), off: allTabs().length < 2, run: () => closeOthers(id) },
    { icon: 'back', label: t('tab.reopen'), key: 'Ctrl Shift T', off: !canReopen(), run: reopenTab },
  ];
  if (tab.path || tab.untitled !== null) items.push('|', { icon: 'saveAs', label: t('file.saveAs'), run: async () => (await showTab(id)) === 'opened' && saveAs() });
  if (tab.path) {
    items.push({ icon: 'history', label: t('history.title'), run: async () => (await showTab(id)) === 'opened' && openHistory() }, pinItem(tab.path), { icon: 'folder', label: t('file.reveal'), run: () => reveal(tab.path) }, { icon: 'copy', label: t('file.copyPath'), run: () => copyPath(tab.path) });
  }
  return items;
}

// ───────── File menu ─────────

const logo = $('#btn-file');

function fileMenu() {
  const { path } = state;
  const none = activeTab().untitled === null && !path;
  return [
    { icon: 'fileNew', label: t('file.new'), key: 'Ctrl N', run: newFile },
    { icon: 'open', label: t('file.open'), key: 'Ctrl O', run: pickFile },
    { icon: 'plus', label: t('tab.new'), run: newTab },
    '|',
    { icon: 'saveAs', label: t('file.saveAs'), key: 'Ctrl Shift S', off: none, run: saveAs },
    { icon: 'history', label: t('history.title'), off: !path, run: openHistory },
    '|',
    { icon: 'print', label: t('file.print'), off: none, run: print },
    { icon: 'page', label: t('file.exportPdf'), off: none, run: () => openExport('pdf') },
    { icon: 'globe', label: t('file.exportHtml'), off: none, run: () => openExport('html') },
    '|',
    { icon: 'folder', label: t('file.reveal'), off: !path, run: () => reveal(path) },
    { icon: 'settings', label: t('settings.title'), key: 'Ctrl ,', run: () => openSettings() },
  ];
}

export const openFileMenu = () => openMenu(fileMenu(), { opener: logo });
logo.addEventListener('click', openFileMenu);

// The logo is a button and still moves the window: a press that travels a few
// pixels is a drag, any other a click.
logo.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const stop = new AbortController();
  const { signal } = stop;
  const move = (m) => {
    if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
    stop.abort();
    win.startDragging().catch(() => {});
  };
  document.addEventListener('pointermove', move, { signal });
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, () => stop.abort(), { signal });
});
