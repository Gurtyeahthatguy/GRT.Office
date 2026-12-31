// @vitest-environment jsdom

/** OpenOffice.org 1.0 spreadsheets, written here as StarOffice 6 and OpenOffice.org 1.x wrote them, read through the OpenDocument reader. */

import { describe, it, expect } from 'vitest';
import { Package } from '../src/js/core/package.js';
import { readOds } from '../src/js/core/formats/ods.js';
import { readOldSheet, OLD_SHEET_EXTENSIONS, OFFERED_SHEET_EXTENSIONS } from '../src/js/core/formats/old-sheets.js';
import { oooAsOdf, oooPartAsOdf } from '../src/js/core/formats/ooo-xml.js';
import { baseFormat, isTemplate } from '../src/js/core/formats/templates.js';

const NAMESPACES = 'xmlns:office="http://openoffice.org/2000/office" xmlns:style="http://openoffice.org/2000/style" xmlns:text="http://openoffice.org/2000/text" xmlns:table="http://openoffice.org/2000/table" xmlns:draw="http://openoffice.org/2000/drawing" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:number="http://openoffice.org/2000/datastyle" xmlns:svg="http://www.w3.org/2000/svg" xmlns:chart="http://openoffice.org/2000/chart" xmlns:dr3d="http://openoffice.org/2000/dr3d" xmlns:math="http://www.w3.org/1998/Math/MathML" xmlns:form="http://openoffice.org/2000/form" xmlns:script="http://openoffice.org/2000/script"';

const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE office:document-content PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "office.dtd">
<office:document-content ${NAMESPACES} office:class="spreadsheet" office:version="1.0">
<office:script/>
<office:font-decls><style:font-decl style:name="Albany" fo:font-family="Albany" style:font-family-generic="swiss" style:font-pitch="variable"/></office:font-decls>
<office:automatic-styles>
<style:style style:name="co1" style:family="table-column"><style:properties fo:break-before="auto" style:column-width="2.267cm"/></style:style>
<style:style style:name="co2" style:family="table-column"><style:properties fo:break-before="auto" style:column-width="4.5cm"/></style:style>
<style:style style:name="ro1" style:family="table-row"><style:properties fo:break-before="auto"/></style:style>
<style:style style:name="ro2" style:family="table-row"><style:properties style:row-height="1cm" fo:break-before="auto"/></style:style>
<style:style style:name="ta1" style:family="table" style:master-page-name="Default"><style:properties table:display="true"/></style:style>
<number:date-style style:name="N36" style:family="data-style" number:automatic-order="true"><number:day number:style="long"/><number:text>/</number:text><number:month number:style="long"/><number:text>/</number:text><number:year number:style="long"/></number:date-style>
<number:number-style style:name="N4" style:family="data-style"><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:number-style>
<number:number-style style:name="N4P0" style:family="data-style"><style:properties fo:color="#ff0000"/><number:text>-</number:text><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"/></number:number-style>
<style:style style:name="ce1" style:family="table-cell" style:parent-style-name="Default"><style:properties fo:background-color="#ffff00" fo:font-weight="bold" fo:text-align="center" style:text-align-source="fix" fo:vertical-align="middle" style:text-underline="double"/></style:style>
<style:style style:name="ce2" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N36"/>
<style:style style:name="ce3" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N4"/>
</office:automatic-styles>
<office:body>
<table:table table:name="Sheet1" table:style-name="ta1">
<table:table-column table:style-name="co2" table:default-cell-style-name="Default"/>
<table:table-column table:style-name="co1" table:number-columns-repeated="2" table:default-cell-style-name="Default"/>
<table:table-row table:style-name="ro2">
<table:table-cell table:style-name="ce1"><text:p>Item</text:p></table:table-cell>
<table:table-cell table:style-name="ce3" table:value-type="float" table:value="1.5"><text:p>1.50</text:p></table:table-cell>
<table:table-cell table:value-type="float" table:value="2.5"><text:p>2.5</text:p></table:table-cell>
</table:table-row>
<table:table-row table:style-name="ro1">
<table:table-cell table:style-name="ce2" table:value-type="date" table:date-value="2003-04-13"><text:p>13/04/2003</text:p></table:table-cell>
<table:table-cell table:formula="=SUM([.B1:.C1])" table:value-type="float" table:value="4"><text:p>4</text:p></table:table-cell>
<table:table-cell table:formula="=[$Sheet2.A1]*2" table:value-type="float" table:value="14"><text:p>14</text:p></table:table-cell>
</table:table-row>
<table:table-row table:style-name="ro1" table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3"/></table:table-row>
<table:table-row table:style-name="ro1">
<table:table-cell table:value-type="boolean" table:boolean-value="true"><text:p>TRUE</text:p></table:table-cell>
<table:table-cell table:value-type="string"><text:p>città</text:p></table:table-cell>
<table:table-cell table:formula="=IF([.A5];&quot;yes&quot;;&quot;no&quot;)" table:value-type="string" table:string-value="yes"><text:p>yes</text:p></table:table-cell>
</table:table-row>
</table:table>
<table:table table:name="Sheet2" table:style-name="ta1">
<table:table-column table:style-name="co1" table:default-cell-style-name="Default"/>
<table:table-row table:style-name="ro1"><table:table-cell table:value-type="float" table:value="7"><text:p>7</text:p></table:table-cell></table:table-row>
</table:table>
<table:named-expressions><table:named-range table:name="Items" table:base-cell-address="$Sheet1.$A$1" table:cell-range-address="$Sheet1.$B$1:.$C$1"/></table:named-expressions>
</office:body>
</office:document-content>`;

const utf8 = (text) => new TextEncoder().encode(text);
const sxc = (mimetype = 'application/vnd.sun.xml.calc', content = CONTENT) => new Package(new Map([
  ['mimetype', utf8(mimetype)],
  ['content.xml', utf8(content)],
  ['META-INF/manifest.xml', utf8('<manifest:manifest xmlns:manifest="http://openoffice.org/2001/manifest"/>')],
]));
const file = (pkg) => ({ bytes: async () => new Uint8Array(), package: async () => pkg, name: 'Book' });

describe('OpenOffice.org 1.0 spreadsheets', () => {
  it('read as Calc reads them: values, dates, formulas in their own syntax, looks, widths and names', async () => {
    const { document, losses } = await readOldSheet('sxc', file(sxc()), { readOds });
    const [one, two] = document.sheets;
    expect(document.sheets.map((s) => s.name)).toEqual(['Sheet1', 'Sheet2']);
    const at = (key) => one.cells[key];
    expect(at('0,0').v).toBe('Item');
    expect(at('0,1').v).toBe(1.5);
    expect(at('1,0').v).toBe(37724);
    expect(at('1,1')).toMatchObject({ f: '=SUM(B1:C1)', v: 4 });
    expect(at('1,2').f).toBe('=Sheet2!A1*2');
    expect(at('4,0').v).toBe(true);
    expect(at('4,1').v).toBe('città');
    expect(at('4,2').f).toBe('=IF(A5,"yes","no")');
    expect(two.cells['0,0'].v).toBe(7);
    const look = document.styles[at('0,0').s];
    expect(look).toMatchObject({ bold: true, bg: '#ffff00', align: 'center', valign: 'middle' });
    expect(document.styles[at('1,0').s].format).toMatch(/dd\/mm\/yyyy/i);
    expect(document.styles[at('0,1').s].format).toBe('#,##0.00');
    expect(one.cols[0].w).toBeGreaterThan(one.cols[1].w);
    expect(one.rows[0].h).toBeGreaterThan(30);
    expect(document.names).toEqual({ ITEMS: '=Sheet1!$B$1:$C$1' });
    expect(losses.lines()).toEqual([]);
  });

  it('their templates open as new workbooks, and the formulas carry the prefix OpenDocument gave them', () => {
    expect(OLD_SHEET_EXTENSIONS).toEqual(expect.arrayContaining(['sxc', 'stc']));
    expect(isTemplate('stc')).toBe(true);
    expect(baseFormat('stc')).toBe('sxc');
    expect(oooAsOdf(sxc('application/vnd.sun.xml.calc.template')).pkg.text('mimetype')).toBe('application/vnd.oasis.opendocument.spreadsheet-template');
    const odf = oooPartAsOdf(CONTENT, 'spreadsheet');
    expect(odf).toContain('table:formula="oooc:=SUM([.B1:.C1])" office:value-type="float" office:value="4"');
    expect(odf).toContain('<style:table-cell-properties fo:background-color="#ffff00" style:text-align-source="fix" style:vertical-align="middle"/><style:paragraph-properties fo:text-align="center"/>');
    expect(odf).toContain('<number:number-style style:name="N4P0" style:family="data-style"><style:text-properties fo:color="#ff0000"/>');
    expect(odf).toContain('<style:table-column-properties fo:break-before="auto" style:column-width="4.5cm"/>');
  });

  it('refuse a damaged one with an error and nothing else', async () => {
    await expect(readOldSheet('sxc', file(sxc('application/vnd.sun.xml.calc', `<office:document-content ${NAMESPACES} office:class="spreadsheet"><office:body><table:table>`)), { readOds })).rejects.toThrow('not well-formed');
    await expect(readOldSheet('sxc', file(new Package(new Map([['other', new Uint8Array([1])]]))), { readOds })).rejects.toThrow('not an OpenOffice.org 1.0 document');
    await expect(readOldSheet('wk9', file(sxc()), { readOds })).rejects.toThrow('does not open');
  });

  it('are the only old formats Open offers, the others never having met a real file', async () => {
    globalThis.__TAURI__ ??= { core: { invoke: async () => null }, event: { listen: async () => () => {} } };
    const { FILTERS } = await import('../src/js/io.js');
    const offered = FILTERS.spreadsheets.flatMap((f) => f.extensions);
    const old = OLD_SHEET_EXTENSIONS.filter((ext) => !OFFERED_SHEET_EXTENSIONS.includes(ext));
    expect(offered).toEqual(expect.arrayContaining(OFFERED_SHEET_EXTENSIONS));
    expect(old.length).toBeGreaterThan(0);
    expect(old.filter((ext) => offered.includes(ext))).toEqual([]);
  });
});
