// @vitest-environment jsdom
// Insert › Sparkline and Format › Sparklines: groups, drawing, structure changes, ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { cleanSparklines, sparklineSvg, sparklineValues, sparklineScale, cleanSparklineLook } from '../src/js/sparklines.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));
const DATA = [[3, 5, 2, 8, 6], [-2, 4, -1, 3, 5], [1, 2, 3, 4, 5]];

beforeEach(() => {
  document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
  model = new GridModel();
  sheet = new SheetController(model);
  DATA.forEach((row, r) => row.forEach((v, c) => sheet.setCell(r, c, String(v))));
});

const insert = (look = {}) => sheet.insertSparklines({ source: { top: 0, left: 0, bottom: 2, right: 4 }, target: { top: 0, left: 5, bottom: 2, right: 5 }, look: cleanSparklineLook(look) });

describe('Insert › Sparkline', () => {
  it('splits the data a row to each cell, in one group, and Undo takes it back', () => {
    expect(insert({ type: 'column', negative: true })).toBe(null);
    const groups = model.sheets[0].sparklines;
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((i) => [i.row, i.col, i.area.top, i.area.bottom])).toEqual([[0, 5, 0, 0], [1, 5, 1, 1], [2, 5, 2, 2]]);
    sheet.step(-1);
    expect(model.sheets[0].sparklines).toEqual([]);
  });

  it('refuses data that does not match the cells', () => {
    expect(sheet.insertSparklines({ source: { top: 0, left: 0, bottom: 1, right: 4 }, target: { top: 0, left: 5, bottom: 2, right: 5 }, look: cleanSparklineLook({}) })).toMatch(/3 rows or columns/);
    expect(sheet.insertSparklines({ source: { top: 0, left: 0, bottom: 2, right: 4 }, target: { top: 0, left: 5, bottom: 0, right: 5 }, look: cleanSparklineLook({}) })).toMatch(/single row or column/);
  });

  it('moves with rows inserted above and follows a renamed sheet', () => {
    insert();
    sheet.select(0, 0);
    sheet.insertRows(0, 2);
    const items = model.sheets[0].sparklines[0].items;
    expect(items.map((i) => [i.row, i.area.top])).toEqual([[2, 2], [3, 3], [4, 4]]);
    const other = new GridModel();
    const second = new SheetController(other);
    second.addSheet('Data');
    other.sheets[0].sparklines = cleanSparklines([{ items: [{ row: 0, col: 0, area: { top: 0, left: 0, bottom: 0, right: 4 }, sheet: 'Data' }] }]);
    other.renameSheet(other.sheets[1].id, 'Numbers');
    expect(other.sheets[0].sparklines[0].items[0].sheet).toBe('Numbers');
  });

  it('groups, ungroups and deletes', () => {
    insert();
    sheet.selectRange(0, 5, 2, 5);
    sheet.ungroupSparklines();
    expect(model.sheets[0].sparklines).toHaveLength(3);
    sheet.selectRange(0, 5, 1, 5);
    sheet.groupSparklines();
    expect(model.sheets[0].sparklines.map((g) => g.items.length).sort()).toEqual([1, 2]);
    sheet.selectRange(2, 5, 2, 5);
    sheet.deleteSparklines();
    expect(model.sheets[0].sparklines).toHaveLength(1);
    sheet.selectRange(0, 5, 0, 5);
    sheet.deleteSparklineGroups();
    expect(model.sheets[0].sparklines).toEqual([]);
  });
});

describe('Drawing', () => {
  it('draws a line through each value and marks the high point', () => {
    const look = cleanSparklineLook({ high: true, colors: { high: '#ffc000' } });
    const values = sparklineValues(look, { top: 0, left: 0, bottom: 0, right: 4 }, (r, c) => DATA[0][c]);
    const svg = sparklineSvg(look, values, { width: 100, height: 20 });
    expect(svg.match(/<polyline/g)).toHaveLength(1);
    expect(svg.match(/,/g).length).toBeGreaterThanOrEqual(5);
    expect(svg).toContain('fill="#ffc000"');
  });

  it('draws columns from the axis, the negative ones in their colour, and win or loss bars', () => {
    const look = cleanSparklineLook({ type: 'column', negative: true });
    const svg = sparklineSvg(look, DATA[1], { width: 100, height: 20 });
    expect(svg.match(/<rect/g)).toHaveLength(5);
    expect(svg.match(/fill="#d00000"/g)).toHaveLength(2);
    const stacked = sparklineSvg(cleanSparklineLook({ type: 'stacked' }), [1, -1, 0, 2], { width: 100, height: 20 });
    expect(stacked.match(/<rect/g)).toHaveLength(3);
  });

  it('leaves a gap for an empty cell, and shares the scale in a group', () => {
    const look = cleanSparklineLook({});
    const values = sparklineValues(look, { top: 0, left: 0, bottom: 0, right: 2 }, (r, c) => [1, null, 3][c]);
    expect(values).toEqual([1, null, 3]);
    expect(sparklineSvg(look, values, { width: 60, height: 20 })).not.toContain('<polyline');
    const shared = cleanSparklineLook({ minAxis: 'group', maxAxis: 'group' });
    expect(sparklineScale(shared, [1, 2], [[1, 2], [0, 9]])).toEqual({ min: 0, max: 9 });
  });

  it('puts the picture in the cell on the sheet', async () => {
    insert();
    const { GridView } = await import('../src/js/grid.js');
    new GridView(document.getElementById('grid'), sheet).draw();
    expect(document.querySelectorAll('.cell[data-col="5"] svg.sparkline')).toHaveLength(3);
  });
});

describe('Files', () => {
  it('goes through ODS as LibreOffice writes it', () => {
    insert({ type: 'column', negative: true, minAxis: 'custom', manualMin: -5, lineWidth: 1.5 });
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('calcext:type="column"');
    expect(content).toContain('calcext:cell-address="Sheet1.F2" calcext:data-range="Sheet1.A2:Sheet1.E2"');
    expect(content).toContain('calcext:manual-min="-5"');
    const back = readOds(through(ods.entries)).document.sheets[0].sparklines;
    const again = cleanSparklines(back);
    expect(again).toEqual(model.sheets[0].sparklines);
  });

  it('goes through XLSX in the x14 extension', () => {
    insert({ markers: true, empty: 'zero', colors: { series: '#00b050' } });
    const xlsx = writeXlsx(model.exportJSON());
    const part = xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data;
    expect(part).toContain('<x14:sparkline><xm:f>Sheet1!$A$1:$E$1</xm:f><xm:sqref>F1</xm:sqref></x14:sparkline>');
    expect(part).toContain('<x14:colorSeries rgb="FF00B050"/>');
    const back = readXlsx(through(xlsx.entries)).document.sheets[0].sparklines;
    expect(cleanSparklines(back)).toEqual(model.sheets[0].sparklines);
  });
});
