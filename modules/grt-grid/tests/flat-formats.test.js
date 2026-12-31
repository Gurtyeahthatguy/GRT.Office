import { describe, it, expect } from 'vitest';
import { readDif, writeDif, numberText } from '../src/js/core/formats/dif.js';
import { readSylk, writeSylk, fromCalcFormula, toCalcFormula } from '../src/js/core/formats/sylk.js';
import { readDbase, writeDbase } from '../src/js/core/formats/dbase.js';
import { encodeAnsi, encodeWith, decodeWith } from '../src/js/core/formats/flat-sheet.js';
import { asMacroEnabled, baseFormat, isTemplate } from '../src/js/core/formats/templates.js';

// What LibreOffice 25 wrote, in Italian, for a small sheet with dates, truth values and a sum.
const CALC_DIF = ['TABLE', '0,1', '"Sheet1"', 'VECTORS', '0,3', '""', 'TUPLES', '0,3', '""', 'DATA', '0,0', '""',
  '-1,0', 'BOT', '1,0', '"Name"', '1,0', '"Date"', '1,0', '"Done"',
  '-1,0', 'BOT', '1,0', '"apple"', '0,10/03/2024', 'V', '0,VERO', 'V',
  '-1,0', 'BOT', '1,0', '"pear"', '0,31/12/1999', 'V', '0,FALSO', 'V',
  '-1,0', 'BOT', '1,0', '"àèì €"', '0,1234567,891', 'V', '1,0', '""', '-1,0', 'EOD', ''].join('\n');
const CALC_SYLK = `ID;PCALCOOO32
C;X1;Y1;K"Name"
C;X2;Y2;K1.5
C;X3;Y2;K45361;EDATE(2024;;3;;10)
C;X4;Y2;K1;ETRUE()
C;X5;Y2;K"semi;;colon "quoted""
C;X2;Y5;K1234549.391;ESUM(B2:B4)
C;X5;Y5;K"àèì €"
E
`;
const CALC_DBF = 'AxoMFgQAAADBAC4AAAAAAAAAAAAAAAAAAAAAAAAAAABOQU1FAAAAAAAAAEMAAAAABQAAAAAAAAAAAAAAAAAAAEFNT1VOVAAAAAAATgAAAAAMAwAAAAAAAAAAAAAAAAAAREFURQAAAAAAAABEAAAAAAgAAAAAAAAAAAAAAAAAAABET05FAAAAAAAAAEwAAAAAAQAAAAAAAAAAAAAAAAAAAE5PVEUAAAAAAAAAQwAAAAATAAAAAAAAAAAAAAAAAAAADSBhcHBsZSAgICAgICAxLjUwMDIwMjQwMzEwVHNlbWk7Y29sb24gInF1b3RlZCIgcGVhciAgICAgIC0yMC4wMDAxOTk5MTIzMUYgICAgICAgICAgICAgICAgICAgIGZpZyAgIDEyMzQ1NjcuODkxMjAyNDAzMTFGbGluZSAgICAgICAgICAgICAgICAgICAgICAxMjM0NTQ5LjM5MSAgICAgICAgRsOgw6jDrCDigqwgICAgICAgICAa';

const DOC = {
  sheets: [{ name: 'Data', cols: { 1: { w: 120 } }, cells: {
    '0,0': { v: 'Name' }, '0,1': { v: 'Amount' }, '0,2': { v: 'When' }, '0,3': { v: 'Done' }, '0,4': { v: 'Note' },
    '1,0': { v: 'apple' }, '1,1': { v: 1.5, s: 'money' }, '1,2': { v: 45361, s: 'date' }, '1,3': { v: true }, '1,4': { v: 'semi;colon "quoted"' },
    '2,0': { v: 'pear' }, '2,1': { v: -20, s: 'money' }, '2,2': { v: 36525, s: 'date' }, '2,3': { v: false }, '2,4': { v: 'two\nlines' },
    '3,0': { v: 'fig' }, '3,1': { v: 0.1 + 0.2 }, '3,2': { v: 45362, f: '=C2+1', s: 'date' }, '3,3': { v: false, f: '=1>2' }, '3,4': { v: 'àèì' },
    '4,1': { v: 1234549.391, f: '=SUM(B2:B4)' }, '4,4': { v: 'x', f: '=IF(B5>0,"x","y")' },
  } }, { name: 'Other', cells: { '0,0': { v: 2 } } }],
  styles: { money: { format: '#,##0.00' }, date: { format: 'YYYY-MM-DD' } },
};
const cellsOf = (result) => result.document.sheets[0].cells;

describe('code pages', () => {
  it('knows the DOS pages both ways, and counts what Windows-1252 cannot hold', () => {
    expect(decodeWith(Uint8Array.from([0x85, 0x8a, 0xd5]), 'ibm850')).toBe('àèı');
    expect(decodeWith(Uint8Array.from([0x9e, 0xe1]), 'ibm437')).toBe('₧ß');
    expect([...encodeWith('àè', 'ibm850').bytes]).toEqual([0x85, 0x8a]);
    expect(encodeAnsi('€ ж').missing).toBe(1);
    expect([...encodeAnsi('€').bytes]).toEqual([0x80]);
  });
});

describe('DIF', () => {
  it("reads Calc's numbers typed in its language: decimal commas, dates in the order a date shows, truth values", () => {
    const read = readDif(encodeAnsi(CALC_DIF).bytes);
    const cells = cellsOf(read);
    expect(cells['1,1']).toEqual({ v: 45361, s: 'dif-date' });
    expect(cells['2,1'].v).toBe(36525);
    expect(cells['1,2'].v).toBe(true);
    expect(cells['2,2'].v).toBe(false);
    expect(cells['3,0'].v).toBe('àèì €');
    expect(cells['3,1'].v).toBe(1234567.891);
    expect(read.document.styles['dif-date'].format).toBe('YYYY-MM-DD');
  });

  it('keeps a date as text when nothing tells its day from its month', () => {
    const read = readDif(CALC_DIF.replace('31/12/1999', '11/12/1999').replace('10/03/2024', '01/02/2024'));
    expect(cellsOf(read)['1,1'].v).toBe('01/02/2024');
    expect(read.losses.lines()[0]).toMatch(/order of day and month/);
  });

  it('writes numbers with an exponent and no point, which every reader takes alike', () => {
    expect(numberText(1.5)).toBe('15E-1');
    expect(numberText(-20)).toBe('-20');
    expect(numberText(0.1 + 0.2)).toBe('30000000000000004E-17');
    expect(numberText(1e21)).toBe('1E21');
    expect(numberText(1.5e-7)).toBe('15E-8');
    for (const v of [1.5, 0.1 + 0.2, 1234567.891, -1e-300, 123456789.123456]) expect(Number(numberText(v))).toBe(v);
  });

  it('writes Windows-1252 values that read back the same, and says what it left out', () => {
    const { bytes, losses } = writeDif(DOC);
    const back = cellsOf(readDif(bytes));
    expect(back['1,4'].v).toBe('semi;colon "quoted"');
    expect(back['1,1'].v).toBe(1.5);
    expect(back['1,3'].v).toBe(true);
    expect(back['3,1'].v).toBe(0.1 + 0.2);
    expect(back['3,4'].v).toBe('àèì');
    expect(back['4,4'].v).toBe('x');
    expect(losses.lines().join('\n')).toMatch(/Sheets after the first[\s\S]*Formulas, which DIF keeps as their results \(4\)/);
  });
});

describe('SYLK', () => {
  it("reads Calc's own SYLK, its formulas and its escaped semicolons", () => {
    const cells = cellsOf(readSylk(CALC_SYLK, { name: 'sample' }));
    expect(cells['1,2']).toEqual({ v: 45361, f: '=DATE(2024,3,10)' });
    expect(cells['1,3'].f).toBe('=TRUE()');
    expect(cells['1,4'].v).toBe('semi;colon "quoted"');
    expect(cells['4,1'].f).toBe('=SUM(B2:B4)');
    expect(cells['4,4'].v).toBe('àèì €');
  });

  it("reads Excel's SYLK with R1C1 formulas, formats and widths", () => {
    const excel = ['ID;PWXL;N;E', 'P;PGeneral', 'P;P0.00', 'F;W1 2 15', 'C;Y1;X1;K"say ""hi"""', 'C;X2;K2.5', 'F;P1;FF2R;X2;Y1', 'C;Y2;X1;K5;ER[-1]C[1]*2', 'C;X2;KTRUE', 'C;X3;K#N/A', 'F;SDI;X3;Y2', 'E'].join('\r\n');
    const read = readSylk(excel);
    const cells = cellsOf(read);
    expect(cells['0,0'].v).toBe('say "hi"');
    expect(cells['1,0']).toEqual({ v: 5, f: '=B1*2' });
    expect(cells['1,1'].v).toBe(true);
    expect(cells['1,2'].v).toBe('#N/A');
    expect(read.document.styles[cells['0,1'].s]).toEqual({ format: '0.00', align: 'right' });
    expect(read.document.styles[cells['1,2'].s]).toEqual({ bold: true, italic: true });
    expect(read.document.sheets[0].cols[1].w).toBe(110);
  });

  it("turns formulas both ways between Grid's syntax and Calc's", () => {
    expect(toCalcFormula('=SUM(A1:B2,Other!C3)+IF(A1>0,"a;b",1)')).toBe('SUM(A1:B2;$Other.C3)+IF(A1>0;"a;b";1)');
    expect(fromCalcFormula('SUM($Other.A1:B2;C3)')).toBe('=SUM(Other!A1:B2,C3)');
    expect(fromCalcFormula("$'My sheet'.A1*2")).toBe("='My sheet'!A1*2");
    expect(fromCalcFormula('SUM({1;2|3;4})')).toBe('=SUM({1,2;3,4})');
    expect(toCalcFormula('=CHIDIST(2,3)')).toBe('CHIDIST(2;3)');
  });

  it('writes what it reads back, number formats and truth values included', () => {
    const { text, losses } = writeSylk(DOC);
    expect(text.startsWith('ID;PCALCOOO32\r\nP;P#,##0.00\r\nP;PYYYY-MM-DD\r\nP;PBOOLEAN\r\nF;W2 2 16\r\n')).toBe(true);
    const read = readSylk(text);
    const back = cellsOf(read);
    const styles = read.document.styles;
    expect(styles[back['1,1'].s].format).toBe('#,##0.00');
    expect(styles[back['1,2'].s].format).toBe('YYYY-MM-DD');
    expect(back['1,3'].v).toBe(true);
    expect(back['2,4'].v).toBe('two\nlines');
    expect(back['4,4'].f).toBe('=IF(B5>0,"x","y")');
    expect(back['3,1'].v).toBe(0.1 + 0.2);
    expect(losses.lines()).toEqual(['Sheets after the first, which a SYLK file cannot hold']);
  });
});

describe('dBASE', () => {
  const calc = Uint8Array.from(atob(CALC_DBF), (c) => c.charCodeAt(0));

  it("reads Calc's table, heading the columns with their fields as Calc shows them", () => {
    const read = readDbase(calc, { name: 'sample' });
    const cells = cellsOf(read);
    expect(read.document.sheets[0].name).toBe('sample');
    expect([0, 1, 2, 3, 4].map((c) => cells[`0,${c}`].v)).toEqual(['NAME,C,5', 'AMOUNT,N,12,3', 'DATE,D', 'DONE,L', 'NOTE,C,19']);
    expect(cells['1,2']).toEqual({ v: 45361, s: 'dbase-date' });
    expect(cells['1,3'].v).toBe(true);
    expect(cells['3,1'].v).toBe(1234567.891);
    expect(cells['4,4'].v).toBe('àèì €');
  });

  it('writes a dBASE III table with no date of its own, in code page 850, that reads back the same', () => {
    const { bytes, losses } = writeDbase(DOC);
    expect([...bytes.subarray(0, 4)]).toEqual([0x03, 70, 1, 1]);
    expect(bytes[29]).toBe(0x02);
    expect(bytes.at(-1)).toBe(0x1a);
    const back = cellsOf(readDbase(bytes));
    expect([0, 1, 2, 3, 4].map((c) => back[`0,${c}`].v)).toEqual(['NAME,C,5', 'AMOUNT,N,11,3', 'WHEN,D', 'DONE,L', 'NOTE,C,19']);
    expect(back['1,2'].v).toBe(45361);
    expect(back['1,3'].v).toBe(true);
    expect(back['2,4'].v).toBe('two\nlines');
    // Fifteen significant digits, as Calc keeps them.
    expect(back['3,1'].v).toBe(0.3);
    expect(back['3,4'].v).toBe('àèì');
    expect(losses.lines().join('\n')).toMatch(/Formulas, which a dBASE table keeps as their results \(4\)/);
  });

  it("follows a header's field spec, and writes UTF-8 when code page 850 cannot hold the text", () => {
    const doc = { sheets: [{ name: 'S', cells: { '0,0': { v: 'CODE,C,3' }, '0,1': { v: 'N,N,5,1' }, '1,0': { v: 'жжжж' }, '1,1': { v: 2.25 }, '2,1': { v: 123456 } } }] };
    const { bytes, losses } = writeDbase(doc);
    expect(bytes[29]).toBe(0);
    const back = cellsOf(readDbase(bytes));
    expect(back['1,0'].v).toBe('ж');
    expect(back['1,1'].v).toBe(2.3);
    expect(back['2,1']).toBeUndefined();
    expect(losses.lines().join('\n')).toMatch(/UTF-8[\s\S]*cut short[\s\S]*Numbers too long/);
  });
});

describe('Excel workbooks with macros', () => {
  it('are read and written as workbooks, marked as having macros, and are not templates', () => {
    expect(baseFormat('xlsm')).toBe('xlsx');
    expect(isTemplate('xlsm')).toBe(false);
    const entries = [{ name: '[Content_Types].xml', data: '<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' }];
    expect(asMacroEnabled(entries, 'xlsm')[0].data).toContain('application/vnd.ms-excel.sheet.macroEnabled.main+xml');
    expect(asMacroEnabled(entries, 'xlsx')).toBe(entries);
  });
});
