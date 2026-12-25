// Marks the links to pages that don't exist yet.

import { splitWiki } from './core/wikilinks.js';
import { docEl } from './dom.js';
import { MD_RE, decodeUri } from './paths.js';
import { state } from './state.js';
import { t } from './strings.js';

const plain = (path) => path.replace(/\\/g, '/').replace(/^\/+/, '').replace(MD_RE, '').toLowerCase();

let known = { files: null, names: null, paths: null };
function pages() {
  if (known.files !== state.files) {
    const paths = state.files.map((f) => plain(f.rel));
    known = { files: state.files, paths, names: new Set(paths.map((p) => p.slice(p.lastIndexOf('/') + 1))) };
  }
  return known;
}

/** The rules of Pages::find in the core, for the files in the sidebar. */
function exists(page) {
  const want = plain(page);
  if (!want.includes('/')) return pages().names.has(want);
  return pages().paths.some((p) => p === want || p.endsWith(`/${want}`));
}

export function markMissing() {
  // Without the whole list, a page that is there could be called missing.
  const complete = state.path && state.files.length && !state.truncated && !state.deeper;
  for (const a of docEl.querySelectorAll('a.wikilink')) {
    const { page } = splitWiki(decodeUri(a.getAttribute('href') ?? ''));
    const missing = !!complete && !!page && !exists(page);
    if (missing) a.title = t('link.create');
    else if (a.classList.contains('missing')) a.removeAttribute('title');
    a.classList.toggle('missing', missing);
  }
}
