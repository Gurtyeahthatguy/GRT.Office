// @vitest-environment jsdom

/** Line, column and page breaks, a page numbered afresh: kept by the model, drawn, and carried through .odt, .docx and LibreOffice. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { DocumentModel, pageNumbers, slotFor } from '../src/js/core/editor/model.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { readRtf } from '../src/js/core/formats/rtf-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert, pdfPages } from '../../../scripts/oracle.mjs';

const p = (text, extra = {}) => ({ kind: 'paragraph', runs: [{ text }], ...extra });
const document = () => new DocumentModel({
  page: { running: { footer: { default: { align: 'center', text: 'Folio {page}' } } } },
  blocks: [
    p('One\nline two'),
    { kind: 'section', columns: 2 },
    p('Left'),
    p('Right', { breakBefore: 'column' }),
    { kind: 'section', columns: 1 },
    p('Chapter', { breakBefore: true, pageNumber: 7 }),
    p('Plain page', { breakBefore: true }),
    { kind: 'table', rows: [{ cells: [{ runs: [{ text: 'cell' }] }] }], breakBefore: true },
    p('End'),
  ],
}).toJSON();

/** Each block's text with the break before it. */
const breaks = (doc) => doc.blocks.filter((b) => b.kind !== 'section').map((b) => [
  b.kind === 'table' ? 'table' : b.runs.map((r) => r.text).join(''),
  b.breakBefore ?? false,
  b.pageNumber ?? null,
]);
const want = [['One\nline two', false, null], ['Left', false, null], ['Right', 'column', null], ['Chapter', true, 7], ['Plain page', true, null], ['table', true, null], ['End', false, null]];

describe('the model', () => {
  it('keeps a page break, a column break and a page number, and nothing else', () => {
    const doc = new DocumentModel({ blocks: [p('a', { breakBefore: 'column', pageNumber: 4 }), p('b', { breakBefore: 'yes' }), p('c', { breakBefore: true, pageNumber: 0 }), p('d', { breakBefore: true, pageNumber: 12 })] }).toJSON();
    expect(doc.blocks.map((b) => [b.breakBefore ?? false, b.pageNumber ?? null])).toEqual([['column', null], [false, null], [true, null], [true, 12]]);
    expect(breaks(document())).toEqual(want);
  });

  it('numbers the pages again from a page that says so', () => {
    const model = new DocumentModel(document());
    const ids = model.blocks.map((b) => b.id);
    // Pages beginning with the first block, with Chapter, with Plain page and with the table.
    expect(pageNumbers([ids[0], ids[5], ids[6], ids[7]], model)).toEqual([1, 7, 8, 9]);
    // A page that goes on from the one before keeps counting.
    expect(pageNumbers([ids[0], null, ids[5]], model)).toEqual([1, 2, 7]);
  });

  it('puts the number shown in a header, and picks the even page by it', () => {
    const running = { header: { default: { align: 'center', text: 'Page {page} of {pages}' }, even: { align: 'center', text: 'Even {page}' }, first: null }, evenDifferent: true };
    expect(slotFor(running, 'header', 2, 9, 7).text).toBe('Page 7 of 9');
    expect(slotFor(running, 'header', 3, 9, 8).text).toBe('Even 8');
  });
});

describe('drawn', () => {
  it('shows a line break inside its paragraph, and a column break on its block', () => {
    const surface = window.document.createElement('div');
    new Renderer(surface).draw(new DocumentModel(document()));
    const first = surface.querySelector('[data-block]');
    expect(first.textContent).toBe('One\nline two');
    expect(surface.querySelectorAll('.column-break')).toHaveLength(1);
    expect(surface.querySelector('.column-break').textContent).toBe('Right');
  });

  it('marks spaces, tabs and breaks when asked, without changing the text', () => {
    const surface = window.document.createElement('div');
    const renderer = new Renderer(surface);
    renderer.marks = true;
    renderer.draw(new DocumentModel({ blocks: [p('a b\tc\n')] }));
    const block = surface.querySelector('[data-block]');
    expect(block.textContent).toBe('a b\tc\n');
    expect([...block.querySelectorAll('.fm')].map((e) => e.className)).toEqual(['fm fm-space', 'fm fm-tab', 'fm fm-break']);
    expect(block.querySelector('br.trailing-break')).not.toBeNull();
  });
});

describe('through files', () => {
  it('come back from .odt and .docx', () => {
    expect(breaks(readOdt(decodeBlock(encodeBlock(writeOdt(document()).entries))).document)).toEqual(want);
    expect(breaks(readDocx(decodeBlock(encodeBlock(writeDocx(document()).entries))).document)).toEqual(want);
  });

  it('reads a line break in RTF as one', () => {
    const { document: doc } = readRtf(new Uint8Array([...'{\\rtf1\\ansi one\\line two\\par}'].map((c) => c.charCodeAt(0))));
    expect(doc.blocks[0].runs.map((r) => r.text).join('')).toBe('one\ntwo');
  });

  it('writes a numbered page in .docx as a section of its own that starts at the number', () => {
    const { entries } = writeDocx(document());
    const xml = String(entries.find((e) => e.name === 'word/document.xml').data);
    expect(xml).toMatch(/<w:pgNumType w:start="7"\/>/);
    expect(xml).toMatch(/<w:br w:type="column"\/>/);
  });

  it.skipIf(!oracleAvailable())('come back from LibreOffice, in both formats', () => {
    const dir = scratch();
    try {
      for (const [format, filter, write, read] of [['odt', 'odt', writeOdt, readOdt], ['docx', 'docx:MS Word 2007 XML', writeDocx, readDocx]]) {
        const file = join(dir, `breaks.${format}`);
        writeBlock(encodeBlock(write(document()).entries), file);
        const saved = convert(file, filter, join(dir, `again-${format}`));
        expect(breaks(read(decodeBlock(readBlock(saved))).document), format).toEqual(want);
      }
    } finally {
      cleanup(dir);
    }
  }, 180000);

  it.skipIf(!oracleAvailable())('number their pages in LibreOffice as GRT does, from 7 at the chapter', () => {
    const dir = scratch();
    try {
      for (const [format, write] of [['odt', writeOdt], ['docx', writeDocx]]) {
        const file = join(dir, `numbered.${format}`);
        writeBlock(encodeBlock(write(document()).entries), file);
        const pages = pdfPages(convert(file, 'pdf', join(dir, `pdf-${format}`)));
        if (!pages) return;
        const shown = pages.filter((text) => text.trim()).map((text) => Number(/Folio (\d+)/.exec(text)?.[1]));
        expect(shown, format).toEqual([1, 7, 8, 9]);
      }
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
