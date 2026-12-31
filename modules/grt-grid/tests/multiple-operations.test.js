// @vitest-environment jsdom
// Data › Multiple Operations and MULTIPLE.OPERATIONS: a formula worked out again for other inputs, through a chain of cells.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;
const at = (r, c) => model.sheets[0].valueAt(r, c);

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
  // Price in B1, quantity in B2, a cost in B3 that reads them, a profit in B4 that reads the cost.
  sheet.setCell(0, 1, '10');
  sheet.setCell(1, 1, '5');
  sheet.setCell(2, 1, '=B1*B2');
  sheet.setCell(3, 1, '=B3-20');
});

describe('MULTIPLE.OPERATIONS', () => {
  it('works a formula out again with one cell replaced, through the cells between', () => {
    ['2', '3', '8'].forEach((v, i) => sheet.setCell(i, 4, v));
    sheet.setCell(0, 3, '=MULTIPLE.OPERATIONS(B4,B2,E3)');
    expect(at(0, 3)).toBe(60);
    sheet.setCell(1, 3, '=MULTIPLE.OPERATIONS(B4,B1,E1,B2,E2)');
    expect(at(1, 3)).toBe(-14);
    expect(at(3, 1)).toBe(30);
  });

  it('follows the inputs when they change, and refuses wrong arguments', () => {
    sheet.setCell(2, 4, '8');
    sheet.setCell(0, 3, '=MULTIPLE.OPERATIONS(B4,B2,E3)');
    sheet.setCell(0, 1, '20');
    expect(at(0, 3)).toBe(140);
    sheet.setCell(2, 4, '9');
    expect(at(0, 3)).toBe(160);
    // Calc takes only a cell for the value put in, as here.
    sheet.setCell(3, 3, '=MULTIPLE.OPERATIONS(B4,B2,8)');
    expect(at(3, 3)).toBe('#VALUE!');
    sheet.setCell(1, 3, '=MULTIPLE.OPERATIONS(B4,B2)');
    expect(at(1, 3)).toBe('#VALUE!');
    sheet.setCell(2, 3, '=MULTIPLE.OPERATIONS(B4,7,8)');
    expect(at(2, 3)).toBe('#VALUE!');
  });
});

describe('Data › Multiple Operations', () => {
  it('fills a column of results for a column of values', () => {
    ['1', '2', '3'].forEach((v, i) => sheet.setCell(10 + i, 0, v));
    expect(sheet.multipleOperations({ area: { top: 10, left: 0, bottom: 12, right: 1 }, formulas: { top: 3, left: 1, bottom: 3, right: 1 }, colInput: { row: 1, col: 1 } })).toBe(null);
    expect([10, 11, 12].map((r) => at(r, 1))).toEqual([-10, 0, 10]);
    expect(model.sheets[0].formulaAt(10, 1)).toBe('=MULTIPLE.OPERATIONS($B$4,$B$2,$A11)');
  });

  it('fills a table for a row and a column of values', () => {
    ['2', '4'].forEach((v, i) => sheet.setCell(20, 1 + i, v));
    ['1', '3'].forEach((v, i) => sheet.setCell(21 + i, 0, v));
    expect(sheet.multipleOperations({ area: { top: 20, left: 0, bottom: 22, right: 2 }, formulas: { top: 2, left: 1, bottom: 2, right: 1 }, rowInput: { row: 0, col: 1 }, colInput: { row: 1, col: 1 } })).toBe(null);
    expect([[21, 1], [21, 2], [22, 1], [22, 2]].map(([r, c]) => at(r, c))).toEqual([2, 4, 6, 12]);
    sheet.step(-1);
    expect(at(21, 1)).toBe(null);
    expect(sheet.multipleOperations({ area: { top: 20, left: 0, bottom: 22, right: 2 }, formulas: { top: 2, left: 1, bottom: 3, right: 1 }, rowInput: { row: 0, col: 1 }, colInput: { row: 1, col: 1 } })).toMatch(/one formula/);
    expect(sheet.multipleOperations({ area: { top: 20, left: 0, bottom: 22, right: 2 }, formulas: { top: 2, left: 1, bottom: 2, right: 1 } })).toMatch(/input cell/);
  });

  it('goes through ODS as a formula and into XLSX as values, with a loss', () => {
    sheet.setCell(2, 4, '8');
    sheet.setCell(0, 3, '=MULTIPLE.OPERATIONS(B4,B2,E3)');
    const ods = writeOds(model.exportJSON());
    expect(ods.entries.find((e) => e.name === 'content.xml').data).toContain('of:=MULTIPLE.OPERATIONS([.B4];[.B2];[.E3])');
    const back = readOds(decodeBlock(encodeBlock(ods.entries))).document.sheets[0];
    expect(back.cells['0,3'].f).toBe('=MULTIPLE.OPERATIONS(B4,B2,E3)');
    const xlsx = writeXlsx(model.exportJSON());
    const part = xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data;
    expect(part).toContain('<c r="D1"><v>60</v></c>');
    expect(xlsx.losses.lines().join(' ')).toMatch(/Multiple operations/);
  });
});
