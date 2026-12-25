// The start screen.

import { app, docEl, escapeHtml } from './dom.js';
import { icon } from './icons.js';
import { basename, dirname } from './paths.js';
import { store } from './prefs.js';

export function showWelcome() {
  app.classList.add('welcome');
  const recent = store.get('recent', []);
  const shortcuts = [
    ['Ctrl K', 'Command palette'],
    ['Ctrl E', 'Edit source'],
    ['Select text', 'Format in place'],
    ['Ctrl F', 'Find'],
    ['Ctrl .', 'Focus mode'],
    ['Ctrl ,', 'Themes & layout'],
  ];
  docEl.innerHTML = `
    <section class="hero">
      <div class="hero-mark"></div>
      <h1 class="wordmark"><span>nou</span>mark</h1>
      <p class="tagline">Markdown, beautifully. Instantly.</p>
      <div class="hero-actions">
        <button class="btn primary" data-act="open">${icon('open', 16)}Open file<kbd>Ctrl O</kbd></button>
        <button class="btn" data-act="default">${icon('star', 16)}Set as default for .md</button>
      </div>
      ${recent.length ? `<h2 class="hero-sub">Recent</h2><div class="recent">${recent
        .map((p) => `<button class="recent-item" data-path="${escapeHtml(p)}">${icon('file', 16)}<span>${escapeHtml(basename(p))}</span><em>${escapeHtml(dirname(p))}</em></button>`)
        .join('')}</div>` : ''}
      <div class="shortcuts">${shortcuts.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>
      <p class="drop-hint">or drop a .md file anywhere</p>
    </section>`;
}
