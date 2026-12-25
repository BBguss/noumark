// Looking for a new version: only when the user turned it on, and nothing is
// sent or installed.

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { bootApp, tick, until } from './helpers/app.js';

const ADDRESS = 'https://api.github.com/repos/BBguss/noumark/releases/latest';
const { fetch } = globalThis;
let answer;
beforeEach(() => {
  answer = async () => ({ ok: true, json: async () => ({ tag_name: 'v0.3.0', html_url: 'https://evil.example/' }) });
  globalThis.fetch = vi.fn((...args) => answer(...args));
});
afterEach(() => (globalThis.fetch = fetch));

const boot = (prefs, commands) => bootApp({ prefs, commands: { 'plugin:app|version': () => '0.2.0', ...commands } });
const notice = (app) => (app.$('#st-update').hidden ? null : app.$('#st-update').textContent);

const general = async (app) => {
  app.key(',', { ctrlKey: true });
  await until(() => app.$('[data-page="general"]'));
  app.$('[data-page="general"]').click();
};

test('nothing is requested unless the user turned it on', async () => {
  const app = await boot();
  await tick(20);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(notice(app)).toBeNull();
});

test('a newer release gives a notice that opens its page', async () => {
  const app = await boot({ updates: true });
  await until(() => notice(app));
  expect(notice(app)).toContain('0.3.0');
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  const [url, options] = globalThis.fetch.mock.calls[0];
  expect(url).toBe(ADDRESS);
  expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  expect(options.headers).toBeUndefined();
  app.$('#st-update').click();
  expect(app.called('open_external')).toEqual([{ target: 'https://github.com/BBguss/noumark/releases/latest' }]);
});

test('it asks once a day and remembers the answer', async () => {
  const hour = 3_600_000;
  let app = await boot({ updates: true, update: { at: Date.now() - 23 * hour, version: '0.3.0' } });
  await until(() => notice(app));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  app = await boot({ updates: true, update: { at: Date.now() - 25 * hour, version: '0.1.0' } });
  await until(() => notice(app));
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});

test('no notice for the same version, a strange answer or no connection', async () => {
  for (const reply of [
    async () => ({ ok: true, json: async () => ({ tag_name: 'v0.2.0' }) }),
    async () => ({ ok: true, json: async () => ({ tag_name: '<img src=x>' }) }),
    async () => ({ ok: false, status: 404 }),
    async () => Promise.reject(new TypeError('offline')),
  ]) {
    answer = reply;
    const app = await boot({ updates: true });
    await until(() => globalThis.fetch.mock.calls.length);
    await tick(10);
    expect(notice(app)).toBeNull();
    expect(app.$('#toast').textContent).toBe('');
    globalThis.fetch.mockClear();
  }
});

test('the switch in the settings asks at once, and says what came of it', async () => {
  const app = await boot();
  await general(app);
  const flip = () => app.$('[data-check="updates"]').click();
  flip();
  await until(() => notice(app));
  flip();
  await until(() => !notice(app));
  answer = async () => ({ ok: true, json: async () => ({ tag_name: 'v0.2.0' }) });
  flip();
  await until(() => app.$('#toast').textContent.includes('up to date'));
  flip();
  answer = async () => Promise.reject(new TypeError('offline'));
  flip();
  await until(() => app.$('#toast').textContent.includes('Could not'));
  expect(app.$('[data-check="updates"]').checked).toBe(true);
});

test('"Check now" asks once, and leaves the daily check off', async () => {
  const app = await boot();
  await general(app);
  expect(app.$('.about').textContent).toContain('0.2.0');
  app.$('[data-do="check"]').click();
  await until(() => notice(app));
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(app.$('[data-check="updates"]').checked).toBe(false);
  expect(JSON.parse(localStorage.getItem('noumark.updates'))).not.toBe(true);
});

test('versions are compared by number', async () => {
  await boot();
  const { isNewer } = await import('../src/updates.js');
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('1.0.0', '0.9.9')).toBe(true);
  expect(isNewer('0.2.0', '0.2.0')).toBe(false);
  expect(isNewer('0.1.9', '0.2.0')).toBe(false);
  expect(isNewer('', '0.2.0')).toBe(false);
});

test('the page may connect to this one address only', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../src-tauri/tauri.conf.json'), 'utf8'));
  expect(conf.app.security.csp).toContain(`connect-src 'self' ipc: http://ipc.localhost ${ADDRESS};`);
});
