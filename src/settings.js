// The settings panel.

import { $, app, borrowFocus, toast } from './dom.js';
import { icon } from './icons.js';
import { widthLabel, setWidth, setPref } from './layout.js';
import { DEFAULTS, prefs } from './prefs.js';
import { t, LANGS } from './strings.js';
import { LIGHT, DARK, ACCENTS, FONTS, WIDTHS, WIDTH_MIN, WIDTH_MAX } from './theme.js';
import { checkForUpdate } from './updates.js';

function resetPrefs() {
  // These stay: resetting the look should not change them.
  const { zoom, lang, updates, theme, ...rest } = DEFAULTS;
  setPref('theme', theme, rest);
  toast(t('settings.resetDone'));
}

const seg = (key, options, label) =>
  `<div class="seg" role="group" aria-label="${label}">${options.map(([v, label]) => `<button data-set="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;

const themeCards = (key, list, label) =>
  `<div class="theme-grid" role="group" aria-label="${label}">${Object.entries(list)
    .map(
      ([id, p]) =>
        `<button class="theme-card" data-set="${key}" data-val="${id}" title="${p.name}">` +
        `<span class="tc-preview" style="background:${p.bg};color:${p.text}"><i style="background:${p.surface2}"></i><b style="background:${p.text}"></b><b style="background:${p.muted}"></b><em></em></span>` +
        `<span class="tc-name">${p.name}</span></button>`,
    )
    .join('')}</div>`;

const range = (key, label, min, max, step, unit = '') =>
  `<div class="range"><input type="range" aria-label="${label}" data-range="${key}" min="${min}" max="${max}" step="${step}"><output data-out="${key}" data-unit="${unit}"></output></div>`;

const toggle = (key, label) =>
  `<label class="toggle"><span>${label}</span><input type="checkbox" data-check="${key}"><i></i></label>`;

function buildSettings() {
  $('#settings .settings-card').innerHTML = `
    <header class="set-head"><span>${icon('settings', 16)}${t('settings.title')}</span><button class="icon-btn sm" data-close title="${t('settings.close')}">${icon('x', 15)}</button></header>
    <div class="set-body">
      <section>
        <h3>${t('settings.appearance')}</h3>
        ${seg('theme', [['system', t('settings.auto')], ['light', t('settings.light')], ['dark', t('settings.dark')]], t('settings.appearance'))}
        <h4>${t('settings.lightTheme')}</h4>
        ${themeCards('light', LIGHT, t('settings.lightTheme'))}
        <h4>${t('settings.darkTheme')}</h4>
        ${themeCards('dark', DARK, t('settings.darkTheme'))}
        <h4>${t('settings.accent')}</h4>
        <div class="accents" role="group" aria-label="${t('settings.accent')}">${Object.keys(ACCENTS)
          .map((a) => `<button class="accent" data-set="accent" data-val="${a}" title="${t(`accent.${a}`)}" style="--c:${ACCENTS[a][0]};--c2:${ACCENTS[a][1]}"></button>`)
          .join('')}<label class="accent custom" title="${t('accent.custom')}" data-accent-custom><input type="color" aria-label="${t('accent.custom')}" data-color="accentCustom"></label></div>
      </section>
      <section>
        <h3>${t('settings.reading')}</h3>
        <h4>${t('settings.font')}</h4>
        ${seg('font', FONTS.map((f) => [f, t(`font.${f}`)]), t('settings.font'))}
        <h4>${t('settings.textSize')}</h4>
        ${range('fontSize', t('settings.textSize'), 13, 22, 0.5, 'px')}
        <h4>${t('settings.lineHeight')}</h4>
        ${range('lineHeight', t('settings.lineHeight'), 1.4, 2.1, 0.05)}
        <h4>${t('settings.width')}</h4>
        ${seg('width', WIDTHS.map(([id, w]) => [w, t(`width.${id}`)]), t('settings.width'))}
        ${range('width', t('settings.width'), WIDTH_MIN, WIDTH_MAX + 40, 20)}
        ${toggle('wideBlocks', t('settings.wideBlocks').replace('&', '&amp;'))}
      </section>
      <section>
        <h3>${t('settings.layout')}</h3>
        ${toggle('sidebar', t('settings.sidebar'))}
        ${toggle('outline', t('settings.outline'))}
        <p class="set-hint">${t('settings.resizeHint')}</p>
      </section>
      <section>
        <h3>${t('settings.language')}</h3>
        ${seg('lang', Object.entries(LANGS), t('settings.language'))}
      </section>
      <section>
        <h3>${t('settings.updates')}</h3>
        ${toggle('updates', t('settings.updatesCheck'))}
        <p class="set-hint">${t('settings.updatesHint')}</p>
      </section>
    </div>
    <footer class="set-foot"><button class="btn sm" data-reset>${icon('reload', 14)}${t('settings.reset')}</button></footer>`;
}

/** Builds the panel again, in the current language, if it was ever opened. */
export function rebuildSettings() {
  const card = $('#settings .settings-card');
  if (!card.firstChild) return;
  const { set, val } = document.activeElement?.dataset ?? {};
  buildSettings();
  if (set) card.querySelector(`[data-set="${set}"][data-val="${val}"]`)?.focus();
}

/** Reflects the current preferences in the settings panel controls. */
export function syncSettings() {
  const card = $('#settings .settings-card');
  if (!card.firstChild) return;
  for (const b of card.querySelectorAll('[data-set]')) {
    const on = String(prefs[b.dataset.set]) === b.dataset.val;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  }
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

let leave;
export function openSettings() {
  if (!$('#settings').hidden) return;
  if (!$('#settings .settings-card').firstChild) buildSettings();
  $('#settings').hidden = false;
  leave = borrowFocus($('#settings [data-close]'));
  app.classList.add('settings-open');
  syncSettings();
}
export function closeSettings() {
  $('#settings').hidden = true;
  app.classList.remove('settings-open');
  leave();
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
  const { check } = e.target.dataset;
  if (!check) return;
  setPref(check, e.target.checked);
  if (check === 'updates') checkForUpdate({ now: true });
});
