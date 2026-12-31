// @vitest-environment jsdom
// Format › AutoFormat Styles: the header, the bands, the first column and the totals, with what the dialog leaves out.

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';

describe('Format › AutoFormat Styles', () => {
  it('gives each part of the area its look, and goes back with undo', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.applyStyle('accent');
    sheet.selectRange(0, 0, 4, 3);
    expect(sheet.autoFormat('Box List Blue')).toBe(null);
    expect(sheet.styleAt(0, 1)).toMatchObject({ bg: '#2a6099', color: '#ffffff', bold: true, align: 'center' });
    expect(sheet.styleAt(1, 1)).toMatchObject({ bg: '#dee6ef', format: '#,##0.00' });
    expect(sheet.styleAt(2, 1).bg).toBe('#c9d7e8');
    expect(sheet.styleAt(2, 0)).toMatchObject({ bold: true });
    expect(sheet.styleAt(4, 2)).toMatchObject({ bg: '#2a6099', bold: true });
    sheet.step(-1);
    expect(sheet.styleAt(1, 1).bg).toBe(undefined);
  });

  it('leaves out what is unticked, and wants three rows and three columns', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.selectRange(0, 0, 3, 3);
    sheet.autoFormat('Default', { pattern: false, number: false });
    expect(sheet.styleAt(0, 1).bg).toBe(undefined);
    expect(sheet.styleAt(1, 1).format).toBe(undefined);
    expect(sheet.styleAt(1, 1).borders.top.color).toBe('#000000');
    sheet.selectRange(0, 0, 1, 5);
    expect(sheet.autoFormat('Default')).toMatch(/three rows/);
  });
});
