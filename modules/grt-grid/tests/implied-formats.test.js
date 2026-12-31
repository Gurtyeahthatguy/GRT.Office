// @vitest-environment jsdom
// The number format a typed formula gives its cell, against LibreOffice Calc's own answers for the same sheet.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { formatKind } from '../src/js/engine/implied.js';
import { formatValue, formatColor, currencyFormat } from '../src/js/format.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { Package } from '../src/js/core/package.js';

/** Column A of the sheet Calc answered for: a value and its format in each row. */
const DATA = [
  [45361, 'YYYY-MM-DD'], [0.5, 'HH:MM:SS'], [45361.5, 'YYYY-MM-DD HH:MM'], [12.5, '[$€-410] #,##0.00'], [0.25, '0%'], [7, '0.00'],
  [3, null], [45362, 'DD/MM/YYYY'], [0.25, 'HH:MM'], [1.5, '[HH]:MM:SS'], [2, '[$$-409]#,##0.00'], [0.1, '0.00%'],
];

const DATE = 'yyyy-mm-dd';
const DATETIME = 'yyyy-mm-dd hh:mm';
const TIME = 'hh:mm:ss';
const DURATION = '[hh]:mm:ss';
const PERCENT = '0.00%';
const EURO = '[$€-410] #,##0.00';
const CURRENCY = '#,##0.00 "€";[RED]-#,##0.00 "€"';

/** Formulas typed into column B and the format Calc gave each, in Grid's notation; null is none. */
const CASES = [
  ['A1', 'YYYY-MM-DD'], ['+A1', 'YYYY-MM-DD'], ['(A1)', 'YYYY-MM-DD'], ['-A1', null], ['A5', '0%'], ['A6', '0.00'], ['A7', null], ['A13', null],
  ['A1+1', DATE], ['1+A1', DATE], ['A1-1', DATE], ['A1-A8', null], ['A1+A8', null], ['A1+A2', DATETIME], ['A3-A1', null], ['A3+A2', DATETIME],
  ['A2+A9', DURATION], ['A2-A9', DURATION], ['A10+A2', DURATION], ['A10+1', TIME], ['1-A2', TIME], ['A2-A1', DATETIME], ['A10+A1', DATETIME],
  ['A2*2', null], ['A1*2', null], ['A1^1', null], ['A1&""', null], ['A1/2', null],
  ['A4+1', EURO], ['2*A4', EURO], ['A4/2', EURO], ['2/A4', null], ['A4/A11', null], ['A4-A11', EURO], ['A11+A4', '[$$-409]#,##0.00'],
  ['A4*A5', EURO], ['A4/A5', EURO], ['A4/A4', null], ['A4-A4', EURO], ['A1+A4', EURO], ['A1+A2+A4', EURO], ['A1+0*A4', CURRENCY],
  ['A5+1', PERCENT], ['A5*2', null], ['A5+A6', PERCENT], ['A5-A5', PERCENT], ['A5+A2', TIME], ['A1+A5', DATE], ['A6+A7', null],
  ['10%', PERCENT], ['A6%', PERCENT], ['-A4', null], ['-(A1+1)', DATE], ['-SUM(A4)', CURRENCY], ['-(-A1)', null], ['(A1+1)*1', null],
  ['SUM(A1)', 'YYYY-MM-DD'], ['SUM(A1:A2)', 'HH:MM:SS'], ['SUM(A1:A3)', 'YYYY-MM-DD HH:MM'], ['SUM(A1:A13)', null], ['SUM(A7:A8)', 'DD/MM/YYYY'],
  ['SUM(A4,A6)', EURO], ['SUM(A6,A4)', null], ['SUM(5,A1)', null], ['SUM(A13,A1)', 'YYYY-MM-DD'], ['SUM(A1+1)', null], ['SUM(A5)', PERCENT],
  ['SUM(A10,1)', '[HH]:MM:SS'], ['SUM(A1)+SUM(A4)', CURRENCY], ['SUM(A4)+A1', CURRENCY],
  ['MIN(A1,A8)', 'YYYY-MM-DD'], ['MAX(A2,A1)', 'HH:MM:SS'], ['MIN(A6:A4)', EURO], ['AVERAGE(A1:A3)', 'YYYY-MM-DD'], ['PRODUCT(A4,2)', EURO],
  ['SUMSQ(A4)', EURO], ['AVERAGE(A5,A12)', PERCENT], ['COUNT(A1:A3)', null], ['MEDIAN(A1,A8)', null], ['SUMIF(A1:A3,">0")', null],
  ['SUBTOTAL(9,A1:A2)', 'YYYY-MM-DD'], ['SUBTOTAL(109,A1:A2)', 'YYYY-MM-DD'], ['SUBTOTAL(2,A1)', null], ['SUBTOTAL(7,A1:A2)', null],
  ['AGGREGATE(4,0,A4:A6)', EURO], ['AGGREGATE(14,0,A1:A3,1)', null],
  ['IF(1,A1,A6)', 'YYYY-MM-DD'], ['IF(0,A1,A6)', '0.00'], ['IF(1,A4*2,0)', EURO], ['IF(1,A1+1,0)', DATE], ['IF(1,A6,0)+0', null],
  ['IFERROR(A1,0)', 'YYYY-MM-DD'], ['IFNA(A1,0)', 'YYYY-MM-DD'], ['IFS(1,A1)', 'YYYY-MM-DD'], ['SWITCH(1,1,A1)', 'YYYY-MM-DD'],
  ['CHOOSE(2,A1,A6)', '0.00'], ['INDEX(A1:A3,2)', 'HH:MM:SS'], ['INDEX(A1:B3,1,1)', 'YYYY-MM-DD'], ['OFFSET(A1,3,0)', EURO],
  ['INDIRECT("A1")', 'YYYY-MM-DD'], ['VLOOKUP(45361,A1:A3,1,0)', null], ['ROUND(A4,2)', null], ['ABS(A1)', null], ['N(A1)', null],
  ['DATE(2024,3,10)', DATE], ['TODAY()', DATE], ['NOW()', DATETIME], ['TIME(10,30,0)', TIME], ['EASTERSUNDAY(2024)', DATE],
  ['WORKDAY.INTL(A1,3)', DATE], ['EDATE(A1,1)', null], ['EOMONTH(A1,0)', null], ['DATEVALUE("2024-03-10")', null],
  ['DATEVALUE("2024-03-10")+1', DATE], ['TIMEVALUE("10:30")+1', TIME], ['NOW()-NOW()', DURATION], ['TODAY()+TIME(1,0,0)', DATETIME],
  ['DATE(2024,1,1)-DATE(2023,1,1)', null], ['YEAR(A1)', null], ['DAYS(A8,A1)', null],
  ['PMT(0.05,10,1000)', CURRENCY], ['FV(0.05,10,-100)', CURRENCY], ['CUMPRINC(0.05,10,1000,1,1,0)', CURRENCY], ['DB(1000,100,5,1)', CURRENCY],
  ['ISPMT(0.05,1,10,1000)', null], ['NPER(0.05,-100,800)', null], ['RATE(10,-100,800)', PERCENT], ['IRR({-100,50,60})', PERCENT],
  ['RRI(10,100,200)', PERCENT], ['XIRR({-100,110},{45000,45365})', null], ['1=1', null], ['LEN("abc")', null],
];

let model;
let sheet;
beforeEach(() => {
  globalThis.navigator ??= {};
  Object.defineProperty(globalThis.navigator, 'language', { value: 'it-IT', configurable: true });
  model = new GridModel();
  sheet = new SheetController(model);
  DATA.forEach(([value, format], row) => {
    sheet.setCell(row, 0, String(value));
    if (format) {
      sheet.select(row, 0);
      sheet.setNumberFormat(format);
    }
  });
});

const formatAt = (row, col) => {
  const id = model.sheets[0].cell(row, col)?.s;
  return (id && model.styles[id]?.format) || null;
};

describe('implied formats', () => {
  it('gives each typed formula the format Calc gives it', () => {
    const wrong = [];
    CASES.forEach(([formula, want], row) => {
      sheet.setCell(row, 1, `=${formula}`);
      const got = formatAt(row, 1);
      if ((got ?? '').toLowerCase() !== (want ?? '').toLowerCase()) wrong.push(`${formula}: ${got} instead of ${want}`);
    });
    expect(wrong).toEqual([]);
  });

  it('leaves a cell its own number format', () => {
    sheet.select(0, 2);
    sheet.setNumberFormat('0.000');
    sheet.setCell(0, 2, '=TODAY()');
    expect(formatAt(0, 2)).toBe('0.000');
  });

  it('keeps the look a cell already has', () => {
    sheet.select(1, 2);
    sheet.toggleLook('bold');
    sheet.setCell(1, 2, '=A1+1');
    const style = model.styles[model.sheets[0].cell(1, 2).s];
    expect(style).toMatchObject({ bold: true, format: DATE });
  });

  it('takes the format away again with the formula on undo', () => {
    sheet.setCell(0, 2, '=NOW()');
    expect(formatAt(0, 2)).toBe(DATETIME);
    sheet.step(-1);
    expect(model.sheets[0].cell(0, 2)?.f ?? null).toBe(null);
    expect(formatAt(0, 2)).toBe(null);
  });

  it('gives values and plain numbers no format', () => {
    sheet.setCell(0, 2, '45361');
    sheet.setCell(1, 2, '="text"');
    expect(formatAt(0, 2)).toBe(null);
    expect(formatAt(1, 2)).toBe(null);
  });
});

describe('format kinds', () => {
  it('tells the kind of value a format shows', () => {
    const kinds = {
      General: 'number', '0.00': 'number', '#,##0': 'number', '0%': 'percent', '0.00E+00': 'number', '@': 'text', BOOLEAN: 'logical',
      'yyyy-mm-dd': 'date', 'DD/MM/YYYY': 'date', 'mmm d': 'date', 'hh:mm': 'time', 'mm:ss': 'time', 'h:mm AM/PM': 'time',
      'yyyy-mm-dd hh:mm': 'datetime', '[hh]:mm:ss': 'duration', '[mm]:ss': 'duration', '[$€-410] #,##0.00': 'currency',
      '#,##0.00 "€"': 'currency', '"$"#,##0.00': 'currency', '0 "kg"': 'number', '[$-410]DD MMMM YYYY': 'date',
    };
    for (const [pattern, kind] of Object.entries(kinds)) expect([pattern, formatKind(pattern)]).toEqual([pattern, kind]);
  });
});

describe('elapsed time and colours in formats', () => {
  it('counts hours, minutes and seconds past a day', () => {
    expect(formatValue(1.5, '[hh]:mm:ss')).toBe('36:00:00');
    expect(formatValue(1.5, '[HH]:MM')).toBe('36:00');
    expect(formatValue(90 / 1440, '[mm]:ss')).toBe('90:00');
    expect(formatValue(-0.25, '[hh]:mm:ss')).toBe('-06:00:00');
    expect(formatValue(0.5, 'hh:mm:ss')).toBe('12:00:00');
  });

  it('keeps a duration through ODS as LibreOffice writes it, a time style that runs past its day', () => {
    const formats = ['[hh]:mm:ss', '[mm]:ss', 'hh:mm', 'yyyy-mm-dd hh:mm'];
    const doc = {
      version: 1, type: 'grid', styles: Object.fromEntries(formats.map((format, i) => [`s${i}`, { format }])),
      sheets: [{ name: 'T', cols: {}, rows: {}, cells: Object.fromEntries(formats.map((_, i) => [`${i},0`, { v: 1.5, s: `s${i}` }])) }],
    };
    const files = new Map(writeOds(doc).entries.map((e) => [e.name, typeof e.data === 'string' ? new TextEncoder().encode(e.data) : e.data]));
    const xml = new TextDecoder().decode(files.get('content.xml')) + new TextDecoder().decode(files.get('styles.xml') ?? new Uint8Array());
    expect(xml).toMatch(/<number:time-style [^>]*number:truncate-on-overflow="false"><number:hours number:style="long"\/>/);
    expect(xml).toMatch(/<number:date-style [^>]*><number:year/);
    const { document, losses } = readOds(new Package(files));
    expect(Object.values(document.styles).map((style) => style.format).sort()).toEqual(['[hh]:mm:ss', '[mm]:ss', 'hh:mm', 'yyyy-mm-dd hh:mm'].sort());
    expect(losses.lines()).toEqual([]);
  });

  it('names the colour of the part that shows the number', () => {
    expect(formatColor(-5, '#,##0.00;[RED]-#,##0.00')).toBe('#ff0000');
    expect(formatColor(5, '#,##0.00;[RED]-#,##0.00')).toBe(null);
    expect(formatColor(5, '[BLUE]0;[RED]-0')).toBe('#0000ff');
    expect(formatColor(5, '[hh]:mm')).toBe(null);
    expect(formatColor('text', '[RED]0')).toBe(null);
    expect(formatValue(-129.5, CURRENCY)).toBe('-129.50 €');
    expect(formatValue(-1234.5, '"$"#,##0.00')).toBe('-$1,234.50');
    expect(formatValue(-0.001, '[$£]0.00')).toBe('£0.00');
  });

  it('writes the currency of the system language', () => {
    expect(currencyFormat('it-IT')).toBe('#,##0.00 "€"');
    expect(currencyFormat('en-US')).toBe('"$"#,##0.00');
    expect(currencyFormat('en-GB')).toBe('"£"#,##0.00');
    expect(currencyFormat('')).toBe('#,##0.00 "€"');
  });
});

describe('OFFSET and INDIRECT name one cell', () => {
  it('tells ROW and CELL which cell a single-cell OFFSET or INDIRECT names', () => {
    sheet.setCell(0, 3, '=ROW(OFFSET(A1,2,0))');
    sheet.setCell(1, 3, '=CELL("address",INDIRECT("B2"))');
    sheet.setCell(2, 3, '=OFFSET(A1,3,0)');
    expect(model.sheets[0].valueAt(0, 3)).toBe(3);
    expect(model.sheets[0].valueAt(1, 3)).toBe('$B$2');
    expect(model.sheets[0].valueAt(2, 3)).toBe(12.5);
  });
});
