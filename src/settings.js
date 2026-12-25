// The settings panel.

import { $, app, toast } from './dom.js';
import { icon } from './icons.js';
import { widthLabel, applyLayout, setWidth, applyTheme, setPref } from './layout.js';
import { DEFAULTS, prefs, savePref } from './prefs.js';
import { LIGHT, DARK, ACCENTS, WIDTHS, WIDTH_MIN, WIDTH_MAX } from './theme.js';

function resetPrefs() {
  for (const [k, v] of Object.entries(DEFAULTS)) if (k !== 'zoom') savePref(k, v);
  applyTheme();
  applyLayout();
  syncSettings();
  toast('Settings reset to defaults');
}

const seg = (key, options) =>
  `<div class="seg">${options.map(([v, label]) => `<button data-set="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;

const themeCards = (key, list) =>
  `<div class="theme-grid">${Object.entries(list)
    .map(
      ([id, t]) =>
        `<button class="theme-card" data-set="${key}" data-val="${id}" title="${t.name}">` +
        `<span class="tc-preview" style="background:${t.bg};color:${t.text}"><i style="background:${t.surface2}"></i><b style="background:${t.text}"></b><b style="background:${t.muted}"></b><em></em></span>` +
        `<span class="tc-name">${t.name}</span></button>`,
    )
    .join('')}</div>`;

const range = (key, min, max, step, unit = '') =>
  `<div class="range"><input type="range" data-range="${key}" min="${min}" max="${max}" step="${step}"><output data-out="${key}" data-unit="${unit}"></output></div>`;

const toggle = (key, label) =>
  `<label class="toggle"><span>${label}</span><input type="checkbox" data-check="${key}"><i></i></label>`;

function buildSettings() {
  $('.settings-card').innerHTML = `
    <header class="set-head"><span>${icon('settings', 16)}Settings</span><button class="icon-btn sm" data-close title="Close (Esc)">${icon('x', 15)}</button></header>
    <div class="set-body">
      <section>
        <h3>Appearance</h3>
        ${seg('theme', [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])}
        <h4>Light theme</h4>
        ${themeCards('light', LIGHT)}
        <h4>Dark theme</h4>
        ${themeCards('dark', DARK)}
        <h4>Accent</h4>
        <div class="accents">${Object.keys(ACCENTS)
          .map((a) => `<button class="accent" data-set="accent" data-val="${a}" title="${a}" style="--c:${ACCENTS[a][0]};--c2:${ACCENTS[a][1]}"></button>`)
          .join('')}<label class="accent custom" title="Custom colour" data-accent-custom><input type="color" data-color="accentCustom"></label></div>
      </section>
      <section>
        <h3>Reading</h3>
        <h4>Font</h4>
        ${seg('font', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']])}
        <h4>Text size</h4>
        ${range('fontSize', 13, 22, 0.5, 'px')}
        <h4>Line height</h4>
        ${range('lineHeight', 1.4, 2.1, 0.05)}
        <h4>Content width</h4>
        ${seg('width', WIDTHS.map(([, name, w]) => [w, name]))}
        ${range('width', WIDTH_MIN, WIDTH_MAX + 40, 20)}
        ${toggle('wideBlocks', 'Let wide tables, code &amp; diagrams use the free space')}
      </section>
      <section>
        <h3>Layout</h3>
        ${toggle('sidebar', 'Files sidebar')}
        ${toggle('outline', 'Outline')}
        <p class="set-hint">Drag the edge of the sidebar or the outline to resize it; double-click the edge to reset.</p>
      </section>
    </div>
    <footer class="set-foot"><button class="btn sm" data-reset>${icon('reload', 14)}Reset to defaults</button></footer>`;
}

/** Reflects the current preferences in the settings panel controls. */
export function syncSettings() {
  const card = $('.settings-card');
  if (!card.firstChild) return;
  for (const b of card.querySelectorAll('[data-set]')) b.classList.toggle('on', String(prefs[b.dataset.set]) === b.dataset.val);
  card.querySelector('[data-accent-custom]').classList.toggle('on', prefs.accent === 'custom');
  card.querySelector('[data-accent-custom]').style.setProperty('--c', prefs.accentCustom);
  card.querySelector('[data-color]').value = prefs.accentCustom;
  for (const c of card.querySelectorAll('[data-check]')) c.checked = !!prefs[c.dataset.check];
  for (const r of card.querySelectorAll('[data-range]')) {
    const k = r.dataset.range;
    const v = k === 'width' && !prefs.width ? WIDTH_MAX + 40 : prefs[k];
    if (document.activeElement !== r) r.value = v;
  }
  for (const o of card.querySelectorAll('[data-out]')) {
    const k = o.dataset.out;
    o.textContent = k === 'width' ? widthLabel() : k === 'lineHeight' ? Number(prefs[k]).toFixed(2) : `${prefs[k]}${o.dataset.unit}`;
  }
}

export function openSettings() {
  if (!$('.settings-card').firstChild) buildSettings();
  $('#settings').hidden = false;
  app.classList.add('settings-open');
  syncSettings();
}
export function closeSettings() {
  $('#settings').hidden = true;
  app.classList.remove('settings-open');
}
export function toggleSettings() {
  $('#settings').hidden ? openSettings() : closeSettings();
}

$('#settings').addEventListener('mousedown', (e) => {
  if (e.target.id === 'settings') closeSettings();
});
$('#settings').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) return closeSettings();
  if (e.target.closest('[data-reset]')) return resetPrefs();
  const b = e.target.closest('[data-set]');
  if (!b) return;
  const key = b.dataset.set;
  const val = typeof DEFAULTS[key] === 'number' ? Number(b.dataset.val) : b.dataset.val;
  if (key === 'light' || key === 'dark') setPref(key, val, prefs.theme === 'system' ? {} : { theme: key });
  else setPref(key, val);
});
$('#settings').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.range) {
    const k = t.dataset.range;
    const v = Number(t.value);
    if (k === 'width') setWidth(v > WIDTH_MAX ? 0 : v);
    else setPref(k, v);
  } else if (t.dataset.color) {
    setPref('accentCustom', t.value, { accent: 'custom' });
  }
});
$('#settings').addEventListener('change', (e) => {
  if (e.target.dataset.check) setPref(e.target.dataset.check, e.target.checked);
});
