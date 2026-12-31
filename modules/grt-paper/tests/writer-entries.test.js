// @vitest-environment jsdom

/** Writer's last entries: line numbers, alt text, the accessibility check, the Navigator, pasting into tables, the bibliography, merge sources. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel, OBJECT, cleanSources } from '../src/js/core/editor/model.js';
import { cleanLineNumbering, lineLabels } from '../src/js/core/editor/line-numbers.js';
import { accessibilityIssues, contrast } from '../src/js/core/editor/accessibility.js';
import { clipboardGrid, pasteRows, pasteColumns } from '../src/js/core/editor/tables.js';
import { point, collapsed } from '../src/js/core/editor/selection.js';
import { navigatorItems } from '../src/js/navigator.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const text = (d) => (typeof d === 'string' ? d : new TextDecoder().decode(d));
const part = (written, name) => text(written.entries.find((e) => e.name === name).data);
const odt = (json, images = new Map()) => readOdt(decodeBlock(encodeBlock(writeOdt(json, images).entries))).document;
const docx = (json, images = new Map()) => readDocx(decodeBlock(encodeBlock(writeDocx(json, images).entries))).document;
const para = (id, t, extra = {}) => ({ id, kind: 'paragraph', style: 'body', runs: [{ text: t }], ...extra });

describe('Line numbering', () => {
  it('is cleaned, and counts every n-th line, blank ones as asked, afresh on each page', () => {
    expect(cleanLineNumbering(null)).toBeNull();
    expect(cleanLineNumbering({ on: false })).toBeNull();
    const n = cleanLineNumbering({ every: 0, distance: 99, position: 'middle', separator: '-', separatorEvery: 2 });
    expect(n).toMatchObject({ every: 1, distance: 50, position: 'left', countBlank: true, restart: false, separator: '-', separatorEvery: 2 });
    const lines = [0, 20, 40, 60, 80, 100].map((top, i) => ({ top, height: 18, blank: i === 2 }));
    const every2 = lineLabels(lines, cleanLineNumbering({ every: 2 }));
    expect(every2.map((l) => [l.top, l.label])).toEqual([[20, '2'], [60, '4'], [100, '6']]);
    const noBlank = lineLabels(lines, cleanLineNumbering({ every: 2, countBlank: false }));
    expect(noBlank.map((l) => [l.top, l.label])).toEqual([[20, '2'], [80, '4']]);
    const restart = lineLabels(lines, cleanLineNumbering({ every: 2, restart: true }), (top) => (top >= 60 ? 1 : 0));
    expect(restart.map((l) => [l.top, l.label, l.page])).toEqual([[20, '2', 0], [80, '2', 1]]);
    const sep = lineLabels(lines, cleanLineNumbering({ every: 4, separator: '·', separatorEvery: 2 }));
    expect(sep.map((l) => l.label)).toEqual(['·', '4', '·']);
  });

  it('goes through .odt and .docx, Word keeping what it can', () => {
    const json = new PaperModel({ blocks: [para('p1', 'One')], lineNumbering: { every: 3, distance: 6, position: 'right', countBlank: false, restart: true, separator: '-', separatorEvery: 2 } }).toJSON();
    expect(part(writeOdt(json, new Map()), 'styles.xml')).toMatch(/<text:linenumbering-configuration text:number-lines="true" text:increment="3" text:offset="0.6cm" text:number-position="right"[^>]*text:count-empty-lines="false"[^>]*text:restart-on-page="true"><text:linenumbering-separator text:increment="2">-<\/text:linenumbering-separator>/);
    expect(odt(json).lineNumbering).toEqual(json.lineNumbering);
    const written = writeDocx(json, new Map());
    expect(part(written, 'word/document.xml')).toMatch(/<w:lnNumType w:countBy="3" w:distance="340" w:restart="newPage"\/>/);
    expect([...written.losses.counts.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/on the right/), expect.stringMatching(/Separators/), expect.stringMatching(/Blank lines/)]));
    expect(docx(json).lineNumbering).toMatchObject({ every: 3, position: 'left', restart: true });
    expect(odt(new PaperModel({ blocks: [para('p1', 'One')] }).toJSON()).lineNumbering).toBeUndefined();
  });

  it.skipIf(!oracleAvailable())('is kept by LibreOffice', () => {
    const dir = scratch();
    try {
      const json = new PaperModel({ blocks: [para('p1', 'One')], lineNumbering: { every: 5, distance: 4, position: 'left', restart: true } }).toJSON();
      const file = join(dir, 'lines.odt');
      writeBlock(encodeBlock(writeOdt(json, new Map()).entries), file);
      expect(readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document.lineNumbering).toMatchObject({ every: 5, position: 'left', restart: true });
      const word = convert(file, 'docx', join(dir, 'word'));
      expect(readDocx(decodeBlock(readBlock(word))).document.lineNumbering).toMatchObject({ every: 5, restart: true });
    } finally {
      cleanup(dir);
    }
  });
});

describe('Pictures and charts', () => {
  const pictured = () => new PaperModel({ blocks: [{ id: 'i1', kind: 'image', resource: 'images/a.png', w: 10, h: 10, alt: ' A red dot\u0007 ', description: 'One pixel, red.' }] });

  it('keep a text alternative and a description', () => {
    expect(pictured().blocks[0]).toMatchObject({ alt: 'A red dot', description: 'One pixel, red.' });
    const json = pictured().toJSON();
    const images = new Map([['images/a.png', PNG]]);
    expect(part(writeOdt(json, images), 'content.xml')).toMatch(/<svg:title>A red dot<\/svg:title><svg:desc>One pixel, red.<\/svg:desc>/);
    expect(odt(json, images).blocks[0]).toMatchObject({ kind: 'image', alt: 'A red dot', description: 'One pixel, red.' });
    expect(part(writeDocx(json, images), 'word/document.xml')).toMatch(/<wp:docPr id="1" name="Picture 1" title="A red dot" descr="One pixel, red."\/>/);
    expect(docx(json, images).blocks.find((b) => b.kind === 'image')).toMatchObject({ alt: 'A red dot', description: 'One pixel, red.' });
  });

  it.skipIf(!oracleAvailable())('keep it through LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'alt.odt');
      writeBlock(encodeBlock(writeOdt(pictured().toJSON(), new Map([['images/a.png', PNG]])).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.blocks.find((b) => b.kind === 'image')).toMatchObject({ alt: 'A red dot', description: 'One pixel, red.' });
    } finally {
      cleanup(dir);
    }
  });
});

describe('The accessibility check', () => {
  it('finds what Writer finds, each with where it is', () => {
    const model = new PaperModel({
      blocks: [
        { id: 'h1', kind: 'heading', style: 'h2', level: 2, runs: [{ text: 'Start' }] },
        { id: 'h2', kind: 'heading', style: 'h4', level: 4, runs: [{ text: 'Deep' }] },
        { id: 'i1', kind: 'image', resource: 'images/a.png', w: 10, h: 10 },
        para('c1', 'Figure 1: a dot'),
        para('n1', '1. First by hand'),
        para('e1', ''), para('e2', ''),
        { id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'pale', color: '#dddddd' }, { text: ' see ' }, { text: 'https://example.org', link: 'https://example.org' }, { text: 'a    b' }] },
        { id: 't1', kind: 'table', rows: [{ cells: [{ runs: [{ text: 'a' }], colspan: 2 }, { runs: [{ text: '' }] }] }, { cells: [{ runs: [{ text: 'b' }] }, { runs: [{ text: 'c' }] }] }] },
      ],
      drawings: [{ id: 'd1', kind: 'shape', shape: 'rect', x: 0, y: 0, w: 20, h: 20, anchor: { type: 'paragraph', block: 'p1' } }],
    });
    const issues = accessibilityIssues(model);
    const texts = issues.map((i) => i.text);
    expect(texts).toEqual(expect.arrayContaining([
      'Outline levels should start with level 1, instead of level 2',
      'A heading with outline level 4 must not follow a heading with outline level 2',
      'No alt or description text for graphic Image1',
      expect.stringMatching(/^Fake caption: "Figure 1/),
      expect.stringMatching(/^Fake numbering: "1\. First/),
      'Avoid using empty paragraphs to add space',
      expect.stringMatching(/^Text contrast is too low/),
      expect.stringMatching(/^Hyperlink text is the same as the link address/),
      'Avoid using space characters for formatting',
      expect.stringMatching(/contains merged cells/),
      expect.stringMatching(/has no heading row/),
      'No alt or description text for shape Shape',
    ]));
    expect(issues.find((i) => i.text.startsWith('No alt') && i.at.block === 'i1')).toMatchObject({ kind: 'error', fix: 'alt' });
    expect(issues.find((i) => i.at.drawing === 'd1')).toMatchObject({ fix: 'alt' });
    expect(issues.find((i) => i.text.startsWith('Hyperlink')).at).toEqual({ block: 'p1', item: null, offset: 9 });
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('nope', '#fff')).toBeNull();
    const fine = new PaperModel({ blocks: [{ id: 'h', kind: 'heading', style: 'h1', level: 1, runs: [{ text: 'Title' }] }, para('p', 'Plain words.')] });
    expect(accessibilityIssues(fine)).toEqual([]);
  });
});

describe('The Navigator', () => {
  it('lists every kind of part with where it is', () => {
    const model = new PaperModel({
      blocks: [
        { id: 'h1', kind: 'heading', style: 'h1', level: 1, runs: [{ text: 'Intro' }] },
        { id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'See ' }, { text: 'site', link: 'https://example.org' }, { text: OBJECT, object: { type: 'bookmark', name: 'here' } }, { text: OBJECT, object: { type: 'note', kind: 'foot', runs: [{ text: 'A note' }] } }] },
        { id: 't1', kind: 'table', rows: [{ cells: [{ runs: [{ text: 'a' }] }] }] },
        { id: 'i1', kind: 'image', resource: 'images/a.png', w: 10, h: 10 },
      ],
      drawings: [{ id: 'd1', kind: 'shape', shape: 'rect', name: 'Box', x: 0, y: 0, w: 20, h: 20, anchor: { type: 'paragraph', block: 'p1' } }],
    });
    const groups = Object.fromEntries(navigatorItems(model).map((g) => [g.key, g.items]));
    expect(groups.headings).toEqual([{ block: 'h1', item: null, offset: 0, label: 'Intro', level: 1 }]);
    expect(groups.tables[0]).toMatchObject({ block: 't1', item: 0, label: 'Table1' });
    expect(groups.images[0]).toMatchObject({ block: 'i1', label: 'Image1' });
    expect(groups.links[0]).toMatchObject({ block: 'p1', offset: 4, label: 'site' });
    expect(groups.bookmarks[0]).toMatchObject({ block: 'p1', offset: 8, label: 'here' });
    expect(groups.footnotes[0]).toMatchObject({ block: 'p1', offset: 9, label: 'A note' });
    expect(groups.drawings[0]).toEqual({ drawing: 'd1', label: 'Box' });
  });
});

describe('Pasting into a table', () => {
  const table = () => new PaperModel({ blocks: [{ id: 't1', kind: 'table', rows: [{ cells: [{ runs: [{ text: 'a' }] }, { runs: [{ text: 'b' }] }] }, { cells: [{ runs: [{ text: 'c' }] }, { runs: [{ text: 'd' }] }] }] }] });
  const texts = (model) => model.blocks[0].rows.map((r) => r.cells.map((c) => c.runs.map((x) => x.text).join('')));

  it('reads the copied cells from a table or from tabbed lines', () => {
    expect(clipboardGrid([], 'x\ty\nz\tw\n')).toEqual([[[{ text: 'x' }], [{ text: 'y' }]], [[{ text: 'z' }], [{ text: 'w' }]]]);
    expect(clipboardGrid([], 'no tabs here')).toBeNull();
    expect(clipboardGrid(table().blocks, '')).toHaveLength(2);
  });

  it('puts rows above the cursor and columns before it', () => {
    const grid = clipboardGrid([], 'x\ty\tz');
    const model = table();
    const at = collapsed(point('t1', 0, 3));
    pasteRows(model, at, grid);
    expect(texts(model)).toEqual([['a', 'b'], ['x', 'y'], ['c', 'd']]);
    const other = table();
    pasteColumns(other, collapsed(point('t1', 0, 1)), clipboardGrid([], '1\t2\n3\t4'));
    expect(texts(other)).toEqual([['a', '1', '2', 'b'], ['c', '3', '4', 'd']]);
    expect(other.blocks[0].widths).toHaveLength(4);
  });
});

describe('The bibliography database and merge sources', () => {
  it('keeps sources cleaned, one to a short name', () => {
    expect(cleanSources([{ key: 'Doe2020', title: 'A' }, { key: 'Doe2020', title: 'B' }, { key: '' }, { key: 'Ab 1!', kind: 'nope', type: 'cite' }])).toEqual([
      { key: 'Ab1', kind: 'book' }, { key: 'Doe2020', kind: 'book', title: 'A' },
    ]);
  });

  it('keeps the file and table a merge field takes its records from, through .odt', () => {
    const json = new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: OBJECT, object: { type: 'merge', name: 'City', database: 'people.ods', table: 'Sheet1' } }] }] }).toJSON();
    expect(part(writeOdt(json, new Map()), 'content.xml')).toMatch(/<text:database-display text:database-name="people.ods" text:table-name="Sheet1" text:table-type="table" text:column-name="City">/);
    expect(odt(json).blocks[0].runs.find((r) => r.object).object).toEqual({ type: 'merge', name: 'City', database: 'people.ods', table: 'Sheet1' });
  });
});
