/** Quattro Pro notebooks, built here record by record as Quattro Pro for Windows writes them. */

import { describe, it, expect } from 'vitest';
import { readQuattro } from '../src/js/core/formats/quattro.js';
import { readOldSheet } from '../src/js/core/formats/old-sheets.js';

const u16 = (n) => [n & 0xff, (n >> 8) & 0xff];
const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const record = (op, body) => [...u16(op), ...u16(body.length), ...body];
const file = (...records) => Uint8Array.from(records.flat());
const head = (col, row, attribute = 0) => [col, 0, ...u16(row), ...u16(attribute << 3)];
const bof = () => record(0x0000, u16(0x1002));
const font = (size, flags, face) => record(0x00cf, [...u16(size), ...u16(flags), ...ascii(face.padEnd(32, '\0'))]);
const attribute = (align, fontIndex) => record(0x00ce, [0, align, ...u16(0), fontIndex]);

describe('Quattro Pro for Windows', () => {
  it('reads pages, values, labels, looks and formula results', () => {
    const bytes = file(
      bof(),
      font(10, 0, 'Arial'), font(14, 0x01 | 0x02, 'Times New Roman'),
      attribute(0, 1), attribute(0x02 | 0x08 | 0x80, 2),
      record(0x00ca, []),
      record(0x000f, [...head(0, 0, 2), 0x27, ...ascii('Total'), 0]),
      record(0x000d, [...head(1, 0), ...u16(-3 & 0xffff)]),
      record(0x000e, [...head(2, 0, 1), ...f64(2.5)]),
      record(0x000c, [...head(3, 0, 2)]),
      record(0x0010, [...head(4, 0), ...f64(7.5), ...u16(0), ...u16(3), 1, 2, 3]),
      record(0x00cb, []),
      record(0x00ca, []),
      record(0x000f, [...head(0, 4), 0x27, 0xe9, ...ascii('t'), 0]),
      record(0x00cb, []),
      record(0x0001, []),
    );
    const { document, losses } = readQuattro(bytes, { name: 'Accounts' });
    expect(document.sheets.map((s) => s.name)).toEqual(['A', 'B']);
    const [a, b] = document.sheets;
    expect(a.cells['0,0'].v).toBe('Total');
    expect(document.styles[a.cells['0,0'].s]).toEqual({ align: 'center', valign: 'middle', wrap: true, bold: true, italic: true, size: 14, font: 'Times New Roman' });
    expect(a.cells['0,1']).toEqual({ v: -3 });
    expect(a.cells['0,2'].v).toBe(2.5);
    expect(document.styles[a.cells['0,2'].s]).toEqual({ size: 10, font: 'Arial' });
    expect(a.cells['0,3'].v).toBeUndefined();
    expect(a.cells['0,4']).toEqual({ v: 7.5 });
    expect(b.cells['4,0'].v).toBe('ét');
    expect(losses.lines()).toEqual(['Quattro Pro formulas, kept as their results']);
  });

  it('names a notebook of one page after its file', () => {
    const { document } = readQuattro(file(bof(), record(0x00ca, []), record(0x000e, [...head(0, 0), ...f64(1)]), record(0x00cb, []), record(0x0001, [])), { name: 'Prices' });
    expect(document.sheets[0].name).toBe('Prices');
  });

  it('hands a notebook of Quattro Pro for DOS to the Lotus reader', async () => {
    const dos = file(record(0x0000, u16(0x5120)), record(0x000e, [0xff, ...u16(0), ...u16(0), ...f64(5)]), record(0x0001, []));
    const { document } = await readOldSheet('wq1', { bytes: async () => dos, name: 'Old' }, { readOds: null });
    expect(document.sheets[0]).toMatchObject({ name: 'Old', cells: { '0,0': { v: 5 } } });
  });
});

describe('Quattro Pro files that are damaged or hostile', () => {
  it('refuses what is not a notebook', () => {
    expect(() => readQuattro(Uint8Array.from(ascii('not a notebook')))).toThrow('not a Quattro Pro notebook');
    expect(() => readQuattro(file(bof(), record(0x000e, [...head(0, 0), ...f64(1)]), record(0x0001, [])))).toThrow('not a Quattro Pro');
    expect(() => readQuattro(new Uint8Array(65 * 1024 * 1024))).toThrow('too large');
  });

  it('keeps what comes before a cut and skips cells too short or past the sheet', () => {
    const whole = file(bof(), record(0x00ca, []), record(0x000e, [...head(0, 0), ...f64(1)]), record(0x000e, [...head(0, 1), ...f64(2)]), record(0x0001, []));
    const { document, losses } = readQuattro(whole.subarray(0, whole.length - 8));
    expect(document.sheets[0].cells).toEqual({ '0,0': { v: 1 } });
    expect(losses.lines()).toEqual(['The end of the file is missing; what comes before it is kept']);
    const odd = readQuattro(file(bof(), record(0x00ca, []), record(0x000e, [0, 0, 1]), record(0x00ce, [1]), record(0x000d, [...head(0, 0, 999), ...u16(4)]), record(0x0001, [])));
    expect(odd.document.sheets[0].cells).toEqual({ '0,0': { v: 4 } });
  });

  it('stops at 256 pages', () => {
    const pages = Array.from({ length: 300 }, () => [...record(0x00ca, []), ...record(0x00cb, [])]).flat();
    const { document, losses } = readQuattro(file(bof(), pages, record(0x0001, [])));
    expect(document.sheets).toHaveLength(256);
    expect(losses.lines()).toEqual(['Pages past 256, left out (44)']);
  });
});
