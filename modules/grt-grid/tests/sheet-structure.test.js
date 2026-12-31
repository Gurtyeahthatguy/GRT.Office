/** Sheets, rows and cells put in, taken out, renamed and copied, and what has to follow them. */

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { parseRef } from '../src/js/references.js';

const open = (document) => new SheetController(new GridModel(document));
const put = (s, cells) => { for (const [at, text] of Object.entries(cells)) { const { row, col } = parseRef(at); s.setCell(row, col, String(text)); } };
const value = (s, at) => { const { row, col } = parseRef(at); return s.sheet.valueAt(row, col); };
const formula = (s, at) => { const { row, col } = parseRef(at); return s.sheet.formulaAt(row, col); };

describe('the ids of sheets', () => {
  const grown = () => {
    // Ids ahead of any this process has given out, as a file saved by a longer session holds.
    const probe = Number(new GridModel().sheets[0].id.slice(2));
    return { version: 1, type: 'grid', styles: {}, sheets: [{ id: `sh${probe + 2}`, name: 'A', cells: {} }, { id: `sh${probe + 3}`, name: 'B', cells: {} }], charts: [{ id: `chart${probe + 4}`, sheet: `sh${probe + 2}`, type: 'column', series: [] }] };
  };

  it('are never given twice after a file is opened', () => {
    const model = new GridModel(grown());
    for (let i = 0; i < 6; i += 1) model.addSheet();
    expect(new Set(model.sheets.map((s) => s.id)).size).toBe(8);
  });

  it('are never given twice to the charts of copied sheets', () => {
    const model = new GridModel(grown());
    for (let i = 0; i < 6; i += 1) model.copySheet(model.sheets[0].id);
    expect(new Set(model.charts.map((c) => c.id)).size).toBe(7);
  });

  it('are made different when a file holds the same one twice', () => {
    const model = new GridModel({ version: 1, type: 'grid', styles: {}, sheets: [{ id: 'sh1', name: 'A', cells: {} }, { id: 'sh1', name: 'B', cells: { '0,0': { v: 1 } } }] });
    expect(model.sheets[0].id).not.toBe(model.sheets[1].id);
    expect(model.sheetById(model.sheets[1].id).name).toBe('B');
  });
});

describe('rows, columns and cells put in or taken out', () => {
  const filtered = () => {
    const s = open();
    put(s, { A1: 'Name', B1: 'Town', A2: 'a', B2: 'x', A3: 'b', B3: 'y', A4: 'c', B4: 'x' });
    s.setFilter({ top: 0, left: 0, bottom: 3, right: 1 });
    s.setFilterColumn(1, { values: ['x'] });
    return s;
  };

  it('keep a filter on the column it was set on', () => {
    const s = filtered();
    s.insertColumns(1);
    expect(Object.keys(s.sheet.filter.columns)).toEqual(['2']);
    s.deleteColumns(0);
    expect(Object.keys(s.sheet.filter.columns)).toEqual(['1']);
    s.deleteColumns(1);
    expect(s.sheet.filter.columns).toEqual({});
  });

  it('keep hidden the rows the filter hides', () => {
    const s = filtered();
    expect([...s.sheet.filtered]).toEqual([2]);
    s.insertRows(0);
    expect([...s.sheet.filtered]).toEqual([3]);
    s.deleteRows(1);
    expect([...s.sheet.filtered]).toEqual([2]);
  });

  it('keep a view\'s filter and sort on their columns', () => {
    const s = filtered();
    s.newSheetView('Mine');
    s.sort({ area: { top: 0, left: 0, bottom: 3, right: 1 }, keys: [{ index: 1, order: 1 }], header: true });
    s.insertColumns(1);
    expect(Object.keys(s.sheet.sheetViews[0].filter.columns)).toEqual(['2']);
    expect(s.sheet.sheetViews[0].sort.keys).toEqual([{ index: 2, order: 1 }]);
    expect(Object.keys(s.sheet.activeSheetView.base.columns)).toEqual(['2']);
  });

  it('move what validity and conditional formatting refer to', () => {
    const s = open();
    put(s, { D1: 'x', D2: 'y' });
    s.selectRange(4, 0, 6, 0);
    s.setValidation({ type: 'list', source: '=$D$1:$D$2' }, s.selection);
    s.addCondition({ type: 'formula', formula: '=A5=$D$2', style: { bold: true }, area: { top: 4, left: 0, bottom: 6, right: 0 } });
    s.insertRows(0);
    expect(s.sheet.validations[0].source).toBe('=$D$2:$D$3');
    expect(s.sheet.conditions[0].formula).toBe('=A6=$D$3');
    // The first row of the rule goes, and the rule still reads each row's own cell.
    s.deleteRows(5);
    expect(s.sheet.conditions[0].area.top).toBe(5);
    expect(s.sheet.conditions[0].formula).toBe('=A6=$D$3');
  });

  it('move drawings, sparkline data and criteria kept on other sheets', () => {
    const s = open({ version: 1, type: 'grid', styles: {}, sheets: [
      { id: 'sh1', name: 'Data', cells: { '0,0': { v: 1 }, '1,0': { v: 2 } } },
      { id: 'sh2', name: 'Look', cells: { '0,0': { v: 'Name' }, '1,0': { v: 'a' } }, sparklines: [{ type: 'line', items: [{ row: 0, col: 3, sheet: 'Data', area: { top: 0, left: 0, bottom: 1, right: 0 } }] }],
        filter: { area: { top: 0, left: 0, bottom: 1, right: 0 }, columns: {}, advanced: { sheet: 'Data', criteria: { top: 0, left: 2, bottom: 1, right: 2 } } } },
    ], drawings: [{ id: 'd1', kind: 'shape', shape: 'rectangle', sheet: 'sh1', x: 0, y: 0, w: 50, h: 50, anchor: { type: 'cell', row: 5, col: 1, dx: 0, dy: 0 } }] });
    s.insertRows(0, 2);
    expect(s.model.drawings[0].anchor.row).toBe(7);
    expect(s.model.sheets[1].sparklines[0].items[0].area).toMatchObject({ top: 2, bottom: 3 });
    expect(s.model.sheets[1].filter.advanced.criteria).toMatchObject({ top: 2, bottom: 3 });
  });

  it('grow a range when cells are put inside it, and shrink it when they go', () => {
    const s = open();
    put(s, { A1: 1, A2: 2, A3: 3, C1: '=SUM(A1:A3)', C2: '=A9' });
    s.engine.setName('Block', '=$A$1:$A$3');
    s.select(1, 0);
    s.insertCells('down');
    expect(formula(s, 'C1')).toBe('=SUM(A1:A4)');
    expect(formula(s, 'C2')).toBe('=A10');
    expect(value(s, 'C1')).toBe(6);
    expect(s.model.names.BLOCK).toBe('=$A$1:$A$4');
    s.select(1, 0);
    s.deleteCells('up');
    expect(formula(s, 'C1')).toBe('=SUM(A1:A3)');
    s.select(2, 0);
    s.deleteCells('up');
    expect(formula(s, 'C1')).toBe('=SUM(A1:A2)');
    expect(value(s, 'C1')).toBe(3);
  });
});

describe('a sheet renamed', () => {
  it('is followed by pivot tables, scatter charts, rules and criteria', () => {
    const s = open();
    put(s, { A1: 'Town', B1: 'Sold', A2: 'x', B2: 1, A3: 'y', B3: 2 });
    const first = s.sheetId;
    s.insertChart({ type: 'scatter', series: [{ values: 'Sheet1!$B$2:$B$3', x: 'Sheet1!$A$2:$A$3' }] });
    s.setValidation({ type: 'list', source: '=Sheet1!$A$2:$A$3' }, { top: 5, left: 5, bottom: 5, right: 5 });
    const { id } = s.createPivot({ source: 'Sheet1!A1:B3', rows: ['Town'], cols: [], values: [{ field: 'Sold', fn: 'sum' }], filters: [] });
    s.renameSheet(first, 'Sales 2026');
    expect(s.updatePivot(id)).toEqual({ id });
    expect(s.model.charts[0].series[0].x).toBe("'Sales 2026'!$A$2:$A$3");
    expect(s.model.sheetById(first).validations[0].source).toBe("='Sales 2026'!$A$2:$A$3");
  });
});
