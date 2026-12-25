// Theme presets. Each preset only defines base colours; borders, hover states,
// panels and accent tints are derived from them in style.css with color-mix().

export const LIGHT = {
  paper: { name: 'Paper', bg: '#f7f7f5', surface: '#ffffff', surface2: '#f1f1ee', text: '#1b1c1f', text2: '#3d4047', muted: '#60646b', faint: '#6b6e73', code: '#f4f3f0' },
  snow: { name: 'Snow', bg: '#ffffff', surface: '#ffffff', surface2: '#f3f4f6', text: '#15171c', text2: '#383d47', muted: '#616671', faint: '#6d7179', code: '#f6f7f9' },
  sepia: { name: 'Sepia', bg: '#f5eedf', surface: '#fbf6ea', surface2: '#ede2cd', text: '#2d2418', text2: '#4a3f30', muted: '#675a47', faint: '#706452', code: '#eee4d2' },
  mist: { name: 'Mist', bg: '#edf1f6', surface: '#f8fafc', surface2: '#e2e8f0', text: '#162031', text2: '#35425a', muted: '#536076', faint: '#5e6a7b', code: '#e6ecf3' },
};

export const DARK = {
  graphite: { name: 'Graphite', bg: '#121215', surface: '#1b1b20', surface2: '#232329', text: '#ececef', text2: '#c9cad0', muted: '#8d909a', faint: '#82848c', code: '#18181d' },
  midnight: { name: 'Midnight', bg: '#0d1117', surface: '#151b24', surface2: '#1c2430', text: '#e6edf3', text2: '#c2cbd6', muted: '#8591a1', faint: '#7a8493', code: '#111821' },
  nord: { name: 'Nord', bg: '#2b303b', surface: '#323845', surface2: '#3b4252', text: '#eceff4', text2: '#d8dee9', muted: '#a6b0c1', faint: '#9ba2b0', code: '#2f3541' },
  ember: { name: 'Ember', bg: '#1a1614', surface: '#231e1b', surface2: '#2d2622', text: '#f1e9e1', text2: '#d6cbbf', muted: '#9e9184', faint: '#90867c', code: '#1f1a17' },
  black: { name: 'Black', bg: '#000000', surface: '#0e0e10', surface2: '#18181b', text: '#f2f2f3', text2: '#cfcfd4', muted: '#8b8b94', faint: '#7b7b80', code: '#0b0b0d' },
};

// [light-mode shade, dark-mode shade]
export const ACCENTS = {
  blue: ['#3978f6', '#6ea2ff'],
  violet: ['#6750f2', '#9b85ff'],
  teal: ['#0f8f84', '#4fd1c5'],
  green: ['#16a34a', '#5bd68a'],
  amber: ['#c76a00', '#f5b94a'],
  rose: ['#e11d48', '#ff7a9a'],
  slate: ['#4b5568', '#a3b1c6'],
};

export const FONTS = ['sans', 'serif', 'mono'];

// Content width presets in CSS pixels (0 = use all available space).
export const WIDTHS = [
  ['narrow', 680],
  ['comfort', 880],
  ['wide', 1120],
  ['full', 0],
];
export const WIDTH_MIN = 560;
export const WIDTH_MAX = 1600;

const VARS = { bg: '--bg', surface: '--surface', surface2: '--surface-2', text: '--text', text2: '--text-2', muted: '--muted', faint: '--faint', code: '--code-bg' };

// ───────── contrast ─────────

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const toHex = (c) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, part) => toHex(rgb(a).map((v, i) => v * (1 - part) + rgb(b)[i] * part));

/** The contrast ratio of WCAG: 1 is none, 21 is black on white. */
export function contrast(a, b) {
  const [x, y] = [a, b]
    .map((hex) => rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)))
    .map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Mixes in more of `other`, from `part` on, until the colour can be read on all backgrounds. */
function readable(color, other, backgrounds, part = 0) {
  const c = mix(color, other, part);
  if (part >= 1 || backgrounds.every((bg) => contrast(c, bg) >= 4.5)) return c;
  return readable(color, other, backgrounds, Math.min(1, part + 0.03));
}

/** Writes a preset and accent onto :root and returns the window background colour. */
export function applyPalette(root, dark, preset, accent) {
  const p = (dark ? DARK : LIGHT)[preset] ?? (dark ? DARK.graphite : LIGHT.paper);
  for (const [k, v] of Object.entries(VARS)) root.style.setProperty(v, p[k]);
  root.style.setProperty('--accent', accent);
  const selected = mix(p.surface, accent, dark ? 0.15 : 0.11);
  root.style.setProperty('--accent-text', readable(accent, dark ? '#ffffff' : p.text, [p.bg, p.surface, selected], dark ? 0.2 : 0.12));
  root.style.setProperty('--accent-fill', readable(accent, '#000000', ['#ffffff'])); // for white text
  root.dataset.theme = dark ? 'dark' : 'light';
  return p.bg;
}

export function accentColor(name, custom, dark) {
  if (name === 'custom' && /^#[0-9a-f]{6}$/i.test(custom)) return custom;
  return (ACCENTS[name] ?? ACCENTS.blue)[dark ? 1 : 0];
}
