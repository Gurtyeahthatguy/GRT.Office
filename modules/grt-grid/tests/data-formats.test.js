// @vitest-environment jsdom
// Gnumeric, JSON, plain XML and ADO rowsets read as LibreOffice reads the same files; its readings are in the comments.

import { describe, it, expect } from 'vitest';
import { readGnumeric } from '../src/js/core/formats/gnumeric.js';
import { readJsonDocument, readXmlDocument, readAdoRowset, xmlKind } from '../src/js/core/formats/data-documents.js';
import { GridModel } from '../src/js/model.js';

const GNUMERIC = `<?xml version="1.0" encoding="UTF-8"?>
<gnm:Workbook xmlns:gnm="http://www.gnumeric.org/v10.dtd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.gnumeric.org/v9.xsd">
  <gnm:Version Epoch="1" Major="12" Minor="57" Full="1.12.57"/>
  <gnm:Calculation ManualRecalc="0" EnableIteration="1" MaxIterations="100" IterationTolerance="0.001" FloatRadix="2" FloatDigits="53"/>
  <gnm:SheetNameIndex>
    <gnm:SheetName gnm:Cols="256" gnm:Rows="65536">Data</gnm:SheetName>
    <gnm:SheetName gnm:Cols="256" gnm:Rows="65536">Other sheet</gnm:SheetName>
  </gnm:SheetNameIndex>
  <gnm:Names>
    <gnm:Name><gnm:name>Prices</gnm:name><gnm:value>Data!$B$2:$B$4</gnm:value><gnm:position>A1</gnm:position></gnm:Name>
  </gnm:Names>
  <gnm:Sheets>
    <gnm:Sheet DisplayFormulas="0" HideZero="0" HideGrid="0" HideColHeader="0" HideRowHeader="0" DisplayOutlines="1" OutlineSymbolsBelow="1" OutlineSymbolsRight="1" Visibility="GNM_SHEET_VISIBILITY_VISIBLE" GridColor="0:0:0">
      <gnm:Name>Data</gnm:Name>
      <gnm:MaxCol>4</gnm:MaxCol>
      <gnm:MaxRow>5</gnm:MaxRow>
      <gnm:Zoom>1</gnm:Zoom>
      <gnm:Cols DefaultSizePts="48">
        <gnm:ColInfo No="0" Unit="96" HardSize="1"/>
        <gnm:ColInfo No="3" Unit="30" Hidden="1"/>
      </gnm:Cols>
      <gnm:Rows DefaultSizePts="12.75">
        <gnm:RowInfo No="0" Unit="24" HardSize="1"/>
      </gnm:Rows>
      <gnm:Styles>
        <gnm:StyleRegion startCol="0" startRow="0" endCol="4" endRow="0">
          <gnm:Style HAlign="GNM_HALIGN_CENTER" VAlign="GNM_VALIGN_BOTTOM" WrapText="0" ShrinkToFit="0" Rotation="0" Shade="1" Indent="0" Locked="1" Hidden="0" Fore="0:0:0" Back="FFFF:CCCC:0" PatternColor="0:0:0" Format="General">
            <gnm:Font Unit="11" Bold="1" Italic="0" Underline="0" StrikeThrough="0" Script="0">Sans</gnm:Font>
            <gnm:StyleBorder><gnm:Bottom Style="1" Color="0:0:FFFF"/></gnm:StyleBorder>
          </gnm:Style>
        </gnm:StyleRegion>
        <gnm:StyleRegion startCol="1" startRow="1" endCol="1" endRow="4">
          <gnm:Style HAlign="GNM_HALIGN_GENERAL" VAlign="GNM_VALIGN_BOTTOM" WrapText="0" ShrinkToFit="0" Rotation="0" Shade="0" Indent="0" Locked="1" Hidden="0" Fore="CCCC:0:0" Back="FFFF:FFFF:FFFF" PatternColor="0:0:0" Format="#,##0.00">
            <gnm:Font Unit="10" Bold="0" Italic="1" Underline="0" StrikeThrough="0" Script="0">Serif</gnm:Font>
          </gnm:Style>
        </gnm:StyleRegion>
        <gnm:StyleRegion startCol="2" startRow="1" endCol="2" endRow="4">
          <gnm:Style HAlign="GNM_HALIGN_GENERAL" VAlign="GNM_VALIGN_BOTTOM" WrapText="0" ShrinkToFit="0" Rotation="0" Shade="0" Indent="0" Locked="1" Hidden="0" Fore="0:0:0" Back="FFFF:FFFF:FFFF" PatternColor="0:0:0" Format="yyyy-mm-dd">
            <gnm:Font Unit="10" Bold="0" Italic="0" Underline="0" StrikeThrough="0" Script="0">Sans</gnm:Font>
          </gnm:Style>
        </gnm:StyleRegion>
      </gnm:Styles>
      <gnm:Cells>
        <gnm:Cell Row="0" Col="0" ValueType="60">Name</gnm:Cell>
        <gnm:Cell Row="0" Col="1" ValueType="60">Amount</gnm:Cell>
        <gnm:Cell Row="0" Col="2" ValueType="60">When</gnm:Cell>
        <gnm:Cell Row="0" Col="3" ValueType="60">Done</gnm:Cell>
        <gnm:Cell Row="0" Col="4" ValueType="60">Note</gnm:Cell>
        <gnm:Cell Row="1" Col="0" ValueType="60">apple</gnm:Cell>
        <gnm:Cell Row="1" Col="1" ValueType="40">1.5</gnm:Cell>
        <gnm:Cell Row="1" Col="2" ValueType="40">45361</gnm:Cell>
        <gnm:Cell Row="1" Col="3" ValueType="20">TRUE</gnm:Cell>
        <gnm:Cell Row="1" Col="4" ValueType="60">semi;colon "quoted" &lt;tag&gt;</gnm:Cell>
        <gnm:Cell Row="2" Col="0" ValueType="60">pear</gnm:Cell>
        <gnm:Cell Row="2" Col="1" ValueType="40">-20</gnm:Cell>
        <gnm:Cell Row="2" Col="2" ExprID="1">=C2+1</gnm:Cell>
        <gnm:Cell Row="2" Col="3" ValueType="20">FALSE</gnm:Cell>
        <gnm:Cell Row="3" Col="0" ValueType="60">fig</gnm:Cell>
        <gnm:Cell Row="3" Col="1" ValueType="40">1234567.891</gnm:Cell>
        <gnm:Cell Row="3" Col="2" ExprID="1"/>
        <gnm:Cell Row="3" Col="4" ValueType="50">#N/A</gnm:Cell>
        <gnm:Cell Row="4" Col="1">=SUM(B2:B4)</gnm:Cell>
        <gnm:Cell Row="4" Col="2">=IF(B5&gt;0,"yes","no")</gnm:Cell>
        <gnm:Cell Row="4" Col="4">='Other sheet'!A1*2</gnm:Cell>
        <gnm:Cell Row="5" Col="0" ValueType="60">àèì €</gnm:Cell>
        <gnm:Cell Row="5" Col="1">=SUM(Prices)</gnm:Cell>
      </gnm:Cells>
      <gnm:MergedRegions>
        <gnm:Merge>A6:A7</gnm:Merge>
      </gnm:MergedRegions>
    </gnm:Sheet>
    <gnm:Sheet Visibility="GNM_SHEET_VISIBILITY_VISIBLE">
      <gnm:Name>Other sheet</gnm:Name>
      <gnm:MaxCol>0</gnm:MaxCol>
      <gnm:MaxRow>0</gnm:MaxRow>
      <gnm:Cells>
        <gnm:Cell Row="0" Col="0" ValueType="40">21</gnm:Cell>
      </gnm:Cells>
    </gnm:Sheet>
  </gnm:Sheets>
</gnm:Workbook>
`;

const JSON_SAMPLE = `[
  {"name": "apple", "amount": 1.5, "done": true, "tags": ["red", "sweet"], "where": {"town": "Bra", "zip": "12042"}},
  {"name": "pear", "amount": -20, "done": false, "note": null},
  {"name": "àèì €", "amount": 1234567.891, "when": "2024-03-10"}
]
`;

const XML_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<orders>
  <order id="1" date="2024-03-10"><customer>Ann</customer><total>12.5</total></order>
  <order id="2" date="2024-03-11"><customer>Bob &amp; Co</customer><total>7</total></order>
  <order id="3"><customer>àèì</customer><total>-1</total></order>
</orders>
`;

const ADO_SAMPLE = `<xml xmlns:s='uuid:BDC6E3F0-6DA3-11d1-A2A3-00AA00C14882' xmlns:dt='uuid:C2F41010-65B3-11d1-A29F-00AA00C14882' xmlns:rs='urn:schemas-microsoft-com:rowset' xmlns:z='#RowsetSchema'>
<s:Schema id='RowsetSchema'>
  <s:ElementType name='row' content='eltOnly' rs:CommandTimeout='30'>
    <s:AttributeType name='ID' rs:number='1'><s:datatype dt:type='int' dt:maxLength='4' rs:precision='10' rs:fixedlength='true' rs:maybenull='false'/></s:AttributeType>
    <s:AttributeType name='Name' rs:number='2' rs:nullable='true'><s:datatype dt:type='string' dt:maxLength='50'/></s:AttributeType>
    <s:AttributeType name='Price' rs:number='3' rs:nullable='true'><s:datatype dt:type='number' rs:dbtype='currency' dt:maxLength='8'/></s:AttributeType>
    <s:AttributeType name='Added' rs:number='4' rs:nullable='true'><s:datatype dt:type='dateTime' rs:dbtype='timestamp' dt:maxLength='16'/></s:AttributeType>
    <s:AttributeType name='Ok' rs:number='5'><s:datatype dt:type='boolean' dt:maxLength='2'/></s:AttributeType>
    <s:extends type='rs:rowbase'/>
  </s:ElementType>
</s:Schema>
<rs:data>
  <z:row ID='1' Name='apple' Price='1.5' Added='2024-03-10T10:30:00' Ok='True'/>
  <z:row ID='2' Name='p&amp;ar' Price='-20' Ok='False'/>
  <z:row ID='3' Name='àèì €' Added='1999-12-31T00:00:00' Ok='1'/>
</rs:data>
</xml>
`;

async function gzip(text) {
  const source = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });
  const reader = source.pipeThrough(new CompressionStream('gzip')).getReader();
  const parts = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) parts.push(...next.value);
  return new Uint8Array(parts);
}
const value = (document, r, c, sheet = 0) => document.sheets[sheet].cells[`${r},${c}`]?.v ?? null;
const look = (document, r, c, sheet = 0) => document.styles[document.sheets[sheet].cells[`${r},${c}`]?.s] ?? {};
const row = (document, r, width) => Array.from({ length: width }, (_, c) => value(document, r, c));

describe('Gnumeric', () => {
  it('reads values, formulas, shared formulas, names and merges', async () => {
    const { document, losses } = await readGnumeric(await gzip(GNUMERIC));
    expect(document.sheets.map((s) => s.name)).toEqual(['Data', 'Other sheet']);
    // LibreOffice: Name Amount When Done Note, then apple 1.5 45361 1 and the text with its marks.
    expect(row(document, 0, 5)).toEqual(['Name', 'Amount', 'When', 'Done', 'Note']);
    expect(row(document, 1, 5)).toEqual(['apple', 1.5, 45361, true, 'semi;colon "quoted" <tag>']);
    expect(value(document, 2, 3)).toBe(false);
    expect(value(document, 3, 4)).toBe('#N/A');
    expect(value(document, 5, 0)).toBe('àèì €');
    const cells = document.sheets[0].cells;
    expect(cells['2,2'].f).toBe('=C2+1');
    // The second cell of the shared formula, as LibreOffice reads it: =C3+1.
    expect(cells['3,2'].f).toBe('=C3+1');
    expect(cells['4,1'].f).toBe('=SUM(B2:B4)');
    expect(cells['4,2'].f).toBe('=IF(B5>0,"yes","no")');
    expect(cells['4,4'].f).toBe("='Other sheet'!A1*2");
    expect(cells['5,1'].f).toBe('=SUM(Prices)');
    expect(document.names).toEqual({ PRICES: '=Data!$B$2:$B$4' });
    expect(document.sheets[0].merges).toEqual([{ top: 5, left: 0, bottom: 6, right: 0 }]);
    expect(value(document, 0, 0, 1)).toBe(21);
    expect(losses.lines()).toEqual([]);
  });

  it('reads looks, widths and hidden columns', async () => {
    const { document } = await readGnumeric(new TextEncoder().encode(GNUMERIC));
    expect(look(document, 0, 1)).toMatchObject({ bold: true, align: 'center', bg: '#ffcc00', borders: { bottom: { style: 'solid', width: 1, color: '#0000ff' } } });
    // Header cells and empty ones in the coloured row are both filled.
    expect(look(document, 0, 4).bg).toBe('#ffcc00');
    expect(look(document, 1, 1)).toMatchObject({ italic: true, color: '#cc0000', font: 'Serif', format: '#,##0.00' });
    expect(look(document, 1, 2).format).toBe('yyyy-mm-dd');
    expect(document.sheets[0].cols[0]).toEqual({ w: 128 });
    expect(document.sheets[0].cols[3]).toEqual({ w: 40, hidden: true });
    expect(document.sheets[0].rows[0]).toEqual({ h: 32 });
  });

  it('opens in Grid and works its formulas out as LibreOffice does', async () => {
    const { document } = await readGnumeric(await gzip(GNUMERIC));
    const model = new GridModel(document);
    const sheet = model.sheets[0];
    // LibreOffice: 45362, 45363, 1234549.391, yes, 42 and 1234549.391.
    const { Engine } = await import('../src/js/engine/recalc.js');
    const engine = new Engine(model);
    engine.recalculateAll();
    expect([sheet.valueAt(2, 2), sheet.valueAt(3, 2), sheet.valueAt(4, 1), sheet.valueAt(4, 2), sheet.valueAt(4, 4), sheet.valueAt(5, 1)])
      .toEqual([45362, 45363, 1234549.391, 'yes', 42, 1234549.391]);
  });

  it('refuses what is not a Gnumeric workbook', async () => {
    await expect(readGnumeric(new TextEncoder().encode('<a/>'))).rejects.toThrow(/not a Gnumeric workbook/);
  });
});

describe('JSON', () => {
  it('lays records out with nested fields opened, as LibreOffice does', () => {
    const { document } = readJsonDocument(JSON_SAMPLE, { name: 'sample' });
    // LibreOffice: name amount done field 0 field 1 town zip note when.
    expect(row(document, 0, 9)).toEqual(['name', 'amount', 'done', 'field 0', 'field 1', 'town', 'zip', 'note', 'when']);
    expect(row(document, 1, 9)).toEqual(['apple', 1.5, true, 'red', 'sweet', 'Bra', '12042', null, null]);
    expect(row(document, 2, 9)).toEqual(['pear', -20, false, null, null, null, null, null, null]);
    expect(row(document, 3, 9)).toEqual(['àèì €', 1234567.891, null, null, null, null, null, null, '2024-03-10']);
    expect(document.sheets[0].name).toBe('sample');
  });

  it('finds the records inside an object, and reads JSON Lines', () => {
    const inside = readJsonDocument('{"meta": {"n": 2}, "items": [{"a": 1}, {"a": 2, "b": {"a": 3}}]}').document;
    expect(row(inside, 0, 2)).toEqual(['a', '/b/a']);
    expect(row(inside, 2, 2)).toEqual([2, 3]);
    const lines = readJsonDocument('{"x": 1}\n{"x": 2}\n').document;
    expect([value(lines, 1, 0), value(lines, 2, 0)]).toEqual([1, 2]);
    expect(() => readJsonDocument('{nope')).toThrow(/not a JSON file/);
  });

  it('keeps a deep value as its text instead of overflowing', () => {
    const deep = `${'['.repeat(60)}1${']'.repeat(60)}`;
    const { document } = readJsonDocument(deep);
    expect(typeof value(document, 1, 0)).toBe('string');
  });
});

describe('XML', () => {
  it('takes the repeated elements as records, their attributes and children as fields', () => {
    const { document } = readXmlDocument(XML_SAMPLE, { name: 'sample' });
    // LibreOffice: id date customer total; dates read as dates.
    expect(row(document, 0, 4)).toEqual(['id', 'date', 'customer', 'total']);
    expect(row(document, 1, 4)).toEqual([1, 45361, 'Ann', 12.5]);
    expect(row(document, 2, 4)).toEqual([2, 45362, 'Bob & Co', 7]);
    expect(row(document, 3, 4)).toEqual([3, null, 'àèì', -1]);
    expect(look(document, 1, 1).format).toBe('yyyy-mm-dd');
  });

  it('reads an ADO rowset with its declared types', () => {
    const { document } = readAdoRowset(ADO_SAMPLE, { name: 'sample' });
    // LibreOffice: ID Name Price Added Ok; it reads False as true, which Grid does not copy.
    expect(row(document, 0, 5)).toEqual(['ID', 'Name', 'Price', 'Added', 'Ok']);
    expect(row(document, 1, 5)).toEqual([1, 'apple', 1.5, 45361.4375, true]);
    expect(row(document, 2, 5)).toEqual([2, 'p&ar', -20, null, false]);
    expect(row(document, 3, 5)).toEqual([3, 'àèì €', null, 36525, true]);
  });

  it('tells an Excel 2003 workbook, an ADO rowset and plain XML apart', () => {
    expect(xmlKind('<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>')).toBe('excel2003');
    expect(xmlKind(ADO_SAMPLE)).toBe('ado');
    expect(xmlKind(XML_SAMPLE)).toBe('data');
  });

  it('refuses entities', () => {
    expect(() => readXmlDocument('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')).toThrow(/entities/);
  });
});
