// Which files link to the open one, and which links in the folder are broken.

import { checkFolder, errorText, links } from './core/api.js';
import { $, escapeHtml, focusDocument } from './dom.js';
import { canCreate, createLinked } from './fileops.js';
import { ROWS, hitGroup, hitRow, initHits, marked, nameOf, openRow, plainLine } from './hits.js';
import { icon } from './icons.js';
import { onContextMenu } from './menu.js';
import { basename } from './paths.js';
import { store } from './prefs.js';
import { fillRows } from './rows.js';
import { state } from './state.js';
import { t } from './strings.js';

const MAX = 500;
const box = $('#side-links');
const shut = new Set(store.get('linksShut', []));
let back = { path: null, list: null, complete: true, error: null };
let broken = { root: null, list: null, complete: true, error: null, running: false };
let turns = 0; // the latest check wins

export function show() {
  if (!box.childElementCount) paint();
  refresh();
}

/** Looks again. What is shown stays until the answers are there. */
export function refresh() {
  readBacklinks();
  check();
}

async function readBacklinks() {
  const { root, path } = state;
  if (back.path !== path) back = { path, list: null, error: null };
  paintBack();
  if (!root || !path) return;
  const found = await links.backlinks(root, path).catch((e) => ({ error: errorText(e) }));
  if (state.path !== path) return;
  back = { path, list: found.links, complete: found.complete, error: found.error };
  paintBack();
}

function check() {
  const { root } = state;
  if (broken.root !== root) broken = { root, list: null, complete: true, error: null, running: false };
  if (!root) return paintBroken();
  broken.running = true;
  paintBroken();
  const list = [];
  const turn = ++turns;
  const job = checkFolder(root, (file) => {
    list.push(...file.problems.map((p) => ({ ...p, path: file.path, rel: file.rel })));
    // The last ones can come after the end was reported.
    if (turn === turns && !broken.running) paintBroken();
  });
  const end = (change) => {
    if (turn !== turns) return;
    broken = { root, list, complete: true, error: null, running: false, ...change };
    paintBroken();
  };
  job.done.then((sum) => end({ complete: !sum.stopped }), (e) => end({ list: null, error: errorText(e) }));
}

// ───────── drawing ─────────

const section = (id) =>
  `<button class="side-group" id="links-${id}-head" aria-controls="links-${id}" aria-expanded="${!shut.has(id)}" data-group="${id}"><span data-icon>${icon('chevron', 12)}</span><span class="side-title"></span></button>` +
  `<div id="links-${id}" role="group" aria-labelledby="links-${id}-head"></div>`;

export function paint() {
  box.innerHTML = `<div class="side-list">${section('back')}${section('broken')}</div>`;
  box.firstChild.addEventListener('click', (e) => {
    const { group } = e.target.closest('.side-group')?.dataset ?? {};
    if (!group) return;
    shut.has(group) ? shut.delete(group) : shut.add(group);
    store.set('linksShut', [...shut]);
    draw();
  });
  initHits($('#links-back'), (path) => {
    shut.has(path) ? shut.delete(path) : shut.add(path);
    paintBack();
  });
  const list = $('#links-broken');
  initHits(list);
  list.addEventListener('click', (e) => e.target.closest('.b-make') && create(e.target.closest('.b-link').querySelector('.s-hit')));
  onContextMenu(list, '.s-hit', (row) => [
    { icon: 'file', label: t('links.show'), run: () => (focusDocument(), openRow(row)) },
    ...(canCreate(problemOf(row)) ? [{ icon: 'fileNew', label: t('links.createFile'), run: () => create(row) }] : []),
  ]);
  draw();
}

function draw() {
  paintBack();
  paintBroken();
}

const note = (text) => `<p class="side-note">${escapeHtml(text)}</p>`;

function head(id, title) {
  const button = $(`#links-${id}-head`);
  button.setAttribute('aria-expanded', String(!shut.has(id)));
  button.querySelector('.side-title').textContent = title;
  const list = $(`#links-${id}`);
  list.hidden = shut.has(id);
  return list;
}

function backHtml() {
  const { list, complete, error } = back;
  if (error) return note(error);
  if (!state.path) return note(t('links.noFile'));
  if (!list) return note(t('links.running'));
  if (!list.length) return note(t(complete ? 'links.none' : 'links.backPart'));
  const files = new Map();
  for (const link of list) files.set(link.path, [...(files.get(link.path) ?? []), link]);
  const rows = [...files.values()]
    .map((from) => {
      const rows = from.map((link) => {
        const text = plainLine(link.context);
        const label = plainLine(link.text);
        const at = label ? text.indexOf(label) : -1;
        return hitRow(link.path, link, `<span>${at < 0 ? escapeHtml(text) : marked(text, at, label.length, 'lk')}</span>`);
      });
      return hitGroup(from[0], from.length, !shut.has(from[0].path), rows.join(''));
    });
  return rows.join('') + (complete ? '' : note(t('links.backPart')));
}

function paintBack() {
  const list = head('back', state.path ? t('links.to', { name: nameOf(basename(state.path)) }) : t('links.toThis'));
  fillRows(list, ROWS, backHtml());
}

const problemOf = (row) => broken.list[row.closest('.b-link').dataset.i];

function brokenHtml() {
  const { list, complete, error, running } = broken;
  if (error) return note(error);
  if (!state.root) return note(t('links.noFile'));
  if (!list) return note(running ? t('links.running') : '');
  if (!list.length) return note(t(complete ? 'links.fine' : 'links.brokenPart'));
  const rows = list.slice(0, MAX).map((p, i) => {
    const name = p.dest || `[${p.text}]()`;
    const where = t('links.place', { file: nameOf(p.rel), line: p.line + 1 });
    const inner = `<b>${escapeHtml(name)}</b><small>${escapeHtml(where)}</small>`;
    const make = canCreate(p) ? `<button class="b-make" tabindex="-1" title="${t('links.createFile')}">${t('links.create')}</button>` : '';
    return `<div class="b-link" data-i="${i}">${hitRow(p.path, p, inner, `${t(`links.${p.reason}`)}: ${name}`)}${make}</div>`;
  });
  return rows.join('') + (list.length > MAX ? note(t('links.more', { n: MAX, all: list.length })) : '') + (complete ? '' : note(t('links.brokenPart')));
}

function paintBroken() {
  fillRows(head('broken', t('links.broken')), ROWS, brokenHtml());
}

async function create(row) {
  const problem = problemOf(row);
  if (await createLinked(problem.path, problem.dest, problem.kind === 'wiki')) refresh();
}
