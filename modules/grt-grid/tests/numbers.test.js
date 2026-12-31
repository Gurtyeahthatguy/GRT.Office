// @vitest-environment jsdom
// Numbers documents built here byte by byte, of both kinds: the archive of Numbers 3 and later, and the XML of 2008 and 2009.

import { describe, it, expect } from 'vitest';
import { readNumbers } from '../src/js/core/formats/numbers.js';
import { Package } from '../src/js/core/package.js';

// Protocol buffers, written by hand.
const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
};
const zigzag = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
const v = (field, n) => [...varint(field * 8), ...varint(n)];
const fixed32 = (field, n) => [...varint(field * 8 + 5), n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const bytes = (field, data) => [...varint(field * 8 + 2), ...varint(data.length), ...data];
const m = (field, ...parts) => bytes(field, parts.flat());
const s = (field, text) => bytes(field, [...new TextEncoder().encode(text)]);
const ref = (field, id) => m(field, v(1, id));
const le = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 0xff);
const f64 = (x) => [...new Uint8Array(new Float64Array([x]).buffer)];

// Snappy, every byte a literal.
function snappyLiterals(data) {
  const out = varint(data.length);
  for (let at = 0; at < data.length; at += 60) {
    const run = data.slice(at, at + 60);
    out.push((run.length - 1) << 2, ...run);
  }
  return out;
}

/** An .iwa part holding objects given as [id, type, payload]. */
function iwa(objects) {
  const plain = objects.flatMap(([id, type, payload]) => {
    const info = [...v(1, id), ...m(2, v(1, type), v(3, payload.length))];
    return [...varint(info.length), ...info, ...payload];
  });
  const packed = snappyLiterals(plain);
  return new Uint8Array([0, ...le(packed.length, 3), ...packed]);
}

/** A cell as Numbers 5 and later store it: kind, flags, then the values the flags name. */
function cell(type, { double, seconds, string, formula } = {}) {
  let flags = 0;
  const data = [];
  if (double !== undefined) { flags |= 0x2; data.push(...f64(double)); }
  if (seconds !== undefined) { flags |= 0x4; data.push(...f64(seconds)); }
  if (string !== undefined) { flags |= 0x8; data.push(...le(string, 4)); }
  if (formula !== undefined) { flags |= 0x200; data.push(...le(formula, 4)); }
  return [5, type, 0, 0, 0, 0, 0, 0, ...le(flags, 4), ...data];
}

/** One row of a tile: its cells side by side, and where each starts. */
function tileRow(index, cells) {
  const buffer = [];
  const offsets = [];
  for (const c of cells) {
    offsets.push(...le(c ? buffer.length : 0xffff, 2));
    if (c) buffer.push(...c);
  }
  return m(5, v(1, index), bytes(6, buffer), bytes(7, offsets));
}

const cellRef = (row, col) => m(1, v(1, 36), m(26, v(1, zigzag(col))), m(27, v(1, zigzag(row))));

function modernDocument() {
  const objects = [
    [1, 1, ref(1, 2)],
    [2, 2, [...s(1, 'Sheet 1'), ...ref(2, 3)]],
    [3, 6000, ref(2, 4)],
    [4, 6001, [
      ...m(4, m(3, m(1, v(1, 0), ref(2, 5))), ref(4, 6), ref(6, 7), ref(13, 8)),
      ...v(6, 4), ...v(7, 2), ...s(8, 'Table 1'), ...v(9, 1), ...v(12, 1),
    ]],
    [5, 6002, [
      ...tileRow(0, [cell(3, { string: 1 }), cell(2, { double: 42.5 })]),
      ...tileRow(1, [cell(5, { seconds: (43952 - 36892) * 86400 }), cell(6, { double: 1 })]),
      ...tileRow(2, [cell(2, { double: 10 }), cell(2, { double: 52.5, formula: 1 })]),
      ...tileRow(3, [cell(3, { string: 2 }), null]),
    ]],
    [6, 6005, [...v(1, 1), ...m(3, v(1, 1), s(3, 'Name')), ...m(3, v(1, 2), s(3, 'Total'))]],
    // =B1+A3 written in the cell B3: each reference counted from it.
    [7, 6005, [...v(1, 3), ...m(3, v(1, 1), m(5, m(1, cellRef(-2, 0), cellRef(0, -1), m(1, v(1, 1)))))]],
    [8, 6144, m(1, m(1, fixed32(1, 3)), m(2, fixed32(1, (2 << 16) | 1)))],
  ];
  return new Package(new Map([['Index/Document.iwa', iwa(objects)]]));
}

const OLD_STYLES = `
<sf:paragraphstyle sfa:ID="p-head" sf:ident="head-para"><sf:property-map>
  <sf:fontName><sf:string sfa:string="Helvetica-Bold"/></sf:fontName>
  <sf:bold><sf:number sfa:number="1" sfa:type="i"/></sf:bold>
  <sf:fontColor><sf:null/></sf:fontColor>
  <sf:alignment><sf:number sfa:number="2" sfa:type="i"/></sf:alignment>
</sf:property-map></sf:paragraphstyle>
<sf:cell-style sfa:ID="cs-head"><sf:property-map>
  <sf:fill><sf:color sfa:r="1" sfa:g="1" sfa:b="0" sfa:a="1"/></sf:fill>
  <sf:SFTCellStylePropertyParagraphStyle><sf:paragraphstyle-ref sfa:IDREF="p-head"/></sf:SFTCellStylePropertyParagraphStyle>
</sf:property-map></sf:cell-style>
<sf:cell-style sfa:ID="cs-body" sf:ident="body-cell"><sf:property-map>
  <sf:SFTCellTextWrapProperty><sf:number sfa:number="1" sfa:type="i"/></sf:SFTCellTextWrapProperty>
</sf:property-map></sf:cell-style>
<sf:cell-style sfa:ID="cs-money" sf:parent-ident="body-cell"><sf:property-map>
  <sf:fill/>
  <sf:SFTCellStylePropertyNumberFormat><sf:number-format sf:format-type="1" sf:format-decimal-places="2" sf:format-currency-code="EUR"
    sf:format-negative-style="1" sf:format-show-thousands-separator="true"/></sf:SFTCellStylePropertyNumberFormat>
</sf:property-map></sf:cell-style>
<sf:cell-style sfa:ID="cs-date"><sf:property-map>
  <sf:SFTCellStylePropertyDateTimeFormat><sf:date-format sf:fmt="d MMM yyyy"/></sf:SFTCellStylePropertyDateTimeFormat>
</sf:property-map></sf:cell-style>
<sf:vector-style sfa:ID="vs-line"><sf:property-map>
  <sf:SFTStrokeProperty><sf:stroke sf:width="0.35"><sf:pattern sf:type="solid"/><sf:color sfa:r="0" sfa:g="0" sfa:b="1" sfa:a="1"/></sf:stroke></sf:SFTStrokeProperty>
</sf:property-map></sf:vector-style>
<sf:tabular-style sfa:ID="ts"><sf:property-map>
  <sf:SFTDefaultHeaderRowCellStyleProperty><sf:cell-style-ref sfa:IDREF="cs-head"/></sf:SFTDefaultHeaderRowCellStyleProperty>
</sf:property-map></sf:tabular-style>`;

const OLD_COSTS = `
<sf:tabular-info><sf:tabular-model sf:name="Costs" sf:id="aa11" sf:num-header-rows="1" sf:num-footer-rows="1"
  sf:num-header-columns="0" sf:header-rows-frozen="true" sf:header-columns-frozen="false">
<sf:tabular-style-ref sfa:IDREF="ts"/>
<sf:grid sf:numcols="3" sf:numrows="5">
<sf:columns sf:count="3"><sf:grid-column sf:width="72"/><sf:grid-column sf:width="150"/><sf:grid-column sf:width="72"/></sf:columns>
<sf:rows sf:count="5"><sf:grid-row sf:height="18"/><sf:grid-row sf:height="18"/><sf:grid-row sf:height="30"/><sf:grid-row sf:height="18"/><sf:grid-row sf:height="18"/></sf:rows>
<sf:horizontal-gridline-styles><sf:style-run sf:gridline-index="1"><sf:vector-style-ref sfa:IDREF="vs-line" sf:start-index="0" sf:stop-index="3"/></sf:style-run></sf:horizontal-gridline-styles>
<sf:datasource>
<sf:t sf:ct="0"><sf:ct sfa:s="Item"/></sf:t><sf:t><sf:ct sfa:s="Cost"/></sf:t><sf:t><sf:ct sfa:s="Date"/></sf:t>
<sf:t sf:s="cs-body"><sf:ct sfa:s="Rent"/></sf:t><sf:n sf:s="cs-money" sf:v="1200.5"/><sf:d sf:s="cs-date" sf:cell-date="2009-03-01T00:00:00"/>
<sf:t><sf:ct><sf:so><sf:text-storage><sf:text-body><sf:p>Power</sf:p><sf:p>and gas</sf:p></sf:text-body></sf:text-storage></sf:so></sf:ct></sf:t>
<sf:n sf:s="cs-money" sf:v="80"/>
<sf:t sf:ct="255" sf:col-span="2"><sf:ct sfa:s="Note"/></sf:t><sf:s/><sf:cb sf:v="1"/>
<sf:t><sf:ct sfa:s="Total"/></sf:t>
<sf:f sf:s="cs-money"><sf:fo sfa:ID="fo-1" sf:fs="=SUM(B)" sf:hc="1025"/><sf:r><sf:rn sf:v="1280.5"/></sf:r></sf:f>
<sf:f><sf:of><sf:mf-ref sfa:IDREF="fo-1"/></sf:of><sf:r><sf:rn sf:v="1"/></sf:r></sf:f>
</sf:datasource></sf:grid></sf:tabular-model></sf:tabular-info>`;

const OLD_SUMMARY = `
<sf:tabular-info><sf:tabular-model sf:name="Totals" sf:id="BB22" sf:num-header-rows="0" sf:num-footer-rows="0" sf:num-header-columns="0">
<sf:grid sf:numcols="1" sf:numrows="1"><sf:columns sf:count="1"><sf:grid-column sf:width="72"/></sf:columns><sf:rows sf:count="1"><sf:grid-row sf:height="18"/></sf:rows>
<sf:datasource><sf:f sf:ct="0"><sf:fo sf:fs="=SFTGlobalID_AA11::B2*2" sf:hc="0"/><sf:r><sf:rn sf:v="2401"/></sf:r></sf:f></sf:datasource>
</sf:grid></sf:tabular-model></sf:tabular-info>
<sf:chart-info/>`;

function oldDocument() {
  const page = (name, drawables) => `<ls:workspace ls:workspace-name="${name}"><ls:page-info><sf:layers><sf:layer><sf:drawables>${drawables}</sf:drawables></sf:layer></sf:layers></ls:page-info></ls:workspace>`;
  const xml = `<?xml version="1.0"?>
<ls:document xmlns:sfa="http://developer.apple.com/namespaces/sfa" xmlns:sf="http://developer.apple.com/namespaces/sf" xmlns:ls="http://developer.apple.com/namespaces/ls">
<ls:stylesheet sfa:ID="ls:stylesheet-0"><sf:styles>${OLD_STYLES}</sf:styles></ls:stylesheet>
<ls:workspace-array>${page('Budget', OLD_COSTS)}${page('Summary', OLD_SUMMARY)}</ls:workspace-array>
</ls:document>`;
  return new Package(new Map([['index.xml', new TextEncoder().encode(xml)]]));
}

describe('Numbers documents', () => {
  it('reads the tables of Numbers 3 and later, values, formulas, merges and frozen headers', async () => {
    const { document, losses } = await readNumbers(modernDocument());
    expect(document.sheets).toHaveLength(1);
    const [sheet] = document.sheets;
    expect(sheet.name).toBe('Sheet 1_Table 1');
    const cells = Object.fromEntries(Object.entries(sheet.cells).map(([at, c]) => [at, { v: c.v, f: c.f }]));
    expect(cells).toEqual({
      '0,0': { v: 'Name', f: undefined },
      '0,1': { v: 42.5, f: undefined },
      '1,0': { v: 43952, f: undefined },
      '1,1': { v: true, f: undefined },
      '2,0': { v: 10, f: undefined },
      '2,1': { v: 52.5, f: '=B1+A3' },
      '3,0': { v: 'Total', f: undefined },
    });
    expect(document.styles[sheet.cells['1,0'].s].format).toBe('yyyy-mm-dd');
    expect(sheet.cells['2,1'].i).toBe(1);
    expect(sheet.merges).toEqual([{ top: 3, left: 0, bottom: 3, right: 1 }]);
    expect(sheet.frozen).toEqual({ rows: 1, cols: 0 });
    expect(losses.lines()).toEqual([]);
  });

  it('reads the XML of Numbers 2008 and 2009, looks, lines, formulas and references to other tables', async () => {
    const { document, losses } = await readNumbers(oldDocument());
    const [costs, totals] = document.sheets;
    expect(document.sheets.map((sheet) => sheet.name)).toEqual(['Budget_Costs', 'Summary_Totals']);
    const look = (sheet, at) => document.styles[sheet.cells[at].s];

    expect(costs.cells['0,0'].v).toBe('Item');
    const blue = { style: 'solid', width: 1, color: '#0000ff' };
    expect(look(costs, '0,0')).toEqual({ bg: '#ffff00', font: 'Helvetica-Bold', bold: true, align: 'center', borders: { bottom: blue } });
    expect(costs.cells['1,1'].v).toBe(1200.5);
    expect(look(costs, '1,1')).toEqual({ wrap: true, format: '[$€]#,##0.00;[RED]-[$€]#,##0.00' });
    expect(costs.cells['1,2'].v).toBe(39873);
    expect(look(costs, '1,2').format).toBe('d mmm yyyy');
    expect(costs.cells['2,0'].v).toBe('Power\nand gas');
    expect(costs.cells['3,0'].v).toBe('Note');
    expect(costs.cells['3,1']).toBeUndefined();
    expect(costs.cells['3,2'].v).toBe(true);
    expect(costs.merges).toEqual([{ top: 3, left: 0, bottom: 3, right: 1 }]);
    expect(costs.cells['4,1']).toMatchObject({ v: 1280.5, f: '=SUM(B$2:B$4)', i: 1 });
    expect(costs.cells['4,2']).toMatchObject({ v: 1, f: '=SUM(C$2:C$4)' });
    expect(costs.cols).toEqual({ 1: { w: 200 } });
    expect(costs.rows[2]).toEqual({ h: 40 });
    expect(costs.frozen).toEqual({ rows: 1, cols: 0 });

    expect(totals.cells['0,0']).toMatchObject({ v: 2401, f: '=Budget_Costs!B2*2' });
    expect(losses.lines().map((line) => line.replace(/ \(\d+\)$/, ''))).toEqual([
      'Charts, pictures and shapes of Numbers files, left out',
      'Checkboxes, sliders, steppers, pop-up menus and star ratings, kept as their values',
    ]);
  });

  it('refuses what it cannot read', async () => {
    await expect(readNumbers(new Package(new Map([['other.txt', new Uint8Array([1])]])))).rejects.toThrow('not a Numbers document');
    await expect(readNumbers(new Package(new Map([['.iwph', new Uint8Array([1])], ['Index/Document.iwa', new Uint8Array()]])))).rejects.toThrow('password');
    const bad = new Package(new Map([['Index/Document.iwa', new Uint8Array([0, 5, 0, 0, 1, 2])]]));
    await expect(readNumbers(bad)).rejects.toThrow();
  });
});
