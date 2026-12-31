// @vitest-environment jsdom

/** OpenOffice.org 1.0 presentations and drawings, written here as StarOffice 6 and OpenOffice.org 1.x wrote them, read as Impress reads them. */

import { describe, it, expect } from 'vitest';
import { Package } from '../src/js/core/package.js';
import { readOdp } from '../src/js/core/formats/odp.js';
import { readOoo, oooPartAsOdf } from '../src/js/core/formats/ooo-xml.js';
import { baseFormat, isTemplate } from '../src/js/core/formats/templates.js';

const NAMESPACES = 'xmlns:office="http://openoffice.org/2000/office" xmlns:style="http://openoffice.org/2000/style" xmlns:text="http://openoffice.org/2000/text" xmlns:table="http://openoffice.org/2000/table" xmlns:draw="http://openoffice.org/2000/drawing" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:number="http://openoffice.org/2000/datastyle" xmlns:presentation="http://openoffice.org/2000/presentation" xmlns:svg="http://www.w3.org/2000/svg" xmlns:chart="http://openoffice.org/2000/chart" xmlns:dr3d="http://openoffice.org/2000/dr3d" xmlns:math="http://www.w3.org/1998/Math/MathML" xmlns:form="http://openoffice.org/2000/form" xmlns:script="http://openoffice.org/2000/script"';

const STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NAMESPACES} office:version="1.0">
<office:styles>
<style:style style:name="standard" style:family="graphics"><style:properties draw:stroke="solid" svg:stroke-width="0cm" svg:stroke-color="#000000" draw:fill="solid" draw:fill-color="#00b8ff" fo:font-family="Thorndale" fo:font-size="24pt"/></style:style>
</office:styles>
<office:automatic-styles>
<style:page-master style:name="PM1"><style:properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="28cm" fo:page-height="21cm" style:print-orientation="landscape"/></style:page-master>
<style:style style:name="dp1" style:family="drawing-page"><style:properties draw:background-size="border" draw:fill="solid" draw:fill-color="#ffffff"/></style:style>
</office:automatic-styles>
<office:master-styles>
<draw:layer-set><draw:layer draw:name="layout"/><draw:layer draw:name="background"/><draw:layer draw:name="backgroundobjects"/><draw:layer draw:name="controls"/><draw:layer draw:name="measurelines"/></draw:layer-set>
<style:master-page style:name="Default" style:page-master-name="PM1" draw:style-name="dp1">
<draw:text-box presentation:style-name="Default-title" draw:layer="backgroundobjects" svg:width="25.199cm" svg:height="3.256cm" svg:x="1.4cm" svg:y="0.837cm" presentation:class="title" presentation:placeholder="true"/>
<draw:text-box presentation:style-name="Default-outline1" draw:layer="backgroundobjects" svg:width="25.199cm" svg:height="13.609cm" svg:x="1.4cm" svg:y="4.914cm" presentation:class="outline" presentation:placeholder="true"/>
</style:master-page>
</office:master-styles>
</office:document-styles>`;

const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE office:document-content PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "office.dtd">
<office:document-content ${NAMESPACES} office:class="presentation" office:version="1.0">
<office:script/>
<office:automatic-styles>
<style:style style:name="dp1" style:family="drawing-page"><style:properties presentation:background-visible="true" presentation:background-objects-visible="true" presentation:transition-speed="medium" presentation:transition-style="fade-from-left"/></style:style>
<style:style style:name="gr1" style:family="graphics" style:parent-style-name="standard"><style:properties draw:fill-color="#ff0000" draw:textarea-vertical-align="middle"/></style:style>
<style:style style:name="pr1" style:family="presentation" style:parent-style-name="Default-title"><style:properties fo:min-height="3.256cm"/></style:style>
<style:style style:name="P1" style:family="paragraph"><style:properties fo:text-align="center"/></style:style>
<style:style style:name="T1" style:family="text"><style:properties fo:font-weight="bold" fo:color="#0000ff"/></style:style>
</office:automatic-styles>
<office:body>
<draw:page draw:name="page1" draw:style-name="dp1" draw:id="1" draw:master-page-name="Default" presentation:presentation-page-layout-name="AL1T0">
<draw:text-box presentation:style-name="pr1" draw:layer="layout" svg:width="25.199cm" svg:height="3.256cm" svg:x="1.4cm" svg:y="0.837cm" presentation:class="title" presentation:user-transformed="true"><text:p text:style-name="P1">Old <text:span text:style-name="T1">slides</text:span></text:p></draw:text-box>
<draw:text-box presentation:style-name="pr1" draw:layer="layout" svg:width="25.199cm" svg:height="13.609cm" svg:x="1.4cm" svg:y="4.914cm" presentation:class="outline"><text:unordered-list text:style-name="L2"><text:list-item><text:p>First point</text:p></text:list-item></text:unordered-list></draw:text-box>
<draw:rect draw:style-name="gr1" draw:layer="layout" svg:width="5cm" svg:height="3cm" svg:x="20cm" svg:y="15cm"><text:p>Box</text:p></draw:rect>
<presentation:notes><draw:page-thumbnail draw:layer="layout" svg:width="14.848cm" svg:height="11.135cm" svg:x="3.075cm" svg:y="2.257cm" draw:page-number="1" presentation:class="page"/><draw:text-box presentation:style-name="pr1" draw:layer="layout" svg:width="16.799cm" svg:height="13.365cm" svg:x="2.1cm" svg:y="14.107cm" presentation:class="notes"><text:p>Speak slowly</text:p></draw:text-box></presentation:notes>
</draw:page>
<draw:page draw:name="page2" draw:style-name="dp1" draw:master-page-name="Default"><draw:ellipse draw:style-name="gr1" draw:layer="layout" svg:width="4cm" svg:height="4cm" svg:x="2cm" svg:y="2cm"/></draw:page>
<presentation:settings presentation:show="Custom"/>
</office:body>
</office:document-content>`;

const utf8 = (text) => new TextEncoder().encode(text);
const pkg = (mimetype, content = CONTENT) => new Package(new Map([
  ['mimetype', utf8(mimetype)], ['content.xml', utf8(content)], ['styles.xml', utf8(STYLES)],
]));
const texts = (slide) => slide.elements.map((e) => (e.content ?? []).map((r) => r.text).join('')).filter(Boolean);

describe('OpenOffice.org 1.0 presentations', () => {
  it('read through the OpenDocument reader: slides, titles and outlines in frames, shapes, notes and transitions', async () => {
    const { document } = await readOoo(pkg('application/vnd.sun.xml.impress'), readOdp);
    expect(document.slides.length).toBe(2);
    const [first, second] = document.slides;
    expect(texts(first)).toEqual(['Old slides', 'First point', 'Box']);
    const title = first.elements[0];
    expect(title.content.find((r) => r.text === 'slides')).toMatchObject({ bold: true, color: '#0000ff' });
    expect(first.notes).toBe('Speak slowly');
    expect(first.transition).toBeTruthy();
    expect(second.elements[0]).toMatchObject({ kind: 'shape', shape: 'ellipse' });
    expect(first.elements[2].fillLook?.color ?? first.elements[2].fill).toBe('#ff0000');
    expect(document.canvas.w / document.canvas.h).toBeCloseTo(28 / 21, 2);
  });

  it('their templates open as new presentations, and a drawing opens with its pages as slides', async () => {
    expect(isTemplate('sti')).toBe(true);
    expect(baseFormat('sti')).toBe('sxi');
    expect(baseFormat('std')).toBe('sxd');
    const drawing = CONTENT.replace('office:class="presentation"', 'office:class="drawing"').replace(/<presentation:notes>.*?<\/presentation:notes>/s, '').replace(/<presentation:settings[^>]*\/>/, '');
    const { document } = await readOoo(pkg('application/vnd.sun.xml.draw', drawing), readOdp, { as: 'presentation' });
    expect(document.slides.length).toBe(2);
    expect(texts(document.slides[0])).toContain('Box');
    const odf = oooPartAsOdf(STYLES);
    expect(odf).toContain('<draw:frame presentation:style-name="Default-title" draw:layer="backgroundobjects"');
    expect(odf).toContain('presentation:class="title" presentation:placeholder="true"><draw:text-box/></draw:frame>');
  });

  it('refuse a damaged one with an error and nothing else', async () => {
    await expect(readOoo(pkg('application/vnd.sun.xml.impress', `<office:document-content ${NAMESPACES} office:class="presentation"><office:body><draw:page>`), readOdp)).rejects.toThrow('not well-formed');
    await expect(readOoo(new Package(new Map([['content.xml', utf8('<x/>')]])), readOdp)).rejects.toThrow('not an OpenOffice.org 1.0 document');
  });
});
