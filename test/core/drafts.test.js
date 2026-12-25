import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createDraftKeeper, newDraftId, recoverable, restoreDraft } from '../../src/core/drafts.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function keeper(o = {}) {
  const log = [];
  const k = createDraftKeeper({
    save: async (d) => void log.push(`save ${d.content}`),
    discard: async (id) => void log.push(`discard ${id}`),
    ...o,
  });
  return { k, log };
}

test('typing writes once after a pause, and in between when it goes on', async () => {
  const { k, log } = keeper();
  k.update({ id: 'a', content: '1' });
  await vi.advanceTimersByTimeAsync(500);
  k.update({ id: 'a', content: '2' });
  await vi.advanceTimersByTimeAsync(699);
  expect(log).toEqual([]);
  expect(k.pending).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(log).toEqual(['save 2']);
  for (let i = 0; i < 8; i++) {
    k.update({ id: 'a', content: `x${i}` });
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(log).toEqual(['save 2', 'save x5']);
});

test('flush writes at once and waits for the disk', async () => {
  let done = false;
  const { k } = keeper({
    save: async () => {
      await new Promise((r) => setTimeout(r, 50));
      done = true;
    },
  });
  k.update({ id: 'a', content: '1' });
  const flushed = k.flush().then(() => expect(done).toBe(true));
  await vi.advanceTimersByTimeAsync(50);
  await flushed;
  expect(done).toBe(true);
});

test('a dropped draft does not come back through a slow write', async () => {
  const disk = new Set();
  const { k } = keeper({
    save: async (d) => {
      await new Promise((r) => setTimeout(r, 50));
      disk.add(d.id);
    },
    discard: async (id) => void disk.delete(id),
  });
  k.update({ id: 'a', content: '1' });
  k.flush();
  k.update({ id: 'a', content: '2' });
  const dropped = k.drop('a');
  await vi.advanceTimersByTimeAsync(5000);
  await dropped;
  expect([...disk]).toEqual([]);
});

test('a failed write is reported and the next one still runs', async () => {
  const errors = [];
  let fail = true;
  const saved = [];
  const { k } = keeper({
    save: async (d) => {
      if (fail) throw new Error('disk full');
      saved.push(d.content);
    },
    onError: (e) => errors.push(e.message),
  });
  k.update({ id: 'a', content: '1' });
  await k.flush();
  fail = false;
  k.update({ id: 'a', content: '2' });
  await k.flush();
  expect([errors, saved]).toEqual([['disk full'], ['2']]);
});

test('ids are valid file names, and only unused drafts are offered', () => {
  expect(newDraftId(Date.UTC(2026, 11, 25), 0)).toMatch(/^[a-z0-9]+-0{6}$/);
  expect(newDraftId()).toMatch(/^[a-z0-9]+-[a-z0-9]{6}$/);
  expect(recoverable([{ id: 'a' }, { id: 'b' }], [{ draft: 'a' }, { draft: null }])).toEqual([{ id: 'b' }]);
});

test('a draft of a file that changed since is merged, or left to the user', () => {
  const draft = { base: 'a\nb\nc\nd', content: 'A\nb\nc\nd' };
  expect(restoreDraft({ content: 'new', base: null })).toBe('new');
  expect(restoreDraft(draft, draft.base)).toBe('A\nb\nc\nd');
  expect(restoreDraft(draft, 'a\nb\nc\nD')).toBe('A\nb\nc\nD');
  expect(restoreDraft(draft, 'x\nb\nc\nd')).toBeNull();
});
