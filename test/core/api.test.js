import { beforeEach, expect, test } from 'vitest';
import { drafts, errorText, files, images, searchFolder } from '../../src/core/api.js';
import { prefs } from '../../src/prefs.js';

let calls;
let answer;
const callbacks = new Map();

beforeEach(() => {
  calls = [];
  answer = () => null;
  let id = 0;
  window.__TAURI_INTERNALS__ = {
    transformCallback(cb) {
      callbacks.set(++id, cb);
      return id;
    },
    unregisterCallback: (n) => callbacks.delete(n),
    async invoke(cmd, args, options) {
      calls.push({ cmd, args, options });
      return answer(cmd, args);
    },
  };
});

test('every error code of the core has a text in both languages', () => {
  expect(errorText('exists')).toBe('There is already a file with this name');
  prefs.lang = 'id';
  expect(errorText(new Error('exists'))).toBe('Sudah ada file dengan nama ini');
  prefs.lang = 'en';
  // Messages from Windows pass through.
  expect(errorText('The device is not ready. (os error 21)')).toBe('The device is not ready. (os error 21)');
  // After a failed save the core names the file that has the text.
  expect(errorText('kept:C:\\n\\.a.md.1-2.tmp\ndiskFull')).toBe('The disk is full. The complete text is in C:\\n\\.a.md.1-2.tmp');
  expect(errorText('kept:C:\\$&\\b\nIn use (os error 32)')).toBe('In use (os error 32). The complete text is in C:\\$&\\b');
});

test('commands get their arguments by name', async () => {
  answer = () => ({ path: 'C:\\n\\b.md' });
  await drafts.discard('d1');
  await files.rename('C:\\n', 'C:\\n\\a.md', 'b');
  expect(calls.map(({ cmd, args }) => [cmd, args])).toEqual([
    ['draft_discard', { id: 'd1' }],
    ['rename_file', { root: 'C:\\n', path: 'C:\\n\\a.md', name: 'b', updateLinks: false, keep: { versions: 50, days: 30 } }],
  ]);
});

test('image bytes travel raw, with their names in ASCII headers', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  await images.save('C:\\catatan é\\a.md', 'gambar é', 'foto 1', bytes);
  expect(calls[0].cmd).toBe('save_image');
  expect(calls[0].args).toBe(bytes);
  const { headers } = calls[0].options;
  expect(headers).toEqual({ 'x-document': 'C%3A%5Ccatatan%20%C3%A9%5Ca.md', 'x-folder': 'gambar%20%C3%A9', 'x-name': 'foto%201' });
});

test('a cancelled search reports nothing more', async () => {
  const seen = [];
  const job = searchFolder('C:\\n', { text: 'x' }, (f) => seen.push(f.rel));
  const { cmd, args } = calls[0];
  expect([cmd, args.job, args.root]).toEqual(['search_folder', 'search', 'C:\\n']);
  args.onFile.onmessage({ rel: 'a.md' });
  await job.cancel();
  args.onFile.onmessage({ rel: 'b.md' });
  expect(seen).toEqual(['a.md']);
  expect(calls[1]).toMatchObject({ cmd: 'cancel_job', args: { job: 'search' } });
});
