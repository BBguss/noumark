// Back / forward, jumping to headings and following links.

import { invoke } from '@tauri-apps/api/core';
import { openFile } from './document.js';
import { $, scroller, toast } from './dom.js';
import { MD_RE } from './paths.js';
import { state } from './state.js';
import { t } from './strings.js';

export function updateNav() {
  $('#btn-back').disabled = !state.back.length;
  $('#btn-forward').disabled = !state.fwd.length;
}

export function goBack() {
  const prev = state.back.pop();
  if (!prev) return;
  state.fwd.push({ path: state.path, scroll: scroller.scrollTop });
  openFile(prev.path, { push: false, scroll: prev.scroll });
}

export function goForward() {
  const next = state.fwd.pop();
  if (!next) return;
  state.back.push({ path: state.path, scroll: scroller.scrollTop });
  openFile(next.path, { push: false, scroll: next.scroll });
}

export function scrollToId(id, smooth = true) {
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 20;
  scroller.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

export async function handleLink(href) {
  if (!href) return;
  if (href.startsWith('#')) return scrollToId(decodeURIComponent(href.slice(1)));
  if (/^(https?:|mailto:)/i.test(href)) return invoke('open_external', { target: href });
  if (!state.path || /^[a-z][a-z0-9+.-]*:/i.test(href)) return;
  const [p, hash] = href.split('#');
  if (!p) return;
  const target = await invoke('resolve_link', { from: state.path, href: p });
  if (!target) return toast(t('link.notFound', { link: p }));
  if (MD_RE.test(target)) openFile(target, { hash: hash && decodeURIComponent(hash) });
  else invoke('open_external', { target }).catch((e) => toast(String(e)));
}
