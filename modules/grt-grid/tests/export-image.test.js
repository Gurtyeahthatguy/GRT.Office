// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { areaSvg } from '../src/js/printing.js';
import { encodeWebp } from '../src/js/core/draw/webp.js';

describe('Export as Image', () => {
  it('draws the cells of an area with their looks, borders and charts, and no grid', () => {
    const model = new GridModel({
      version: 1, type: 'grid', charts: [],
      styles: { head: { bold: true, bg: '#ffcc00', borders: { bottom: { width: 2, color: '#112233' } } } },
      sheets: [{ name: 'S', cols: { 1: { w: 150 } }, rows: {}, cells: { '0,0': { v: 'Name', s: 'head' }, '0,1': { v: 2.5 }, '1,0': { v: 'a < b & "c"' }, '5,5': { v: 'far' } } }],
    });
    const sheet = model.sheets[0];
    const chart = { sheetId: sheet.id, x: 10, y: 5, width: 40, height: 20, svg: '<svg width="40" height="20"><rect width="40" height="20" fill="#abcdef"/></svg>' };
    const picture = areaSvg(sheet, model.styles, { top: 0, left: 0, bottom: 1, right: 1 }, [chart]);
    expect(picture.width).toBe(sheet.columnWidth(0) + 150);
    expect(picture.height).toBe(sheet.rowHeight(0) + sheet.rowHeight(1));
    expect(picture.svg).toContain('fill="#ffcc00"');
    expect(picture.svg).toContain('stroke="#112233" stroke-width="2"');
    expect(picture.svg).toContain('font-weight="bold"');
    expect(picture.svg).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(picture.svg).toContain('#abcdef');
    expect(picture.svg).not.toContain('far');
    expect(new DOMParser().parseFromString(picture.svg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
  });

  it('writes WebP as a RIFF file holding one lossless picture', () => {
    const data = new Uint8Array(3 * 2 * 4).fill(255);
    const bytes = encodeWebp({ width: 3, height: 2, data });
    const text = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 16)).toBe('WEBPVP8L');
    expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(bytes.length - 8);
    expect(bytes[20]).toBe(0x2f);
    expect(() => encodeWebp({ width: 20000, height: 1, data: new Uint8Array(80000) })).toThrow(/16384/);
  });
});
