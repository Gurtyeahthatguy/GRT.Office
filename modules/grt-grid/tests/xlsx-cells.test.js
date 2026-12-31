// @vitest-environment jsdom

/** The quick reading of a sheet's cells straight from its text gives what the general way and the DOM give, or leaves the sheet to them. */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { GridModel } from '../src/js/model.js';

let quick;
let general;
let dom;
let writeXlsx;

beforeAll(async () => {
  ({ readXlsx: quick, writeXlsx } = await import('../src/js/core/formats/xlsx.js'));
  vi.resetModules();
  vi.doMock('../src/js/core/formats/xlsx-cells.js', () => ({ scanSheetCells: () => false }));
  ({ readXlsx: general } = await import('../src/js/core/formats/xlsx.js'));
  vi.doUnmock('../src/js/core/formats/xlsx-cells.js');
  vi.resetModules();
  vi.doMock('../src/js/core/formats/xml-scan.js', async (original) => ({ ...(await original()), elementSpan: () => null }));
  ({ readXlsx: dom } = await import('../src/js/core/formats/xlsx.js'));
  vi.doUnmock('../src/js/core/formats/xml-scan.js');
});

/** A workbook whose first sheet's cells are the given text. */
function withSheetData(rows, opening = '<sheetData>') {
  const model = new GridModel({ version: 1, sheets: [{ name: 'Data', cells: { '0,0': { v: 1 } } }] });
  const entries = writeXlsx(model.exportJSON()).entries.map((entry) => {
    if (entry.name !== 'xl/worksheets/sheet1.xml') return entry;
    const text = typeof entry.data === 'string' ? entry.data : new TextDecoder().decode(entry.data);
    const data = text.replace(/<sheetData>[\s\S]*<\/sheetData>|<sheetData\/>/, `${opening}${rows}</sheetData>`);
    expect(data).not.toBe(text);
    return { ...entry, data };
  });
  return () => decodeBlock(encodeBlock(entries));
}

function outcome(read, pkg) {
  try {
    const { document, losses } = read(pkg());
    return { cells: document.sheets[0].cells, rows: document.sheets[0].rows, groups: document.sheets[0].groups ?? null, losses: losses?.lines?.() ?? null };
  } catch (error) {
    return { error: error.message };
  }
}

const same = (rows, opening) => {
  const pkg = withSheetData(rows, opening);
  const fast = outcome(quick, pkg);
  expect(fast, rows).toEqual(outcome(general, pkg));
  expect(fast, rows).toEqual(outcome(dom, pkg));
  return fast;
};

describe('the quick reading of cells', () => {
  it('reads values, strings, formulas, styles and rows as the general way does', () => {
    const read = same(`<row r="1" spans="1:3" ht="30" customHeight="1" x14ac:dyDescent="0.25"><c r="A1"><v>1.5</v></c><c r="B1" t="str"><f>A1*2</f><v>3</v></c><c r="C1" t="b"><v>1</v></c></row>
      <row r="3" hidden="1" outlineLevel="1"><c r="A3" t="e"><v>#N/A</v></c><c><v>7</v></c><c r="D3"/></row>
      <row><c r="A4" t="str"><v>a &amp; b &#x263A; &lt;</v></c><c r="B4"><f t="shared" ref="B4:B5" si="0">A4&amp;"x"</f><v>0</v></c></row>
      <row r="5"><c r="B5"><f t="shared" si="0"/><v>0</v></c><c r="C5"><v/></c></row>`, '<sheetData xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">');
    expect(read.cells['0,0']).toEqual({ v: 1.5 });
    expect(read.cells['0,1'].f).toBe('=A1*2');
    expect(read.cells['3,0'].v).toBe('a & b \u263A <');
    expect(read.cells['4,1'].f).toBe('=A5&"x"');
    expect(read.rows[2]).toEqual({ hidden: true });
  });

  it('hands a cell of another shape to the general way, and the rest stays quick', () => {
    const read = same(`<row r="1"><c r="A1" t="inlineStr"><is><t>inline</t></is></c><c r="B1"><v>2</v><extLst><ext uri="x"/></extLst></c><c r="C1"><v>3</v></c></row>`);
    expect(read.cells['0,0'].v).toBe('inline');
    expect(read.cells['0,2'].v).toBe(3);
  });

  it('reads alike what only the general way knows', () => {
    same('<!-- a comment --><row r="1"><c r="A1"><v>1</v></c></row>');
    same('<row r="1"><c r="A1"><v><![CDATA[12]]></v></c></row>');
    same('<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c ><c r="B1"><v>2</v></c></row>');
    same('<row r="1" xmlns="urn:other"><c r="A1"><v>1</v></c></row>');
    same('<row r="1"><c r="A1" xmlns:q="urn:q" q:x="1"><v>1</v></c></row>');
    same('<x:row r="1" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:c r="A1"><x:v>1</x:v></x:c></x:row>');
    same('<row r="1"><c r="A1"><v>1</v><v>2</v></c></row>');
    same('<row r="1"><c r="A1"><f>1+1</f><f>2+2</f></c></row>');
    same('<row r="1"> text <c r="A1"><v>1</v></c></row>');
    same("<row r='1'><c r='A1' t='str'><v>q</v></c></row>");
    same('<row\n r="1"\t><c\r\n r="A1" ><v >5</v ></c ></row >');
  });

  it('refuses what is not well-formed, as the general way does', () => {
    for (const bad of [
      '<row r="1"><c r="A1"><v>1</v></row>',
      '<row r="1"><c r="A1" r="B1"><v>1</v></c></row>',
      '<row r="1"><c r="A1"t="s"><v>1</v></c></row>',
      '<row r="1"><c r="A1"><v>a &bogus; b</v></c></row>',
      '<row r="1"><c r="A1"><v>a & b</v></c></row>',
      '<row r="1"><c r="A1" t="a<b"><v>1</v></c></row>',
      '<row r="1"><c r="A1"><v>1</v></c>',
      '<row r="1"><c r="A1"><v>1</c></row>',
    ]) {
      const pkg = withSheetData(bad);
      const fast = outcome(quick, pkg);
      expect(fast.error, bad).toBeTruthy();
      expect(fast, bad).toEqual(outcome(general, pkg));
      expect(fast, bad).toEqual(outcome(dom, pkg));
    }
  });

  it('gives the cells to Grid as a Map, and as the plain object the format promises to anything else', () => {
    const pkg = withSheetData('<row r="1"><c r="A1"><v>4</v></c></row>');
    const sheet = quick(pkg()).document.sheets[0];
    expect(Object.keys(sheet)).toContain('cells');
    expect(sheet.cells).toEqual({ '0,0': { v: 4 } });
    const again = quick(pkg()).document;
    const model = new GridModel(again);
    expect(model.sheets[0].cells.get('0,0')).toEqual({ v: 4 });
    expect(JSON.parse(JSON.stringify(again)).sheets[0].cells).toEqual({ '0,0': { v: 4 } });
  });
});
