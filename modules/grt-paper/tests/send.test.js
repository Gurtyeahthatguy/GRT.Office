// @vitest-environment jsdom

/** File › Send and Outline to Clipboard: the outline, the abstract, web pages and a master document made from the text. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { DocumentModel } from '../src/js/core/editor/model.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { readOdp } from '../src/js/core/formats/odp.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { abstractOf, outlineSlides, splitAtHeadings, htmlPages, masterPackages, numberedSiblings } from '../src/js/send.js';
import { outlineOf, outlineClipboard, selectedPlainText } from '../src/js/edit-tools.js';
import { writeOdp } from '../src/js/core/formats/odp.js';
import { oracleAvailable, scratch, cleanup, writeBlock, convert, pdfPages } from '../../../scripts/oracle.mjs';

const h = (level, text) => ({ kind: 'heading', level, runs: [{ text }] });
const p = (text) => ({ kind: 'paragraph', runs: [{ text }] });
const document = () => new DocumentModel({
  blocks: [p('Lead'), h(1, 'Alpha'), p('a1'), p('a2'), h(2, 'Alpha two'), p('a3'), h(1, 'Beta'), p('b1'), h(3, 'Beta deep'), p('b2')],
}).toJSON();
const texts = (blocks) => blocks.map((b) => (b.runs ?? []).map((r) => r.text).join(''));

describe('the outline', () => {
  it('lists the headings indented by level, as text and as nested lists', () => {
    const outline = outlineOf(document());
    expect(outline.map((o) => [o.level, o.text])).toEqual([[1, 'Alpha'], [2, 'Alpha two'], [1, 'Beta'], [3, 'Beta deep']]);
    const { text, html } = outlineClipboard(outline);
    expect(text).toBe('Alpha\n\tAlpha two\nBeta\n\t\tBeta deep');
    expect(html).toBe('<ul><li>Alpha</li><ul><li>Alpha two</li></ul><li>Beta</li><ul><ul><li>Beta deep</li></ul></ul></ul>');
  });

  it('gives the text chosen across paragraphs, without objects', () => {
    const model = new DocumentModel({ blocks: [p('12*3'), { kind: 'paragraph', runs: [{ text: '+4' }, { text: '\uFFFC', object: { type: 'bookmark', name: 'x' } }] }] });
    const [a, b] = model.blocks.map((block) => block.id);
    expect(selectedPlainText(model, { anchor: { blockId: a, offset: 0, itemIndex: null }, focus: { blockId: b, offset: 3, itemIndex: null } })).toBe('12*3\n+4');
  });
});

describe('the abstract', () => {
  it('keeps the headings down to a level, each with its first paragraphs', () => {
    expect(texts(abstractOf(document().blocks, { levels: 1, paragraphs: 1 }))).toEqual(['Alpha', 'a1', 'Beta', 'b1']);
    expect(texts(abstractOf(document().blocks, { levels: 2, paragraphs: 2 }))).toEqual(['Alpha', 'a1', 'a2', 'Alpha two', 'a3', 'Beta', 'b1']);
    expect(texts(abstractOf(document().blocks, { levels: 3, paragraphs: 0 }))).toEqual(['Alpha', 'Alpha two', 'Beta', 'Beta deep']);
  });

  it('makes slides of the outline: the highest headings begin them, lower ones are their points', () => {
    const { document: deck } = outlineSlides(document().blocks.filter((b) => b.kind === 'heading'), 'Report');
    const slideTexts = deck.slides.map((s) => s.elements.map((e) => e.content.map((r) => r.text).join('')));
    expect(slideTexts).toEqual([['Report', ''], ['Alpha', 'Alpha two'], ['Beta', 'Beta deep']]);
    const back = readOdp(decodeBlock(encodeBlock(writeOdp(deck, new Map()).entries)));
    expect(back.document.slides).toHaveLength(3);
  });
});

describe('the document cut at its headings', () => {
  it('keeps what comes before the first as a lead, and begins a part at each heading of the level or above', () => {
    const { lead, parts } = splitAtHeadings(document().blocks, 1);
    expect(texts(lead)).toEqual(['Lead']);
    expect(parts.map((part) => [part.title, part.blocks.length])).toEqual([['Alpha', 5], ['Beta', 4]]);
    expect(splitAtHeadings(document().blocks, 2).parts.map((part) => part.title)).toEqual(['Alpha', 'Alpha two', 'Beta']);
    expect(numberedSiblings('/x/Book.html', 2, 'html')).toEqual(['/x/Book1.html', '/x/Book2.html']);
  });

  it('writes web pages: the first with the lead and the contents, each part with its way back', () => {
    const files = htmlPages(document(), new Map(), '/x/Book.html', 1);
    expect(files.map((f) => f.path)).toEqual(['/x/Book.html', '/x/Book1.html', '/x/Book2.html']);
    expect(files[0].text).toContain('<a href="Book1.html">Alpha</a>');
    expect(files[0].text).toContain('Lead');
    expect(files[1].text).toContain('<title>Alpha</title>');
    expect(files[1].text).toContain('<a href="Book2.html">Next</a>');
    expect(files[2].text).toContain('<a href="Book1.html">Previous</a>');
    expect(files[2].text).not.toContain('Alpha two');
  });

  it('writes a master document whose sections link the parts and keep a copy of them', () => {
    const files = masterPackages(document(), new Map(), '/x/Book.odm', 1);
    expect(files.map((f) => f.path)).toEqual(['/x/Book.odm', '/x/Book1.odt', '/x/Book2.odt']);
    const master = files[0].entries;
    expect(master.find((e) => e.name === 'mimetype').data).toBe('application/vnd.oasis.opendocument.text-master');
    const content = String(master.find((e) => e.name === 'content.xml').data);
    expect(content).toContain('<text:section-source xlink:href="../Book1.odt"');
    const back = readOdt(decodeBlock(encodeBlock(master)));
    expect(texts(back.document.blocks)).toEqual(texts(document().blocks));
    expect(texts(readOdt(decodeBlock(encodeBlock(files[2].entries))).document.blocks)).toEqual(['Beta', 'b1', 'Beta deep', 'b2']);
  });

  it.skipIf(!oracleAvailable())('opens in LibreOffice as a master document showing every part', () => {
    const dir = scratch();
    try {
      for (const file of masterPackages(document(), new Map(), join(dir, 'Book.odm'), 1)) writeBlock(encodeBlock(file.entries), file.path);
      const pages = pdfPages(convert(join(dir, 'Book.odm'), 'pdf', join(dir, 'pdf')));
      if (!pages) return;
      const all = pages.join(' ');
      for (const word of ['Lead', 'Alpha', 'a3', 'Beta deep', 'b2']) expect(all).toContain(word);
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
