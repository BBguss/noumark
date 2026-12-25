import { expect, test } from 'vitest';
import * as T from '../../src/core/tables.js';

const DOC = `intro

| Name | Qty |
|---|--:|
| pear | 10 |
| apple | 9 |
| | 1 |

outro`;
const table = () => T.tableAt(DOC, 2, 7);
const col = (t, c) => t.rows.slice(1).map((r) => r[c]);

test('reads the table on the lines it is given', () => {
  expect(table()).toMatchObject({ start: 2, end: 7, align: ['', 'right'], aligned: false });
  expect(table().rows).toEqual([['Name', 'Qty'], ['pear', '10'], ['apple', '9'], ['', '1']]);
  expect(T.tableAt('a | b\n--|--\nc | d', 0, 3).rows).toEqual([['a', 'b'], ['c', 'd']]);
  expect(T.tableAt('text\n| a | b |\n|---|---|', 1, 3)).toMatchObject({ start: 1, end: 3 });
  for (const text of ['| a | b |\nno table', '| a | b |', '- a | b\n  --|--', '> 1. a | b\n>    --|--', '| a | b |\n|---|']) expect(T.tableAt(text, 0, 2), text).toBe(null);
});

test('editing keeps the rest of the document and the style of the table', () => {
  expect(T.putTable(DOC, table())).toBe(DOC.replace('|---|--:|', '| --- | --: |').replace('| | 1 |', '|  | 1 |'));
  const lined = '> | a   | bb |\n> | --- | -- |\n> | ccc | d  |';
  const t = T.tableAt(lined, 0, 3);
  expect(t).toMatchObject({ prefix: '> ', aligned: true });
  expect(T.putTable(lined, T.setAlign(t, 1, 'right'))).toBe('> | a   |  bb |\n> | --- | --: |\n> | ccc |   d |');
});

test('escaped pipes stay in their cell', () => {
  expect(T.splitCells('| a \\| b | `x \\| y` |')).toEqual(['a \\| b', '`x \\| y`']);
  expect(T.splitCells('a | b |')).toEqual(['a', 'b']);
  expect(T.splitCells('|  | x |')).toEqual(['', 'x']);
});

test('short rows are filled up and extra cells are never lost', () => {
  const t = T.tableAt('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |', 0, 4);
  expect(t.rows).toEqual([['a', 'b', ''], ['1', '', ''], ['1', '2', '3']]);
  expect(t.align).toEqual(['', '', '']);
});

test('sorts numbers by value, text by language rules, empty cells last', () => {
  expect(col(T.sortRows(table(), 1), 1)).toEqual(['1', '9', '10']);
  expect(col(T.sortRows(table(), 1, true), 1)).toEqual(['10', '9', '1']);
  expect(col(T.sortRows(table(), 0), 0)).toEqual(['apple', 'pear', '']);
  expect(col(T.sortRows(table(), 0, true), 0)).toEqual(['pear', 'apple', '']);
  const t = { rows: [['h'], ['file10'], ['**File2**'], ['[file1](x)']], align: [''] };
  expect(col(T.sortRows(t, 0), 0)).toEqual(['[file1](x)', '**File2**', 'file10']);
});

test('reads numbers the way people write them', () => {
  const cases = { '1,234.5': 1234.5, '1.234,5': 1234.5, 'Rp 12.000': 12000, '45%': 45, '−3': -3, '0.125': 0.125, '0,5': 0.5, '$1,000': 1000, '1 000': 1000, '**7**': 7, '3 kg': 3, '12.50': 12.5 };
  for (const [text, n] of Object.entries(cases)) expect(T.toNumber(text), text).toBe(n);
  for (const text of ['', 'v1.2', '2026-12-25', 'abc', '1.2.3-beta']) expect(T.toNumber(text), text).toBe(null);
});

test('moves, inserts and deletes rows and columns', () => {
  const t = table();
  expect(col(T.moveRow(t, 1, 2), 0)).toEqual(['apple', 'pear', '']);
  expect(T.moveRow(t, 0, 1)).toBe(t);
  expect(T.moveRow(t, 1, 0)).toBe(t);
  const m = T.moveColumn(t, 0, 1);
  expect([m.rows[0], m.align]).toEqual([['Qty', 'Name'], ['right', '']]);
  expect(T.insertRow(t, 0).rows[1]).toEqual(['', '']);
  expect(T.insertColumn(t, 1, 'New').rows.slice(0, 2)).toEqual([['Name', 'New', 'Qty'], ['pear', '', '10']]);
  expect(T.deleteRow(t, 1).rows).toHaveLength(3);
  expect(T.deleteRow(t, 0)).toBe(t);
  expect(T.deleteColumn(t, 0).align).toEqual(['right']);
  const one = T.deleteColumn(t, 0);
  expect(T.deleteColumn(one, 0)).toBe(one);
});

test('wide characters are counted as two columns', () => {
  const lines = T.formatTable({ prefix: '', aligned: true, align: ['', ''], rows: [['名前', 'x'], ['abcdef', 'y']] });
  expect(lines).toEqual(['| 名前   | x   |', '| ------ | --- |', '| abcdef | y   |']);
});

test('pasted CSV and TSV become a table, sentences do not', () => {
  expect(T.readRows('a\tb\r\n1\t2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  expect(T.readRows('name,note\nx,"one, ""two""\nlines"\ny,"(1,5)"')).toEqual([['name', 'note'], ['x', 'one, "two"\nlines'], ['y', '(1,5)']]);
  expect(T.readRows('a,b,c\nx,y,z')).toEqual([['a', 'b', 'c'], ['x', 'y', 'z']]);
  expect(T.readRows('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
  for (const text of ['one line, only', 'Dear Ann, hello\nBye, Bob', 'a,b\nc', 'plain\ntext', 'let a = 1;\nlet b = 2;', 'Dear Sir,\nThank you,', '"a",\n"b",\n"c",', 'f(a, b,\nc, d,']) expect(T.readRows(text)).toBe(null);
  // Commas in numbers, in brackets, or only one in each of two lines.
  for (const text of ['x = f(a,b)\ny = g(c,d)', 'f(a,b,c)\ng(d,e,f)\nh(i,j,k)', '[a,b,c\n[d,e,f', '12,5\n13,7', '12,5\n13,7\n14,1', '1,234,567\n2,345,678', 'yes,no\nblack,white']) expect(T.readRows(text), text).toBe(null);
  // A comma between two digits separates them only where it can't belong to a number.
  for (const text of ['name,qty,price\nbolt,3,1.5\nnut,4,2.5', '1,2,3\n4,5,6', 'day,n,x\r\n2025-12-26,3,1.5\r\n2025-12-27,12,-4', 'a,b,c\n"1,5",2,3']) expect(T.readRows(text)?.every((r) => r.length === 3), text).toBe(true);
  for (const text of ['Beras, 1,5 kg, gudang A\nGula, 2,5 kg, gudang B', 'Beras,1,5 kg,gudang A\nGula,2,5 kg,gudang B', 'Rp1,5, 2, x\nRp2,5, 3, y', 'Rp1,5,2,x\nRp2,5,3,y', '1,234,567\n2,345,678\n3,456,789']) expect(T.readRows(text), text).toBe(null);
  expect(T.rowsToTable([['Item', 'Price'], ['a|b', '10'], ['two\nlines']])).toEqual([
    '| Item         | Price |',
    '| ------------ | ----: |',
    '| a\\|b         |    10 |',
    '| two<br>lines |       |',
  ]);
});
