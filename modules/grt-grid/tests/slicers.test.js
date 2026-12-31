// @vitest-environment jsdom
// Insert › Slicer and Timeline: buttons that filter a table or a pivot table, their choice kept in the filter itself.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { GridView } from '../src/js/grid.js';
import { shownText } from '../src/js/data.js';
import { isDateFormat } from '../src/js/format.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import {
  cleanSlicers, slicerItems, slicerChoice, timelinePeriods, timelineChoice, periodOf, serialOf, slicerFields, spanLabel,
} from '../src/js/slicers.js';

const ROWS = [
  ['North', 'Tea', 10, serialOf(2026, 0, 15)],
  ['South', 'Tea', 20, serialOf(2026, 1, 3)],
  ['North', 'Coffee', 30, serialOf(2026, 1, 20)],
  ['East', 'Coffee', 40, serialOf(2026, 3, 1)],
  ['South', 'Cocoa', 50, serialOf(2026, 5, 30)],
  ['North', 'Cocoa', 60, serialOf(2027, 0, 2)],
];

/** A sheet named Data with a table of sales: Region, Product, Amount and When, the dates shown as dates. */
function setUp() {
  const model = new GridModel();
  const sheet = new SheetController(model);
  sheet.renameSheet?.(sheet.sheetId, 'Data');
  model.sheets[0].name = 'Data';
  ['Region', 'Product', 'Amount', 'When'].forEach((h, c) => sheet.setCell(0, c, h));
  ROWS.forEach((row, r) => row.forEach((v, c) => sheet.setCell(r + 1, c, v)));
  sheet.select(1, 3);
  sheet.select(ROWS.length, 3, { extend: true });
  sheet.setNumberFormat('DD/MM/YYYY');
  sheet.select(1, 0);
  return { model, sheet };
}

const shownRows = (sheet) => ROWS.map((_, r) => r + 1).filter((r) => !sheet.sheet.filtered.has(r));

describe('Slicers on a table', () => {
  let env;
  beforeEach(() => { env = setUp(); });

  it('gives a table an AutoFilter, lists each value once, and filters with a click', () => {
    const { sheet } = env;
    const id = sheet.insertSlicer('slicer', 'Region');
    expect(sheet.sheet.filter.area).toEqual({ top: 0, left: 0, bottom: 6, right: 3 });
    const slicer = sheet.slicerById(id);
    expect(slicer).toMatchObject({ kind: 'slicer', field: 'Region', anchor: { row: 0, col: 5 } });
    let { items, filtered } = slicerItems(sheet, sheet.sheet, slicer);
    expect(items.map((i) => i.label)).toEqual(['East', 'North', 'South']);
    expect(filtered).toBe(false);
    sheet.setSlicerChoice(id, slicerChoice(items, 'North'));
    expect(shownRows(sheet)).toEqual([1, 3, 6]);
    ({ items } = slicerItems(sheet, sheet.sheet, slicer));
    sheet.setSlicerChoice(id, slicerChoice(items, 'South', { add: true }));
    expect(shownRows(sheet)).toEqual([1, 2, 3, 5, 6]);
    expect(sheet.sheet.filter.columns['0']).toEqual({ values: ['North', 'South'] });
    // Ctrl+click on a chosen one takes it away; taking the last away shows everything.
    ({ items } = slicerItems(sheet, sheet.sheet, slicer));
    sheet.setSlicerChoice(id, slicerChoice(items, 'North', { add: true }));
    expect(shownRows(sheet)).toEqual([2, 5]);
    ({ items } = slicerItems(sheet, sheet.sheet, slicer));
    expect(slicerChoice(items, 'South', { add: true })).toBe(null);
    sheet.setSlicerChoice(id, null);
    expect(shownRows(sheet)).toEqual([1, 2, 3, 4, 5, 6]);
    sheet.step(-1);
    expect(shownRows(sheet)).toEqual([2, 5]);
  });

  it('greys the items no row shows once the other columns are filtered', () => {
    const { sheet } = env;
    const region = sheet.insertSlicer('slicer', 'Region');
    const product = sheet.insertSlicer('slicer', 'Product');
    sheet.setSlicerChoice(product, ['Tea']);
    const { items } = slicerItems(sheet, sheet.sheet, sheet.slicerById(region));
    expect(items.map((i) => [i.label, i.empty])).toEqual([['East', true], ['North', false], ['South', false]]);
  });

  it('filters dates as they show, as the list of the AutoFilter offers them', () => {
    const { sheet } = env;
    const id = sheet.insertSlicer('slicer', 'When');
    const { items } = slicerItems(sheet, sheet.sheet, sheet.slicerById(id));
    expect(items[0].label).toBe('15/01/2026');
    expect(items.at(-1).label).toBe('02/01/2027');
    expect(shownText(sheet.sheet, 1, 3, sheet.model.styles)).toBe('15/01/2026');
    sheet.setSlicerChoice(id, ['15/01/2026']);
    expect(shownRows(sheet)).toEqual([1]);
  });

  it('offers a timeline only the columns of dates, and keeps the rows of the periods chosen', () => {
    const { sheet } = env;
    expect(slicerFields(sheet, Object.create(sheet.sheet, { filter: { value: { area: { top: 0, left: 0, bottom: 6, right: 3 }, columns: {} } } }), { kind: 'timeline' })).toEqual(['When']);
    const id = sheet.insertSlicer('timeline', 'When');
    const slicer = sheet.slicerById(id);
    let line = timelinePeriods(sheet, sheet.sheet, slicer);
    expect(line.periods.map((p) => p.label)).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026', 'Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026',
      'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027']);
    expect(line.label).toBe('All periods');
    const feb = line.periods[1];
    sheet.setTimelineSpan(id, timelineChoice(line.span, feb));
    expect(shownRows(sheet)).toEqual([2, 3]);
    line = timelinePeriods(sheet, sheet.sheet, slicer);
    expect(line.label).toBe('Feb 2026');
    sheet.setTimelineSpan(id, timelineChoice(line.span, line.periods[3], { extend: true }));
    expect(shownRows(sheet)).toEqual([2, 3, 4]);
    expect(timelinePeriods(sheet, sheet.sheet, slicer).label).toBe('Feb 2026 - Apr 2026');
    sheet.updateSlicer(id, { level: 'years' });
    expect(timelinePeriods(sheet, sheet.sheet, sheet.slicerById(id)).periods.map((p) => [p.label, p.chosen])).toEqual([['2026', true], ['2027', false]]);
    sheet.setTimelineSpan(id, null);
    expect(shownRows(sheet)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('is kept in the sheet, moves with rows put in above it, and goes when deleted while its filter stays', () => {
    const { sheet, model } = env;
    const id = sheet.insertSlicer('slicer', 'Product');
    sheet.setSlicerChoice(id, ['Tea']);
    sheet.updateSlicer(id, { width: 220, anchor: { row: 2, col: 6, dx: 4, dy: 0 } });
    sheet.insertRows(0, 2);
    expect(sheet.slicerById(id).anchor).toMatchObject({ row: 4, col: 6 });
    const copy = new GridModel(JSON.parse(JSON.stringify(model.toJSON())));
    expect(copy.sheets[0].slicers).toEqual(sheet.sheet.slicers);
    sheet.deleteSlicer(id);
    expect(sheet.sheet.slicers).toEqual([]);
    expect(sheet.sheet.filter.columns['1']).toEqual({ values: ['Tea'] });
  });
});

describe('Slicers on a pivot table', () => {
  it('filter the pivot table by its field, and the filter they added goes when they show everything', () => {
    const { sheet, model } = setUp();
    const { id: pivotId } = sheet.createPivot({ source: 'Data!$A$1:$D$7', rows: ['Region'], values: [{ field: 'Amount' }] });
    const out = model.sheets[1];
    const total = () => out.valueAt(out.pivots[0].area.bottom, out.pivots[0].area.left + 1);
    expect(total()).toBe(210);
    sheet.select(out.pivots[0].area.top, out.pivots[0].area.left);
    const id = sheet.insertSlicer('slicer', 'Product', { pivot: pivotId });
    const slicer = sheet.slicerById(id);
    const { items } = slicerItems(sheet, sheet.sheet, slicer);
    expect(items.map((i) => i.label)).toEqual(['Cocoa', 'Coffee', 'Tea']);
    sheet.setSlicerChoice(id, ['Tea', 'Cocoa']);
    expect(out.pivots[0].filters).toEqual([{ field: 'Product', values: ['Tea', 'Cocoa'], slicer: true }]);
    expect(total()).toBe(140);
    sheet.setSlicerChoice(id, null);
    expect(out.pivots[0].filters).toEqual([]);
    expect(total()).toBe(210);
    // A timeline keeps a span of dates, which the pivot table counts by.
    const line = sheet.insertSlicer('timeline', 'When', { pivot: pivotId });
    const periods = timelinePeriods(sheet, sheet.sheet, sheet.slicerById(line)).periods;
    sheet.setTimelineSpan(line, [periods[0].start, periods[2].end]);
    expect(out.pivots[0].filters[0]).toMatchObject({ field: 'When', range: { from: serialOf(2026, 0), to: serialOf(2026, 3) } });
    expect(total()).toBe(60);
    sheet.deletePivot(pivotId);
    expect(sheet.sheet.slicers).toEqual([]);
  });
});

describe('Slicer pieces', () => {
  it('keep only sound slicers', () => {
    expect(cleanSlicers([null, { id: 'a b', kind: 'slicer', field: 'X' }, { id: 'a', kind: 'chart', field: 'X' }, { id: 'a', kind: 'slicer', field: '' }])).toEqual([]);
    expect(cleanSlicers([{ id: 's1', kind: 'timeline', field: 'When', level: 'weeks', width: 5, anchor: { row: -1 } }])).toEqual([
      { id: 's1', kind: 'timeline', field: 'When', anchor: { row: 0, col: 0, dx: 0, dy: 0 }, width: 100, height: 124, level: 'months' },
    ]);
  });

  it('name periods and spans, and tell a date format', () => {
    expect(periodOf(serialOf(2026, 10, 5), 'quarters')).toEqual({ start: serialOf(2026, 9), end: serialOf(2027, 0), label: 'Q4 2026' });
    expect(periodOf(serialOf(2026, 10, 5), 'days').label).toBe('5 Nov 2026');
    expect(spanLabel([serialOf(2026, 0), serialOf(2027, 0)], 'quarters')).toBe('Q1 2026 - Q4 2026');
    expect(['DD/MM/YYYY', 'MMM YY', 'YYYY-MM-DD HH:MM', '[$-409]D MMMM YYYY'].map(isDateFormat)).toEqual([true, true, true, true]);
    expect(['HH:MM', 'MM:SS', '0.00', '[HH]:MM', '#,##0', null].map(isDateFormat)).toEqual([false, false, false, false, false, false]);
  });

  it('are drawn with a button for each item, pressed for what the filter keeps', () => {
    document.body.innerHTML = '<div id="grid" class="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
    const grid = document.getElementById('grid');
    Object.defineProperty(grid, 'clientHeight', { value: 400 });
    Object.defineProperty(grid, 'clientWidth', { value: 600 });
    const { sheet } = setUp();
    const id = sheet.insertSlicer('slicer', 'Region');
    const line = sheet.insertSlicer('timeline', 'When');
    sheet.setSlicerChoice(id, ['East']);
    const view = new GridView(grid, sheet);
    view.draw();
    const frame = grid.querySelector(`.slicer-frame[data-slicer="${id}"]`);
    expect([...frame.querySelectorAll('.slicer-item')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['East', 'true'], ['North', 'false'], ['South', 'false']]);
    expect(frame.querySelector('.slicer-clear').disabled).toBe(false);
    const timeline = grid.querySelector(`.slicer-frame[data-slicer="${line}"]`);
    expect(timeline.classList.contains('timeline')).toBe(true);
    expect(timeline.querySelectorAll('.timeline-period')).toHaveLength(13);
    expect(timeline.querySelector('.timeline-span').textContent).toBe('All periods');
    sheet.deleteSlicer(line);
    view.draw();
    expect(grid.querySelector(`.slicer-frame[data-slicer="${line}"]`)).toBe(null);
  });
});

const through = (entries) => decodeBlock(encodeBlock(entries));
const unzipped = (entries, name) => { const { data } = entries.find((e) => e.name === name); return typeof data === 'string' ? data : new TextDecoder().decode(data); };

describe('Slicers in files', () => {
  function filled() {
    const { model, sheet } = setUp();
    const table = sheet.insertSlicer('slicer', 'Region');
    sheet.setSlicerChoice(table, ['North']);
    const { id: pivotId } = sheet.createPivot({ source: 'Data!$A$1:$D$7', rows: ['Region'], values: [{ field: 'Amount' }] });
    const product = sheet.insertSlicer('slicer', 'Product', { pivot: pivotId });
    sheet.setSlicerChoice(product, ['Tea', 'Cocoa']);
    const line = sheet.insertSlicer('timeline', 'When', { pivot: pivotId });
    sheet.setTimelineSpan(line, [serialOf(2026, 0), serialOf(2026, 3)]);
    return { model, sheet };
  }

  it('keeps slicers and timelines in ODS for Grid, and the filters they set as LibreOffice keeps them', () => {
    const { model } = filled();
    const ods = writeOds(model.exportJSON());
    const content = unzipped(ods.entries, 'content.xml');
    expect(content).toContain('<table:data-pilot-member table:name="Coffee" table:display="false" table:show-details="true"/>');
    // The span of the first quarter of 2026 hides the later dates, named as their cells show them, as LibreOffice names them.
    expect(content.match(/table:name="([\d/]+)" table:display="false"/g)).toEqual(['01/04/2026', '30/06/2026', '02/01/2027'].map((d) => `table:name="${d}" table:display="false"`));
    expect(unzipped(ods.entries, 'settings.xml')).toContain('config:name="GrtSlicers"');
    const back = readOds(through(ods.entries)).document;
    expect(back.sheets.map((each) => each.slicers?.length)).toEqual([1, 2]);
    expect(back.sheets.map((each) => each.slicers)).toEqual(model.sheets.map((each) => each.slicers));
    expect(back.sheets[0].filter.columns['0']).toEqual({ values: ['North'] });
    const filters = back.sheets[1].pivots[0].filters;
    expect(filters.map((f) => [f.field, f.values])).toEqual([['Product', ['Tea', 'Cocoa']], ['When', ['46037', '46056', '46073']]]);
  });

  it('keeps the filters in XLSX as hidden items, and says the slicers stay in ODS only', () => {
    const { model } = filled();
    const xlsx = writeXlsx(model.exportJSON());
    expect(xlsx.losses.list().map((l) => l.what)).toContain('Slicers and timelines, which GRT keeps in ODS files only: the filters they set stay');
    const table = unzipped(xlsx.entries, 'xl/pivotTables/pivotTable1.xml');
    expect(table).toContain('multipleItemSelectionAllowed="1"');
    expect(table.match(/<item h="1" x="\d+"\/>/g)).toHaveLength(1 + 3);
    const back = readXlsx(through(xlsx.entries)).document;
    expect(back.sheets[1].pivots[0].filters.map((f) => [f.field, f.values])).toEqual([['Product', ['Tea', 'Cocoa']], ['When', ['46037', '46056', '46073']]]);
    expect(back.sheets[1].slicers).toBe(undefined);
  });

  it('counts the pivot table again by the filters it was opened with', () => {
    const { model } = filled();
    const copy = new GridModel(readOds(through(writeOds(model.exportJSON()).entries)).document);
    const sheet = new SheetController(copy);
    sheet.refreshPivots();
    const out = copy.sheets[1];
    expect(out.valueAt(out.pivots[0].area.bottom, out.pivots[0].area.left + 1)).toBe(10 + 20);
  });
});
