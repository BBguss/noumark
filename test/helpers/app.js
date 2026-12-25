// Boots the real frontend in jsdom against an in-memory stand-in for the Rust
// core: files live in a Map, and every IPC call is recorded.

import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

const html = fs.readFileSync(path.join(import.meta.dirname, '../../index.html'), 'utf8');

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Waits until `check` returns something truthy. */
export async function until(check, what = String(check)) {
  for (let i = 0; i < 200; i++) {
    const v = await check();
    if (v) return v;
    await tick(10);
  }
  throw new Error(`timed out waiting for: ${what}`);
}

function stubBrowser() {
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  globalThis.ResizeObserver ??= class {
    observe() {}
  };
  globalThis.CSS ??= {};
  CSS.escape ??= (s) => String(s).replace(/[^\w-]/g, '\\$&');
  Element.prototype.scrollTo ??= function (o) {
    this.scrollTop = o.top;
  };
  Element.prototype.scrollIntoView ??= () => {};
  Range.prototype.getBoundingClientRect ??= () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
}

/**
 * @param {object} o
 * @param {Record<string, string>} [o.files]  path -> content on "disk"
 * @param {string} [o.open]   file passed on the command line
 * @param {object} [o.prefs]  stored preferences
 * @param {Record<string, Function>} [o.commands]  overrides for IPC commands
 */
export async function bootApp({ files = {}, open, prefs = {}, commands = {} } = {}) {
  stubBrowser();
  vi.resetModules();
  localStorage.clear();
  for (const [k, v] of Object.entries(prefs)) localStorage.setItem(`noumark.${k}`, JSON.stringify(v));
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>|<\/html>[\s\S]*$/g, '').replace(/<script[^>]*><\/script>/, '');

  const disk = new Map(Object.entries(files));
  const calls = [];
  const callbacks = new Map();
  const listeners = [];
  let nextId = 1;

  const core = {
    take_pending: () => (open ? [open] : []),
    set_background: () => null,
    read_file: ({ path: p }) => {
      if (!disk.has(p)) throw 'file not found';
      return disk.get(p);
    },
    write_file: ({ path: p, content }) => {
      disk.set(p, content);
    },
    watch_file: () => null,
    workspace_root: ({ path: p }) => p.replace(/[\\/][^\\/]*$/, ''),
    list_markdown: ({ root }) => ({ truncated: false, files: [...disk.keys()].filter((p) => p.startsWith(root)).map((p) => ({ path: p, rel: p.slice(root.length + 1).replaceAll('\\', '/') })) }),
    resolve_link: ({ href }) => ({ kind: 'missing', path: href }),
    open_external: () => null,
    open_path: () => null,
    reveal: () => null,
    'plugin:event|listen': ({ event, handler }) => {
      listeners.push({ event, handler });
      return handler;
    },
    ...commands,
  };

  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback(cb) {
      callbacks.set(nextId, cb);
      return nextId++;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (p, protocol) => `http://${protocol}.localhost/${encodeURIComponent(p)}`,
    async invoke(cmd, args = {}) {
      calls.push([cmd, args]);
      return (await core[cmd]?.(args, disk)) ?? null;
    },
  };

  await import('../../src/main.js');
  const { state } = await import('../../src/state.js');
  const $ = (s) => document.querySelector(s);
  await until(() => (open && files[open] !== undefined ? state.path && $('#doc').childElementCount : $('#app').classList.contains('welcome')), 'the app to start');

  return {
    $,
    state,
    disk,
    calls,
    called: (cmd) => calls.filter(([c]) => c === cmd).map(([, a]) => a),
    /** Sends an event from the "core" to the page and waits for its handlers. */
    async emit(event, payload) {
      for (const l of listeners.filter((x) => x.event === event)) await callbacks.get(l.handler)?.({ event, payload, id: 1 });
    },
    key(k, o = {}, target = document.body) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
    },
    type(el, value) {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
  };
}
