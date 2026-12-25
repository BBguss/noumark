// Version history: the stored versions in place of the outline, and next to
// them what is different between one of them and the open document.

import './diff.css';
import './history.css';
import { errorText, history } from './core/api.js';
import { collapse, diffRows, diffStats } from './core/diff.js';
import { $, app, borrowFocus, escapeHtml, sourceEl, toast } from './dom.js';
import { commitSource, refused } from './editing.js';
import { keepVersion } from './history.js';
import { icon } from './icons.js';
import { splitEol } from './lines.js';
import { MD_RE, basename } from './paths.js';
import { prefs } from './prefs.js';
import { fillRows, rowKeys } from './rows.js';
import { openSettings } from './settings.js';
import { current, state } from './state.js';
import { t } from './strings.js';
import { clock, dayName } from './time.js';

const PAGE = 2000; // rows shown at a time
const LONG = 5000; // characters of a line that are shown
const COUNT_BYTES = 1024 * 1024; // larger versions are only compared when they are chosen
const MOST_BYTES = 5 * 1024 * 1024; // the core keeps no versions of larger files

let view = null; // what is open, see open()
let main; // the comparison
let side; // the list

const label = (v) => t('history.when', { day: dayName(v.time), time: clock(v.time) });
const read = async (path, id) => splitEol(await history.read(path, id)).text;

function build() {
  main = document.createElement('section');
  main.id = 'hist';
  side = document.createElement('aside');
  side.id = 'versions';
  $('#body').append(main, side);
  main.addEventListener('click', (e) => {
    const el = e.target.closest('[data-do]');
    if (el) actions[el.dataset.do](el);
  });
  side.addEventListener('click', (e) => {
    const row = e.target.closest('.ver[data-id]');
    if (row) choose(row.dataset.id);
    else if (e.target.closest('[data-do="settings"]')) openSettings('editing');
  });
  rowKeys(side, '.ver[data-id]');
}

const actions = {
  close,
  restore,
  changes: () => setWhole(false),
  whole: () => setWhole(true),
  unfold(el) {
    view.unfolded.add(Number(el.dataset.at));
    paintDiff();
    main.querySelector('.diff').focus({ preventScroll: true });
  },
  more() {
    view.limit += PAGE;
    paintDiff();
    main.querySelector('.diff').focus({ preventScroll: true });
  },
};

export async function open() {
  if (view) return;
  if (!main) build();
  const mine = {
    path: state.path,
    source: null, // the text the versions are compared with
    list: null, // the versions, newest first; null while they are read
    now: null, // the version that has the text of the document
    id: null, // the chosen version
    text: null, // and its text
    error: '',
    counts: new Map(),
    whole: false,
    unfolded: new Set(),
    limit: PAGE,
  };
  view = mine;
  app.classList.add('history');
  paint();
  mine.leave = borrowFocus(main.querySelector('[data-do="close"]'));
  await load();
  if (view === mine) (side.querySelector('.ver.on') ?? main.querySelector('[data-do="close"]')).focus();
}

export function close() {
  if (!view) return false;
  const { leave } = view;
  view = null;
  app.classList.remove('history');
  $('#st-mode').textContent = t(state.mode === 'edit' ? 'status.editing' : 'status.reading');
  main.replaceChildren();
  side.replaceChildren();
  leave();
  return true;
}

export function refresh() {
  if (!view) return;
  if (view.path !== state.path) close();
  else if (view.source !== state.source) load();
  else paint(); // perhaps in another language
}

/** Reads the list again, and compares with the text the document has now. */
async function load() {
  const mine = view;
  const { path } = mine;
  const source = (mine.source = state.source);
  const isMine = () => view === mine && mine.source === source;
  mine.counts.clear();
  let list = [];
  let now = null;
  try {
    list = await history.list(path);
    // The last save is the document as it is, so there is nothing to compare.
    if (list.length && isMine() && (await read(path, list[0].id)) === source) now = list.shift();
    mine.error = '';
  } catch (e) {
    mine.error = errorText(e);
  }
  if (!isMine()) return;
  mine.list = list;
  mine.now = now;
  if (list.some((v) => v.id === mine.id)) paint();
  else {
    mine.id = mine.text = null;
    if (list.length) await choose(list[0].id);
    else paint();
  }
  // One after the other, so that nothing else has to wait.
  for (const v of list) {
    if (v.size > COUNT_BYTES || mine.counts.has(v.id)) continue;
    const text = await read(path, v.id).catch(() => null);
    if (!isMine()) return;
    if (text === null) continue;
    mine.counts.set(v.id, diffStats(diffRows(text, source)));
    const row = [...side.querySelectorAll('.ver-n')].find((el) => el.dataset.of === v.id);
    if (row) row.innerHTML = counts(v);
  }
}

async function choose(id) {
  const mine = view;
  mine.id = id;
  mine.text = null;
  mine.unfolded.clear();
  mine.limit = PAGE;
  paintList();
  let text = null;
  let error = '';
  try {
    text = await read(mine.path, id);
  } catch (e) {
    error = errorText(e);
  }
  if (view !== mine || mine.id !== id) return;
  Object.assign(mine, { text, error });
  paintDiff({ top: true });
}

function setWhole(whole) {
  view.whole = whole;
  view.limit = PAGE;
  view.unfolded.clear();
  paintDiff({ top: true });
  main.querySelector(`[data-do="${whole ? 'whole' : 'changes'}"]`)?.focus();
}

// ───────── painting ─────────

function paint() {
  $('#st-mode').textContent = t('history.title');
  paintList();
  paintDiff();
}

function counts(v) {
  const n = view.counts.get(v.id);
  if (!n) return '';
  return n.added || n.removed
    ? `<i class="add" title="${escapeHtml(t('history.onlyNow'))}">+${n.added}</i> <i class="del" title="${escapeHtml(t('history.onlyThen'))}">−${n.removed}</i>`
    : `<i>${t('history.equal')}</i>`;
}

const NOTES = { original: 'history.original', manual: 'history.manual' };

function paintList() {
  const { list, now, id } = view;
  let day = '';
  const rows = (list ?? []).map((v) => {
    const name = dayName(v.time);
    const head = name === day ? '' : `<div class="ver-day">${escapeHtml(name)}</div>`;
    day = name;
    const on = v.id === id;
    return (
      head +
      `<button class="ver${on ? ' on' : ''}" data-id="${escapeHtml(v.id)}" aria-current="${on}"><b>${clock(v.time)}</b>` +
      `<span class="ver-n" data-of="${escapeHtml(v.id)}">${counts(v)}</span>${NOTES[v.kind] ? `<small>${t(NOTES[v.kind])}</small>` : ''}</button>`
    );
  });
  if (!side.childElementCount) {
    side.innerHTML = '<div class="outline-head"></div><div class="ver now"><b></b><small></small></div><div class="ver-list"></div><p class="set-hint"></p>';
  }
  side.setAttribute('aria-label', t('history.versions'));
  side.querySelector('.outline-head').textContent = t('history.versions');
  side.querySelector('.now b').textContent = t('history.current');
  side.querySelector('.now small').textContent = now ? t('history.saved', { when: label(now) }) : t('history.shown');
  fillRows(side.querySelector('.ver-list'), '.ver[data-id]', rows.join(''));
  const { historyVersions: n, historyDays: days } = prefs;
  side.querySelector('.set-hint').innerHTML =
    `${escapeHtml(n ? t('history.kept', { n, days }) : t('history.off'))} <button class="link-btn" data-do="settings">${t('history.change')}</button>`;
}

function rowHtml({ type, a, b, text }) {
  const sign = { add: '+', del: '−' }[type] ?? '';
  const shown = text.length > LONG ? `${text.slice(0, LONG)}…` : text;
  return `<div class="diff-row ${type}"><span>${a === null ? '' : a + 1}</span><span>${b === null ? '' : b + 1}</span><b>${sign}</b><code>${escapeHtml(shown) || ' '}</code></div>`;
}

function diffHtml(rows) {
  const { whole, unfolded, limit } = view;
  let at = 0;
  let shown = 0;
  let html = '';
  for (const row of whole ? rows : collapse(rows)) {
    if (shown >= limit) return `${html}<button class="diff-skip" data-do="more">${icon('down', 13)}${t('history.more')}</button>`;
    if (row.type !== 'skip') {
      html += rowHtml(row);
      shown++;
      at++;
      continue;
    }
    if (unfolded.has(at)) {
      html += row.rows.slice(0, limit - shown).map(rowHtml).join('');
      shown += row.count;
    } else {
      html += `<button class="diff-skip" data-do="unfold" data-at="${at}">${icon('down', 13)}${t('history.unchanged', { n: row.count })}</button>`;
      shown++;
    }
    at += row.count;
  }
  return html;
}

const note = (title, text = '') => `<div class="hist-empty"><b>${escapeHtml(title)}</b>${text && `<p>${escapeHtml(text)}</p>`}</div>`;

function paintDiff({ top = false } = {}) {
  const { path, list, id, text, whole, source, error } = view;
  const v = list?.find((x) => x.id === id);
  const seg = (name, on) => `<button data-do="${name}" class="${on ? 'on' : ''}" aria-pressed="${on}">${t(`history.${name}`)}</button>`;
  const scroll = top ? 0 : (main.querySelector('.diff')?.scrollTop ?? 0);
  const focused = main.contains(document.activeElement) && document.activeElement.dataset.do;
  let body = '';
  if (error) body = note(t('history.failed'), error);
  else if (list && !list.length) body = note(t('history.none'), t(!prefs.historyVersions ? 'history.off' : new Blob([source]).size > MOST_BYTES ? 'history.tooLarge' : 'history.noneText'));
  else if (v && text !== null) {
    body =
      text === source
        ? note(t('history.same'))
        : `<div class="diff" tabindex="0" role="region" aria-label="${escapeHtml(t('history.changes'))}"><div class="diff-key"><span class="del">${t('history.onlyThen')}</span><span class="add">${t('history.onlyNow')}</span></div>${diffHtml(diffRows(text, source))}</div>`;
  }
  main.setAttribute('aria-label', t('history.title'));
  main.innerHTML =
    `<header class="hist-head"><div class="hist-title"><b>${escapeHtml(basename(path).replace(MD_RE, ''))}</b>${v ? `<span>${escapeHtml(t('history.compared', { when: label(v) }))}</span>` : ''}</div>` +
    (v ? `<div class="seg">${seg('changes', !whole)}${seg('whole', whole)}</div><button class="btn sm primary" data-do="restore"${text === null || text === source ? ' disabled' : ''}>${icon('history', 14)}${t('history.restore')}</button>` : '') +
    `<button class="icon-btn" data-do="close" title="${escapeHtml(t('find.close'))}" aria-label="${escapeHtml(t('find.close'))}">${icon('x', 16)}</button></header>${body}`;
  const diff = main.querySelector('.diff');
  if (diff) diff.scrollTop = scroll;
  if (focused) main.querySelector(`[data-do="${focused}"]`)?.focus();
}

async function restore() {
  const mine = view;
  const { text, list, id } = mine;
  if (text === null || refused()) return;
  const when = label(list.find((v) => v.id === id));
  const doc = current();
  let source;
  let kept;
  do {
    // What is there now can be brought back in the same way.
    ({ source } = doc);
    kept = await keepVersion(doc.path, source);
    if (view !== mine || doc !== current()) return;
  } while (doc.source !== source);
  close();
  commitSource(text, { flash: true });
  if (doc.mode === 'edit') sourceEl.focus(); // for Ctrl+Z
  toast(t(kept.text ? 'history.restored' : 'history.restoredOnly', { when }));
}
