// @vitest-environment jsdom
// View › Sheet Views: filters and sorting kept under a name, while the file keeps the sheet as Default shows it.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { cleanSheetViews, noteOrder, movesBack } from '../src/js/sheet-views.js';
import { sheetViewsDialog } from '../src/js/sheet-view-dialog.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const PEOPLE = [
  ['Name', 'City', 'Score', 'Double'],
  ['Ada', 'Turin', 9, '=C2*2'],
  ['Bob', 'Milan', 7, '=C3*2'],
  ['Cleo', 'Turin', 8, '=C4*2'],
  ['Dan', 'Rome', 6, '=C5*2'],
];

function open(rows = PEOPLE) {
  const cells = {};
  rows.forEach((line, r) => line.forEach((v, c) => {
    if (v !== null) cells[`${r},${c}`] = typeof v === 'string' && v.startsWith('=') ? { f: v } : { v };
  }));
  const model = new GridModel({ version: 1, sheets: [{ name: 'S', cells }] });
  const sheet = new SheetController(model, { onChange: () => {} });
  sheet.select(1, 0);
  const column = (c) => Array.from({ length: rows.length }, (_, r) => sheet.sheet.valueAt(r, c));
  const shown = () => Array.from({ length: rows.length - 1 }, (_, i) => i + 1).filter((r) => !sheet.sheet.filtered.has(r)).map((r) => sheet.sheet.valueAt(r, 0));
  return { model, sheet, column, shown };
}

const AREA = { top: 0, left: 0, bottom: 4, right: 3 };
const through = (entries) => decodeBlock(encodeBlock(entries));

describe('Sheet views', () => {
  let env;
  beforeEach(() => { env = open(); });

  it('keep their own filter and sort, and Default comes back as it was', () => {
    const { sheet, column, shown } = env;
    sheet.setFilter(AREA);
    sheet.setFilterColumn(1, { values: ['Turin', 'Milan'] });
    expect(shown()).toEqual(['Ada', 'Bob', 'Cleo']);
    const id = sheet.newSheetView('Mine');
    expect(sheet.sheet.activeSheetView.id).toBe(id);
    // The new view starts from what Default showed; its changes are its own.
    expect(shown()).toEqual(['Ada', 'Bob', 'Cleo']);
    sheet.setFilterColumn(1, { values: ['Turin'] });
    sheet.sort({ area: AREA, keys: [{ index: 2, order: 1 }], header: true });
    expect(column(0)).toEqual(['Name', 'Dan', 'Bob', 'Cleo', 'Ada']);
    expect(column(3)).toEqual(['Double', 12, 14, 16, 18]);
    expect(shown()).toEqual(['Cleo', 'Ada']);
    sheet.showSheetView(null);
    expect(column(0)).toEqual(['Name', 'Ada', 'Bob', 'Cleo', 'Dan']);
    expect(sheet.sheet.formulaAt(2, 3)).toBe('=C3*2');
    expect(shown()).toEqual(['Ada', 'Bob', 'Cleo']);
    expect(sheet.sheet.sheetViews[0]).toMatchObject({ name: 'Mine', filter: { columns: { 1: { values: ['Turin'] } } }, sort: { keys: [{ index: 2, order: 1 }] } });
    // Shown again, the view sorts and filters as it did.
    sheet.showSheetView(id);
    expect(column(0)).toEqual(['Name', 'Dan', 'Bob', 'Cleo', 'Ada']);
    expect(shown()).toEqual(['Cleo', 'Ada']);
  });

  it('keep what is typed in a view, which goes back with its row', () => {
    const { sheet, column } = env;
    sheet.newSheetView('By score');
    sheet.sort({ area: AREA, keys: [{ index: 2, order: -1 }], header: true });
    expect(column(0)).toEqual(['Name', 'Ada', 'Cleo', 'Bob', 'Dan']);
    sheet.setCell(2, 0, 'Clara');
    sheet.sort({ area: AREA, keys: [{ index: 0, order: 1 }], header: true });
    expect(column(0)).toEqual(['Name', 'Ada', 'Bob', 'Clara', 'Dan']);
    sheet.showSheetView(null);
    expect(column(0)).toEqual(['Name', 'Ada', 'Bob', 'Clara', 'Dan']);
    expect(column(2)).toEqual(['Score', 9, 7, 8, 6]);
  });

  it('are saved as Default shows the sheet, and come back from Grid ODS', () => {
    const { sheet, model, column } = env;
    sheet.setFilter(AREA);
    const id = sheet.newSheetView('Low first');
    sheet.sort({ area: AREA, keys: [{ index: 2, order: 1 }], header: true });
    sheet.setFilterColumn(1, { values: ['Turin'] });
    const json = sheet.documentJSON();
    expect([1, 2, 3, 4].map((r) => json.sheets[0].cells[`${r},0`].v)).toEqual(['Ada', 'Bob', 'Cleo', 'Dan']);
    expect(json.sheets[0].filter.columns).toEqual({});
    expect(json.sheets[0].activeSheetView).toBe(undefined);
    expect(json.sheets[0].filteredRows).toBe(undefined);
    // The view shown here is as it was.
    expect(column(0)).toEqual(['Name', 'Dan', 'Bob', 'Cleo', 'Ada']);
    expect(sheet.sheet.activeSheetView.id).toBe(id);
    const ods = writeOds(sheet.documentJSON());
    const back = readOds(through(ods.entries)).document.sheets[0];
    expect(back.sheetViews).toEqual(sheet.sheet.sheetViews);
    const again = new SheetController(new GridModel(readOds(through(ods.entries)).document), { onChange: () => {} });
    expect(again.sheet.activeSheetView).toBe(null);
    again.showSheetView(id);
    expect(Array.from({ length: 5 }, (_, r) => again.sheet.valueAt(r, 0))).toEqual(['Name', 'Dan', 'Bob', 'Cleo', 'Ada']);
    expect([...again.sheet.filtered].sort()).toEqual([1, 2]);
    expect(writeXlsx(sheet.documentJSON()).losses.list().map((l) => l.what)).toContain('Named sheet views, which GRT keeps in ODS files only: the sheet is saved as Default shows it');
    expect(model.sheets[0].activeSheetView.id).toBe(id);
  });

  it('come undone in one step, and deleting the one shown shows Default', () => {
    const { sheet, column } = env;
    const id = sheet.newSheetView('Mine');
    sheet.sort({ area: AREA, keys: [{ index: 0, order: -1 }], header: true });
    expect(column(0)).toEqual(['Name', 'Dan', 'Cleo', 'Bob', 'Ada']);
    sheet.step(-1);
    expect(column(0)).toEqual(['Name', 'Ada', 'Bob', 'Cleo', 'Dan']);
    sheet.step(1);
    sheet.renameSheetView(id, 'Backwards');
    expect(sheet.sheet.sheetViews[0].name).toBe('Backwards');
    sheet.deleteSheetView(id);
    expect(sheet.sheet.sheetViews).toEqual([]);
    expect(sheet.sheet.activeSheetView).toBe(null);
    expect(column(0)).toEqual(['Name', 'Ada', 'Bob', 'Cleo', 'Dan']);
  });

  it('keep the view order when rows are put in, and only sound views from a file', () => {
    const { sheet, column } = env;
    sheet.newSheetView('Mine');
    sheet.sort({ area: AREA, keys: [{ index: 0, order: -1 }], header: true });
    sheet.insertRows(2, 1);
    sheet.showSheetView(null);
    expect(column(0)).toEqual(['Name', 'Dan', null, 'Cleo', 'Bob']);
    expect(cleanSheetViews([{ id: 'a b', name: 'x' }, { id: 'v1', name: '  ' }, { id: 'v2', name: 'Fine', sort: { area: AREA, keys: [{ index: -1 }] } }]))
      .toEqual([{ id: 'v2', name: 'Fine', filter: null, sort: null }]);
  });

  it('note each sort as the rows it moved, to put them back', () => {
    const orders = noteOrder([], { left: 0, right: 3 }, [{ from: 1, to: 3 }, { from: 2, to: 1 }, { from: 3, to: 2 }]);
    noteOrder(orders, { left: 0, right: 3 }, [{ from: 3, to: 1 }, { from: 1, to: 3 }, { from: 2, to: 2 }]);
    expect(orders).toHaveLength(1);
    expect(movesBack(orders[0])).toEqual([{ from: 2, to: 3 }, { from: 3, to: 2 }]);
  });
});

describe('The Sheet Views window', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="hidden"><div id="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div class="actions"><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div></div>`;
  });
  const toasts = [];
  const toast = (text) => toasts.push(text);
  const press = (id) => document.querySelector(`[data-choice="${id}"]`).click();

  it('makes a view by name, then shows Default again', async () => {
    const { sheet } = open();
    let done = sheetViewsDialog(sheet, toast);
    document.querySelector('[data-field="name"]').value = 'Turin only';
    press('new');
    await done;
    expect(sheet.sheet.sheetViews.map((v) => v.name)).toEqual(['Turin only']);
    expect(toasts.at(-1)).toBe('Turin only made and shown: filters and sorting are now its own');
    done = sheetViewsDialog(sheet, toast);
    expect([...document.querySelectorAll('[data-field="view"]')].map((r) => [r.value === '' ? 'Default' : 'view', r.checked])).toEqual([['Default', false], ['view', true]]);
    document.querySelector('[data-field="view"][value=""]').checked = true;
    press('show');
    await done;
    expect(sheet.sheet.activeSheetView).toBe(null);
    expect(toasts.at(-1)).toBe('Default shown');
  });
});

describe('what a view must not lose', () => {
  it('a formula that has no cell to read where the view puts its row', () => {
    const { sheet } = open([['Name', 'Score', 'Before'], ['Cleo', 8, null], ['Bob', 7, null], ['Ada', 9, '=B1&B3']]);
    sheet.newSheetView('Mine');
    sheet.sort({ area: { top: 0, left: 0, bottom: 3, right: 2 }, keys: [{ index: 0, order: 1 }], header: true });
    expect(sheet.sheet.formulaAt(1, 2)).toBe('=#REF!&B1');
    expect(sheet.documentJSON('grt').sheets[0].cells['3,2'].f).toBe('=B1&B3');
    expect(Object.keys(sheet.documentJSON('grt').sheets[0].cells['3,2']).sort()).toEqual(['f', 'v']);
    sheet.showSheetView(null);
    expect(sheet.sheet.formulaAt(3, 2)).toBe('=B1&B3');
    expect(sheet.sheet.valueAt(3, 2)).toBe('Score7');
  });

  it('a formula written in the view over one it had moved', () => {
    const { sheet } = open([['Name', 'Score', 'Before'], ['Cleo', 8, null], ['Bob', 7, null], ['Ada', 9, '=B1']]);
    sheet.newSheetView('Mine');
    sheet.sort({ area: { top: 0, left: 0, bottom: 3, right: 2 }, keys: [{ index: 0, order: 1 }], header: true });
    sheet.setCell(1, 2, '=B2*2');
    sheet.showSheetView(null);
    expect(sheet.sheet.formulaAt(3, 2)).toBe('=B4*2');
  });

  it('an advanced filter, on Default and in the file', () => {
    const { sheet } = open([['Name', 'City'], ['Ada', 'Turin'], ['Bob', 'Milan'], [null, null], ['City', null], ['Turin', null]]);
    sheet.advancedFilter({ area: { top: 0, left: 0, bottom: 2, right: 1 }, criteria: { top: 4, left: 0, bottom: 5, right: 0 } });
    expect([...sheet.sheet.filtered]).toEqual([2]);
    const view = sheet.newSheetView('Mine');
    expect([...sheet.sheet.filtered]).toEqual([2]);
    expect(sheet.documentJSON('export').sheets[0].filteredRows).toEqual([2]);
    const saved = new SheetController(new GridModel(JSON.parse(JSON.stringify(sheet.documentJSON('grt')))));
    expect(saved.showSheetView(view)).toBe(true);
    expect([...saved.sheet.filtered]).toEqual([2]);
    sheet.showSheetView(null);
    expect([...sheet.sheet.filtered]).toEqual([2]);
  });
});
