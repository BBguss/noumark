// Back / forward, jumping to headings and following links.

import { invoke } from '@tauri-apps/api/core';
import { errorText, links } from './core/api.js';
import { splitWiki } from './core/wikilinks.js';
import { openFile } from './document.js';
import { $, docTarget, scroller, smooth, toast } from './dom.js';
import { createLinked } from './fileops.js';
import { slugify } from './md.js';
import { basename, decodeUri } from './paths.js';
import { current, state } from './state.js';
import { t } from './strings.js';

export function updateNav() {
  $('#btn-back').disabled = !state.back.length;
  $('#btn-forward').disabled = !state.fwd.length;
}

async function step(from, to) {
  const next = from.pop();
  if (!next) return;
  const here = { path: state.path, scroll: scroller.scrollTop };
  to.push(here);
  const result = await openFile(next.path, { push: false, scroll: next.scroll });
  // Shown in a tab of its own: this one stays where it is.
  if (result === 'unsaved' || result === 'elsewhere') from.push(next);
  if (result !== 'opened') to.splice(to.indexOf(here), 1);
  updateNav();
}

export const goBack = () => step(state.back, state.fwd);
export const goForward = () => step(state.fwd, state.back);

const loose = (id) => id.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Other tools make slightly different anchors for the same heading. */
function similarHeading(id) {
  const h = loose(id) && state.toc.find((h) => loose(h.id) === loose(id));
  return h && docTarget(h.id);
}

export function scrollToId(id, animate = true) {
  const behavior = animate ? smooth() : 'auto';
  const el = docTarget(id) || similarHeading(id);
  if (!el) {
    if (!id || id === 'top') scroller.scrollTo({ top: 0, behavior });
    else toast(t('link.noHeading', { name: id }));
    return;
  }
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 20;
  scroller.scrollTo({ top, behavior });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

/** Follows a link of the document. `newTab` opens Markdown files in a tab of their own. */
export async function handleLink(href, { newTab = false } = {}) {
  if (!href) return;
  if (href.startsWith('#')) return scrollToId(decodeUri(href.slice(1)));
  const failed = (e) => toast(t('link.failed', { error: errorText(e) }));
  if (/^(https?:|mailto:)/i.test(href)) return invoke('open_external', { target: href }).catch(failed);
  const doc = current();
  if (!doc.path || /^[a-z][a-z0-9+.-]*:/i.test(href)) return;
  const [p, hash] = href.split('#');
  if (!p) return;
  const { kind, path } = await invoke('resolve_link', { from: doc.path, href: p });
  if (doc !== current()) return; // it would open in place of another document
  if (kind === 'markdown') openFile(path, { hash: hash && decodeUri(hash), newTab });
  else if (kind === 'open') invoke('open_path', { path }).catch(failed);
  else if (kind === 'reveal') {
    // Programs, scripts, shortcuts and unknown types never start from a link.
    await invoke('reveal', { path }).catch(failed);
    toast(t('link.revealed', { name: basename(path) }));
  } else toast(t(kind === 'network' ? 'link.network' : 'link.notFound', { link: decodeUri(p) }));
}

/** Opens the page of a wiki link, wherever it is in the folder, or creates it. */
export async function followWiki(href, { newTab = false } = {}) {
  const { page, heading } = splitWiki(decodeUri(href ?? ''));
  const hash = heading && slugify(heading);
  if (!page) return hash && scrollToId(hash);
  const doc = current();
  if (!doc.path || !state.root) return;
  try {
    const path = await links.resolveWiki(state.root, doc.path, page);
    if (doc !== current()) return;
    if (!path) await createLinked(doc.path, page, true);
    else if (path !== doc.path) await openFile(path, { newTab, hash });
    else if (hash) scrollToId(hash, false);
  } catch (e) {
    toast(t('link.failed', { error: errorText(e) }));
  }
}
