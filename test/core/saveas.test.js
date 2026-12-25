import { beforeEach, expect, test, vi } from 'vitest';
import { saveAs, suggestName, withExtension } from '../../src/core/saveas.js';

let calls;
let answers;
beforeEach(() => {
  calls = [];
  answers = {};
  window.__TAURI_INTERNALS__ = {
    invoke: vi.fn(async (cmd, args) => {
      calls.push([cmd, args]);
      return answers[cmd] ?? null;
    }),
  };
});

test('the name comes from the first heading, then the first text', () => {
  expect(suggestName('---\ntitle: x\n---\n\nIntro\n\n## Plan: *Q1/Q2* [draft](a.md) ##\n')).toBe('Plan Q1 Q2 draft');
  expect(suggestName('\n---\n\n- [ ] Buy milk.\n')).toBe('[ ] Buy milk');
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
  const saved = await saveAs({ source: '# Plan\ntext\n', eol: '\r\n' });
  expect(saved).toEqual({ path: 'C:\\n\\Plan.md', source: '# Plan\ntext\n', links: 0 });
  expect(calls[0][1].options.defaultPath).toBe('Plan.md');
  expect(calls[1]).toEqual(['write_file', { path: 'C:\\n\\Plan.md', content: '# Plan\r\ntext\r\n' }]);
});

test('links follow the document to another folder', async () => {
  answers['plugin:dialog|save'] = 'C:\\other\\a.md';
  answers.rebase_links = { source: '[b](../n/b.md)', links: 1 };
  const saved = await saveAs({ source: '[b](b.md)', path: 'C:\\n\\a.md' });
  expect(saved).toEqual({ path: 'C:\\other\\a.md', source: '[b](../n/b.md)', links: 1 });
  expect(calls[2][1].content).toBe('[b](../n/b.md)');
});

test('cancelling writes nothing', async () => {
  expect(await saveAs({ source: 'x', path: 'C:\\n\\a.md' })).toBeNull();
  expect(calls).toHaveLength(1);
});
