// The recent files, in the sidebar and on the start page.

import { files } from './core/api.js';
import { pathKey } from './core/documents.js';
import { clearRecents, loadRecents, removeRecent, renameRecent, setPinned } from './core/recents.js';
import { openFile } from './document.js';
import { $, docEl, escapeHtml, focusDocument, toast } from './dom.js';
import { copyPath, pickOne, reveal } from './files.js';
import { icon } from './icons.js';
import { onContextMenu, openMenu } from './menu.js';
import { MD_RE, basename, dirname } from './paths.js';
import { store } from './prefs.js';
import { fillRows, rowKeys } from './rows.js';
import { t } from './strings.js';
import { clock, dayName, dayOf, shortTime } from './time.js';

const FEW = 5; // in the sidebar, before "Show all"
const START = 6; // on the start page

let missing = new Set();
let showAll = false;
let checking = false;

export const isMissing = (path) => missing.has(pathKey(path));
const isPinned = (path) => loadRecents().some((r) => r.pinned && pathKey(r.path) === pathKey(path));
const pinLabel = (path) => t(isPinned(path) ? 'recent.unpin' : 'recent.pin');

/** Finds out which of the files are gone. Never asks another computer. */
export async function checkRecent() {
  const paths = loadRecents().map((r) => r.path).filter((p) => !/^[\\/]{2}/.test(p));
  if (checking || !paths.length) return;
  checking = true;
  const gone = await files.missing(paths).catch(() => null);
  checking = false;
  if (!gone) return;
  const before = [...missing].join('|');
  missing = new Set(paths.filter((_, i) => gone[i]).map(pathKey));
  if ([...missing].join('|') !== before) paintRecent();
}

// ───────── drawing ─────────

function row({ path, pinned, time }, cls, size) {
  const gone = isMissing(path);
  const name = basename(path).replace(MD_RE, '');
  const where = gone ? t('recent.gone') : basename(dirname(path));
  const tip = [path, gone ? t('recent.goneText') : time ? t('recent.opened', { when: `${dayName(time)}, ${clock(time)}` }) : ''].filter(Boolean).join('\n');
  const button = (act, ic, label) => `<button class="rc-btn" tabindex="-1" data-rc="${act}" title="${label}" aria-label="${label}">${icon(ic, 14)}</button>`;
  return (
    `<div class="${cls} rc${gone ? ' gone' : ''}${pinned ? ' pinned' : ''}" role="link" tabindex="-1" data-path="${escapeHtml(path)}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(`${name}, ${where}`)}" style="--depth:0">` +
    `${icon(pinned ? 'pin' : 'file', size)}<span>${escapeHtml(name)}</span><em>${escapeHtml(where)}</em><time>${escapeHtml(shortTime(time))}</time>` +
    `<div class="rc-acts">${gone ? '' : button('pin', 'pin', t(pinned ? 'recent.unpin' : 'recent.pin'))}${pinned ? '' : button('drop', 'x', t('recent.remove'))}</div></div>`
  );
}

/** Pinned files, then the others by day. */
function rowsHtml(list, limit, cls, size) {
  const others = list.filter((r) => !r.pinned);
  let html = list.filter((r) => r.pinned).map((r) => row(r, cls, size)).join('');
  let day;
  for (const r of others.slice(0, limit)) {
    if (dayOf(r.time) !== day) {
      day = dayOf(r.time);
      html += `<div class="rc-day">${t(`time.${day}`)}</div>`;
    }
    html += row(r, cls, size);
  }
  return html + (others.length ? '' : `<p class="side-note">${t('recent.empty')}</p>`);
}

const clearButton = (list) => (list.some((r) => !r.pinned) ? `<button class="side-clear" data-rc="clear">${t('recent.clear')}</button>` : '');

const isShut = () => store.get('recentShut', false);

export function toggleRecent() {
  store.set('recentShut', !isShut());
  paintRecent();
}

export function paintRecent() {
  const list = loadRecents();
  const shut = isShut();
  $('#recent-head').setAttribute('aria-expanded', String(!shut));
  $('#recents').hidden = shut;
  const count = list.filter((r) => !r.pinned).length;
  $('#recent-clear').innerHTML = clearButton(list);
  const more = count > FEW ? `<button class="rc-more" data-rc="more">${showAll ? t('recent.fewer') : t('recent.all', { n: count })}</button>` : '';
  fillRows($('#recents'), '.rc', rowsHtml(list, showAll ? count : FEW, 't-file', 14) + more);
  const start = $(LISTS[1][1]);
  if (!start) return;
  start.querySelector('.hero-clear').innerHTML = clearButton(list);
  fillRows(start.querySelector('.recent'), '.rc', rowsHtml(list, START, 'recent-item', 16));
}

// ───────── actions ─────────

export function togglePin(path) {
  setPinned(path, !isPinned(path));
  paintRecent();
}

function drop(path) {
  removeRecent(path);
  paintRecent();
}

function clear() {
  const kept = clearRecents().length;
  paintRecent();
  toast(t(kept ? 'recent.clearedKept' : 'recent.cleared'));
}

function more() {
  showAll = !showAll;
  paintRecent();
  $('.rc-more')?.focus({ preventScroll: true });
}

async function open(path, opts, rowEl) {
  if (isMissing(path)) return openMenu(menuFor(path), { opener: rowEl });
  if ((await openFile(path, opts)) === 'failed') checkRecent();
}

/** The file was moved: goes on with it at its new place. */
async function find(path) {
  const found = await pickOne(dirname(path));
  if (!found) return;
  renameRecent(path, found);
  openFile(found);
}

function menuFor(path) {
  if (isMissing(path)) {
    return [
      { icon: 'search', label: t('recent.find'), run: () => find(path) },
      { icon: 'x', label: t('recent.remove'), key: 'Del', run: () => drop(path) },
    ];
  }
  return [
    { icon: 'plus', label: t('file.openTab'), run: () => open(path, { newTab: true }) },
    { icon: 'pin', label: pinLabel(path), run: () => togglePin(path) },
    '|',
    { icon: 'folder', label: t('file.reveal'), run: () => reveal(path) },
    { icon: 'copy', label: t('file.copyPath'), run: () => copyPath(path) },
    '|',
    { icon: 'x', label: t('recent.remove'), key: 'Del', run: () => drop(path) },
    { icon: 'trash', label: t('recent.clear'), off: !loadRecents().some((r) => !r.pinned), run: clear },
  ];
}

/** The menu entry for pinning a file, for the menus of the tree and the tabs. */
export const pinItem = (path) => ({ icon: 'pin', label: pinLabel(path), run: () => togglePin(path) });

// The start page is inside the document area, and a document can contain the
// same classes and attributes. Only the app itself has this id.
const LISTS = [[$('#side-files'), '#side-files'], [docEl, '#app.welcome .hero-recent']];

export function initRecent() {
  for (const [box, scope] of LISTS) {
    const rows = `${scope} .rc`;
    const onClick = (e) => {
      const rowEl = e.target.closest(rows);
      const button = e.target.closest(`${scope} [data-rc]`);
      const path = rowEl?.dataset.path;
      if (button) return { pin: togglePin, drop, clear, more }[button.dataset.rc](path);
      if (!rowEl) return;
      open(path, { newTab: e.ctrlKey || e.button === 1 }, rowEl);
      if (e.detail && !isMissing(path)) focusDocument();
    };
    box.addEventListener('click', onClick);
    box.addEventListener('auxclick', (e) => e.button === 1 && !e.target.closest('[data-rc]') && onClick(e));
    onContextMenu(box, rows, (rowEl) => menuFor(rowEl.dataset.path));
    rowKeys(box, rows, (rowEl) => drop(rowEl.dataset.path));
  }
}
