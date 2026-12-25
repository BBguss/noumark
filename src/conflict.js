// Asks which version to keep when another program changed the same lines.

import './conflict.css';
import './diff.css';
import { collapse, diffRows } from './core/diff.js';
import { inTurn } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { t } from './strings.js';

const MOST = 500; // rows of differences

function differences(disk, mine) {
  const row = ({ type, text }) => `<div class="diff-row ${type}"><b>${{ add: '+', del: '−' }[type] ?? ''}</b><code>${escapeHtml(text.slice(0, 2000)) || ' '}</code></div>`;
  const rows = collapse(diffRows(disk, mine), 1);
  const html = rows.slice(0, MOST).map((r) => (r.type === 'skip' ? `<div class="diff-gap">${t('history.unchanged', { n: r.count })}</div>` : row(r)));
  return (
    `<div class="diff" tabindex="0" role="region" aria-label="${t('conflict.differences')}"><div class="diff-key"><span class="del">${t('conflict.onlyDisk')}</span><span class="add">${t('conflict.onlyMine')}</span></div>` +
    `${html.join('')}${rows.length > MOST ? '<div class="diff-gap">…</div>' : ''}</div>`
  );
}

/**
 * @param {{name: string, copy: string, mine: string, disk: string, kept: {text: boolean, before: boolean}}} about
 *   the name of the file, the name a copy would get, both texts, and which of
 *   them (mine, the one on disk) are in the version history
 * @returns {Promise<'mine' | 'disk' | 'copy' | null>}  null: decide later
 */
export const askConflict = (about) => inTurn(() => show(about));

function show({ name, copy, mine, disk, kept }) {
  return new Promise((resolve) => {
    let choice = null;
    let open = false;
    const { card, close } = openModal('conflict', { label: t('conflict.title', { name }), onClose: () => resolve(choice) });
    const option = (id, symbol, text) =>
      `<button class="choice" data-choice="${id}">${icon(symbol, 17)}<span><b>${t(`conflict.${id}`)}</b><small>${escapeHtml(text)}</small></span></button>`;
    card.innerHTML = `
      <header class="set-head"><span>${icon('alert', 16)}${escapeHtml(t('conflict.title', { name }))}</span></header>
      <div class="conflict-body">
        <p>${t('conflict.text')}</p>
        <button class="link-btn" data-do="differences" aria-expanded="false">${t('conflict.show')}</button>
        <div class="conflict-diff"></div>
        <div class="choices">
          ${option('mine', 'edit', t(kept.before ? 'conflict.mineKept' : 'conflict.mineOnly'))}
          ${option('disk', 'reload', t(kept.text ? 'conflict.diskKept' : 'conflict.diskOnly'))}
          ${option('copy', 'copy', t('conflict.copyText', { name: copy }))}
        </div>
      </div>
      <footer class="set-foot"><button class="btn sm quiet" data-do="later">${t('ask.later')}</button></footer>`;
    card.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.choice) {
        choice = b.dataset.choice;
        close();
      } else if (b?.dataset.do === 'later') close();
      else if (b) {
        open = !open;
        b.setAttribute('aria-expanded', open);
        b.textContent = t(open ? 'conflict.hide' : 'conflict.show');
        card.querySelector('.conflict-diff').innerHTML = open ? differences(disk, mine) : '';
      }
    });
  });
}
