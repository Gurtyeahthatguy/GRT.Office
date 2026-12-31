/** Lotus 1-2-3 worksheets, built here record by record as 1-2-3 Release 1A, 2 and 3 write them. */

import { describe, it, expect } from 'vitest';
import { readLotus, lotusFormula, lotusKind, smallNumber, extendedFloat } from '../src/js/core/formats/lotus.js';
import { readOldSheet, OLD_SHEET_EXTENSIONS } from '../src/js/core/formats/old-sheets.js';

const u16 = (n) => [n & 0xff, (n >> 8) & 0xff];
const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const record = (op, body) => [...u16(op), ...u16(body.length), ...body];
const file = (...records) => Uint8Array.from(records.flat());
const bof = (version = 0x0406) => record(0x0000, u16(version));
const eof = () => record(0x0001, []);
const at = (col, row) => [...u16(col), ...u16(row)];
const number = (col, row, n, format = 0xff) => record(0x000e, [format, ...at(col, row), ...f64(n)]);
const integer = (col, row, n, format = 0xff) => record(0x000d, [format, ...at(col, row), ...u16(n)]);
const text = (col, row, t, format = 0xff) => record(0x000f, [format, ...at(col, row), ...ascii(t), 0]);
const formula = (col, row, result, code, format = 0xff) => record(0x0010, [format, ...at(col, row), ...f64(result), ...u16(code.length), ...code]);
const ref = (col, row) => [0x01, ...u16(col), ...u16(row)];
const rel = (offset) => 0x8000 | (offset & 0x3fff);
const relCol = (offset) => 0x8000 | (offset & 0xff);
const range = (c1, r1, c2, r2) => [0x02, ...u16(c1), ...u16(r1), ...u16(c2), ...u16(r2)];
const int = (n) => [0x05, ...u16(n)];

describe('Lotus 1-2-3 Release 2', () => {
  it('reads values, labels, formats, formulas, widths and names', () => {
    const bytes = file(
      bof(),
      record(0x0008, [...u16(0), 15]),
      text(0, 0, "'Item"), text(1, 0, '"Price'), text(2, 0, '^Mid'),
      integer(0, 1, 42), number(1, 1, 12.5, 0x22), number(2, 1, 0.25, 0xb1),
      number(3, 1, 32874, 0xf2), number(4, 1, 1234.5, 0xc2), number(5, 1, 7, 0x7f),
      // B3 = B2*2 with a relative reference, C3 = @SUM(A2..C2), D3 = (A2+B2)*$C$2
      formula(1, 2, 25, [...ref(relCol(0), rel(-1)), ...int(2), 0x0b, 0x03]),
      formula(2, 2, 54.75, [...range(0, 1, 2, 1), 0x50, 1, 0x03]),
      formula(3, 2, 13.6875, [...ref(relCol(-3), rel(-1)), ...ref(relCol(-2), rel(-1)), 0x09, 0x04, ...ref(2, 1), 0x0b, 0x03]),
      // E3 = @IF(A2>10#AND#B2<20,"big","small") with its string result after it
      formula(4, 2, NaN, [...ref(0, 1), ...int(10), 0x13, ...ref(1, 1), ...int(20), 0x12, 0x14, 0x06, ...ascii('big'), 0, 0x06, ...ascii('small'), 0, 0x3b, 0x03]),
      record(0x0033, [0xff, ...at(4, 2), ...ascii('big'), 0]),
      record(0x000b, [...ascii('PRICES'), ...Array(10).fill(0), ...u16(1), ...u16(1), ...u16(2), ...u16(1)]),
      eof(),
      number(0, 9, 99),
    );
    expect(lotusKind(bytes)).toBe('wk1');
    const { document, losses } = readLotus(bytes, { name: 'Budget' });
    const sheet = document.sheets[0];
    const cell = (r, c) => sheet.cells[`${r},${c}`];
    const look = (r, c) => document.styles[cell(r, c)?.s] ?? {};
    expect(sheet.name).toBe('Budget');
    expect(cell(0, 0).v).toBe('Item');
    expect(look(0, 0).align).toBeUndefined();
    expect([cell(0, 1).v, look(0, 1).align, look(0, 2).align]).toEqual(['Price', 'right', 'center']);
    expect(cell(1, 0).v).toBe(42);
    expect(look(1, 1).format).toBe('"$"#,##0.00;("$"#,##0.00)');
    expect(look(1, 1).unlocked).toBe(true);
    expect(look(1, 2).format).toBe('0.0%');
    expect([cell(1, 3).v, look(1, 3).format]).toEqual([32874, 'dd-mmm-yy']);
    expect(look(1, 4).format).toBe('#,##0.00;(#,##0.00)');
    expect(look(1, 5).format).toBeUndefined();
    expect(cell(2, 1)).toMatchObject({ f: '=B2*2', v: 25 });
    expect(cell(2, 2).f).toBe('=SUM($A$2:$C$2)');
    expect(cell(2, 3).f).toBe('=(A2+B2)*$C$2');
    expect(cell(2, 4)).toMatchObject({ f: '=IF(AND($A$2>10,$B$2<20),"big","small")', v: 'big' });
    expect(sheet.cols[0].w).toBe(110);
    expect(document.names).toEqual({ PRICES: '=Budget!$B$2:$C$2' });
    expect(cell(9, 0)).toBeUndefined();
    expect(losses.lines()).toEqual([]);
  });

  it('turns 1-2-3 functions into what Grid calls them, offsets counted from one', () => {
    const cell = { row: 4, col: 2 };
    const fn = (code) => lotusFormula(Uint8Array.from([...code, 0x03]), cell, 'wk1');
    const a1 = ref(0, 0);
    const b1 = ref(1, 0);
    expect(fn([...a1, ...range(0, 0, 1, 9), ...int(1), 0x55])).toBe('=VLOOKUP($A$1,$A$1:$B$10,2)');
    expect(fn([...range(0, 0, 3, 3), ...int(2), ...int(0), 0x62])).toBe('=INDEX($A$1:$D$4,1,3)');
    expect(fn([...a1, ...int(0), ...int(3), 0x49])).toBe('=MID($A$1,1,3)');
    expect(fn([0x06, ...ascii('x'), 0, ...a1, ...b1, 0x4c])).toBe('=FIND("x",$A$1,$B$1+1)-1');
    expect(fn([...a1, ...b1, ...int(12), 0x38])).toBe('=PMT($B$1,12,-$A$1)');
    expect(fn([...a1, 0x3e])).toBe('=YEAR($A$1)-1900');
    expect(fn([...int(0), ...a1, ...b1, 0x30, 3])).toBe('=CHOOSE(1,$A$1,$B$1)');
    expect(fn([...range(0, 0, 0, 3), 0x51, 1])).toBe('=AVERAGEA($A$1:$A$4)');
    expect(fn([...range(0, 0, 0, 3), 0x58, 1])).toBe('=STDEVPA($A$1:$A$4)');
    expect(fn([...ref(0, 0), ...int(2), 0x0d, 0x08])).toBe('=-($A$1^2)');
    expect(fn([...ref(0, 0), 0x08, ...int(2), 0x0d])).toBe('=-$A$1^2');
    expect(fn([...a1, ...b1, 0x0a, ...ref(2, 0), 0x0a])).toBe('=$A$1-$B$1-$C$1');
    expect(fn([...a1, ...b1, ...ref(2, 0), 0x0a, 0x0a])).toBe('=$A$1-($B$1-$C$1)');
    expect(fn([...a1, 0x06, ...ascii('a"b'), 0, 0x18])).toBe('=$A$1&"a""b"');
    expect(fn([0x00, ...f64(-1.5), ...a1, 0x0b])).toBe('=-1.5*$A$1');
    // Release 1A keeps a narrower row offset, and @TODAY where Release 2 has @NOW.
    expect(lotusFormula(Uint8Array.from([...ref(relCol(-2), 0x8000 | (-4 & 0x1fff)), 0x37, 0x09, 0x03]), cell, 'wks')).toBe('=A1+TODAY()');
    expect(fn([0x37])).toBe('=NOW()');
    expect(fn([...a1, 0x6c])).toBeNull();
    expect(fn([...a1, 0x0b])).toBeNull();
    expect(fn([0x50, 5])).toBeNull();
    expect(lotusFormula(Uint8Array.from([...a1]), cell, 'wk1')).toBeNull();
    expect(lotusFormula(Uint8Array.from([0x00, 1, 2]), cell, 'wk1')).toBeNull();
    expect(fn([0x06, ...ascii('open')])).toBeNull();
    expect(fn([...ref(relCol(0), rel(-9)), 0x09])).toBeNull();
  });

  it('keeps the result of a formula it cannot read, protection, hidden columns and what it leaves out', () => {
    const bytes = file(
      bof(0x0404),
      record(0x0024, [1]),
      formula(0, 0, 3, [...ref(0, 1), 0x6c, 0x03]),
      number(0, 1, 0.5, 0xf8),
      number(1, 1, 1, 0x76),
      text(2, 1, '\\-'),
      record(0x0064, [0b00000110, ...Array(31).fill(0)]),
      record(0x002d, Array(20).fill(0)),
      record(0x0026, [...ascii('Header'), 0]),
      record(0x000b, [...ascii('MY RANGE'), ...Array(8).fill(0), ...u16(0), ...u16(0), ...u16(0), ...u16(0)]),
      eof(),
    );
    const { document, losses } = readLotus(bytes);
    const sheet = document.sheets[0];
    expect(sheet.name).toBe('Sheet1');
    expect(sheet.cells['0,0']).toEqual({ v: 3 });
    expect(document.styles[sheet.cells['1,0'].s].format).toBe('hh:mm');
    expect(document.styles[sheet.cells['1,1'].s].format).toBe(';;;');
    expect(sheet.cells['1,2'].v).toBe('-');
    expect(sheet.protection.allow.selectUnlocked).toBe(true);
    expect([sheet.cols[1].hidden, sheet.cols[2].hidden, sheet.cols[0]]).toEqual([true, true, undefined]);
    expect(document.names).toBeUndefined();
    expect(losses.lines()).toEqual([
      'Formulas GRT cannot read, kept as their results',
      'Times shown in 24 hours, where 1-2-3 showed AM and PM',
      'Labels repeated to fill their cell, kept once',
      'Graphs, left out',
      'Print headers and footers, left out',
      'Range names Grid cannot hold, left out',
    ]);
  });

  it('reads Quattro Pro for DOS through the same records, its formulas as their results', () => {
    const { document, losses } = readLotus(file(bof(0x5120), number(0, 0, 2), formula(1, 0, 4, [...ref(0, 0), ...int(2), 0x0b, 0x03]), eof()));
    expect(document.sheets[0].cells['0,1']).toEqual({ v: 4 });
    expect(losses.lines()).toEqual(['Quattro Pro formulas, kept as their results']);
  });
});

describe('Lotus 1-2-3 Release 3 and later', () => {
  const ext = (n) => {
    if (n === 0) return Array(10).fill(0);
    const exponent = Math.floor(Math.log2(Math.abs(n)));
    const mantissa = BigInt(Math.round((Math.abs(n) / 2 ** exponent) * 2 ** 52)) << 11n;
    const out = [];
    for (let i = 0n; i < 8n; i += 1n) out.push(Number((mantissa >> (8n * i)) & 0xffn));
    return [...out, ...u16((exponent + 16383) | (n < 0 ? 0x8000 : 0))];
  };
  const where = (sheet, col, row) => [...u16(row), sheet, col];
  const bof3 = () => record(0x0000, [...u16(0x1000), ...u16(0x0004), ...Array(22).fill(0)]);

  it('reads sheets, their names, labels, numbers and formula results', () => {
    const bytes = file(
      bof3(),
      record(0x0007, [0, 0, 0, 0, 1, 20]),
      record(0x0016, [...where(0, 0, 0), 0x5e, ...ascii('Total'), 0]),
      record(0x0016, [...where(0, 1, 0), 0x27, 0x82, ...ascii('t'), 0]),
      record(0x0017, [...where(0, 0, 1), ...ext(-1234.5)]),
      record(0x0018, [...where(0, 1, 1), ...u16(42 << 1)]),
      record(0x0018, [...where(1, 0, 0), ...u16((3 << 4) | (2 << 1) | 1)]),
      record(0x0019, [...where(1, 1, 0), ...ext(0.125), 0x03]),
      record(0x0015, [...where(1, 2, 0)]),
      record(0x001b, [...u16(14000), ...u16(1), ...ascii('Costs'), 0]),
      eof(),
    );
    expect(lotusKind(bytes)).toBe('wk3');
    const { document, losses } = readLotus(bytes, { name: 'ignored' });
    expect(document.sheets.map((s) => s.name)).toEqual(['A', 'Costs']);
    const [a, b] = document.sheets;
    expect(a.cells['0,0'].v).toBe('Total');
    expect(document.styles[a.cells['0,0'].s].align).toBe('center');
    expect(a.cells['0,1'].v).toBe('ét');
    expect(a.cells['1,0'].v).toBe(-1234.5);
    expect(a.cells['1,1'].v).toBe(42);
    expect(b.cells['0,0'].v).toBeCloseTo(0.15);
    expect(b.cells['0,1'].v).toBe(0.125);
    expect(b.cells['0,2'].v).toBe('#N/A');
    expect(a.cols[1].w).toBe(145);
    expect(losses.lines()).toEqual([
      'Formulas of 1-2-3 Release 3 and later, kept as their results',
      'Number formats and looks of 1-2-3 Release 3 and later, left out',
    ]);
  });

  it('reads the small numbers and long floats 1-2-3 keeps', () => {
    expect(smallNumber(100 << 1)).toBe(100);
    expect(smallNumber((-5 << 1) & 0xffff)).toBe(-5);
    expect(smallNumber((7 << 4) | (6 << 1) | 1)).toBe(0.4375);
    const ten = Uint8Array.from(ext(3.75));
    expect(extendedFloat(ten, 0)).toBe(3.75);
    expect(extendedFloat(Uint8Array.from([...Array(8).fill(0xff), 0xff, 0x7f]), 0)).toBeNaN();
  });
});

describe('Lotus files that are damaged or hostile', () => {
  it('refuses what is not a worksheet, and one locked with a password', () => {
    expect(() => readLotus(Uint8Array.from(ascii('PK\x03\x04 not lotus')))).toThrow('not a Lotus 1-2-3 worksheet');
    expect(() => readLotus(file(record(0x0000, u16(0x9999)), eof()))).toThrow('not a Lotus');
    expect(() => readLotus(new Uint8Array(0))).toThrow('not a Lotus');
    expect(() => readLotus(file(bof(), record(0x0037, [1, 2, 3, 4]), number(0, 0, 1), eof()))).toThrow('password');
    expect(() => readLotus(file(record(0x0000, [...u16(0x1000), ...u16(4), ...Array(22).fill(0)]), record(0x0002, [1]), eof()))).toThrow('password');
  });

  it('keeps what comes before a cut, and skips records too short to hold their cell', () => {
    const whole = file(bof(), number(0, 0, 1), number(0, 1, 2), eof());
    const { document, losses } = readLotus(whole.subarray(0, whole.length - 10));
    expect(document.sheets[0].cells).toEqual({ '0,0': { v: 1 } });
    expect(losses.lines()).toEqual(['The end of the file is missing; what comes before it is kept']);
    const short = readLotus(file(bof(), record(0x000e, [0xff, 1, 0]), record(0x0010, [0xff, 0, 0, 0, 0]), record(0x000f, [0xff]), record(0x0008, [1]), eof()));
    expect(short.document.sheets[0].cells).toEqual({});
  });

  it('bounds formulas that claim more code than the record holds, deep stacks and cells past the sheet', () => {
    const lying = record(0x0010, [0xff, ...at(0, 0), ...f64(1), ...u16(60000), 0x05, 1, 0]);
    const deep = formula(1, 0, 2, [...Array(600).fill([0x05, 1, 0]).flat(), 0x03]);
    const { document, losses } = readLotus(file(bof(), lying, deep, number(20000, 5, 1), number(0, 0xffff, 1), eof()));
    expect(document.sheets[0].cells['0,0']).toEqual({ v: 1 });
    expect(document.sheets[0].cells['0,1']).toEqual({ v: 2 });
    expect(document.sheets[0].cells['5,20000']).toBeUndefined();
    expect(losses.lines()).toEqual(['Formulas GRT cannot read, kept as their results (2)']);
  });

  it('stops at two million cells and refuses a file too large', () => {
    const one = number(0, 0, 1);
    const many = new Uint8Array(6 + one.length * 2_000_001);
    many.set(bof(), 0);
    for (let i = 0; i <= 2_000_000; i += 1) {
      const row = i % 8000;
      const col = Math.floor(i / 8000);
      many.set([0x0e, 0, 13, 0, 0xff, col & 0xff, col >> 8, row & 0xff, row >> 8, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f], 6 + i * one.length);
    }
    const { losses } = readLotus(many);
    expect(losses.lines()).toContain('Cells past two million');
    expect(() => readLotus(new Uint8Array(65 * 1024 * 1024))).toThrow('too large');
  });
});

describe('Lotus files opened in Grid', () => {
  it('opens by extension through the old formats', async () => {
    for (const ext of ['wks', 'wk1', 'wk3', 'wk4', '123', 'wq1', 'wq2']) expect(OLD_SHEET_EXTENSIONS).toContain(ext);
    const bytes = file(bof(), text(0, 0, "'Hello"), eof());
    const { document } = await readOldSheet('wk1', { bytes: async () => bytes, name: 'Notes' }, { readOds: null });
    expect(document.sheets[0]).toMatchObject({ name: 'Notes', cells: { '0,0': { v: 'Hello' } } });
  });
});
