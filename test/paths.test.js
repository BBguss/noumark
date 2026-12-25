import { expect, test } from 'vitest';
import { MD_RE, basename, dirname, joinPath } from '../src/paths.js';

test('file names and folders', () => {
  expect(basename('C:\\notes\\a b.md')).toBe('a b.md');
  expect(dirname('C:\\notes\\a b.md')).toBe('C:\\notes');
  expect(MD_RE.test('README.MD')).toBe(true);
  expect(MD_RE.test('cmd.exe')).toBe(false);
});

test('joinPath resolves . and .. and keeps absolute and network paths', () => {
  expect(joinPath('C:\\notes\\sub', '../img/a.png')).toBe('C:\\notes\\img\\a.png');
  expect(joinPath('C:\\notes', './a.png')).toBe('C:\\notes\\a.png');
  expect(joinPath('C:\\notes', 'D:\\x.png')).toBe('D:\\x.png');
  expect(joinPath('\\\\server\\share\\docs', 'a.png')).toBe('\\\\server\\share\\docs\\a.png');
});
