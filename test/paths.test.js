import { expect, test } from 'vitest';
import { MD_RE, basename, dirname, joinPath, relativePath } from '../src/paths.js';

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

test('relativePath leads from a folder to a file', () => {
  expect(relativePath('C:\\notes', 'C:\\notes\\img\\a.png')).toBe('img/a.png');
  expect(relativePath('c:\\Notes\\sub', 'C:\\notes\\a.png')).toBe('../a.png');
  expect(relativePath('C:\\', 'C:\\a.png')).toBe('a.png');
  expect(relativePath('C:\\notes', 'D:\\notes\\a.png')).toBeNull();
  expect(relativePath('\\\\srv\\x\\a', '\\\\srv\\x\\b.png')).toBe('../b.png');
  expect(relativePath('\\\\srv\\x', '\\\\srv\\y\\b.png')).toBeNull();
  expect(relativePath('C:\\srv', '\\\\c:\\srv\\b.png')).toBeNull();
});
