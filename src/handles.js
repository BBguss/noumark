// The buttons at pictures, diagrams and tables of the document. They open the
// viewer and the table tools, which are loaded when they are first needed.
//
// The buttons lie over the document and not in it: its text and its blocks
// have to stay as they were rendered.

import { docEl, scroller } from './dom.js';
import { icon } from './icons.js';
import { isOpen, state } from './state.js';
import { t } from './strings.js';

/** A picture on its own, not one in a line of text, in a link or a small badge. */
function isPicture(el) {
  if (el.closest('a')) return false;
  if (el.complete) {
    const { width, height } = el.getBoundingClientRect();
    if (!el.naturalWidth || (width && (width < 64 || height < 48))) return false;
  }
  const parent = (el.closest('picture') ?? el).parentElement;
  return parent === docEl || !parent.textContent.trim();
}

const KINDS = {
  figure: {
    icon: 'expand',
    label: 'viewer.open',
    hint: 'viewer.hint',
    all: '.mermaid, img[src]:not([hidden])',
    is: (el) => (el.tagName === 'IMG' ? !el.closest('.mermaid') && isPicture(el) : !!el.querySelector('svg')),
    // In the upper right corner.
    left: (box) => box.right - 34,
    top: 8,
    load: () => import('./viewer.js'),
  },
  table: {
    icon: 'table',
    label: 'table.tools',
    hint: 'table.hint',
    all: 'table[data-ln]',
    is: () => state.mode === 'read' && !state.readOnly && !state.blockEdit,
    // In the margin, as far as there is one.
    left: (box, view) => Math.max(view.left + 2, box.left - 32),
    top: 4,
    load: () => import('./table-tools.js'),
  },
};

const loaded = {};
const buttons = {};
let leaving;

function find(kind, target) {
  const el = target.closest?.(KINDS[kind].all);
  return el && docEl.contains(el) && KINDS[kind].is(el) ? el : null;
}

function show(kind, el) {
  const { left, top, label } = KINDS[kind];
  const button = buttons[kind];
  const box = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  button.target = el;
  button.title = t(label);
  button.setAttribute('aria-label', t(label));
  button.style.left = `${left(box, view) - view.left}px`;
  button.style.top = `${box.top - view.top + scroller.scrollTop + top}px`;
  button.hidden = false;
}

function hideAll() {
  clearTimeout(leaving);
  for (const button of Object.values(buttons)) button.hidden = true;
}

function point(target) {
  if (target.closest?.('.doc-handle')) return clearTimeout(leaving);
  clearTimeout(leaving);
  // On the way from a table to its button the pointer crosses the margin.
  leaving = setTimeout(() => {
    for (const kind of Object.keys(KINDS)) if (!find(kind, target)) buttons[kind].hidden = true;
  }, 350);
  for (const kind of Object.keys(KINDS)) {
    const el = find(kind, target);
    if (el) show(kind, el);
  }
}

async function open(kind, el) {
  loaded[kind] ??= await KINDS[kind].load();
  if (docEl.contains(el) && KINDS[kind].is(el)) loaded[kind].open(el);
}

/** Lets the Tab key stop at an element if it has a button. */
function mark(kind, el) {
  const on = kind === 'figure' && el.tagName !== 'IMG' ? true : KINDS[kind].is(el);
  if (on) {
    el.tabIndex = 0;
    el.setAttribute('aria-description', t(KINDS[kind].hint));
  } else {
    el.removeAttribute('tabindex');
    el.removeAttribute('aria-description');
  }
}

/** After the document was rendered, or shown in another way. */
export function refreshHandles() {
  hideAll();
  for (const [kind, { all }] of Object.entries(KINDS)) {
    if (isOpen()) for (const el of docEl.querySelectorAll(all)) mark(kind, el);
    loaded[kind]?.refresh();
  }
}

/** Closes the table tools. Returns whether they were open. */
export const closeTable = () => !!loaded.table?.close();

export function initHandles() {
  for (const [kind, { icon: name }] of Object.entries(KINDS)) {
    const button = document.createElement('button');
    button.className = 'icon-btn sm doc-handle';
    button.id = `handle-${kind}`;
    button.hidden = true;
    button.tabIndex = -1; // with the keyboard, Enter on the element does the same
    button.innerHTML = icon(name, 15);
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', () => open(kind, button.target));
    buttons[kind] = button;
    scroller.append(button);
  }
  scroller.addEventListener('pointerover', (e) => point(e.target));
  scroller.addEventListener('pointerleave', () => point(scroller));
  docEl.addEventListener('load', (e) => e.target.matches?.(KINDS.figure.all) && mark('figure', e.target), true);
  docEl.addEventListener('focusin', (e) => point(e.target));
  docEl.addEventListener('focusout', () => point(scroller));
  docEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey) return;
    const kind = Object.keys(KINDS).find((k) => e.target.matches(KINDS[k].all) && KINDS[k].is(e.target));
    if (!kind) return;
    e.preventDefault();
    e.stopPropagation();
    open(kind, e.target);
  });
}
