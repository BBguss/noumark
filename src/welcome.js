// The start screen.

import { app, docEl, escapeHtml } from './dom.js';
import { icon } from './icons.js';
import { paintRecent } from './recent.js';
import { t } from './strings.js';

export function showWelcome() {
  app.classList.add('welcome');
  const shortcuts = [
    ['Ctrl K', t('welcome.palette')],
    ['Ctrl E', t('welcome.edit')],
    [t('welcome.selectText'), t('welcome.format')],
    ['Ctrl F', t('welcome.find')],
    ['Ctrl .', t('welcome.focus')],
    ['Ctrl ,', t('welcome.settings')],
  ];
  docEl.innerHTML = `
    <section class="hero">
      <div class="hero-mark"></div>
      <h1 class="wordmark"><span>nou</span>mark</h1>
      <p class="tagline">${t('welcome.tagline')}</p>
      <div class="hero-actions">
        <button class="btn primary" data-act="open">${icon('open', 16)}${t('welcome.open')}<kbd>Ctrl O</kbd></button>
        <button class="btn" data-act="new">${icon('fileNew', 16)}${t('file.new')}<kbd>Ctrl N</kbd></button>
        <button class="btn" data-act="default">${icon('star', 16)}${t('welcome.default')}</button>
      </div>
      <div class="hero-recent">
        <div class="hero-row"><h2 class="hero-sub">${t('recent.title')}</h2><span class="hero-clear"></span></div>
        <div class="recent"></div>
      </div>
      <div class="shortcuts">${shortcuts.map(([k, v]) => `<div><kbd>${k}</kbd><span>${escapeHtml(v)}</span></div>`).join('')}</div>
      <p class="drop-hint">${t('welcome.drop')}</p>
    </section>`;
  paintRecent();
}
