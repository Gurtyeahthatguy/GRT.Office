// Sheet › Insert Sheet from File and Sheet › Fill Cells › Fill Sheets.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';

let model;
let sheet;

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
  sheet.setCell(0, 0, 'here');
});

/** Another document, its own looks by its own ids, one through a named style. */
function otherDocument() {
  const other = new GridModel();
  const c = new SheetController(other);
  c.setCell(0, 0, '5');
  c.setCell(1, 0, '=A1*2');
  c.select(0, 0);
  c.toggleLook('bold');
  other.renameSheet(other.sheets[0].id, 'Sheet1');
  c.addSheet('Costs');
  c.switchSheet(other.sheets[1].id);
  c.setCell(0, 0, 'rent');
  const doc = other.toJSON();
  doc.styles.Mine = { name: 'Mine', italic: true };
  doc.styles.under = { parent: 'Mine', color: '#ff0000' };
  doc.sheets[1].cells['0,0'].s = 'under';
  return doc;
}

describe('Insert Sheet from File', () => {
  it('copies the chosen sheets after the current one, with their looks and a free name', () => {
    expect(sheet.importSheets(otherDocument(), ['Sheet1', 'Costs'], 1)).toBe(2);
    expect(model.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Sheet1_2', 'Costs']);
    expect(model.sheets[1].valueAt(1, 0)).toBe(10);
    expect(sheet.styleAt(0, 0)).toBeTruthy();
    const look = model.styles[model.sheets[2].cell(0, 0).s];
    expect(look).toMatchObject({ italic: true, color: '#ff0000' });
    expect(look.parent).toBeUndefined();
    expect(model.activeSheetId).toBe(model.sheets[1].id);
    sheet.step(-1);
    expect(model.sheets.map((s) => s.name)).toEqual(['Sheet1']);
  });

  it('is refused when the structure is protected', () => {
    sheet.setStructureProtection({});
    expect(sheet.importSheets(otherDocument(), ['Costs'])).toBe(0);
    expect(model.sheets).toHaveLength(1);
  });
});

describe('Fill Sheets', () => {
  it('copies the selection to the sheets selected with it, as asked', () => {
    sheet.setCell(1, 0, '=1+1');
    sheet.setCell(2, 0, '7');
    sheet.selectRange(0, 0, 0, 0);
    sheet.toggleLook('bold');
    sheet.addSheet('Two');
    const two = model.sheets[1];
    sheet.switchSheet(two.id);
    sheet.setCell(3, 0, 'keep');
    sheet.switchSheet(model.sheets[0].id);
    sheet.selectSheets([model.sheets[0].id, two.id]);
    sheet.selectRange(0, 0, 3, 0);
    expect(sheet.fillSheets({ text: true, numbers: true, formulas: true, formats: true, skipEmpty: true })).toBe(true);
    expect([0, 1, 2, 3].map((r) => two.valueAt(r, 0))).toEqual(['here', 2, 7, 'keep']);
    expect(two.cell(1, 0).f).toBe('=1+1');
    expect(model.styles[two.cell(0, 0).s].bold).toBe(true);
    sheet.step(-1);
    expect(model.sheets[1].valueAt(0, 0)).toBe(null);
    sheet.fillSheets({ text: true, numbers: true, formulas: true });
    expect(model.sheets[1].valueAt(3, 0)).toBe(null);
  });
});
