// @vitest-environment jsdom
import { describe, it, expect, afterAll } from 'vitest';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { DocumentModel, runsText, OBJECT } from '../src/js/core/editor/model.js';
import { decodeText, encodeText, documentText, blocksFromText, lineEndOf } from '../src/js/core/formats/plain-text.js';
import { readMarkdown, TASK_MARKS } from '../src/js/core/formats/markdown-read.js';
import { writeMarkdown } from '../src/js/core/formats/markdown-write.js';
import { readDocbook, writeDocbook, isDocbook } from '../src/js/core/formats/docbook.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { encodeBlock, decodeBlock } from '../src/js/core/package.js';
import { makeBlock } from '../src/js/core/editor/model.js';
import { readFictionBook, isFictionBook } from '../src/js/core/formats/fictionbook.js';
import { readAbiword } from '../src/js/core/formats/abiword.js';
import { oracleAvailable, scratch, cleanup, convert, writeBlock, readBlock } from '../../../scripts/oracle.mjs';

const lines = (doc) => new DocumentModel(doc).toJSON().blocks.map((block) => {
  if (block.kind === 'list') return `list:${block.items.map((item) => `${item.level}:${runsText(item.runs)}`).join('|')}`;
  if (block.kind === 'table') return `table:${block.rows.map((row) => row.cells.map((c) => runsText(c.runs)).join(',')).join('/')}`;
  return `${block.kind}:${runsText(block.runs ?? [])}`;
});

function sample() {
  return new DocumentModel({
    blocks: [
      { kind: 'heading', level: 1, runs: [{ text: 'Title' }] },
      { kind: 'paragraph', runs: [{ text: 'Plain ' }, { text: 'bold', bold: true }, { text: ' and ' }, { text: 'italic', italic: true }, { text: ', a ' }, { text: 'link', link: 'https://example.org/a' }, { text: ' and ' }, { text: 'x = 1', font: 'Liberation Mono' }, { text: '.' }, { text: OBJECT, object: { type: 'note', kind: 'foot', runs: [{ text: 'A note.' }] } }] },
      { kind: 'heading', level: 2, runs: [{ text: 'Section' }] },
      { kind: 'list', listType: 'bullet', items: [{ level: 0, runs: [{ text: 'One' }] }, { level: 1, runs: [{ text: 'Inner' }] }, { level: 0, runs: [{ text: 'Two' }] }] },
      { kind: 'list', listType: 'number', items: [{ level: 0, runs: [{ text: 'First' }] }, { level: 0, runs: [{ text: 'Second' }] }] },
      { kind: 'table', rows: [{ header: true, cells: [{ runs: [{ text: 'A' }] }, { runs: [{ text: 'B' }] }] }, { cells: [{ runs: [{ text: '1' }] }, { runs: [{ text: '2' }] }] }] },
      { kind: 'quote', runs: [{ text: 'Quoted words' }] },
      { kind: 'code', runs: [{ text: 'a = 1\n  b = 2' }] },
      { kind: 'paragraph', runs: [{ text: 'Special * _ [ ] # chars' }] },
    ],
  });
}

describe('plain text', () => {
  it('knows UTF-8, its BOM and UTF-16, and is unsure of the old sets', () => {
    expect(decodeText(new TextEncoder().encode('caffè'))).toMatchObject({ text: 'caffè', charset: 'utf-8', sure: true });
    expect(decodeText(new Uint8Array([0xEF, 0xBB, 0xBF, 0x61]))).toMatchObject({ text: 'a', charset: 'utf-8-bom', sure: true });
    expect(decodeText(new Uint8Array([0xFF, 0xFE, 0x61, 0, 0x62, 0]))).toMatchObject({ text: 'ab', charset: 'utf-16le' });
    const old = decodeText(new Uint8Array([0x63, 0x61, 0x66, 0x66, 0xE8]));
    expect(old).toMatchObject({ text: 'caffè', charset: 'windows-1252', sure: false });
    expect(decodeText(new Uint8Array([0xE8]), 'windows-1251').text).toBe('и');
  });

  it('writes each set, counting what it cannot hold', () => {
    expect([...encodeText('caffè', 'windows-1252').bytes]).toEqual([0x63, 0x61, 0x66, 0x66, 0xE8]);
    expect([...encodeText('и', 'koi8-r').bytes]).toEqual([0xC9]);
    const lost = encodeText('a€и', 'iso-8859-1');
    expect(lost.unmapped).toBe(2);
    expect([...lost.bytes]).toEqual([0x61, 0x3F, 0x3F]);
    expect([...encodeText('a', 'utf-16be').bytes]).toEqual([0xFE, 0xFF, 0, 0x61]);
    expect([...encodeText('a', 'utf-8-bom').bytes]).toEqual([0xEF, 0xBB, 0xBF, 0x61]);
  });

  it('reads a paragraph a line and writes one back, with the chosen break', () => {
    const blocks = blocksFromText('one\r\ntwo\r\n\r\nthree', makeBlock);
    expect(blocks.map((b) => runsText(b.runs))).toEqual(['one', 'two', '', 'three']);
    expect(lineEndOf('a\r\nb')).toBe('crlf');
    const text = documentText(sample().toJSON(), 'crlf');
    expect(text.split('\r\n').slice(0, 3)).toEqual(['Title', 'Plain bold and italic, a link and x = 1.[1]', 'Section']);
    expect(text).toContain('• One\r\n');
    expect(text).toContain('1. First\r\n');
    expect(text).toContain('[1] A note.');
  });
});

describe('Markdown', () => {
  it('comes back as it went', async () => {
    const { text, losses } = writeMarkdown(sample().toJSON());
    const back = await readMarkdown(text);
    expect(lines(back.document)).toEqual(lines(sample().toJSON()));
    const runs = back.document.blocks[1].runs;
    expect(runs.find((r) => r.text === 'bold').bold).toBe(true);
    expect(runs.find((r) => r.text === 'link').link).toBe('https://example.org/a');
    expect(runs.find((r) => r.text === 'x = 1').font).toBe('Liberation Mono');
    expect(runs.find((r) => r.object?.type === 'note').object.runs[0].text).toBe('A note.');
    expect(back.document.blocks[5].rows[0].header).toBe(true);
    expect(losses.lines().join(' ')).toMatch(/Page size/);
  });

  it('reads GitHub task lists and formulas, and writes them back', async () => {
    const back = await readMarkdown('- [ ] open\n- [x] done\n\nInline $a^2$ and\n\n$$b$$\n');
    expect(back.document.blocks[0].items.map((i) => runsText(i.runs))).toEqual([`${TASK_MARKS.open} open`, `${TASK_MARKS.done} done`]);
    const math = back.document.blocks[1].runs.find((r) => r.object?.type === 'math').object;
    expect(math.tex).toBe('a^2');
    const again = writeMarkdown(back.document).text;
    expect(again).toContain('- [ ] open\n- [x] done');
    expect(again).toContain('$a^2$');
    expect(again).toContain('$$b$$');
  });

  it('escapes what it would otherwise read as marks', async () => {
    const { text } = writeMarkdown({ blocks: [{ kind: 'paragraph', runs: [{ text: '# not a heading *nor* bold' }] }, { kind: 'paragraph', runs: [{ text: '1. nor a list' }] }] });
    const back = await readMarkdown(text);
    expect(back.document.blocks.map((b) => [b.kind, runsText(b.runs)])).toEqual([['paragraph', '# not a heading *nor* bold'], ['paragraph', '1. nor a list']]);
  });
});

describe('DocBook', () => {
  it('tells DocBook from Word 2003 XML', () => {
    expect(isDocbook('<?xml version="1.0"?><!DOCTYPE article PUBLIC "-//OASIS//DTD DocBook XML V4.5//EN" "x"><article/>')).toBe(true);
    expect(isDocbook('<article xmlns="http://docbook.org/ns/docbook" version="5.0"/>')).toBe(true);
    expect(isDocbook('<?xml version="1.0"?><?mso-application progid="Word.Document"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"/>')).toBe(false);
  });

  it('comes back as it went', async () => {
    const { text } = writeDocbook(sample().toJSON());
    const back = await readDocbook(text);
    expect(lines(back.document)).toEqual(lines(sample().toJSON()));
    expect(back.document.blocks[1].runs.find((r) => r.object?.type === 'note')).toBeTruthy();
  });

  it('reads DocBook 5 with HTML entities, tables with spans, and refuses entity declarations', async () => {
    const back = await readDocbook(`<article xmlns="http://docbook.org/ns/docbook" xmlns:xl="http://www.w3.org/1999/xlink" version="5.0">
      <info><title>Five</title></info>
      <section><title>Part</title><para>A&nbsp;b <link xl:href="https://example.org">site</link> <emphasis role="bold">strong</emphasis></para>
      <informaltable><tgroup cols="3"><colspec colname="a"/><colspec colname="b"/><colspec colname="c"/>
        <tbody><row><entry namest="a" nameend="b">wide</entry><entry morerows="1">tall</entry></row><row><entry>x</entry><entry>y</entry></row></tbody></tgroup></informaltable>
      </section></article>`);
    expect(lines(back.document)).toEqual(['heading:Five', 'heading:Part', 'paragraph:A\u00a0b site strong', 'table:wide,,tall/x,y,']);
    const table = back.document.blocks[3];
    expect(table.rows[0].cells[0].colspan).toBe(2);
    expect(table.rows[0].cells[2].rowspan).toBe(2);
    expect(back.document.blocks[2].runs.find((r) => r.text === 'site').link).toBe('https://example.org');
    await expect(readDocbook('<!DOCTYPE article [<!ENTITY x "y">]><article><para>&x;</para></article>')).rejects.toThrow(/entities/);
  });

  describe.runIf(oracleAvailable())('against LibreOffice', () => {
    const dir = scratch();
    afterAll(() => cleanup(dir));

    it('LibreOffice reads the DocBook GRT writes', () => {
      const path = join(dir, 'grt.xml');
      writeFileSync(path, writeDocbook(sample().toJSON()).text);
      const odt = convert(path, 'odt', join(dir, 'odt'), 'DocBook File');
      const back = readOdt(decodeBlock(readBlock(odt)));
      const got = lines(back.document);
      for (const want of ['heading:Title', 'heading:Section', 'quote:Quoted words']) expect(got.join('\n')).toContain(want.split(':')[1]);
      expect(got.join('\n')).toContain('Plain bold and italic, a link and x = 1.');
    }, 120000);

    it('GRT reads the DocBook LibreOffice writes', async () => {
      const path = join(dir, 'lo.odt');
      writeBlock(encodeBlock(writeOdt(sample().toJSON(), new Map()).entries), path);
      const xml = convert(path, 'xml:DocBook File', join(dir, 'xml'));
      const text = readFileSync(xml, 'utf8');
      expect(isDocbook(text)).toBe(true);
      const back = await readDocbook(text);
      const got = lines(back.document).join('\n');
      for (const want of ['Title', 'Section', 'Plain bold and italic', 'Quoted words']) expect(got).toContain(want);
    }, 120000);
  });
});

const PNG64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

const FB2 = `<?xml version="1.0" encoding="windows-1251"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><author><first-name>Anna</first-name><last-name>Bianchi</last-name></author><book-title>The Book</book-title></title-info></description>
  <body>
    <section><title><p>Chapter One</p></title>
      <epigraph><p>Short words.</p><text-author>Someone</text-author></epigraph>
      <p>Plain <strong>strong</strong> and <emphasis>soft</emphasis>, \u0436, a note<a l:href="#n1" type="note">[1]</a>.</p>
      <empty-line/>
      <poem><stanza><v>Line one</v><v>Line two</v></stanza></poem>
      <image l:href="#dot.png"/>
      <section><title><p>Inner</p></title><p>Deeper &amp; more.</p></section>
    </section>
  </body>
  <body name="notes"><section id="n1"><title><p>1</p></title><p>The note.</p></section></body>
  <binary id="dot.png" content-type="image/png">${PNG64}</binary>
</FictionBook>`;
const FB2_BYTES = (() => {
    // The book in windows-1251, as many are: the Cyrillic letter is one byte.
  const text = FB2.replace('\\u0436', '\u0436');
  const out = [];
  for (const ch of text) out.push(ch === '\u0436' ? 0xE6 : ch.charCodeAt(0));
  return Uint8Array.from(out);
})();

describe('FictionBook', () => {
  const book = FB2;
  const bytes = FB2_BYTES;

  it('reads chapters, poems, notes and pictures, in the character set it names', () => {
    expect(isFictionBook(book)).toBe(true);
    const back = readFictionBook(bytes);
    expect(lines(back.document)).toEqual([
      'heading:Chapter One', 'quote:Short words.', 'quote:Someone',
      'paragraph:Plain strong and soft, \u0436, a note\uFFFC.', 'paragraph:', 'quote:Line one', 'quote:Line two', 'quote:',
      'image:', 'heading:Inner', 'paragraph:Deeper & more.',
    ]);
    expect(back.document.blocks[0].level).toBe(2);
    const note = back.document.blocks[3].runs.find((r) => r.object?.type === 'note').object;
    expect(note.runs[0].text).toBe('The note.');
    expect(back.document.blocks[3].runs.find((r) => r.text === 'strong').bold).toBe(true);
    expect([...back.images.values()][0].length).toBeGreaterThan(50);
  });
});

const ABW = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE abiword PUBLIC "-//ABISOURCE//DTD AWML 1.0 Strict//EN" "http://www.abisource.com/awml.dtd">
<abiword template="false" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:awml="http://www.abisource.com/awml.dtd" xmlns="http://www.abisource.com/awml.dtd" version="3.0.4" fileformat="1.1">
<styles><s type="P" name="Normal" props="font-family:Times New Roman; font-size:12pt"/><s type="P" name="Heading 1" basedon="Normal" props="font-weight:bold; font-size:17pt"/></styles>
<lists><l id="1000" parentid="0" type="5" start-value="0" list-delim="%L" list-decimal="NULL"/><l id="1001" parentid="0" type="0" start-value="3" list-delim="%L." list-decimal="."/></lists>
<pagesize pagetype="Letter" orientation="portrait" width="8.500000" height="11.000000" units="in" page-scale="1.000000"/>
<section header="h1" footer="f1" props="page-margin-top:1in; page-margin-bottom:1in; page-margin-left:1in; page-margin-right:1in">
<p style="Heading 1">A Title</p>
<p props="text-align:center">Plain <c props="font-weight:bold">bold</c> <c props="font-style:italic; color:ff0000">red</c> <a xlink:href="https://example.org">link</a><field footnote-id="0" type="footnote_ref"/><foot footnote-id="0"><p><field footnote-id="0" type="footnote_anchor"/>Foot text.</p></foot></p>
<p style="Bullet List" listid="1000" level="1" props="list-style:Bullet List">Dot one</p>
<p style="Bullet List" listid="1000" level="2" props="list-style:Bullet List">Dot inner</p>
<p style="Numbered List" listid="1001" level="1" props="list-style:Numbered List">Third</p>
<table props="table-column-props:1in/1in/"><cell props="left-attach:0; right-attach:2; top-attach:0; bot-attach:1"><p>Wide</p></cell><cell props="left-attach:0; right-attach:1; top-attach:1; bot-attach:2"><p>a</p></cell><cell props="left-attach:1; right-attach:2; top-attach:1; bot-attach:2"><p>b</p></cell></table>
<p>Before<pbr/>After <image dataid="image_1" props="width:1in; height:1in"/></p>
</section>
<section id="h1" type="header"><p props="text-align:right">Head <field type="page_number"/></p></section>
<section id="f1" type="footer"><p>Foot</p></section>
<data><d name="image_1" mime-type="image/png" base64="yes">${PNG64}</d></data>
</abiword>`;

describe('AbiWord', () => {
  const abw = ABW;

  it('reads styles, lists, tables, notes, pictures, breaks, headers and the page', async () => {
    const back = await readAbiword(abw);
    expect(lines(back.document)).toEqual([
      'heading:A Title', 'paragraph:Plain bold red link\uFFFC', 'list:0:Dot one|1:Dot inner', 'list:0:Third',
      'table:Wide,/a,b', 'paragraph:Before', 'paragraph:After', 'image:',
    ]);
    const [, para, , numbered, table, , after] = back.document.blocks;
    expect(para.align).toBe('center');
    expect(para.runs.find((r) => r.text === 'red')).toMatchObject({ italic: true, color: '#ff0000' });
    expect(para.runs.find((r) => r.text === 'link').link).toBe('https://example.org');
    expect(para.runs.find((r) => r.object?.type === 'note').object.runs[0].text).toBe('Foot text.');
    expect(numbered).toMatchObject({ listType: 'number', start: 3 });
    expect(table.rows[0].cells[0].colspan).toBe(2);
    expect(after.breakBefore).toBe(true);
    expect(back.document.page).toMatchObject({ size: 'Letter', margins: { top: 25, left: 25 } });
    expect(back.document.page.running.header.default).toEqual({ text: 'Head {page}', align: 'right' });
    expect(back.document.page.running.footer.default.text).toBe('Foot');
    expect(back.images.size).toBe(1);
  });

  it('reads the gzipped kind too', async () => {
    const { gzipSync } = await import('node:zlib');
    const back = await readAbiword(new Uint8Array(gzipSync(Buffer.from(abw))));
    expect(back.document.blocks[0].runs[0].text).toBe('A Title');
  });
});

describe.runIf(oracleAvailable())('AbiWord and FictionBook, as LibreOffice reads them', () => {
  const dir = scratch();
  afterAll(() => cleanup(dir));
  const words = (doc) => lines(doc).map((line) => line.replace(/^\w+:/, '').replace(/\uFFFC/g, '').trim()).filter(Boolean);

  it('gives the same text', async () => {
    const abw = join(dir, 'sample.abw');
    writeFileSync(abw, ABW);
    const fromLo = readOdt(decodeBlock(readBlock(convert(abw, 'odt', join(dir, 'abw')))));
    const ours = await readAbiword(ABW);
    // LibreOffice runs a bulleted and a numbered list together; Paper keeps them apart.
    expect(words(ours.document).join('|')).toBe(words(fromLo.document).join('|'));

    const fb2 = join(dir, 'sample.fb2');
    writeFileSync(fb2, FB2_BYTES);
    const lo = words(readOdt(decodeBlock(readBlock(convert(fb2, 'odt', join(dir, 'fb2'))))).document);
    const mine = words(readFictionBook(FB2_BYTES).document);
    expect(mine).toEqual(lo);
  }, 120000);
});
