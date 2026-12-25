// The "On this page" outline, reading progress and focus-mode highlighting.

import { $, app, docEl, docTarget, scroller, escapeHtml } from './dom.js';
import { state } from './state.js';
import { t } from './strings.js';

export function buildToc() {
  const toc = $('#toc');
  if (!state.toc.length) {
    toc.innerHTML = `<div class="toc-empty">${t('outline.empty')}</div>`;
    return;
  }
  const min = Math.min(...state.toc.map((h) => h.level));
  toc.innerHTML = state.toc
    .map((h) => `<a href="#${h.id}" data-id="${h.id}" style="--depth:${h.level - min}">${escapeHtml(h.text)}</a>`)
    .join('');
}

let scrollRaf = 0;
export function onScroll() {
  cancelAnimationFrame(scrollRaf);
  scrollRaf = requestAnimationFrame(() => {
    const max = scroller.scrollHeight - scroller.clientHeight;
    $('#progress-bar').style.transform = `scaleX(${max > 0 ? scroller.scrollTop / max : 0})`;

    const top = scroller.getBoundingClientRect().top;
    let active = state.toc[0]?.id;
    for (const h of state.toc) {
      const el = docTarget(h.id);
      if (el && el.getBoundingClientRect().top - top < 120) active = h.id;
      else break;
    }
    for (const a of $('#toc').children) {
      const on = a.dataset.id === active;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    }

    if (app.classList.contains('focus')) {
      const mid = top + scroller.clientHeight * 0.42;
      for (const el of docEl.children) {
        const r = el.getBoundingClientRect();
        el.classList.toggle('lit', r.top <= mid + 40 && r.bottom >= mid - 40);
      }
    }
  });
}
