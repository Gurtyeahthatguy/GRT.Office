// @vitest-environment jsdom
// The Detective's traces and the outline's groups, in the controller and through ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
});

describe('the Detective', () => {
  beforeEach(() => {
    sheet.setCell(0, 0, '2');
    sheet.setCell(1, 0, '3');
    sheet.setCell(2, 0, '=SUM(A1:A2)');
    sheet.setCell(2, 1, '=A3*2');
    sheet.setCell(2, 2, '=B3+1');
  });
  const arrows = () => sheet.detectiveOf().arrows;

  it('traces precedents one level at a time, a block drawn as a box', () => {
    sheet.select(2, 2);
    sheet.trace('precedents');
    expect(arrows()).toEqual([{ from: { row: 2, col: 1 }, area: null, to: { row: 2, col: 2 }, kind: 'precedent' }]);
    sheet.trace('precedents');
    sheet.trace('precedents');
    expect(arrows().map((a) => a.area)).toContainEqual({ top: 0, left: 0, bottom: 1, right: 0 });
    sheet.untrace('precedents');
    expect(arrows().length).toBe(2);
  });

  it('traces dependents, through a block, and takes every trace off at once', () => {
    sheet.select(0, 0);
    sheet.trace('dependents');
    expect(arrows()).toEqual([{ from: { row: 0, col: 0 }, to: { row: 2, col: 0 }, kind: 'dependent' }]);
    sheet.trace('dependents');
    expect(arrows().length).toBe(2);
    sheet.clearTraces();
    expect(arrows()).toEqual([]);
  });

  it('follows an error back to the cell it starts in, in red', () => {
    sheet.setCell(1, 0, '=1/0');
    sheet.select(2, 2);
    sheet.trace('error');
    expect(arrows().every((a) => a.kind === 'error')).toBe(true);
    expect(arrows().map((a) => a.to)).toEqual([{ row: 2, col: 2 }, { row: 2, col: 1 }, { row: 2, col: 0 }]);
  });

  it('follows each change while AutoRefresh is on, and waits for Refresh Traces when it is off', () => {
    sheet.select(2, 1);
    sheet.trace('precedents');
    sheet.setAutoRefresh(false);
    sheet.setCell(2, 1, '=A1');
    expect(arrows()[0].from).toEqual({ row: 2, col: 0 });
    sheet.refreshTraces();
    expect(arrows()[0].from).toEqual({ row: 0, col: 0 });
    sheet.setAutoRefresh(true);
    sheet.setCell(2, 1, '=A2');
    expect(arrows()[0].from).toEqual({ row: 1, col: 0 });
  });

  it('marks the values their rule refuses', () => {
    sheet.selectRange(0, 0, 1, 0);
    sheet.setValidation({ type: 'whole', op: '<', values: ['3'] });
    expect(sheet.markInvalid()).toBe(1);
    expect(sheet.detectiveOf().invalid).toEqual([{ row: 1, col: 0 }]);
  });

  it('draws the arrows over the cells without taking a click', async () => {
    document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
    const { GridView } = await import('../src/js/grid.js');
    const view = new GridView(document.getElementById('grid'), sheet);
    sheet.select(2, 2);
    sheet.trace('precedents');
    view.draw();
    const layer = document.querySelector('.detective-layer');
    expect(layer.querySelectorAll('line').length).toBe(1);
    expect(layer.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the outline', () => {
  beforeEach(() => {
    for (let r = 0; r < 4; r += 1) sheet.setCell(r, 0, String(r + 1));
    sheet.setCell(4, 0, '=SUM(A1:A4)');
  });
  const groups = () => model.sheet.groups;

  it('groups rows, nests a group inside, and refuses one crossing the edge of another', () => {
    sheet.selectRange(0, 0, 3, 999);
    expect(sheet.group('rows')).toBe(null);
    sheet.selectRange(1, 0, 2, 999);
    expect(sheet.group('rows')).toBe(null);
    sheet.selectRange(2, 0, 5, 999);
    expect(sheet.group('rows')).toMatch(/cross/);
    expect(groups().rows).toEqual([{ start: 0, end: 3 }, { start: 1, end: 2 }]);
  });

  it('hides and shows details, keeping an inner hidden group hidden when the outer one opens', () => {
    sheet.group('rows', { start: 0, end: 3 });
    sheet.group('rows', { start: 1, end: 2 });
    sheet.setGroupHidden('rows', { start: 1, end: 2 }, true);
    sheet.select(0, 0);
    sheet.hideDetails();
    expect([0, 1, 2, 3].map((r) => model.sheet.isHidden('row', r))).toEqual([true, true, true, true]);
    sheet.select(4, 0);
    sheet.showDetails();
    expect([0, 1, 2, 3].map((r) => model.sheet.isHidden('row', r))).toEqual([false, true, true, false]);
  });

  it('ungroups the innermost group and removes the whole outline, every line shown', () => {
    sheet.group('rows', { start: 0, end: 3 });
    sheet.group('rows', { start: 1, end: 2 });
    sheet.selectRange(1, 0, 1, 0);
    sheet.ungroup('rows');
    expect(groups().rows).toEqual([{ start: 0, end: 3 }]);
    sheet.setGroupHidden('rows', { start: 0, end: 3 }, true);
    sheet.removeOutline();
    expect(groups().rows).toEqual([]);
    expect(model.sheet.isHidden('row', 0)).toBe(false);
  });

  it('AutoOutline groups the rows a sum reads just above it', () => {
    expect(sheet.autoOutline()).toBe(1);
    expect(groups().rows).toEqual([{ start: 0, end: 3 }]);
  });

  it('moves with rows inserted above, and goes with the rows deleted', () => {
    sheet.group('rows', { start: 1, end: 2 });
    sheet.insertRows(0, 2);
    expect(groups().rows).toEqual([{ start: 3, end: 4 }]);
    sheet.deleteRows(3, 2);
    expect(groups().rows).toEqual([]);
  });

  it('draws the button after a group in the row header', async () => {
    document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
    const { GridView } = await import('../src/js/grid.js');
    sheet.group('rows', { start: 0, end: 3 });
    const view = new GridView(document.getElementById('grid'), sheet);
    view.draw();
    const button = document.querySelector('.row-head[data-row="4"] .outline-toggle');
    expect(button.textContent).toBe('−');
  });

  const outlined = () => {
    sheet.group('rows', { start: 0, end: 3 });
    sheet.group('rows', { start: 1, end: 2 });
    sheet.setGroupHidden('rows', { start: 1, end: 2 }, true);
    sheet.group('cols', { start: 1, end: 2 });
    return model.exportJSON();
  };

  it('goes through ODS as row and column groups, the hidden one shut', () => {
    const { entries } = writeOds(outlined());
    const content = entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<table:table-row-group><table:table-row');
    expect(content).toContain('<table:table-row-group table:display="false">');
    expect(content).toContain('<table:table-column-group>');
    const back = readOds(through(entries)).document.sheets[0];
    expect(back.groups).toEqual({ rows: [{ start: 0, end: 3 }, { start: 1, end: 2, hidden: true }], cols: [{ start: 1, end: 2 }] });
  });

  it('goes through XLSX as outline levels, the row after the shut group marked', () => {
    const { entries } = writeXlsx(outlined());
    const xml = entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data;
    expect(xml).toMatch(/<row r="2"[^>]*hidden="1"[^>]*outlineLevel="2"/);
    expect(xml).toMatch(/<row r="4"[^>]*collapsed="1"/);
    expect(xml).toContain('outlineLevelRow="2"');
    expect(xml).toMatch(/<col min="2"[^>]*outlineLevel="1"/);
    const back = readXlsx(through(entries)).document.sheets[0];
    expect(back.groups).toEqual({ rows: [{ start: 0, end: 3 }, { start: 1, end: 2, hidden: true }], cols: [{ start: 1, end: 2 }] });
  });
});
