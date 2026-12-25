// Boots the real frontend in jsdom against an in-memory stand-in for the Rust
// core: files live in a Map, and every IPC call is recorded.

import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

const html = fs.readFileSync(path.join(import.meta.dirname, '../../index.html'), 'utf8');

const { setTimeout } = globalThis;
const now = performance.now.bind(performance); // the real time, also while a test simulates it
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Waits until `check` returns something truthy, at most 30 seconds. */
export async function until(check, what = String(check)) {
  const end = now() + 30_000;
  do {
    const v = await check();
    if (v) return v;
    await tick(10);
  } while (now() < end);
  throw new Error(`timed out waiting for: ${what}`);
}

// jsdom moves the selection into whatever gets the focus. Browsers do so only
// for text fields; with a button the text on the page stays selected.
const { focus } = HTMLElement.prototype;
HTMLElement.prototype.focus = function (...args) {
  const selection = document.getSelection();
  const range = selection.rangeCount ? selection.getRangeAt(0) : null;
  focus.apply(this, args);
  if (!range || this.matches('input, textarea')) return;
  selection.removeAllRanges();
  selection.addRange(range);
};

function stubBrowser() {
  globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  globalThis.CSS ??= {};
  CSS.escape ??= (s) => String(s).replace(/[^\w-]/g, '\\$&');
  Element.prototype.scrollTo ??= function (o) {
    this.scrollTop = o.top;
  };
  Element.prototype.scrollIntoView ??= () => {};
  Range.prototype.getBoundingClientRect ??= () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
}

// The app never removes its global listeners. Without this, the apps of earlier
// tests in the same file would react to keys meant for the current one, and
// their timers would change its page.
let registered = [];
let timers = [];
globalThis.setTimeout = (...args) => {
  const id = setTimeout(...args);
  timers.push(id);
  return id;
};
for (const target of [document, window]) {
  const add = target.addEventListener;
  target.addEventListener = (...args) => {
    registered.push([target, args]);
    add.apply(target, args);
  };
}
function forgetEarlierApps() {
  for (const [target, args] of registered) target.removeEventListener(...args);
  registered = [];
  timers.forEach(clearTimeout);
  timers = [];
}

/**
 * @param {object} o
 * @param {Record<string, string|object>} [o.files]  path -> content on "disk", or
 *   { text, encoding, readOnly }
 * @param {string} [o.open]   file passed on the command line
 * @param {object} [o.prefs]  stored preferences
 * @param {Record<string, Function>} [o.commands]  overrides for IPC commands,
 *   called with (args, disk, send)
 * @param {object[]} [o.drafts]  drafts from last time
 * @param {boolean} [o.keepStorage]  start again with what the last app stored
 */
export async function bootApp({ files = {}, open, prefs = {}, commands = {}, drafts: kept = [], keepStorage = false } = {}) {
  stubBrowser();
  forgetEarlierApps();
  // What the last app was still loading would get in the way of the next one.
  await vi.dynamicImportSettled();
  vi.resetModules();
  if (!keepStorage) localStorage.clear();
  for (const [k, v] of Object.entries(prefs)) localStorage.setItem(`noumark.${k}`, JSON.stringify(v));
  document.documentElement.innerHTML = html.replace(/^[\s\S]*?<html[^>]*>|<\/html>[\s\S]*$/g, '').replace(/<script[^>]*><\/script>/, '');

  const disk = new Map(Object.entries(files));
  const folders = new Set();
  const renamed = (p, name) => p.replace(/[^\\]*$/, name);
  const drafts = new Map(kept.map((d) => [d.id, d]));
  const calls = [];
  const callbacks = new Map();
  const listeners = [];
  let nextId = 1;

  const read = (p) => {
    const f = disk.get(p);
    const doc = { encoding: 'utf-8', readOnly: null, root: 'C:\\notes', ...(typeof f === 'string' ? { text: f } : f) };
    return { ...doc, stamp: `stamp of ${JSON.stringify(doc.text)}` };
  };

  /** A message on a channel, as the core sends them while a command runs. */
  const send = (channel, index, message) => callbacks.get(channel.id)?.({ index, message });

  const core = {
    take_pending: () => (open ? [open] : []),
    set_background: () => null,
    'plugin:app|version': () => '0.2.0',
    read_document: ({ path: p }) => {
      if (!disk.has(p)) throw 'file not found';
      return read(p);
    },
    // The rules of noumark_core::document::save.
    save_document({ path: p, text, encoding, base }) {
      if (encoding === 'windows-1252' && text.includes('→')) return { status: 'unencodable', character: '→' };
      if (disk.has(p) && read(p).text !== text && read(p).stamp !== base) return { status: 'conflict', disk: read(p) };
      if (!disk.has(p) && base !== null) return { status: 'missing' };
      disk.set(p, { text, encoding });
      return { status: 'saved', stamp: read(p).stamp };
    },
    save_copy({ path: p, text, encoding, label }) {
      const copy = p.replace(/(\.\w+)$/, ` (${label})$1`);
      disk.set(copy, { text, encoding });
      return copy;
    },
    watch_file: () => null,
    workspace_root: ({ path: p }) => p.replace(/[\\/][^\\/]*$/, ''),
    list_markdown: ({ root }) => ({ truncated: false, files: [...disk.keys()].filter((p) => p.startsWith(root)).map((p) => ({ path: p, rel: p.slice(root.length + 1).replaceAll('\\', '/') })) }),
    resolve_link: ({ href }) => ({ kind: 'missing', path: href }),
    open_external: () => null,
    open_path: () => null,
    reveal: () => null,
    rebase_links: ({ source }) => ({ source, links: 0 }),
    paths_exist: ({ paths }) => paths.map((p) => disk.has(p) || folders.has(p)),
    create_file({ dir, name, content }) {
      const p = `${dir}\\${/\.\w+$/.test(name) ? name : `${name}.md`}`;
      if (disk.has(p)) throw 'exists';
      disk.set(p, content);
      return p;
    },
    create_folder({ dir, name }) {
      folders.add(`${dir}\\${name}`);
      return `${dir}\\${name}`;
    },
    rename_preview: ({ path: p, name }) => {
      if (disk.has(renamed(p, name))) throw 'exists';
      return { path: renamed(p, name), links: [], complete: true, unchecked: [] };
    },
    rename_file({ path: p, name }) {
      const to = renamed(p, name);
      for (const old of [...disk.keys()].filter((x) => x === p || x.startsWith(`${p}\\`))) {
        disk.set(to + old.slice(p.length), disk.get(old));
        disk.delete(old);
      }
      return { path: to, updated: [], failed: [] };
    },
    trash_file: ({ path: p }) => disk.delete(p),
    // Plain text only, as the page never asks for more.
    async search_folder({ root, query, onFile }) {
      const same = (s) => (query.caseSensitive ? s : s.toLowerCase());
      let sent = 0;
      let matches = 0;
      for (const p of [...disk.keys()].filter((x) => x.startsWith(`${root}\\`)).sort()) {
        const hits = read(p).text.split('\n').flatMap((line, n) => {
          const at = same(line).indexOf(same(query.text));
          return at < 0 ? [] : [{ line: n, column: at, length: query.text.length, preview: line, previewStart: at, previewLength: query.text.length }];
        });
        if (hits.length) send(onFile, sent++, { path: p, rel: p.slice(root.length + 1).replaceAll('\\', '/'), matches: hits, more: false });
        matches += hits.length;
      }
      return { files: disk.size, filesWithMatches: sent, matches, skippedBinary: 0, skippedLarge: 0, stopped: null };
    },
    backlinks: () => ({ links: [], complete: true }),
    check_folder: () => ({ files: 0, checked: 0, external: 0, problems: 0, stopped: null }),
    cancel_job: () => true,
    history_save: ({ before }) => ({ text: 'kept', before: before ? 'kept' : null }),
    draft_save: ({ draft }) => void drafts.set(draft.id, { ...draft, savedAt: 1 }),
    draft_list: () => [...drafts.values()].map(({ content, ...d }) => ({ ...d, size: content.length, preview: content.slice(0, 80) })),
    draft_load: ({ id }) => {
      if (!drafts.has(id)) throw { kind: 'missing', message: 'no such draft' };
      return drafts.get(id);
    },
    draft_discard: ({ id }) => void drafts.delete(id),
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
      return (await core[cmd]?.(args, disk, send)) ?? null;
    },
  };

  await import('../../src/main.js');
  const { state } = await import('../../src/state.js');
  const $ = (s) => document.querySelector(s);
  await until(() => (open && files[open] !== undefined ? state.path && ($('#doc').childElementCount || !files[open]) : state.path || state.untitled !== null || $('#app').classList.contains('welcome')), 'the app to start');

  return {
    $,
    state,
    disk,
    drafts,
    onDisk: (p) => read(p).text,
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
