// @vitest-environment jsdom
// Format › Theme and Format › Spreadsheet Theme: colours and fonts given to the built-in styles, kept in ODS.

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { chartSpec } from '../src/js/charts.js';
import { COLOR_THEMES } from '../src/js/themes.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const ocean = COLOR_THEMES.find((t) => t.name === 'Ocean');

describe('Format › Theme', () => {
  it('recolours the accents and the charts, and goes back with undo', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.setTheme(ocean);
    expect(model.styles.accent1.bg).toBe(ocean.colors.accent1);
    expect(model.styles.accent1.color).toBe('#ffffff');
    const spec = chartSpec({ type: 'bar', series: [{ values: 'A1:A2' }, { values: 'B1:B2', color: '#123456' }] }, sheet.engine, model);
    expect(spec.series.map((s) => s.color)).toEqual([ocean.colors.accent1, '#123456']);
    sheet.step(-1);
    expect(model.theme).toBe(null);
    expect(model.styles.accent1.bg).toBe('#000000');
  });

  it('goes through ODS as LibreOffice writes it, and XLSX says it stays behind', () => {
    const model = new GridModel();
    new SheetController(model).setTheme(ocean);
    const ods = writeOds(model.exportJSON());
    const styles = ods.entries.find((e) => e.name === 'styles.xml').data;
    expect(styles).toContain('<loext:theme loext:name="Office"><loext:theme-colors loext:name="Ocean"><loext:color loext:name="dark1" loext:color="#000000"/>');
    const back = new GridModel(readOds(decodeBlock(encodeBlock(ods.entries))).document);
    expect(back.theme).toEqual(model.theme);
    expect(writeXlsx(model.exportJSON()).losses.lines().join()).toMatch(/colour theme/);
  });

  it('gives the built-in styles one set of fonts and colours', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    expect(sheet.applySheetTheme('Serif')).toBe(true);
    expect(model.styles.normal.font).toBe('Liberation Serif');
    expect(model.styles.header.bg).toBe('#f3ead8');
    sheet.applySheetTheme('Default');
    expect(model.styles.normal.font).toBe(undefined);
    expect(model.styles.header.bg).toBe('#eeeeee');
    expect(sheet.applySheetTheme('Nothing')).toBe(false);
  });
});
