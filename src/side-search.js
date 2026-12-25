// Searching the text of all files in the folder.

import { errorText, searchFolder } from './core/api.js';
import { $, escapeHtml } from './dom.js';
import { ROWS, hitGroup, hitRow, initHits, marked } from './hits.js';
import { store } from './prefs.js';
import { fillRows } from './rows.js';
import { state } from './state.js';
import { t } from './strings.js';

const box = $('#side-search');
let found = []; // what the core sends for each file with matches
let total = null; // its summary at the end
let error = null;
let job = null;
let turns = 0; // the latest search wins
let searched = '';
const shut = new Set();

/** @param {string} [opts.text]  what to search for */
export function show({ text } = {}) {
  if (!box.childElementCount) paint();
  const input = $('#search-input');
  if (text) input.value = text;
  input.focus();
  input.select();
  run(); // files may have changed since the last time
}

export function paint() {
  const text = $('#search-input')?.value ?? '';
  const exact = store.get('searchCase', false);
  box.innerHTML =
    `<div class="side-filter with-btn"><input id="search-input" placeholder="${t('search.placeholder')}" aria-label="${t('search.placeholder')}" spellcheck="false">` +
    `<button class="case-btn${exact ? ' on' : ''}" aria-pressed="${exact}" title="${t('search.case')}" aria-label="${t('search.case')}">Aa</button></div>` +
    `<p class="side-note" role="status"></p><div class="side-list" role="group" aria-label="${t('search.results')}"></div>`;
  const input = $('#search-input');
  input.value = text;
  input.addEventListener('input', () => run(200));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') run();
    else if (e.key === 'ArrowDown') box.querySelector('[role="group"] [tabindex="0"]')?.focus();
    else if (e.key === 'Escape' && input.value) {
      e.stopPropagation();
      input.value = '';
      run();
    } else return;
    e.preventDefault();
  });
  box.querySelector('.case-btn').addEventListener('click', (e) => {
    const on = !store.get('searchCase', false);
    store.set('searchCase', on);
    e.currentTarget.classList.toggle('on', on);
    e.currentTarget.setAttribute('aria-pressed', String(on));
    run();
  });
  initHits(box.querySelector('.side-list'), (path) => {
    shut.has(path) ? shut.delete(path) : shut.add(path);
    paintList();
  });
  paintList();
}

let waiting;

function run(wait = 0) {
  clearTimeout(waiting);
  waiting = setTimeout(start, wait);
}

function start() {
  const { root } = state;
  const text = $('#search-input').value.trim();
  const before = job;
  job = null;
  error = null;
  total = null;
  if (text !== searched) shut.clear();
  searched = text;
  if (!text || !root) {
    turns++;
    before?.cancel(); // a new search does this by itself
    found = [];
    return paintList();
  }
  // The old results stay until there are new ones, so the list doesn't blink.
  let fresh = true;
  const begin = () => {
    if (fresh) found = [];
    fresh = false;
  };
  const turn = ++turns;
  job = searchFolder(root, { text, caseSensitive: store.get('searchCase', false) }, (file) => {
    if (turn !== turns) return;
    begin();
    found.push(file);
    paintSoon();
  });
  const end = (result) => {
    if (turn !== turns) return;
    begin();
    if (typeof result === 'string') error = result;
    else total = result;
    paintList();
  };
  job.done.then(end, (e) => end(errorText(e)));
  paintNote();
}

let soon = 0;
const paintSoon = () => {
  soon ||= setTimeout(paintList, 80);
};

// Why there can be more than what was found. Typing more only helps with too many results.
const MORE = { matchLimit: 'search.stopped', depthLimit: 'search.deep', fileLimit: 'search.large', timeLimit: 'search.large' };

function paintNote() {
  const n = found.reduce((sum, f) => sum + f.matches.length, 0);
  const more = MORE[total?.stopped];
  box.querySelector('.side-note').textContent =
    error ??
    (!state.root ? t('search.noFolder')
    : !searched ? t('search.hint')
    : !total && !n ? t('search.running')
    : (n ? t('search.count', { n: n.toLocaleString(), files: found.length }) : t('files.noMatches')) + (more ? ` · ${t(more)}` : ''));
}

function row(path, m) {
  const cut = m.column > m.previewStart && m.previewStart > 38 ? '… ' : '';
  const lead = m.preview.slice(0, m.previewStart);
  // The marks at the start of a line say nothing here.
  const from = cut ? 0 : lead.length - lead.replace(/^(#{1,6}|>|[-*+]|\|)\s+/, '').length;
  return hitRow(path, m, `<span>${cut}${marked(m.preview.slice(from), m.previewStart - from, m.previewLength)}</span>`, m.preview);
}

function paintList() {
  clearTimeout(soon);
  soon = 0;
  paintNote();
  const html = found.map((f) => hitGroup(f, f.matches.length + (f.more ? '+' : ''), !shut.has(f.path), f.matches.map((m) => row(f.path, m)).join('')));
  fillRows(box.querySelector('.side-list'), ROWS, html.join(''));
}
