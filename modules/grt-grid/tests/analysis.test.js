// @vitest-environment jsdom
// Data › Statistics: each tool's table of formulas, worked out by the engine and checked against known results.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { analysisTable, groupsOf } from '../src/js/analysis.js';

let model;
let sheet;

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
});

/** Puts columns of numbers from A1, a label on top of each. */
function columns(data) {
  data.forEach(([label, values], c) => {
    sheet.setCell(0, c, label);
    values.forEach((v, r) => sheet.setCell(r + 1, c, String(v)));
  });
  return { top: 0, bottom: Math.max(...data.map(([, v]) => v.length)), left: 0, right: data.length - 1 };
}

/** Writes a tool's table at a place and gives back a reader of its values by label. */
function run(tool, area, options = {}, at = { row: 0, col: 10 }) {
  const table = analysisTable(tool, { area, at, labels: true, labelAt: (r, c) => model.sheets[0].valueAt(r, c), valueAt: (r, c) => model.sheets[0].valueAt(r, c), ...options });
  table.forEach((row, r) => row.forEach((v, c) => { if (v !== null && v !== undefined) sheet.setCell(at.row + r, at.col + c, String(v)); }));
  const value = (r, c) => model.sheets[0].valueAt(at.row + r, at.col + c);
  const find = (label, c = 1) => {
    const r = table.findIndex((row) => row[0] === label);
    if (r < 0) throw new Error(`No row ${label}`);
    return value(r, c);
  };
  return { table, value, find };
}

describe('Data › Statistics', () => {
  it('reads the groups by columns or rows, the labels apart', () => {
    const area = { top: 0, bottom: 3, left: 0, right: 1 };
    expect(groupsOf(area, { labels: true, labelAt: (r, c) => `L${c}` }).map((g) => [g.name, g.area.top])).toEqual([['L0', 1], ['L1', 1]]);
    expect(groupsOf(area, { by: 'rows' }).length).toBe(4);
  });

  it('describes each column as Calc does', () => {
    const area = columns([['x', [2, 4, 4, 4, 5, 5, 7, 9]]]);
    const { find } = run('descriptive', area);
    expect(find('Mean')).toBe(5);
    expect(find('Median')).toBe(4.5);
    expect(find('Mode')).toBe(4);
    expect(find('Variance')).toBeCloseTo(32 / 7, 10);
    expect(find('Standard Error')).toBeCloseTo(Math.sqrt(32 / 7 / 8), 10);
    expect(find('Range')).toBe(7);
    expect(find('Count')).toBe(8);
    expect(find('Sum')).toBe(40);
  });

  it('works out a single-factor ANOVA', () => {
    const area = columns([['A', [6, 8, 4, 5, 3, 4]], ['B', [8, 12, 9, 11, 6, 8]], ['C', [13, 9, 11, 8, 7, 12]]]);
    const { find } = run('anova', area);
    expect(find('Between Groups', 1)).toBeCloseTo(84, 9);
    expect(find('Within Groups', 1)).toBeCloseTo(68, 9);
    expect(find('Within Groups', 2)).toBe(15);
    expect(find('Between Groups', 4)).toBeCloseTo(42 / (68 / 15), 9);
    expect(find('Between Groups', 5)).toBeCloseTo(0.00240, 4);
    expect(find('Total', 1)).toBeCloseTo(152, 9);
  });

  it('works out a two-factor ANOVA without replication', () => {
    const area = columns([['A', [1, 2, 3]], ['B', [2, 4, 5]], ['C', [4, 5, 9]]]);
    const { find } = run('anova', area, { factor: 'two' });
    // Grand mean 35/9; rows means 7/3, 11/3, 17/3; columns 2, 11/3, 6.
    const g = 35 / 9;
    const rows = 3 * [7 / 3, 11 / 3, 17 / 3].reduce((s, m) => s + (m - g) ** 2, 0);
    const cols = 3 * [2, 11 / 3, 6].reduce((s, m) => s + (m - g) ** 2, 0);
    expect(find('Rows')).toBeCloseTo(rows, 9);
    expect(find('Columns')).toBeCloseTo(cols, 9);
    const total = [1, 2, 3, 2, 4, 5, 4, 5, 9].reduce((s, v) => s + (v - g) ** 2, 0);
    expect(find('Total')).toBeCloseTo(total, 9);
    expect(find('Error')).toBeCloseTo(total - rows - cols, 9);
  });

  it('gives correlation and covariance matrices, the lower half filled', () => {
    const area = columns([['x', [1, 2, 3, 4]], ['y', [2, 4, 6, 8.5]]]);
    const { value } = run('correlation', area);
    expect(value(1, 1)).toBeCloseTo(1, 12);
    expect(value(2, 1)).toBeGreaterThan(0.99);
    expect(value(1, 2)).toBe(null);
    const cov = run('covariance', area, {}, { row: 20, col: 10 });
    expect(cov.value(1, 1)).toBeCloseTo(1.25, 12);
  });

  it('smooths a series and averages it over a moving window', () => {
    const area = columns([['x', [10, 20, 30, 40]]]);
    const smoothed = run('smoothing', area, { smoothing: 0.5 });
    expect([2, 3, 4, 5].map((r) => smoothed.value(r, 0))).toEqual([10, 10, 15, 22.5]);
    const moving = run('moving', area, { interval: 3 }, { row: 0, col: 14 });
    expect(moving.value(1, 0)).toBe('#N/A');
    expect(moving.value(3, 0)).toBe(20);
    expect(moving.value(4, 0)).toBe(30);
  });

  it('fits a linear, a logarithmic and a power regression', () => {
    const x = [1, 2, 3, 4, 5];
    const area = columns([['x', x], ['y', x.map((v) => 3 + 2 * v)]]);
    const linear = run('regression', area);
    expect(linear.find('Intercept')).toBeCloseTo(3, 9);
    expect(linear.find('x')).toBeCloseTo(2, 9);
    expect(linear.find('R²')).toBeCloseTo(1, 9);
    expect(linear.find('Observations')).toBe(5);

    model = new GridModel();
    sheet = new SheetController(model);
    const power = columns([['x', x], ['y', x.map((v) => 4 * v ** 1.5)]]);
    const fitted = run('regression', power, { model: 'power' });
    expect(fitted.find('x')).toBeCloseTo(1.5, 9);
    expect(Math.exp(fitted.find('Intercept'))).toBeCloseTo(4, 9);
    const log = run('regression', power, { model: 'logarithmic' }, { row: 0, col: 20 });
    expect(log.find('Observations')).toBe(5);
    expect(typeof log.find('x')).toBe('number');
  });

  it('runs the paired t-test, the F-test and the z-test', () => {
    const area = columns([['before', [200, 190, 210, 220, 205]], ['after', [195, 185, 207, 210, 204]]]);
    const t = run('ttest', area);
    expect(t.find('Observed Mean Difference')).toBeCloseTo(4.8, 9);
    expect(t.find('df')).toBe(4);
    // The differences are 5, 5, 3, 10, 1: standard deviation 3.3466.
    expect(t.find('t Stat')).toBeCloseTo(4.8 / (Math.sqrt(11.2) / Math.sqrt(5)), 9);
    sheet.setCell(30, 0, '=T.TEST(A2:A6,B2:B6,2,1)');
    expect(t.find('P (T<=t) two-tail')).toBeCloseTo(model.sheets[0].valueAt(30, 0), 12);

    const f = run('ftest', area, {}, { row: 0, col: 20 });
    expect(f.find('F')).toBeCloseTo(f.find('Variance', 1) / f.find('Variance', 2), 12);
    sheet.setCell(31, 0, '=F.TEST(A2:A6,B2:B6)');
    expect(f.find('P two-tail')).toBeCloseTo(model.sheets[0].valueAt(31, 0), 9);

    const z = run('ztest', area, {}, { row: 0, col: 30 });
    expect(z.find('z Critical two-tail')).toBeCloseTo(1.959964, 5);
    expect(z.find('z')).toBeCloseTo(4.8 / Math.sqrt(z.find('Known Variance', 1) / 5 + z.find('Known Variance', 2) / 5), 9);
  });

  it('tests independence with chi-square and its expected table', () => {
    const area = columns([['yes', [20, 30]], ['no', [30, 20]]]);
    const { find, value } = run('chisquare', area);
    expect(find('df')).toBe(1);
    expect(value(7, 0)).toBe(25);
    // Chi-square 4 on one degree of freedom.
    expect(find('Test Statistic')).toBeCloseTo(4, 6);
    expect(find('P-value')).toBeCloseTo(0.0455, 4);
  });

  it('gives the Fourier transform, and samples', () => {
    const area = columns([['x', [1, 2, 3, 4]]]);
    const { value } = run('fourier', area);
    expect(value(2, 0)).toBe(10);
    expect(value(3, 0)).toBeCloseTo(-2, 12);
    expect(value(3, 1)).toBeCloseTo(2, 12);
    const periodic = analysisTable('sampling', { area, at: { row: 0, col: 0 }, labels: true, labelAt: () => 'x', valueAt: (r, c) => model.sheets[0].valueAt(r, c), method: 'periodic', period: 2 });
    expect(periodic).toEqual([['x'], [2], [4]]);
    const random = analysisTable('sampling', { area, at: { row: 0, col: 0 }, labels: true, labelAt: () => 'x', valueAt: (r, c) => model.sheets[0].valueAt(r, c), size: 3, random: () => 0.5 });
    expect(new Set(random.slice(1).flat()).size).toBe(3);
  });

  it('names another sheet in its references, and refuses what it cannot do', () => {
    const area = { top: 0, bottom: 2, left: 0, right: 0 };
    const t = analysisTable('descriptive', { area, at: { row: 0, col: 0 }, sheetName: 'Data 2024', here: 'Results' });
    expect(t[1][1]).toBe("=AVERAGE('Data 2024'!$A$1:$A$3)");
    expect(() => analysisTable('ttest', { area, at: { row: 0, col: 0 } })).toThrow(/two variables/);
    expect(() => analysisTable('regression', { area: { top: 0, bottom: 2, left: 0, right: 1 }, at: { row: 0, col: 0 }, by: 'rows' })).toThrow(/columns/);
  });
});

describe('Writing a tool\'s table', () => {
  it('writes it in one step that Undo takes back, and counts what it would cover', () => {
    sheet.setCell(0, 0, '1');
    sheet.setCell(1, 0, '2');
    expect(sheet.filledIn(0, 0, [[null, null]])).toBe(1);
    expect(sheet.filledIn(5, 5, [['x']])).toBe(0);
    sheet.writeTable(5, 5, [['Mean', '=AVERAGE($A$1:$A$2)']]);
    expect(model.sheets[0].valueAt(5, 6)).toBe(1.5);
    sheet.step(-1);
    expect(model.sheets[0].valueAt(5, 6)).toBe(null);
    expect(model.sheets[0].valueAt(1, 0)).toBe(2);
  });
});
