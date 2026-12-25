// A list of contents for paper and for exported pages. The document itself is
// not changed; for that there is toc.js.

import { listed } from './toc.js';

/** @returns {HTMLElement | null}  null when there is too little to list */
export function contentsNav(headings, title) {
  const items = listed(headings);
  if (items.length < 2) return null;
  const top = Math.min(...items.map((h) => h.level));
  const nav = document.createElement('nav');
  nav.className = 'contents';
  const head = document.createElement('p');
  head.textContent = title;
  const list = document.createElement('ul');
  for (const h of items) {
    const li = document.createElement('li');
    li.style.setProperty('--depth', h.level - top);
    const a = document.createElement('a');
    a.setAttribute('href', `#${encodeURIComponent(h.id)}`);
    a.textContent = h.text;
    li.append(a);
    list.append(li);
  }
  nav.append(head, list);
  return nav;
}
