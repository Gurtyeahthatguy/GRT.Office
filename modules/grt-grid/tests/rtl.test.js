// @vitest-environment jsdom
// Sheet › Right-To-Left: the grid mirrored with its cells turned back, kept in ODS and XLSX.

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { GridView } from '../src/js/grid.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const through = (entries) => decodeBlock(encodeBlock(entries));

describe('Sheet › Right-To-Left', () => {
  it('mirrors the grid and turns each cell back, and goes back with undo', () => {
    document.body.innerHTML = '<div id="grid" class="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.setCell(0, 0, 'a');
    sheet.setRightToLeft(true);
    const view = new GridView(document.getElementById('grid'), sheet);
    view.draw();
    expect(document.getElementById('grid').classList.contains('rtl')).toBe(true);
    expect(document.querySelector('.cell').style.transform).toMatch(/scaleX\(-1\)$/);
    expect(document.querySelector('.grid-column-header > *').style.transform).toMatch(/scaleX\(-1\)$/);
    sheet.step(-1);
    view.draw();
    expect(document.getElementById('grid').classList.contains('rtl')).toBe(false);
  });

  it('goes through ODS as a right-to-left table and XLSX as a right-to-left view', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.addSheet();
    sheet.setRightToLeft(true);
    const ods = writeOds(model.exportJSON());
    expect(ods.entries.find((e) => e.name === 'content.xml').data).toContain('style:writing-mode="rl-tb"');
    expect(readOds(through(ods.entries)).document.sheets.map((s) => Boolean(s.rightToLeft))).toEqual([false, true]);
    const xlsx = writeXlsx(model.exportJSON());
    expect(xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet2.xml').data).toContain('<sheetView rightToLeft="1"');
    expect(readXlsx(through(xlsx.entries)).document.sheets.map((s) => Boolean(s.rightToLeft))).toEqual([false, true]);
  });
});
