import { beforeEach, expect, test } from 'vitest';
import { clipboardImages, imageMarkdown, imageName, imagePaths, insertImages } from '../../src/core/images.js';
import { prefs } from '../../src/prefs.js';

const now = new Date(2026, 11, 5, 9, 7, 3);
const DOC = 'C:\\n\\a.md';
let calls;
let answer;

beforeEach(() => {
  calls = [];
  answer = () => ({ link: 'assets/x.png' });
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, args, options) {
      calls.push([cmd, args, options]);
      return answer(cmd, args, options);
    },
  };
});

const picture = (name, type = 'image/png') => {
  const f = new File([new Uint8Array([1, 2])], name, { type });
  f.arrayBuffer ??= async () => new Uint8Array([1, 2]).buffer;
  return f;
};

test('pasted pictures are named after the time, others keep their name', () => {
  expect(imageName({ name: 'image.png' }, now)).toBe('image-2026-12-05-090703');
  expect(imageName({}, now)).toBe('image-2026-12-05-090703');
  expect(imageName({ name: 'Floor plan.v2.jpg' }, now)).toBe('Floor plan.v2');
});

test('a paste with text is not a picture', () => {
  const data = (text, files) => ({ getData: () => text, files });
  const png = picture('image.png');
  expect(clipboardImages(data('', [png, picture('a.zip', 'application/zip')]))).toEqual([png]);
  expect(clipboardImages(data('Cells from a sheet', [png]))).toEqual([]);
});

test('any name makes valid Markdown', () => {
  expect(imageMarkdown('assets/a%20b.png', 'x [1]\ny')).toBe('![x \\[1\\] y](assets/a%20b.png)');
  expect(imagePaths(['C:\\a.PNG', 'C:\\b.md', 'C:\\c.jpeg'])).toEqual(['C:\\a.PNG', 'C:\\c.jpeg']);
});

test('pictures from the clipboard and from disk become Markdown', async () => {
  const { markdown, failed } = await insertImages(DOC, [picture('image.png'), 'C:\\p\\My cat.jpg'], now);
  expect(markdown).toBe('![](assets/x.png)\n\n![My cat](assets/x.png)');
  expect(failed).toEqual([]);
  expect(calls[0][0]).toBe('save_image');
  expect([...calls[0][1]]).toEqual([1, 2]);
  expect(calls[0][2].headers['x-name']).toBe('image-2026-12-05-090703');
  expect(calls[0][2].headers['x-folder']).toBe('assets');
  expect(calls[1].slice(0, 2)).toEqual(['add_image', { document: DOC, folder: 'assets', source: 'C:\\p\\My cat.jpg' }]);
});

test('pictures go to the folder from the settings', async () => {
  prefs.imageFolder = '';
  await insertImages(DOC, [picture('a.png'), 'C:\\p\\b.png'], now);
  prefs.imageFolder = 'assets';
  expect(calls[0][2].headers['x-folder']).toBe('');
  expect(calls[1][1].folder).toBe('');
});

test('one picture that fails does not stop the others', async () => {
  answer = (cmd, args) => (args.source?.includes('bad') ? Promise.reject('notImage') : { link: 'assets/ok.png' });
  expect(await insertImages(DOC, ['C:\\bad.png', 'C:\\ok.png'], now)).toEqual({
    markdown: '![ok](assets/ok.png)',
    failed: [{ name: 'bad.png', error: 'notImage' }],
  });
});
