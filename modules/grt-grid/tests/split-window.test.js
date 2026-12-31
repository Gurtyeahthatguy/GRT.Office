// @vitest-environment jsdom
// View › Split Window: panes above and to the left that scroll on their own, kept in the .grt, ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel, cleanSplit } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { GridView } from '../src/js/grid.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const through = (entries) => decodeBlock(encodeBlock(entries));

function setUp() {
  document.body.innerHTML = '<div id="grid" class="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
  const grid = document.getElementById('grid');
  Object.defineProperty(grid, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid, 'clientWidth', { value: 600, configurable: true });
  const model = new GridModel();
  const sheet = new SheetController(model);
  for (let r = 0; r < 60; r += 1) sheet.setCell(r, 0, `r${r}`);
  const view = new GridView(grid, sheet);
  return { grid, model, sheet, view };
}

const placed = (node) => node.style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/).slice(1).map(Number);

describe('View › Split Window', () => {
  let env;
  beforeEach(() => { env = setUp(); });

  it('keeps only sound sizes and lines', () => {
    expect(cleanSplit(null)).toBe(null);
    expect(cleanSplit({ x: 0, y: 0 })).toBe(null);
    expect(cleanSplit({ x: -5, y: 40.4, top: 3, left: 9 })).toEqual({ x: 0, y: 40, top: 3, left: 0 });
    expect(cleanSplit({ x: 1e9, y: 'a', top: -1, left: 2.5 })).toEqual({ x: 20_000, y: 0, top: 0, left: 0 });
  });

  it('splits above the active cell, draws a top pane that turns on its own, and goes back with undo', () => {
    const { sheet, view, grid } = env;
    view.draw();
    sheet.select(4, 0);
    const here = view.splitHere();
    const rowTop = view.offsets.rows[4];
    expect(here).toEqual({ x: 0, y: rowTop, top: 0, left: 0 });
    sheet.setSplit(here);
    view.rebuildOffsets();
    view.draw();
    expect(grid.classList.contains('split')).toBe(true);
    expect(grid.querySelector('.split-bar.split-across')).not.toBe(null);
    expect(grid.querySelector('.split-bar.split-down')).toBe(null);
    // The top pane shows rows 0 to 3, the main pane the whole sheet below it.
    const top = [...grid.querySelectorAll('.cell[data-pane="top"]')].filter((n) => !n.hidden);
    expect(new Set(top.map((n) => Number(n.dataset.row)))).toEqual(new Set([0, 1, 2, 3]));
    const main = [...grid.querySelectorAll('.cell:not([data-pane])')].find((n) => !n.hidden && n.dataset.row === '0' && n.dataset.col === '0');
    expect(placed(main)[1]).toBe(rowTop);
    expect(view.offsetAt('rows', 0)).toBe(rowTop);
    expect(view.anchorAt(0, rowTop + 1)).toMatchObject({ row: 0, col: 0 });
    // The wheel turns the top pane alone.
    expect(view.scrollPane('top', 3, 0)).toBe(true);
    expect(sheet.sheet.split.top).toBe(3);
    const turned = [...grid.querySelectorAll('.cell[data-pane="top"]')].filter((n) => !n.hidden).map((n) => Number(n.dataset.row));
    expect(Math.min(...turned)).toBe(3);
    expect(view.scrollPane('', 3, 0)).toBe(false);
    sheet.step(-1);
    view.rebuildOffsets();
    view.draw();
    expect(sheet.sheet.split).toBe(null);
    expect(grid.querySelector('.split-bar')).toBe(null);
    expect(grid.querySelector('.cell[data-pane]:not([hidden])')).toBe(null);
  });

  it('cuts the last row of a pane at its edge and draws four panes when split both ways', () => {
    const { sheet, view, grid } = env;
    sheet.setSplit({ x: 150, y: 30, top: 0, left: 0 });
    view.rebuildOffsets();
    view.draw();
    const height = view.offsets.rows[1];
    const cut = [...grid.querySelectorAll('.cell[data-pane="top"]')].find((n) => !n.hidden && n.dataset.row === '1');
    expect(cut.style.clipPath.replace(/\b0px\b/g, '0')).toMatch(new RegExp(`^inset\\(0 0 ${height * 2 - 30}px( 0)?\\)$`));
    for (const pane of ['top', 'left', 'corner']) expect(grid.querySelector(`.cell[data-pane="${pane}"]:not([hidden])`)).not.toBe(null);
    expect(grid.querySelector('.cell.frozen-corner[data-pane="corner"]')).not.toBe(null);
    // The headers show the panes' own lines too.
    const heads = [...grid.querySelectorAll('.grid-row-header > *')].filter((n) => !n.hidden && n.dataset.row === '0');
    expect(heads.length).toBe(2);
  });

  it('is undone by freezing, and freezing is undone by splitting', () => {
    const { sheet } = env;
    sheet.freeze(2, 1);
    sheet.setSplit({ x: 0, y: 40, top: 0, left: 0 });
    expect(sheet.sheet.frozen).toEqual({ rows: 0, cols: 0 });
    expect(sheet.sheet.split).toEqual({ x: 0, y: 40, top: 0, left: 0 });
    sheet.freeze(3, 0);
    expect(sheet.sheet.split).toBe(null);
    expect(sheet.sheet.frozen).toEqual({ rows: 3, cols: 0 });
  });

  it('splits where frozen panes ended', () => {
    const { sheet, view } = env;
    sheet.freeze(2, 1);
    view.rebuildOffsets();
    expect(view.splitHere()).toEqual({ x: view.offsets.cols[1], y: view.offsets.rows[2], top: 0, left: 0 });
  });

  it('follows its first lines when rows are inserted above them, and is kept in the .grt', () => {
    const { sheet, model } = env;
    sheet.setSplit({ x: 0, y: 60, top: 5, left: 0 });
    sheet.select(1, 0);
    sheet.insertRows(1, 2);
    expect(sheet.sheet.split.top).toBe(7);
    const copy = new GridModel(JSON.parse(JSON.stringify(model.exportJSON())));
    expect(copy.sheets[0].split).toEqual(sheet.sheet.split);
  });

  it('goes through ODS and XLSX', () => {
    const { sheet, model } = env;
    sheet.setSplit({ x: 120, y: 45, top: 6, left: 2 });
    const ods = writeOds(model.exportJSON());
    const settings = ods.entries.find((e) => e.name === 'settings.xml').data;
    expect(settings).toContain('<config:config-item config:name="VerticalSplitMode" config:type="short">1</config:config-item>');
    expect(settings).toContain('<config:config-item config:name="HorizontalSplitPosition" config:type="int">120</config:config-item>');
    // The main pane starts after the lines the top and left panes fill, 45 px of rows from row 7 and 120 of columns from C.
    expect(settings).toContain('<config:config-item config:name="PositionBottom" config:type="int">8</config:config-item>');
    expect(settings).toContain('<config:config-item config:name="PositionRight" config:type="int">4</config:config-item>');
    expect(settings).toContain('xmlns:ooo="http://openoffice.org/2004/office"');
    expect(readOds(through(ods.entries)).document.sheets[0].split).toEqual({ x: 120, y: 45, top: 6, left: 2 });
    const xlsx = writeXlsx(model.exportJSON());
    const part = xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data;
    expect(part).toContain('<pane xSplit="1800" ySplit="675" topLeftCell="E9" activePane="bottomRight" state="split"/>');
    expect(readXlsx(through(xlsx.entries)).document.sheets[0].split).toEqual({ x: 120, y: 45, top: 6, left: 2 });
    // A frozen sheet still goes as one.
    sheet.freeze(1, 1);
    expect(readXlsx(through(writeXlsx(model.exportJSON()).entries)).document.sheets[0]).toMatchObject({ frozen: { rows: 1, cols: 1 } });
    expect(readXlsx(through(writeXlsx(model.exportJSON()).entries)).document.sheets[0].split).toBe(undefined);
  });
});
