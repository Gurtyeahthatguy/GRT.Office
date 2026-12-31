/** Content brought in from outside the sheet: CSV, sheets of other files, versions, typing, pasting and replacing. */

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { parseInput } from '../src/js/format.js';
import { parseRef } from '../src/js/references.js';

const open = (document) => new SheetController(new GridModel(document));
const put = (s, cells) => { for (const [at, text] of Object.entries(cells)) { const { row, col } = parseRef(at); s.setCell(row, col, String(text)); } };
const value = (s, at) => { const { row, col } = parseRef(at); return s.sheet.valueAt(row, col); };
const formula = (s, at) => { const { row, col } = parseRef(at); return s.sheet.formulaAt(row, col); };

describe('a CSV file read into the sheet', () => {
  it('leaves the formulas of other sheets working', () => {
    const s = open();
    const first = s.sheetId;
    const name = s.sheet.name;
    s.setCell(0, 0, '1');
    s.addSheet();
    put(s, { A1: `=${name}!A1*2`, B1: '=A2+1' });
    const second = s.sheetId;
    s.switchSheet(first);
    s.importCsv('21,2\n3,4');
    s.switchSheet(second);
    expect(value(s, 'A1')).toBe(42);
    s.setCell(1, 0, '9');
    expect(value(s, 'B1')).toBe(10);
  });

  it('is not hidden by the merged cells, spills and filter of what it replaces', () => {
    const s = open();
    put(s, { A1: 'Name', A2: 'a', A3: 'b', D1: '=SEQUENCE(3)' });
    s.setFilter({ top: 0, left: 0, bottom: 2, right: 0 });
    s.setFilterColumn(0, { values: ['a'] });
    s.selectRange(0, 1, 1, 2);
    s.merge();
    s.importCsv('1,2\n3,4\n5,6');
    expect(s.sheet.merges).toEqual([]);
    expect(s.sheet.filter).toBeNull();
    expect(s.sheet.filtered.size).toBe(0);
    expect(value(s, 'D2')).toBeNull();
    s.step(-1);
    expect(s.sheet.merges.length).toBe(1);
    expect([...s.sheet.filtered]).toEqual([2]);
    expect(value(s, 'D2')).toBe(2);
  });
});

describe('sheets of another file', () => {
  const other = () => ({ version: 1, type: 'grid', styles: {}, sheets: [{ name: 'Other', cells: { '0,0': { v: 'Name' }, '1,0': { v: 1 }, '2,0': { v: 2 }, '1,1': { f: '=A2*2', v: 2 } }, filter: { area: { top: 0, left: 0, bottom: 2, right: 0 }, columns: { 0: { values: ['1'] } } } }] });

  it('come in with their formulas working and their filter on', () => {
    const s = open();
    expect(s.importSheets(other(), ['Other'])).toBe(1);
    expect([...s.sheet.filtered]).toEqual([2]);
    s.setCell(1, 0, '5');
    expect(value(s, 'B2')).toBe(10);
  });
});

describe('a version restored', () => {
  it('hides again the rows its filter hides', () => {
    const s = open();
    s.restoreVersion({ version: 1, type: 'grid', styles: {}, sheets: [{ name: 'Old', cells: { '0,0': { v: 'Name' }, '1,0': { v: 'a' }, '2,0': { v: 'b' } }, filter: { area: { top: 0, left: 0, bottom: 2, right: 0 }, columns: { 0: { values: ['a'] } } } }] });
    expect([...s.sheet.filtered]).toEqual([2]);
  });
});

describe('typing', () => {
  it('reads commas only where they group thousands', () => {
    for (const text of ['1,5', '3,14', '1.234,56', '-1,5%', '12,34,567', ',5', '1,2345', '1,,234', '1.5,000']) expect(parseInput(text).value, text).toBe(text);
    expect(parseInput('1,234').value).toBe(1234);
    expect(parseInput('-1,234,567.5').value).toBe(-1234567.5);
    expect(parseInput('1,250%').value).toBe(12.5);
    expect(parseInput('1234.5').value).toBe(1234.5);
  });

  it('a percentage keeps the look the cell had', () => {
    const s = open();
    s.formatCells({ bold: true, bg: '#ffff00' });
    s.setCell(0, 0, '5%');
    expect(s.styleAt(0, 0)).toMatchObject({ bold: true, bg: '#ffff00', format: '0.00%' });
    s.formatCells({ format: '0%' });
    s.setCell(0, 0, '7%');
    expect(s.styleAt(0, 0)).toMatchObject({ bold: true, format: '0%' });
  });
});

describe('replacing', () => {
  it('writes a dollar sign as it is unless a regular expression is asked for', () => {
    const s = open();
    put(s, { A1: '10 EUR', A2: 'cost: 5' });
    s.replaceAll('EUR', '$$', {});
    expect(value(s, 'A1')).toBe('10 $$');
    s.replaceAll('cost', "$&$'", {});
    expect(value(s, 'A2')).toBe("$&$': 5");
    s.replaceAll('(\\d+) \\$\\$', '$1 USD', { regex: true });
    expect(value(s, 'A1')).toBe('10 USD');
  });
});

describe('copying the visible rows only', () => {
  const sheet = () => {
    const s = open();
    put(s, { A1: 1, A2: 2, A3: 3, B1: '=A1*10', B2: '=A2*10', B3: '=A3*10' });
    s.selectRange(1, 0, 1, 0);
    s.setHidden('row', true);
    s.selectRange(0, 0, 2, 1);
    s.narrowSelection('rows');
    return s;
  };

  it('pastes formulas that read their own row', () => {
    const s = sheet();
    const taken = s.copy();
    s.select(9, 0);
    s.paste(taken);
    expect([value(s, 'A11'), formula(s, 'B11'), value(s, 'B11')]).toEqual([3, '=A11*10', 30]);
  });

  it('pastes them so with Paste Special too', () => {
    const s = sheet();
    const taken = s.copy();
    s.select(9, 0);
    s.pasteSpecial(taken, {});
    expect(formula(s, 'B11')).toBe('=A11*10');
  });
});
