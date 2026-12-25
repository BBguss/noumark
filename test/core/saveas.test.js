import { beforeEach, expect, test } from 'vitest';
import { saveAs, saveText, suggestName, withExtension } from '../../src/core/saveas.js';

let calls;
let answers;
beforeEach(() => {
  calls = {};
  answers = { save_document: { status: 'saved' } };
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, args) {
      (calls[cmd] ??= []).push(args);
      const answer = answers[cmd];
      return (typeof answer === 'function' ? answer(args) : answer) ?? null;
    },
  };
});

test('the name comes from the first heading, then the first text', () => {
  expect(suggestName('---\ntitle: x\n---\n\nIntro\n\n## Plan: *Q1/Q2* [draft](a.md) ##\n')).toBe('Plan Q1 Q2 draft');
  expect(suggestName('\n---\n\n- [ ] Buy milk.\n')).toBe('Buy milk');
  expect(suggestName('Čeština 日本語?')).toBe('Čeština 日本語');
  expect(suggestName('# CON')).toBe('Untitled');
  expect(suggestName('')).toBe('Untitled');
  expect(suggestName('# ' + 'x'.repeat(300))).toHaveLength(80);
});

test('an extension is only added when there is none that fits', () => {
  expect(withExtension('C:\\n.d\\a')).toBe('C:\\n.d\\a.md');
  expect(withExtension('C:\\n\\v1.2')).toBe('C:\\n\\v1.2.md');
  expect(withExtension('C:\\n\\a.MARKDOWN')).toBe('C:\\n\\a.MARKDOWN');
  expect(withExtension('C:\\n\\a.txt')).toBe('C:\\n\\a.txt');
  expect(withExtension('C:\\n\\a.md', 'html')).toBe('C:\\n\\a.md.html');
});

test('a new document is suggested by name and written with its line ends', async () => {
  answers['plugin:dialog|save'] = 'C:\\n\\Plan';
  answers.read_document = () => Promise.reject('not found');
  expect(await saveAs({ source: '# Plan\ntext\n', path: null, eols: '\r\n' })).toMatchObject({ path: 'C:\\n\\Plan.md', links: 0 });
  expect(calls['plugin:dialog|save'][0].options.defaultPath).toBe('Plan.md');
  expect(calls.save_document).toEqual([{ path: 'C:\\n\\Plan.md', text: '# Plan\r\ntext\r\n', encoding: 'utf-8', base: null }]);
});

test('links follow the document to another folder', async () => {
  answers['plugin:dialog|save'] = 'C:\\other\\a.md';
  answers.rebase_links = { source: '[b](../n/b.md)', links: 1 };
  const doc = { source: '[b](b.md)', path: 'C:\\n\\a.md', lastWritten: '[b](b.md)', encoding: 'utf-16le' };
  expect(await saveAs(doc)).toMatchObject({ path: 'C:\\other\\a.md', links: 1 });
  expect(calls.save_document[0]).toMatchObject({ text: '[b](../n/b.md)', encoding: 'utf-16le' });
});

test('replacing a file names the version the user agreed to replace', async () => {
  answers['plugin:dialog|save'] = 'C:\\n\\b.md';
  answers.read_document = { stamp: 's1' };
  await saveAs({ source: 'x', path: 'C:\\n\\a.md' });
  expect(calls.save_document[0].base).toBe('s1');
  answers.save_document = { status: 'conflict' };
  await expect(saveAs({ source: 'x', path: 'C:\\n\\a.md' })).rejects.toThrow('changed');
});

test('text the old encoding cannot hold is saved as UTF-8', async () => {
  answers['plugin:dialog|save'] = 'C:\\n\\b.md';
  answers.save_document = ({ encoding }) => ({ status: encoding === 'utf-8' ? 'saved' : 'unencodable' });
  await saveAs({ source: '→', path: 'C:\\n\\a.md', encoding: 'windows-1252' });
  expect(calls.save_document.map((c) => c.encoding)).toEqual(['windows-1252', 'utf-8']);
});

test('an export goes where the user says, as UTF-8', async () => {
  answers['plugin:dialog|save'] = 'C:\\n\\Plan';
  expect(await saveText('<p>é</p>', { dir: 'C:\\n', name: 'Plan', ext: 'html', filter: 'HTML' })).toBe('C:\\n\\Plan.html');
  expect(calls['plugin:dialog|save'][0].options).toMatchObject({ defaultPath: 'C:\\n\\Plan.html', filters: [{ name: 'HTML', extensions: ['html'] }] });
  expect(calls.save_document[0]).toMatchObject({ path: 'C:\\n\\Plan.html', text: '<p>é</p>', encoding: 'utf-8' });
});

test('cancelling writes nothing', async () => {
  expect(await saveAs({ source: 'x', path: 'C:\\n\\a.md' })).toBeNull();
  expect(Object.keys(calls)).toEqual(['plugin:dialog|save']);
});
