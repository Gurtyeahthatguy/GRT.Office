// @vitest-environment jsdom

/** OpenOffice.org 1.0 text documents and formulas, written here as StarOffice 6 and OpenOffice.org 1.x wrote them, read through the OpenDocument reader. */

import { describe, it, expect } from 'vitest';
import { Package } from '../src/js/core/package.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { readOldText, OLD_TEXT_EXTENSIONS, OFFERED_TEXT_EXTENSIONS } from '../src/js/core/formats/old-text.js';
import { oooAsOdf, oooPartAsOdf, oooKind, readOoo } from '../src/js/core/formats/ooo-xml.js';
import { readFormulaFile } from '../src/js/core/formats/math-ml.js';
import { baseFormat, isTemplate } from '../src/js/core/formats/templates.js';
import { runsText } from '../src/js/core/editor/model.js';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const NAMESPACES = 'xmlns:office="http://openoffice.org/2000/office" xmlns:style="http://openoffice.org/2000/style" xmlns:text="http://openoffice.org/2000/text" xmlns:table="http://openoffice.org/2000/table" xmlns:draw="http://openoffice.org/2000/drawing" xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:number="http://openoffice.org/2000/datastyle" xmlns:svg="http://www.w3.org/2000/svg" xmlns:chart="http://openoffice.org/2000/chart" xmlns:dr3d="http://openoffice.org/2000/dr3d" xmlns:math="http://www.w3.org/1998/Math/MathML" xmlns:form="http://openoffice.org/2000/form" xmlns:script="http://openoffice.org/2000/script"';

const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE office:document-content PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "office.dtd">
<office:document-content ${NAMESPACES} office:class="text" office:version="1.0">
<office:script><script:library-embedded script:name="Standard"/></office:script>
<office:font-decls><style:font-decl style:name="Tahoma" fo:font-family="Tahoma"/><style:font-decl style:name="Courier New" fo:font-family="&apos;Courier New&apos;" style:font-family-generic="modern" style:font-pitch="fixed"/></office:font-decls>
<office:automatic-styles>
<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"><style:properties fo:text-align="center" style:justify-single-word="false"/></style:style>
<style:style style:name="T1" style:family="text"><style:properties fo:font-weight="bold"/></style:style>
<style:style style:name="T2" style:family="text"><style:properties fo:font-style="italic" style:text-underline="single" style:text-underline-color="font-color"/></style:style>
<style:style style:name="T3" style:family="text"><style:properties style:text-crossing-out="single-line" fo:color="#ff0000"/></style:style>
<style:style style:name="Table1" style:family="table"><style:properties style:width="16.999cm" table:align="margins"/></style:style>
<style:style style:name="Table1.A1" style:family="table-cell"><style:properties fo:background-color="#ffff00" fo:padding="0.097cm" fo:border="0.002cm solid #000000"/></style:style>
<style:style style:name="fr1" style:family="graphics" style:parent-style-name="Graphics"><style:properties style:wrap="none" style:horizontal-pos="center" style:horizontal-rel="paragraph"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:style-name="Bullet Symbols" text:bullet-char="•"><style:properties text:space-before="0.635cm" text:min-label-width="0.635cm" style:font-name="StarSymbol"/></text:list-level-style-bullet></text:list-style>
</office:automatic-styles>
<office:body>
<text:sequence-decls><text:sequence-decl text:display-outline-level="0" text:name="Table"/></text:sequence-decls>
<text:h text:style-name="Heading 1" text:level="1">Chapter one</text:h>
<text:p text:style-name="P1">Centred <text:span text:style-name="T1">bold</text:span> and <text:span text:style-name="T2">italic underlined</text:span><text:tab-stop/>after a tab<text:footnote text:id="ftn0"><text:footnote-citation>1</text:footnote-citation><text:footnote-body><text:p text:style-name="Footnote">A note in città.</text:p></text:footnote-body></text:footnote> and <text:span text:style-name="T3">struck</text:span>.</text:p>
<text:unordered-list text:style-name="L1"><text:list-item><text:p text:style-name="Standard">First</text:p></text:list-item><text:list-item><text:p text:style-name="Standard">Second</text:p></text:list-item></text:unordered-list>
<text:ordered-list text:style-name="Numbering 1"><text:list-item><text:p text:style-name="Standard">One</text:p></text:list-item></text:ordered-list>
<table:table table:name="Table1" table:style-name="Table1"><table:table-column table:style-name="Table1.A" table:number-columns-repeated="2"/>
<table:table-row><table:table-cell table:style-name="Table1.A1" table:value-type="string"><text:p text:style-name="Table Contents">Name</text:p></table:table-cell><table:table-cell table:value-type="float" table:value="42"><text:p text:style-name="Table Contents">42</text:p></table:table-cell></table:table-row>
</table:table>
<text:p text:style-name="Standard"><draw:image draw:style-name="fr1" draw:name="Image1" text:anchor-type="paragraph" svg:width="2cm" svg:height="2cm" draw:z-index="0" xlink:href="#Pictures/100000000000000100000001.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>With a picture</text:p>
<text:p text:style-name="Standard"><draw:image draw:style-name="fr1" draw:name="Image2" text:anchor-type="as-char" svg:width="1cm" svg:height="1cm" xlink:href="http://example.com/tracker.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>Remote</text:p>
<text:p text:style-name="Standard"><office:annotation office:author="Reviewer" office:create-date="2003-04-13"><text:p>Check this</text:p></office:annotation>Annotated <text:a xlink:type="simple" xlink:href="https://example.org/">a link</text:a></text:p>
<text:p text:style-name="Text body"><text:span text:style-name="Source Text">code</text:span><text:s text:c="3"/>spaced<text:line-break/>next line</text:p>
</office:body>
</office:document-content>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NAMESPACES} office:version="1.0">
<office:font-decls><style:font-decl style:name="Times New Roman" fo:font-family="&apos;Times New Roman&apos;" style:font-family-generic="roman" style:font-pitch="variable"/></office:font-decls>
<office:styles>
<style:default-style style:family="paragraph"><style:properties style:font-name="Times New Roman" fo:font-size="12pt" fo:language="it" fo:country="IT" style:tab-stop-distance="1.251cm"/></style:default-style>
<style:style style:name="Standard" style:family="paragraph" style:class="text"/>
<style:style style:name="Text body" style:family="paragraph" style:parent-style-name="Standard" style:class="text"><style:properties fo:margin-top="0cm" fo:margin-bottom="0.212cm"/></style:style>
<style:style style:name="Heading 1" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Text body" style:class="text"><style:properties fo:font-size="115%" fo:font-weight="bold"/></style:style>
<text:footnotes-configuration style:num-format="1" text:start-value="0" text:footnotes-position="page" text:start-numbering-at="document"/>
<text:endnotes-configuration style:num-format="i" text:start-value="0"/>
<text:list-style style:name="Numbering 1"><text:list-level-style-number text:level="1" text:style-name="Numbering Symbols" style:num-suffix="." style:num-format="1"><style:properties text:min-label-width="0.499cm"/></text:list-level-style-number></text:list-style>
</office:styles>
<office:automatic-styles>
<style:page-master style:name="pm1"><style:properties fo:page-width="14.8cm" fo:page-height="21cm" style:num-format="1" style:print-orientation="portrait" fo:margin-top="1.5cm" fo:margin-bottom="1.5cm" fo:margin-left="1.5cm" fo:margin-right="1.5cm"/><style:header-style/><style:footer-style/></style:page-master>
</office:automatic-styles>
<office:master-styles><style:master-page style:name="Standard" style:page-master-name="pm1"/></office:master-styles>
</office:document-styles>`;

const manifest = (type) => `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="http://openoffice.org/2001/manifest">
<manifest:file-entry manifest:media-type="${type}" manifest:full-path="/"/>
<manifest:file-entry manifest:media-type="text/xml" manifest:full-path="content.xml"/>
</manifest:manifest>`;

const utf8 = (text) => new TextEncoder().encode(text);

function sxw({ mimetype = 'application/vnd.sun.xml.writer', content = CONTENT, styles = STYLES, extra = [] } = {}) {
  return new Package(new Map([
    ...(mimetype ? [['mimetype', utf8(mimetype)]] : []),
    ['content.xml', utf8(content)],
    ['styles.xml', utf8(styles)],
    ['META-INF/manifest.xml', utf8(manifest(mimetype ?? 'application/vnd.sun.xml.writer'))],
    ['Pictures/100000000000000100000001.png', PNG],
    ...extra,
  ]));
}

const texts = (document) => document.blocks.flatMap((b) => (b.items ? b.items.map((i) => runsText(i.runs)) : b.runs ? [runsText(b.runs)] : []));

describe('OpenOffice.org 1.0 text documents', () => {
  it('read through the OpenDocument reader: headings, looks, lists, a table, notes, pictures, comments and the page', async () => {
    const { document, images, losses } = await readOoo(sxw(), readOdt);
    const [heading, centred] = document.blocks;
    expect(heading).toMatchObject({ kind: 'heading', level: 1 });
    expect(runsText(heading.runs)).toBe('Chapter one');
    expect(centred.align).toBe('center');
    const run = (text) => centred.runs.find((r) => r.text === text);
    expect(run('bold').bold).toBe(true);
    expect(run('italic underlined')).toMatchObject({ italic: true, underline: true });
    expect(run('struck')).toMatchObject({ strike: true, color: '#ff0000' });
    expect(runsText(centred.runs)).toContain('\tafter a tab');
    const note = centred.runs.find((r) => r.object?.type === 'note');
    expect(note.object.runs.map((r) => r.text).join('')).toBe('A note in città.');

    const list = document.blocks.find((b) => b.kind === 'list' && b.listType === 'bullet');
    expect(list.items.map((i) => runsText(i.runs))).toEqual(['First', 'Second']);
    expect(document.blocks.find((b) => b.kind === 'list' && b.listType === 'number').items.map((i) => runsText(i.runs))).toEqual(['One']);

    const table = document.blocks.find((b) => b.kind === 'table');
    expect(table.rows[0].cells.map((c) => runsText(c.runs))).toEqual(['Name', '42']);
    expect(table.rows[0].cells[0].bg).toBe('#ffff00');

    expect([...images.values()]).toContainEqual(PNG);
    expect(texts(document)).toContain('With a picture');
    const all = texts(document).join('\n');
    expect(all).toContain('code   spaced\nnext line');
    const commented = document.blocks.find((b) => runsText(b.runs ?? []).includes('Annotated'));
    expect(commented.runs.find((r) => r.link)?.link).toBe('https://example.org/');
    expect(JSON.stringify(document)).toContain('Check this');

    expect(document.page).toMatchObject({ margins: { top: 15, bottom: 15, left: 15, right: 15 } });
    expect(losses.lines()).toContain('Macros, never run and not kept');
    expect(losses.lines().some((line) => line.includes('example.com') && line.includes('never fetched'))).toBe(true);
  });

  it('turn their parts into OpenDocument: properties split by kind, frames around pictures, notes and lists renamed', () => {
    const odf = oooPartAsOdf(CONTENT, 'text');
    expect(odf).toContain('<office:body><office:text>');
    expect(odf).toContain('<style:paragraph-properties fo:text-align="center" style:justify-single-word="false"/>');
    expect(odf).toContain('<style:text-properties fo:font-style="italic" style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"/>');
    expect(odf).toContain('style:text-line-through-style="solid"');
    expect(odf).toContain('<style:table-cell-properties fo:background-color="#ffff00"');
    expect(odf).toContain('style:family="graphic"');
    expect(odf).toContain('<text:h text:style-name="Heading_20_1" text:outline-level="1">');
    expect(odf).toContain('<text:note text:note-class="footnote" text:id="ftn0"><text:note-citation>1</text:note-citation><text:note-body>');
    expect(odf).toContain('<text:list text:style-name="L1">');
    expect(odf).toContain('<text:tab/>');
    expect(odf).toMatch(/<draw:frame draw:style-name="fr1" draw:name="Image1" text:anchor-type="paragraph" svg:width="2cm" svg:height="2cm" draw:z-index="0"><draw:image xlink:href="Pictures\/100000000000000100000001.png"/);
    expect(odf).toContain('office:value-type="float" office:value="42"');
    expect(odf).toContain('<office:annotation><dc:creator>Reviewer</dc:creator><dc:date>2003-04-13</dc:date>');
    expect(odf).not.toContain('<script:');
    expect(odf).toContain('<text:list-level-style-bullet text:level="1" text:style-name="Bullet_20_Symbols" text:bullet-char="•"><style:list-level-properties text:space-before="0.635cm" text:min-label-width="0.635cm"/><style:text-properties style:font-name="StarSymbol"/>');
    expect(odf).not.toContain('office:class');
    const styles = oooPartAsOdf(STYLES);
    expect(styles).toContain('<style:style style:name="Text_20_body" style:display-name="Text body" style:family="paragraph" style:parent-style-name="Standard"');
    expect(styles).toContain('<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="14.8cm"');
    expect(styles).toContain('<style:master-page style:name="Standard" style:page-layout-name="pm1"/>');
    expect(styles).toContain('<style:font-face style:name="Times New Roman" svg:font-family="&apos;Times New Roman&apos;"'.replace('&apos;', "'").replace('&apos;', "'"));
    expect(styles).toContain('<text:notes-configuration text:note-class="footnote"');
    expect(styles).toContain('<style:paragraph-properties style:tab-stop-distance="1.251cm"/><style:text-properties style:font-name="Times New Roman" fo:font-size="12pt" fo:language="it" fo:country="IT"/>');
  });

  it('templates open as new documents, and a package without its media type is told by its content', async () => {
    expect(isTemplate('stw')).toBe(true);
    expect(baseFormat('stw')).toBe('sxw');
    expect(oooKind(sxw({ mimetype: null }))).toBe('application/vnd.sun.xml.writer');
    const template = oooAsOdf(sxw({ mimetype: 'application/vnd.sun.xml.writer.template' }));
    expect(template.pkg.text('mimetype')).toBe('application/vnd.oasis.opendocument.text-template');
    expect(template.pkg.text('META-INF/manifest.xml')).toContain('application/vnd.oasis.opendocument.text-template');
    const file = { bytes: async () => new Uint8Array(), package: async () => sxw() };
    const read = await readOldText('sxw', file, { readOdt });
    expect(texts(read.document)[0]).toBe('Chapter one');
  });

  it('a formula, .sxm, reads as the OpenDocument formula it became', () => {
    const content = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE math:math PUBLIC "-//OpenOffice.org//DTD Modified W3C MathML 1.01//EN" "math.dtd">
<math:math xmlns:math="http://www.w3.org/1998/Math/MathML"><math:semantics><math:mrow><math:mi>a</math:mi><math:mo>+</math:mo><math:mi>b</math:mi></math:mrow><math:annotation math:encoding="StarMath 5.0">a + b</math:annotation></math:semantics></math:math>`;
    const pkg = new Package(new Map([['mimetype', utf8('application/vnd.sun.xml.math')], ['content.xml', utf8(content)]]));
    const { pkg: odf, kind } = oooAsOdf(pkg);
    expect(kind).toBe('formula');
    expect(odf.text('mimetype')).toBe('application/vnd.oasis.opendocument.formula');
    const object = readFormulaFile(odf.text('content.xml'));
    expect(object.mathml).toMatch(/<(math:)?mi>a<\/(math:)?mi><(math:)?mo>\+<\/(math:)?mo>/);
  });

  it('refuse what is not one, or is hostile, with an error and nothing else', async () => {
    expect(() => oooAsOdf(new Package(new Map([['content.xml', utf8('<a/>')]])))).toThrow('not an OpenOffice.org 1.0 document');
    expect(() => oooAsOdf(sxw({ content: `<office:document-content ${NAMESPACES} office:class="text"><office:body><text:p>` }))).toThrow('not well-formed');
    const bomb = `<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><office:document-content ${NAMESPACES} office:class="text"><office:body><text:p>&b;</text:p></office:body></office:document-content>`;
    expect(() => oooAsOdf(sxw({ content: bomb }))).toThrow('entities');
    const deep = `<office:document-content ${NAMESPACES} office:class="text"><office:body>${'<text:section>'.repeat(400)}${'</text:section>'.repeat(400)}</office:body></office:document-content>`;
    expect(() => oooAsOdf(sxw({ content: deep }))).toThrow('nested');
    const manifest = ['META-INF/manifest.xml', utf8('<manifest:manifest xmlns:manifest="http://openoffice.org/2001/manifest"><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry></manifest:manifest>')];
    expect(() => oooAsOdf(new Package(new Map([['mimetype', utf8('application/vnd.sun.xml.writer')], ['content.xml', utf8('x')], manifest])))).toThrow('password');
    // Elements of no known namespace, and the events that would run macros, are left out.
    const odd = `<office:document-content ${NAMESPACES} xmlns:x="urn:x" office:class="text"><office:body><x:payload><text:p>hidden</text:p></x:payload><text:p x:attr="1">Seen<draw:a xlink:href="https://example.org/"><office:events><script:event script:event-name="dom:mouseover" script:language="StarBasic" script:macro-name="Evil"/></office:events></draw:a></text:p></office:body></office:document-content>`;
    const { document, losses } = await readOoo(sxw({ content: odd }), readOdt);
    expect(texts(document)).toEqual(['Seen']);
    expect(losses.lines()).toContain('Actions set to run on events, never run');
  });

  it('are the only old formats Open offers, the others never having met a real file', async () => {
    globalThis.__TAURI__ ??= { core: { invoke: async () => null }, event: { listen: async () => () => {} } };
    const { FILTERS } = await import('../src/js/io.js');
    const offered = FILTERS.documents.flatMap((f) => f.extensions);
    const old = OLD_TEXT_EXTENSIONS.filter((ext) => !OFFERED_TEXT_EXTENSIONS.includes(ext));
    expect(offered).toEqual(expect.arrayContaining(OFFERED_TEXT_EXTENSIONS));
    expect(old.length).toBeGreaterThan(0);
    expect(old.filter((ext) => offered.includes(ext))).toEqual([]);
  });
});
