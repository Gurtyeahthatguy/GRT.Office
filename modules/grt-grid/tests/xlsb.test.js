// @vitest-environment jsdom
// Excel binary workbooks built here record by record, read back as LibreOffice reads the same records.

import { describe, it, expect } from 'vitest';
import { readXlsb } from '../src/js/core/formats/xlsb.js';
import { Package } from '../src/js/core/package.js';

// Records: a type and a length, each in groups of seven bits, then the bytes.

const sevenBit = (n, most) => {
  const out = [];
  for (let i = 0; i < most; i += 1) {
    const b = n & 0x7f;
    n >>>= 7;
    out.push(n ? b | 0x80 : b);
    if (!n) break;
  }
  return out;
};
const record = (type, ...parts) => {
  const body = parts.flat();
  return [...sevenBit(type, 2), ...sevenBit(body.length, 4), ...body];
};
const u8 = (n) => [n & 255];
const u16 = (n) => [n & 255, (n >> 8) & 255];
const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
const wide = (text) => [...u32(text.length), ...[...text].flatMap((c) => u16(c.charCodeAt(0)))];
const rgb = (hex) => [0x05, 0, 0, 0, parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 0xff];
const auto = [0x01, 0, 0, 0, 0, 0, 0, 0];
const formula = (tokens, extra = []) => [...u32(tokens.length), ...tokens, ...u32(extra.length), ...extra];
const cell = (col, style) => [...u32(col), ...u32(style)];
const row = (r, { height = 300, flags = 0 } = {}) => record(0, u32(r), u32(0), u16(height), u8(0), u8(flags), u8(0), u32(0));
const rkInt = (n) => (n << 2) | 2;

// Formula tokens, as BIFF12 lays them.
const ref = (r, c, rowRel = true, colRel = true) => [...u32(r), ...u16(c | (rowRel ? 0x8000 : 0) | (colRel ? 0x4000 : 0))];
const ptgRef = (r, c, rowRel, colRel) => [0x44, ...ref(r, c, rowRel, colRel)];
const ptgArea = (r1, r2, c1, c2) => [0x25, ...u32(r1), ...u32(r2), ...u16(c1 | 0xc000), ...u16(c2 | 0xc000)];
const ptgInt = (n) => [0x1e, ...u16(n)];
const ptgStr = (text) => [0x17, ...u16(text.length), ...[...text].flatMap((c) => u16(c.charCodeAt(0)))];
const funcVar = (count, index) => [0x42, count, ...u16(index)];

const XML = (body) => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`);
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relsXml = (items) => XML(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
  .map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${RELS}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);

function workbook({ book, sheets, styles = [], strings = [], sheetRels = {}, extra = {} }) {
  const entries = new Map([
    ['_rels/.rels', relsXml([['rId1', 'officeDocument', 'xl/workbook.bin']])],
    ['xl/_rels/workbook.bin.rels', relsXml([
      ...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.bin`]),
      ['rIdS', 'styles', 'styles.bin'], ['rIdT', 'sharedStrings', 'sharedStrings.bin'],
    ])],
    ['xl/workbook.bin', new Uint8Array(book)],
    ['xl/styles.bin', new Uint8Array(styles)],
    ['xl/sharedStrings.bin', new Uint8Array(strings.flatMap((s) => record(19, u8(0), wide(s))))],
  ]);
  sheets.forEach((sheet, i) => entries.set(`xl/worksheets/sheet${i + 1}.bin`, new Uint8Array(sheet)));
  for (const [i, rels] of Object.entries(sheetRels)) entries.set(`xl/worksheets/_rels/sheet${Number(i) + 1}.bin.rels`, relsXml(rels));
  for (const [name, bytes] of Object.entries(extra)) entries.set(name, new Uint8Array(bytes));
  return new Package(entries);
}

const bundle = (name, i, state = 0) => record(156, u32(state), u32(i + 1), wide(`rId${i + 1}`), wide(name));
const SELF = [...record(353), ...record(357), ...record(362, u32(2), u32(0), u32(0), u32(0), u32(0), u32(1), u32(1)), ...record(354)];

const STYLES = [
  ...record(44, u16(164), wide('yyyy-mm-dd')),
  ...record(43, u16(220), u16(0), u16(400), u16(0), u8(0), u8(2), u8(0), u8(0), auto, u8(0), wide('Calibri')),
  ...record(43, u16(280), u16(2), u16(700), u16(0), u8(1), u8(2), u8(0), u8(0), rgb('C00000'), u8(0), wide('Georgia')),
  ...record(45, u32(0), auto, auto),
  ...record(45, u32(0), auto, auto),
  ...record(45, u32(1), rgb('FFFF00'), auto),
  ...record(46, u8(0), u8(0), u8(0), auto, u8(0), u8(0), auto, u8(0), u8(0), auto, u8(0), u8(0), auto, u8(0), u8(0), auto),
  ...record(46, u8(0), u8(0), u8(0), auto, u8(2), u8(0), rgb('0000FF'), u8(0), u8(0), auto, u8(0), u8(0), auto, u8(0), u8(0), auto),
  ...record(626),
  ...record(47, u16(0xffff), u16(0), u16(0), u16(0), u16(0), u8(0), u8(0), u16(0x1010), u8(0), u8(0)),
  ...record(627),
  ...record(617),
  // 0: the default; 1: bold red Georgia 14, yellow, a medium blue bottom border, centred and wrapped, unlocked; 2: a date.
  ...record(47, u16(0), u16(0), u16(0), u16(0), u16(0), u8(0), u8(0), u16(0x1010), u8(0), u8(0)),
  ...record(47, u16(0), u16(0), u16(1), u16(2), u16(1), u8(0), u8(0), u16(0x0002 | 0x0008 | 0x0040), u8(0), u8(0)),
  ...record(47, u16(0), u16(164), u16(0), u16(0), u16(0), u8(0), u8(0), u16(0x1010), u8(0), u8(0)),
  ...record(618),
  ...record(48, u32(0), u16(1), u8(0), u8(0xff), wide('Normal')),
];

describe('Excel binary workbooks', () => {
  it('reads values of every kind, looks, widths, merges, panes, protection, links, notes and names', () => {
    const book = [
      ...record(131), ...record(153, u32(0)), ...record(143), ...bundle('Data', 0), ...bundle('Other', 1, 1), ...record(144), ...SELF,
      // A workbook name for Data!$A$1:$A$3.
      ...record(39, u32(0), u8(0), u32(0xffffffff), wide('Prices'), formula([0x3b, ...u16(0), ...u32(0), ...u32(2), ...u16(0), ...u16(0)])),
      ...record(132),
    ];
    const data = [
      ...record(129), ...record(147, new Array(19).fill(0)),
      ...record(137, u16(0x20), new Array(28).fill(0)),
      ...record(151, f64(1), f64(2), u32(2), u32(1), u32(3), u8(1)),
      ...record(60, u32(1), u32(1), u32(20 * 256), u32(0), u16(0)),
      ...record(60, u32(3), u32(3), u32(10 * 256), u32(0), u16(1)),
      ...record(145),
      ...row(0),
      ...record(2, cell(0, 0), u32(rkInt(-7))),
      ...record(2, cell(1, 0), u32(rkInt(1234) | 1)),
      ...record(5, cell(2, 1), f64(0.1)),
      ...record(7, cell(3, 0), u32(0)),
      ...record(6, cell(4, 0), wide('inline')),
      ...row(1, { height: 600, flags: 0x20 }),
      ...record(4, cell(0, 0), u8(1)),
      ...record(3, cell(1, 0), u8(0x07)),
      ...record(5, cell(2, 2), f64(45292)),
      // Short cells, each in the column after the one before.
      ...record(18, u32(0), u32(1)),
      ...record(13, u32(0), u32(rkInt(5))),
      ...row(2, { flags: 0x10 }),
      // =SUM(A1:B2), =Other!$A$1, =IF(A2,"yes","no"), =CHOOSE(2,"a","b").
      ...record(9, cell(0, 0), f64(1223), u16(0), formula([...ptgArea(0, 1, 0, 1), ...funcVar(1, 4)])),
      ...record(9, cell(1, 0), f64(0), u16(0), formula([0x5a, ...u16(1), ...ref(0, 0, false, false)])),
      ...record(8, cell(2, 0), wide('yes'), u16(0), formula([...ptgRef(1, 0), 0x19, 0x02, ...u16(0), ...ptgStr('yes'), 0x19, 0x08, ...u16(0), ...ptgStr('no'), 0x19, 0x08, ...u16(0), ...funcVar(3, 1)])),
      ...record(8, cell(3, 0), wide('b'), u16(0), formula([...ptgInt(2), 0x19, 0x04, ...u16(1), ...u16(4), ...u16(10), ...ptgStr('a'), 0x19, 0x08, ...u16(0), ...ptgStr('b'), 0x19, 0x08, ...u16(0), ...funcVar(3, 100)])),
      // =Prices, a name; =IFERROR(1/0,0), a function Excel 2007 numbers.
      ...record(9, cell(4, 0), f64(0), u16(0), formula([0x43, ...u32(1)])),
      ...record(9, cell(5, 0), f64(0), u16(0), formula([...ptgInt(1), ...ptgInt(0), 0x06, ...ptgInt(0), 0x41, ...u16(481)])),
      // A shared formula over C4:C5, each cell its left neighbour doubled; its record comes after its first cell.
      ...row(3),
      ...record(9, cell(2, 0), f64(0), u16(0), formula([0x01, ...u32(3)], u32(2))),
      ...record(427, u32(3), u32(4), u32(2), u32(2), formula([0x4c, ...u32(0), ...u16(0x3fff | 0xc000), ...ptgInt(2), 0x05])),
      ...row(4),
      ...record(9, cell(2, 0), f64(0), u16(0), formula([0x01, ...u32(3)], u32(2))),
      // An array formula over E5:E6 with a constant array.
      ...record(9, cell(4, 0), f64(1), u16(0), formula([0x01, ...u32(4)], u32(4))),
      ...record(426, u32(4), u32(5), u32(4), u32(4), u8(0), formula([0x60, ...new Array(14).fill(0)], [...u32(2), ...u32(1), 0, ...f64(1), 1, ...u16(1), ...u16(0x78)])),
      ...row(5),
      ...record(9, cell(4, 0), f64(0), u16(0), formula([0x01, ...u32(4)], u32(4))),
      ...record(146),
      ...record(535, u16(0xcc3d), u32(1), u32(1), u32(1), u32(0), u32(1), u32(1), u32(1), u32(1), u32(1), u32(1), u32(1), u32(0), u32(1), u32(1), u32(1), u32(0)),
      ...record(177, u32(1)), ...record(176, u32(6), u32(7), u32(0), u32(2)), ...record(178),
      ...record(494, u32(0), u32(0), u32(4), u32(4), wide('rId9'), wide(''), wide(''), wide('')),
      ...record(130),
    ];
    const other = [...record(129), ...record(145), ...row(0), ...record(5, cell(0, 0), f64(42)), ...record(146), ...record(130)];
    const comments = [
      ...record(628), ...record(630), ...record(632, wide('')), ...record(631), ...record(633),
      ...record(635, u32(0), u32(1), u32(1), u32(0), u32(0), new Array(16).fill(0)), ...record(637, u8(0), wide('Check this')), ...record(636),
      ...record(634), ...record(629),
    ];
    const pkg = workbook({
      book, sheets: [data, other], styles: STYLES, strings: ['shared', 'short'],
      sheetRels: { 0: [['rId9', 'hyperlink', 'https://example.org/', true], ['rIdC', 'comments', '../comments1.bin']] },
      extra: { 'xl/comments1.bin': comments },
    });
    const { document, losses } = readXlsb(pkg);
    const [sheet, second] = document.sheets;
    const v = (r, c) => sheet.cells[`${r},${c}`]?.v;
    const f = (r, c) => sheet.cells[`${r},${c}`]?.f;
    expect(sheet.name).toBe('Data');
    expect(second).toMatchObject({ name: 'Other', hidden: true });
    expect([v(0, 0), v(0, 1), v(0, 2), v(0, 3), v(0, 4)]).toEqual([-7, 12.34, 0.1, 'shared', 'inline']);
    expect([v(1, 0), v(1, 1), v(1, 2), v(1, 3), v(1, 4)]).toEqual([true, '#DIV/0!', 45292, 'short', 5]);
    expect([f(2, 0), f(2, 1), f(2, 2), f(2, 3), f(2, 4), f(2, 5)])
      .toEqual(['=SUM(A1:B2)', '=Other!$A$1', '=IF(A2,"yes","no")', '=CHOOSE(2,"a","b")', '=Prices', '=IFERROR(1/0,0)']);
    expect([f(3, 2), f(4, 2)]).toEqual(['=B4*2', '=B5*2']);
    // The array's other cells lose their cached values, so Grid works them out again.
    expect(sheet.cells['4,4']).toEqual({ v: 1, f: '={1;"x"}' });
    expect(sheet.cells['5,4']).toBeUndefined();
    expect(document.names).toEqual({ PRICES: '=Data!$A$1:$A$3' });
    expect(sheet.frozen).toEqual({ rows: 2, cols: 1 });
    expect(sheet.rightToLeft).toBe(true);
    expect(sheet.cols[1]).toEqual({ w: 145 });
    expect(sheet.cols[3]).toEqual({ hidden: true });
    expect(sheet.rows[1]).toEqual({ h: 40 });
    expect(sheet.rows[2]).toEqual({ hidden: true });
    expect(sheet.merges).toEqual([{ top: 6, left: 0, bottom: 7, right: 2 }]);
    expect(sheet.protection).toEqual({
      lock: { legacy: 'CC3D' },
      allow: { selectLocked: true, selectUnlocked: true, formatCells: true, formatColumns: false, formatRows: false, insertColumns: false, insertRows: false,
        insertLinks: false, deleteColumns: false, deleteRows: false, sort: false, autoFilter: false, pivotTables: false },
    });
    expect(sheet.cells['0,4'].l).toBe('https://example.org/');
    expect(sheet.cells['1,0'].n).toBe('Check this');
    const look = document.styles[sheet.cells['0,2'].s];
    expect(look).toMatchObject({ bold: true, italic: true, color: '#c00000', font: 'Georgia', size: 14, bg: '#ffff00', align: 'center', wrap: true, underline: true });
    expect(look.borders.bottom).toMatchObject({ color: '#0000ff' });
    expect(document.styles[sheet.cells['1,2'].s].format).toBe('yyyy-mm-dd');
    expect(losses.lines()).toEqual([]);
  });

  it('keeps values where a formula has parts GRT does not read, and opens damaged parts as far as they go', () => {
    const book = [...bundle('Sheet1', 0), ...record(353), ...record(355, wide('rId7')), ...record(362, u32(1), u32(0), u32(0), u32(0)), ...record(354)];
    const sheet = [
      ...record(145), ...row(0),
      // A function number no Excel has, and a reference into another file.
      ...record(9, cell(0, 0), f64(3), u16(0), formula([...ptgInt(1), 0x41, ...u16(9999)])),
      ...record(9, cell(1, 0), f64(4), u16(0), formula([0x5a, ...u16(0), ...ref(0, 0)])),
      // A cell record cut short, then one whose length runs past the part's end.
      ...record(5, cell(2, 0)),
      ...record(5, cell(3, 0), f64(8)),
      ...[5, 0x7f, 1, 2, 3],
    ];
    const { document, losses } = readXlsb(workbook({ book, sheets: [sheet] }));
    const cells = document.sheets[0].cells;
    expect(cells['0,0']).toEqual({ v: 3 });
    expect(cells['0,1']).toEqual({ v: 4 });
    expect(cells['0,3']).toEqual({ v: 8 });
    expect(losses.lines().map((line) => line.replace(/ \(\d+\)$/, ''))).toEqual(expect.arrayContaining([
      'Formulas with parts GRT does not read, kept as their values', 'References to other files, kept as their values',
      'Records too short to read, left out', 'The end of a damaged part, left out',
    ]));
    // A workbook whose sheets cannot be found opens on an empty one, as in LibreOffice.
    const lost = readXlsb(workbook({ book: bundle('Gone', 5), sheets: [] }));
    expect(lost.document.sheets).toEqual([{ name: 'Gone', cells: {}, cols: {}, rows: {}, frozen: null }]);
    expect(() => readXlsb(new Package(new Map()))).toThrow('not an Excel binary workbook');
  });
});
