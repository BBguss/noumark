// Preferences and other small values kept in localStorage under "noumark.".

export const THEMES = ['system', 'light', 'dark'];

export const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('noumark.' + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('noumark.' + k, JSON.stringify(v));
    } catch {}
  },
};

export const DEFAULTS = {
  lang: 'en',
  theme: 'system',
  light: 'paper',
  dark: 'graphite',
  accent: 'blue',
  accentCustom: '#3978f6',
  font: 'sans',
  fontSize: 16,
  lineHeight: 1.75,
  width: 880,
  wideBlocks: true,
  spellcheck: false,
  historyVersions: 50, // kept per document; 0 stores no new ones
  historyDays: 30,
  imageFolder: 'assets', // for pasted pictures, relative to the document; '' is its own folder
  sidebar: true,
  outline: true,
  sideW: 264,
  tocW: 232,
  zoom: 100,
  updates: false,
};
export const prefs = Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, store.get(k, d)]));
export const savePref = (k, v) => {
  prefs[k] = v;
  store.set(k, v);
};
