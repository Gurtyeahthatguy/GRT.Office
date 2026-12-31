// @vitest-environment jsdom
// Data › Consolidate: by position and by labels, as values and as formulas that follow their sources.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { consolidate, aggregate } from '../src/js/consolidate.js';

let model;
let sheet;

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
});

const put = (rows, top, left) => rows.forEach((row, r) => row.forEach((v, c) => { if (v !== null) sheet.setCell(top + r, left + c, String(v)); }));

describe('Consolidate', () => {
  it('works each function out as the sheet function does', () => {
    const values = [2, 4, 'x', null, 9];
    expect(aggregate('sum', values)).toBe(15);
    expect(aggregate('count', values)).toBe(4);
    expect(aggregate('countNumbers', values)).toBe(3);
    expect(aggregate('average', values)).toBe(5);
    expect(aggregate('product', values)).toBe(72);
    expect(aggregate('var', [1, 2, 3, 4])).toBeCloseTo(5 / 3, 12);
    expect(aggregate('varp', [1, 2, 3, 4])).toBe(1.25);
    expect(aggregate('stdev', [5])).toBe('#DIV/0!');
  });

  it('adds ranges up by position', () => {
    put([[1, 2], [3, 4]], 0, 0);
    put([[10, 20], [30, 40], [50, 60]], 0, 3);
    const s = model.sheets[0];
    const table = consolidate({ sources: [{ sheet: s, area: { top: 0, left: 0, bottom: 1, right: 1 } }, { sheet: s, area: { top: 0, left: 3, bottom: 2, right: 4 } }], fn: 'sum' });
    expect(table).toEqual([[11, 22], [33, 44], [50, 60]]);
  });

  it('matches rows and columns by their labels, in the order first met', () => {
    put([[null, 'Q1', 'Q2'], ['Rome', 5, 6], ['Milan', 1, 2]], 0, 0);
    put([[null, 'Q2', 'Q3'], ['milan', 10, 7], ['Turin', 3, 4]], 0, 4);
    const s = model.sheets[0];
    const sources = [{ sheet: s, area: { top: 0, left: 0, bottom: 2, right: 2 } }, { sheet: s, area: { top: 0, left: 4, bottom: 2, right: 6 } }];
    expect(consolidate({ sources, fn: 'sum', rowLabels: true, colLabels: true })).toEqual([
      [null, 'Q1', 'Q2', 'Q3'], ['Rome', 5, 6, null], ['Milan', 1, 12, 7], ['Turin', null, 3, 4],
    ]);
  });

  it('links to the sources with formulas, another sheet named, and follows them', () => {
    put([['a', 1], ['b', 2]], 0, 0);
    sheet.addSheet('Data 2');
    put([['b', 5], ['c', 6]], 0, 0);
    const [first, second] = model.sheets;
    sheet.switchSheet(first.id);
    const table = consolidate({ sources: [{ sheet: first, area: { top: 0, left: 0, bottom: 1, right: 1 } }, { sheet: second, area: { top: 0, left: 0, bottom: 1, right: 1 } }], fn: 'sum', rowLabels: true, link: true, here: first.name });
    expect(table).toEqual([['a', '=SUM($B$1)'], ['b', "=SUM($B$2,'Data 2'!$B$1)"], ['c', "=SUM('Data 2'!$B$2)"]]);
    sheet.writeTable(5, 0, table);
    expect(first.valueAt(6, 1)).toBe(7);
    sheet.switchSheet(second.id);
    sheet.setCell(0, 1, '50');
    expect(first.valueAt(6, 1)).toBe(52);
  });

  it('refuses no sources and unknown functions', () => {
    expect(() => consolidate({ sources: [] })).toThrow(/at least one/);
    expect(() => consolidate({ sources: [{ sheet: model.sheets[0], area: { top: 0, left: 0, bottom: 0, right: 0 } }], fn: 'median' })).toThrow(/median/);
  });
});
