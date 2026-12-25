import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { STRINGS, t } from '../src/strings.js';
import { prefs } from '../src/prefs.js';

const root = path.join(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort();
const { en, id } = STRINGS;

test('English and Indonesian have the same keys and placeholders', () => {
  expect(Object.keys(id)).toEqual(Object.keys(en));
  for (const key of Object.keys(en)) {
    expect(id[key], key).toBeTruthy();
    expect(placeholders(id[key]), key).toEqual(placeholders(en[key]));
  }
});

test('every key used in the code exists, and every key is used', () => {
  const html = read('index.html');
  const code = fs
    .readdirSync(path.join(root, 'src'), { recursive: true })
    .filter((f) => f.endsWith('.js') && f !== 'strings.js')
    .map((f) => read(`src/${f}`))
    .join('\n');
  const used = new Set();
  for (const [, key] of html.matchAll(/data-i18n[\w-]*="([\w.]+)"/g)) used.add(key);
  for (const [, key] of code.matchAll(/data-i18n[\w-]*="([\w.]+)"/g)) used.add(key);
  for (const [, key] of code.matchAll(/'([a-z]+\.[a-zA-Z]+)'/g)) if (key in en) used.add(key);
  for (const [, key] of code.matchAll(/\bt\('([^']+)'/g)) expect(en, key).toHaveProperty([key]);
  for (const key of used) expect(en, key).toHaveProperty([key]);
  const families = [...code.matchAll(/(?:t\(`|data-i18n-title=")([a-z]+\.)\$\{/g)].map((m) => m[1]);
  const unused = Object.keys(en).filter((k) => !used.has(k) && !families.some((f) => k.startsWith(f)));
  expect(unused).toEqual([]);
});

test('the English text in index.html is the same as in the strings', () => {
  const doc = new DOMParser().parseFromString(read('index.html'), 'text/html');
  for (const el of doc.querySelectorAll('[data-i18n]')) expect(el.textContent).toBe(en[el.dataset.i18n]);
  for (const el of doc.querySelectorAll('[data-i18n-title]')) expect(el.title).toBe(en[el.dataset.i18nTitle]);
  for (const el of doc.querySelectorAll('[data-i18n-placeholder]')) expect(el.placeholder).toBe(en[el.dataset.i18nPlaceholder]);
});

test('t() fills placeholders, follows the language and falls back to English', () => {
  expect(t('width.changed', { width: 'Wide' })).toBe('Content width: Wide');
  prefs.lang = 'id';
  expect(t('width.changed', { width: 'Lebar' })).toBe('Lebar isi: Lebar');
  prefs.lang = 'xx';
  expect(t('files.none')).toBe('No folder');
  prefs.lang = 'en';
});
