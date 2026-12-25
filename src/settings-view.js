// The settings panel: how the app looks, how it edits, and the rest.

import './panel.css';
import './settings.css';
import { getVersion } from '@tauri-apps/api/app';
import { errorText, history } from './core/api.js';
import { ask } from './dialog.js';
import { $, app, borrowFocus, escapeHtml, toast } from './dom.js';
import { icon } from './icons.js';
import { widthLabel, setWidth, setPref } from './layout.js';
import { DEFAULTS, prefs } from './prefs.js';
import { t, LANGS } from './strings.js';
import { LIGHT, DARK, ACCENTS, FONTS, WIDTHS, WIDTH_MIN, WIDTH_MAX } from './theme.js';
import { checkForUpdate } from './updates.js';

const DAYS = [7, 30, 90, 365];

const box = $('#settings');
const card = box.querySelector('.settings-card');
let page = 'look';
let version = '';
let leave;

// ───────── building ─────────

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

const PAGES = {
  look: () => `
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
      </section>`,
  editing: () => `
      <section>
        <h3>${t('settings.writing')}</h3>
        ${toggle('spellcheck', t('settings.spellcheck'))}
        <p class="set-hint">${t('settings.spellcheckHint')}</p>
      </section>
      <section>
        <h3>${t('settings.images')}</h3>
        <h4 id="set-folder">${t('settings.imageFolder')}</h4>
        <div class="field">${icon('folder', 15)}<input data-text="imageFolder" aria-labelledby="set-folder" aria-describedby="set-folder-hint" spellcheck="false" maxlength="100"></div>
        <p class="set-hint" id="set-folder-hint" role="status"></p>
      </section>
      <section>
        <h3>${t('history.title')}</h3>
        <h4>${t('settings.versions')}</h4>
        ${range('historyVersions', t('settings.versions'), 0, 200, 10)}
        <h4>${t('settings.days')}</h4>
        ${seg('historyDays', DAYS.map((n) => [n, t('settings.daysCount', { n })]), t('settings.days'))}
        <p class="set-hint">${t('settings.versionsHint')}</p>
        <button class="btn sm" data-do="forget">${icon('trash', 14)}${t('settings.forget')}</button>
      </section>`,
  general: () => `
      <section>
        <h3>${t('settings.language')}</h3>
        ${seg('lang', Object.entries(LANGS), t('settings.language'))}
        <p class="set-hint">${t('settings.languageHint')}</p>
      </section>
      <section>
        <h3>${t('settings.updates')}</h3>
        ${toggle('updates', t('settings.updatesCheck'))}
        <p class="set-hint">${t('settings.updatesHint')}</p>
        <button class="btn sm" data-do="check">${icon('reload', 14)}${t('settings.checkNow')}</button>
      </section>
      <section>
        <h3>${t('settings.about')}</h3>
        <p class="about"><span class="brand-mark"></span><b>Noumark ${escapeHtml(version)}</b></p>
      </section>`,
};

// What "Reset" puts back, page by page. The language and the choice about
// updates are not a matter of taste, so they stay.
const RESET = {
  look: ['theme', 'light', 'dark', 'accent', 'accentCustom', 'font', 'fontSize', 'lineHeight', 'width', 'wideBlocks', 'sidebar', 'outline', 'sideW', 'tocW'],
  editing: ['spellcheck', 'imageFolder', 'historyVersions', 'historyDays'],
};

function build() {
  card.innerHTML = `
    <header class="set-head"><span>${icon('settings', 16)}${t('settings.title')}</span><button class="icon-btn sm" data-do="close" title="${t('find.close')}" aria-label="${t('find.close')}">${icon('x', 15)}</button></header>
    <div class="set-tabs"><div class="seg" role="group" aria-label="${t('settings.title')}">${Object.keys(PAGES)
      .map((id) => `<button data-page="${id}" class="${id === page ? 'on' : ''}" aria-pressed="${id === page}">${t(`settings.${id}`)}</button>`)
      .join('')}</div></div>
    <div class="set-body">${PAGES[page]()}
    </div>
    ${RESET[page] ? `<footer class="set-foot"><button class="btn sm" data-do="reset">${icon('reload', 14)}${t('settings.reset')}</button></footer>` : ''}`;
  sync();
}

/** Builds the panel again, for another language or page. The focus stays where it was. */
export function rebuild() {
  if (!card.firstChild) return;
  const { set, val, page: tab } = document.activeElement?.dataset ?? {};
  const inside = card.contains(document.activeElement);
  build();
  if (set) card.querySelector(`[data-set="${set}"][data-val="${val}"]`)?.focus();
  else if (tab && inside) card.querySelector(`[data-page="${tab}"]`).focus();
}

/** Shows the current preferences in the controls of the panel. */
export function sync() {
  if (!card.firstChild) return;
  for (const b of card.querySelectorAll('[data-set]')) {
    const on = String(prefs[b.dataset.set]) === b.dataset.val;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  }
  const custom = card.querySelector('[data-accent-custom]');
  if (custom) {
    custom.classList.toggle('on', prefs.accent === 'custom');
    custom.style.setProperty('--c', prefs.accentCustom);
    card.querySelector('[data-color]').value = prefs.accentCustom;
  }
  for (const c of card.querySelectorAll('[data-check]')) c.checked = !!prefs[c.dataset.check];
  for (const r of card.querySelectorAll('[data-range]')) {
    const k = r.dataset.range;
    const v = k === 'width' && !prefs.width ? WIDTH_MAX + 40 : prefs[k];
    if (document.activeElement !== r) r.value = v;
  }
  for (const o of card.querySelectorAll('[data-out]')) o.textContent = outputs[o.dataset.out]?.() ?? `${prefs[o.dataset.out]}${o.dataset.unit}`;
  const folder = card.querySelector('[data-text]');
  if (folder && document.activeElement !== folder) {
    folder.value = prefs.imageFolder;
    showFolder();
  }
}

const outputs = {
  width: widthLabel,
  lineHeight: () => Number(prefs.lineHeight).toFixed(2),
  historyVersions: () => prefs.historyVersions || t('settings.off'),
};

// ───────── opening ─────────

export function open(name) {
  if (name && name !== page) {
    page = name;
    card.replaceChildren();
  }
  if (!card.firstChild) build();
  if (box.hidden) {
    box.hidden = false;
    leave = borrowFocus(card.querySelector('[data-do="close"]'));
    app.classList.add('settings-open');
  }
  sync();
  if (!version) {
    getVersion().then((v) => {
      version = v;
      const about = card.querySelector('.about b');
      if (about) about.textContent = `Noumark ${v}`;
    }, console.error);
  }
}

export function close() {
  if (box.hidden) return;
  box.hidden = true;
  app.classList.remove('settings-open');
  leave();
}

// ───────── changing ─────────

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
/** The rules of the core for the name of a folder. */
function badName(name) {
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return 'error.nameChars';
  if (/^\s|[\s.]$/.test(name)) return 'error.nameEdges';
  return RESERVED.test(name) ? 'error.nameReserved' : null;
}

function showFolder(error = null) {
  const hint = card.querySelector('#set-folder-hint');
  const { imageFolder: folder } = prefs;
  hint.classList.toggle('bad', !!error);
  card.querySelector('[data-text]').setAttribute('aria-invalid', !!error);
  hint.textContent = error ? t(error) : folder ? t('settings.imageFolderHint', { folder }) : t('settings.imageFolderNone');
}

const actions = {
  close,
  reset() {
    const [key, ...more] = RESET[page];
    setPref(key, DEFAULTS[key], Object.fromEntries(more.map((k) => [k, DEFAULTS[k]])));
    toast(t('settings.resetDone'));
  },
  check: () => checkForUpdate({ now: true }),
  async forget() {
    const choice = await ask({ title: t('forget.title'), text: t('forget.text'), buttons: [['delete', t('forget.delete')]], later: t('ask.cancel') });
    if (choice !== 'delete') return;
    try {
      await history.clear();
      toast(t('forget.done'));
    } catch (e) {
      toast(t('forget.failed', { error: errorText(e) }));
    }
  },
};

box.addEventListener('mousedown', (e) => e.target === box && close());
box.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.do) return actions[b.dataset.do]();
  if (b.dataset.page) {
    page = b.dataset.page;
    rebuild();
    card.querySelector('.set-body').scrollTop = 0;
    return;
  }
  const { set: key } = b.dataset;
  const val = typeof DEFAULTS[key] === 'number' ? Number(b.dataset.val) : b.dataset.val;
  if (key === 'light' || key === 'dark') setPref(key, val, prefs.theme === 'system' ? {} : { theme: key });
  else setPref(key, val);
});
box.addEventListener('input', ({ target }) => {
  const { range: key, color, text } = target.dataset;
  if (key === 'width') setWidth(Number(target.value) > WIDTH_MAX ? 0 : Number(target.value));
  else if (key) setPref(key, Number(target.value));
  else if (color) setPref('accentCustom', target.value, { accent: 'custom' });
  else if (text) showFolder(badName(target.value.trim()));
});
box.addEventListener('change', ({ target }) => {
  const { check, text } = target.dataset;
  if (check) setPref(check, target.checked);
  if (check === 'updates') checkForUpdate({ now: target.checked });
  if (!text) return;
  // What can't be the name of a folder is not taken over.
  if (!badName(target.value.trim())) setPref(text, target.value.trim());
  target.value = prefs[text];
  showFolder();
});
