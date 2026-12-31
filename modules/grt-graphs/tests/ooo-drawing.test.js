// @vitest-environment jsdom

/** OpenOffice.org 1.0 drawings, written here as OpenOffice.org 1.x wrote them and, where the system has it, one it shipped, read through the OpenDocument reader. */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { unzip } from '../../../scripts/unzip.mjs';
import { Package } from '../src/js/core/package.js';
import { readOdg } from '../src/js/core/formats/odg.js';
import { readOldDrawing, OLD_DRAWING_EXTENSIONS } from '../src/js/core/formats/old-drawings.js';
import { baseFormat, isTemplate } from '../src/js/core/formats/templates.js';

const NAMESPACES = 'xmlns:office="http://openoffice.org/2000/office" xmlns:style="http://openoffice.org/2000/style" xmlns:text="http://openoffice.org/2000/text" xmlns:table="http://openoffice.org/2000/table" xmlns:draw="http://openoffice.org/2000/drawing" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="http://www.w3.org/2000/svg" xmlns:presentation="http://openoffice.org/2000/presentation" xmlns:script="http://openoffice.org/2000/script"';
const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE office:document-content PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "office.dtd">
<office:document-content ${NAMESPACES} office:class="drawing" office:version="1.0">
<office:script/>
<office:automatic-styles>
<style:style style:name="gr1" style:family="graphics" style:parent-style-name="standard"><style:properties draw:fill="solid" draw:fill-color="#ffffcc" svg:stroke-color="#800000" draw:textarea-vertical-align="top"/></style:style>
<style:style style:name="gr2" style:family="graphics" style:parent-style-name="standard"><style:properties draw:marker-end="Arrow" draw:marker-end-width="0.25cm"/></style:style>
<style:style style:name="T1" style:family="text"><style:properties fo:font-style="italic"/></style:style>
</office:automatic-styles>
<office:body>
<draw:page draw:name="page1" draw:style-name="dp1" draw:master-page-name="Standard">
<draw:rect draw:style-name="gr1" draw:id="1" draw:layer="layout" svg:width="4cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><text:p>Start <text:span text:style-name="T1">here</text:span></text:p></draw:rect>
<draw:ellipse draw:style-name="gr1" draw:id="2" draw:layer="layout" svg:width="4cm" svg:height="2cm" svg:x="9cm" svg:y="1cm"><text:p>End</text:p></draw:ellipse>
<draw:connector draw:style-name="gr2" draw:layer="layout" svg:x1="5cm" svg:y1="2cm" svg:x2="9cm" svg:y2="2cm" draw:start-shape="1" draw:start-glue-point="1" draw:end-shape="2" draw:end-glue-point="3"/>
<draw:text-box draw:style-name="gr1" draw:layer="layout" svg:width="6cm" svg:height="1cm" svg:x="1cm" svg:y="5cm"><text:p>A text box</text:p></draw:text-box>
</draw:page>
<draw:page draw:name="Second" draw:master-page-name="Standard"/>
</office:body>
</office:document-content>`;

const utf8 = (text) => new TextEncoder().encode(text);
const sxd = (content = CONTENT, mimetype = 'application/vnd.sun.xml.draw') => new Package(new Map([['mimetype', utf8(mimetype)], ['content.xml', utf8(content)]]));
const file = (pkg) => ({ bytes: async () => new Uint8Array(), package: async () => pkg });
const SHIPPED = '/usr/share/doc/python3-uno/modes.sxd';

describe('OpenOffice.org 1.0 drawings', () => {
  it('read as Draw reads them: pages, shapes with their text and look, connectors and text boxes', async () => {
    const { document } = await readOldDrawing('sxd', file(sxd()), { readOdg });
    expect(document.pages.map((p) => p.name)).toEqual(['page1', 'Second']);
    const [start, end, box] = document.pages[0].nodes;
    expect(start).toMatchObject({ shape: 'rectangle', text: 'Start here', x: 38, y: 38 });
    expect(end).toMatchObject({ shape: 'ellipse', text: 'End' });
    expect(box.text).toBe('A text box');
    expect(document.pages[0].edges[0]).toMatchObject({ from: start.id, to: end.id });
    expect(document.styles[start.style]).toMatchObject({ fill: '#ffffcc', stroke: '#800000' });
  });

  it('their templates open as new drawings', () => {
    expect(OLD_DRAWING_EXTENSIONS).toEqual(expect.arrayContaining(['sxd', 'std']));
    expect(isTemplate('std')).toBe(true);
    expect(baseFormat('std')).toBe('sxd');
  });

  it.skipIf(!existsSync(SHIPPED))('read the drawing OpenOffice.org 1.0 shipped with its Python bridge', async () => {
    const { document, losses } = await readOldDrawing('sxd', file(new Package(unzip(readFileSync(SHIPPED)))), { readOdg });
    const texts = document.pages[0].nodes.map((n) => n.text);
    expect(texts).toContain('PyUNO Runtime');
    expect(texts).toContain('Common python scripts using PyUNO');
    expect(losses.lines()).not.toContain('Macros, never run and not kept');
  });

  it('refuse a damaged one with an error and nothing else', async () => {
    await expect(readOldDrawing('sxd', file(sxd(CONTENT.slice(0, 900))), { readOdg })).rejects.toThrow('not well-formed');
    await expect(readOldDrawing('sxd', file(sxd(CONTENT, 'application/vnd.sun.xml.writer')), { readOdg })).rejects.toThrow('not a drawing');
    await expect(readOldDrawing('cdr', file(sxd()), { readOdg })).rejects.toThrow('does not open');
  });
});
