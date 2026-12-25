// Keeps unsaved text safe: a draft is written a moment after each change and
// removed once the text is in its file or the user discards it.

import { merge3 } from '../lines.js';

export const newDraftId = (now = Date.now(), random = Math.random()) =>
  `${now.toString(36)}-${Math.floor(random * 36 ** 6).toString(36).padStart(6, '0')}`;

/**
 * @param {object} o
 * @param {(draft: object) => Promise} o.save
 * @param {(id: string) => Promise} o.discard
 * @param {(error: unknown) => void} [o.onError]
 * @param {number} [o.idle]  ms without changes before a draft is written
 * @param {number} [o.max]   ms after which it is written while typing goes on
 */
export function createDraftKeeper({ save, discard, onError = () => {}, idle = 700, max = 3000 }) {
  const waiting = new Map(); // id -> { draft, since, timer }
  const queues = new Map(); // id -> promise of the last operation

  // Operations on one draft run in order, so a late write can never bring back
  // a draft that was just discarded.
  function enqueue(id, work) {
    const next = (queues.get(id) ?? Promise.resolve()).then(work).catch(onError);
    queues.set(id, next);
    next.then(() => queues.get(id) === next && queues.delete(id));
    return next;
  }

  function write(id) {
    const w = waiting.get(id);
    if (!w) return queues.get(id) ?? Promise.resolve();
    clearTimeout(w.timer);
    waiting.delete(id);
    return enqueue(id, () => save({ ...w.draft, savedAt: Date.now() }));
  }

  return {
    /** draft: { id, title, path, base, content }; base is the file's text it started from */
    update(draft) {
      const old = waiting.get(draft.id);
      if (old) clearTimeout(old.timer);
      const since = old?.since ?? Date.now();
      const delay = Math.max(0, Math.min(idle, since + max - Date.now()));
      waiting.set(draft.id, { draft, since, timer: setTimeout(() => write(draft.id), delay) });
    },
    /** Writes everything that is waiting. Call before closing the window. */
    flush: () => Promise.all([...new Set([...waiting.keys(), ...queues.keys()])].map(write)),
    /** The text is safe in its file, or the user does not want it. */
    drop(id) {
      const w = waiting.get(id);
      if (w) clearTimeout(w.timer);
      waiting.delete(id);
      return enqueue(id, () => discard(id));
    },
    get pending() {
      return waiting.size > 0;
    },
  };
}

/** Drafts to offer after a start: those no open document already uses. */
export const recoverable = (list, docs) => {
  const used = new Set(docs.map((d) => d.draft));
  return list.filter((d) => !used.has(d.id));
};

/**
 * The text to go on with after a crash, given what the file holds now. Null
 * means both changed the same lines and the user has to choose.
 */
export function restoreDraft({ content, base }, onDisk = null) {
  if (onDisk === null || base == null || onDisk === base) return content;
  return merge3(base, content, onDisk);
}
