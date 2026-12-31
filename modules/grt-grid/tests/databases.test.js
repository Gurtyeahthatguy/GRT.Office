// @vitest-environment jsdom
// Data › Define Range, Select Range, and More Filters › Advanced Filter, in the controller and through ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { criteriaTest } from '../src/js/data.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));
const DATA = [['Name', 'City', 'Sales'], ['Ann', 'Rome', '120'], ['Bob', 'Milan', '80'], ['Cid', 'Rome', '60'], ['Dee', 'Turin', '200'], ['Ann', 'Rome', '120'], ['eve', 'rome', '90']];
const area = { top: 0, left: 0, bottom: DATA.length - 1, right: 2 };

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
  DATA.forEach((row, r) => row.forEach((v, c) => sheet.setCell(r, c, v)));
});

/** Criteria from row 10, column E: labels then rows of conditions. */
function criteria(rows) {
  rows.forEach((row, r) => row.forEach((v, c) => { if (v !== '') sheet.setCell(10 + r, 4 + c, v); }));
  return { top: 10, left: 4, bottom: 10 + rows.length - 1, right: 4 + rows[0].length - 1 };
}

const shown = () => DATA.slice(1).map((row, i) => (model.sheets[0].filtered.has(i + 1) ? null : row[0])).filter(Boolean);

describe('Advanced Filter', () => {
  it('holds every condition of a row, and any row', () => {
    const c = criteria([['City', 'Sales'], ['Rome', '>100'], ['Turin', '']]);
    expect(sheet.advancedFilter({ area, criteria: c })).toBe(3);
    expect(shown()).toEqual(['Ann', 'Dee', 'Ann']);
    expect(model.sheets[0].filter.advanced.criteria).toEqual(c);
  });

  it('can be case sensitive, drop repeated rows, and copy what passes', () => {
    const c = criteria([['City'], ['Rome']]);
    expect(sheet.advancedFilter({ area, criteria: c })).toBe(4);
    expect(sheet.advancedFilter({ area, criteria: c, caseSensitive: true })).toBe(3);
    expect(sheet.advancedFilter({ area, criteria: c, caseSensitive: true, unique: true })).toBe(2);
    sheet.setFilter(null);
    expect(sheet.advancedFilter({ area, criteria: c, unique: true, copyTo: { row: 20, col: 0 } })).toBe(3);
    expect(model.sheets[0].valueAt(20, 0)).toBe('Name');
    expect([21, 22, 23].map((r) => model.sheets[0].valueAt(r, 0))).toEqual(['Ann', 'Cid', 'eve']);
    expect(model.sheets[0].valueAt(21, 2)).toBe(120);
    expect(model.sheets[0].filter).toBe(null);
  });

  it('refuses criteria that name no column of the data', () => {
    const c = criteria([['Town'], ['Rome']]);
    expect(() => criteriaTest(model.sheets[0], area, model.sheets[0], c)).toThrow(/Town/);
    expect(() => sheet.advancedFilter({ area, criteria: c })).toThrow(/Town/);
  });

  it('reads criteria from another sheet', () => {
    sheet.addSheet();
    const other = model.sheets[1];
    other.set(0, 0, { v: 'Sales' });
    other.set(1, 0, { v: '<70' });
    sheet.switchSheet(model.sheets[0].id);
    expect(sheet.advancedFilter({ area, criteria: { top: 0, left: 0, bottom: 1, right: 0 }, sheet: other.name })).toBe(1);
    expect(shown()).toEqual(['Cid']);
  });

  it('goes through ODS and XLSX, criteria and rows hidden', () => {
    const c = criteria([['City'], ['Rome']]);
    sheet.advancedFilter({ area, criteria: c, unique: true });
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('table:condition-source-range-address="Sheet1.E11:Sheet1.E12"');
    expect(content).toContain('table:display-duplicates="false"');
    const back = readOds(through(ods.entries)).document.sheets[0];
    expect(back.filter.advanced).toEqual({ criteria: c, unique: true });
    const xlsx = writeXlsx(model.exportJSON());
    const workbook = xlsx.entries.find((e) => e.name === 'xl/workbook.xml').data;
    expect(workbook).toContain('<definedName name="_xlnm.Criteria" localSheetId="0">Sheet1!$E$11:$E$12</definedName>');
    expect(xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data).not.toContain('<autoFilter');
    const again = readXlsx(through(xlsx.entries)).document.sheets[0];
    expect(again.filter.advanced.criteria).toEqual(c);
  });
});

describe('Define Range and Select Range', () => {
  it('names ranges once across the workbook, selects and deletes them', () => {
    expect(sheet.defineDatabase({ name: 'Sales', area })).toBe(true);
    expect(sheet.defineDatabase({ name: '1bad', area })).toBe(false);
    expect(sheet.databases.map((d) => d.name)).toEqual(['Sales']);
    expect(sheet.defineDatabase({ name: 'sales', area: { ...area, bottom: 3 }, header: false })).toBe(true);
    expect(sheet.databases).toHaveLength(1);
    expect(sheet.databases[0]).toMatchObject({ name: 'sales', header: false });
    sheet.select(15, 5);
    expect(sheet.selectDatabase('SALES')).toBe(true);
    expect(sheet.selection).toMatchObject({ top: 0, left: 0, bottom: 3, right: 2 });
    expect(sheet.deleteDatabase('sales')).toBe(true);
    expect(sheet.databases).toEqual([]);
  });

  it('moves with inserted rows and goes through ODS, with a loss in XLSX', () => {
    sheet.defineDatabase({ name: 'Sales', area, header: false });
    sheet.select(0, 0);
    sheet.insertRows(0, 2);
    const moved = model.sheets[0].databases[0].area;
    expect(moved).toEqual({ ...area, top: 2, bottom: area.bottom + 2 });
    const ods = writeOds(model.exportJSON());
    expect(ods.entries.find((e) => e.name === 'content.xml').data).toContain('table:name="Sales"');
    const back = readOds(through(ods.entries)).document.sheets[0];
    expect(back.databases).toEqual([{ name: 'Sales', area: moved, header: false }]);
    expect(writeXlsx(model.exportJSON()).losses.lines().join(' ')).toMatch(/database ranges/);
  });
});

describe('Ranges as typed', () => {
  it('reads a sheet name in either form', async () => {
    const { parsePlace } = await import('../src/js/database-dialogs.js');
    expect(parsePlace('H1:I3')).toEqual({ sheet: null, area: { top: 0, left: 7, bottom: 2, right: 8 } });
    expect(parsePlace('Sheet2!$A$1:$B$2')).toEqual({ sheet: 'Sheet2', area: { top: 0, left: 0, bottom: 1, right: 1 } });
    expect(parsePlace("'My data'!A1:B2").sheet).toBe('My data');
    expect(parsePlace('$Sheet2.$A$1:$B$2').sheet).toBe('Sheet2');
    expect(parsePlace('nonsense')).toBe(null);
  });
});
