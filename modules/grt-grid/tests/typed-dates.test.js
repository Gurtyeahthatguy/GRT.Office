/** Dates and hours typed into cells, what editing shows, and the refusals of pivot tables. */

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { parseInput, typedMoment } from '../src/js/format.js';

const open = () => new SheetController(new GridModel());
const formatAt = (s, row, col) => s.formatOfStyle(s.sheet.cell(row, col)?.s ?? null);

describe('a date typed into a cell', () => {
  it('becomes the number a sheet counts with, shown as it was typed', () => {
    const s = open();
    s.setCell(0, 0, '2024-01-05');
    s.setCell(1, 0, '2024-01-05 18:30');
    s.setCell(2, 0, '18:30');
    s.setCell(3, 0, '=A1+30');
    expect(s.sheet.valueAt(0, 0)).toBe(45296);
    expect(s.sheet.valueAt(1, 0)).toBeCloseTo(45296 + 18.5 / 24, 9);
    expect(s.sheet.valueAt(2, 0)).toBeCloseTo(18.5 / 24, 9);
    expect(s.sheet.valueAt(3, 0)).toBe(45326);
    expect([0, 1, 2].map((row) => formatAt(s, row, 0))).toEqual(['yyyy-mm-dd', 'yyyy-mm-dd hh:mm', 'hh:mm']);
  });

  it('is edited as a date, and committing it unchanged changes nothing', () => {
    const s = open();
    for (const text of ['2024-01-05', '2024-01-05 18:30', '18:30', '18:30:07']) {
      s.setCell(0, 0, text);
      const before = s.sheet.valueAt(0, 0);
      expect(s.activeText).toBe(text);
      s.setCell(0, 0, s.activeText);
      expect(s.sheet.valueAt(0, 0)).toBe(before);
      s.setCell(0, 0, '');
    }
  });

  it('leaves alone what is no date, and what is only close to one', () => {
    for (const text of ['2024-02-30', '2024-13-01', '05/01/2024', '5.1.2024', '1-2-3', '25:00', '12:60', '2024-01', '3-4']) expect(parseInput(text)).toEqual({ kind: 'value', value: text });
    expect(parseInput("'2024-01-05").value).toBe('2024-01-05');
  });

  it('keeps the format the cell has, and stays text in a cell formatted as text', () => {
    const s = open();
    s.setCell(0, 0, '1');
    s.setNumberFormat('dd/mm/yyyy');
    s.setCell(0, 0, '2024-01-05');
    expect(formatAt(s, 0, 0)).toBe('dd/mm/yyyy');
    expect(s.sheet.valueAt(0, 0)).toBe(45296);
    s.setNumberFormat('@');
    s.setCell(0, 0, '2024-01-05');
    expect(s.sheet.valueAt(0, 0)).toBe('2024-01-05');
  });

  it('shows the number when no typed date says the same', () => {
    expect(typedMoment(45296.123456, 'yyyy-mm-dd')).toBe(null);
    expect(typedMoment(-3, 'yyyy-mm-dd')).toBe(null);
    expect(typedMoment(1.5, '[hh]:mm')).toBe(null);
    expect(typedMoment(45296, '0.00')).toBe(null);
  });
});

describe('a pivot table that cannot follow its slicer', () => {
  it('is told, and stays as it was', () => {
    const s = open();
    [['Town', 'Sum'], ['Rome', '1'], ['Milan', '2'], ['Turin', '3']].forEach((row, r) => row.forEach((v, c) => s.setCell(r, c, v)));
    const sheetId = s.sheetId;
    const made = s.createPivot({ source: `${s.sheet.name}!$A$1:$B$4`, rows: ['Town'], values: [{ field: 'Sum' }] }, { sheetId, row: 0, col: 4 });
    expect(made.error).toBeUndefined();
    const told = [];
    const say = s.onChange;
    s.onChange = (info) => { told.push(info); say?.(info); };
    s.updatePivot = () => ({ error: 'The pivot table on Sheet1 has grown over cells that are not empty', covers: true });
    s.setSlicerFilter({ pivot: made.id, field: 'Town' }, { values: ['Rome'] });
    expect(told.find((info) => info.refused)?.refused.message).toMatch(/grown over cells/);
  });
});
