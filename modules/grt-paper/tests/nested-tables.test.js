// @vitest-environment jsdom

/** Tables inside a table's cell: the model, ODT and Word both ways, LibreOffice, the formats that keep them as text, HTML and the dialog. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel, OBJECT, normaliseTable, cellPieces, nestedTableText, flattenNestedTables } from '../src/js/core/editor/model.js';
import { insertObject } from '../src/js/core/editor/commands.js';
import { point, collapsed } from '../src/js/core/editor/selection.js';
import { blocksFromHtml } from '../src/js/core/editor/paste.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { writeMarkdown } from '../src/js/core/formats/markdown-write.js';
import { documentText } from '../src/js/core/formats/plain-text.js';
import { writeDoc } from '../src/js/core/formats/doc.js';
import { writeDocbook } from '../src/js/core/formats/docbook.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { toHtml, toPlainText } from '../src/js/export.js';
import { nestedFromClipboard, changedTable } from '../src/js/nested-tables.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const text = (d) => (typeof d === 'string' ? d : new TextDecoder().decode(d));
const part = (written, name) => text(written.entries.find((e) => e.name === name).data);
const odt = (json) => readOdt(decodeBlock(encodeBlock(writeOdt(json, new Map()).entries)));
const docx = (json) => readDocx(decodeBlock(encodeBlock(writeDocx(json, new Map()).entries)));
const inner = (rows, borders = 'all') => ({ type: 'table', rows: rows.map((cells) => ({ cells: cells.map((t) => ({ runs: [{ text: t }] })) })), widths: [], borders });
const objectRun = (object) => ({ text: OBJECT, object });
const outer = (cellRuns) => ({ id: 't1', kind: 'table', style: 'body', widths: [1, 1], borders: 'all', rows: [{ cells: [{ runs: [{ text: 'Left' }] }, { runs: cellRuns }] }] });
const doc = (cellRuns) => new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'Before' }] }, outer(cellRuns)] }).toJSON();
const nestedOf = (document) => document.blocks.find((b) => b.kind === 'table').rows[0].cells[1].runs.find((r) => r.object?.type === 'table')?.object;
const texts = (object) => object.rows.map((row) => row.cells.map((cell) => cell.runs.map((r) => r.text).join('')));

describe('The model', () => {
  it('keeps a table inside a cell, three deep at most, and anywhere else keeps its text', () => {
    const table = normaliseTable(outer([{ text: 'Top\n' }, objectRun(inner([['a', 'b'], ['c', 'd']], 'outer'))]));
    const object = table.rows[0].cells[1].runs[1].object;
    expect(object).toMatchObject({ type: 'table', borders: 'outer', widths: [1, 1] });
    expect(texts(object)).toEqual([['a', 'b'], ['c', 'd']]);

    // A table in a paragraph's line is its text.
    const model = new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'x ' }, objectRun(inner([['a', 'b']]))] }] });
    expect(model.blocks[0].runs.map((r) => r.text).join('')).toBe('x a\tb');
    expect(model.blocks[0].runs.some((r) => r.object)).toBe(false);

    // Four deep: the deepest is kept as text.
    let deepest = inner([['bottom']]);
    for (let i = 0; i < 3; i += 1) deepest = { type: 'table', rows: [{ cells: [{ runs: [objectRun(deepest)] }] }], widths: [1] };
    const deep = normaliseTable(outer([objectRun(deepest)]));
    let level = deep.rows[0].cells[1].runs[0].object;
    for (let i = 0; i < 2; i += 1) level = level.rows[0].cells[0].runs[0].object;
    expect(level.type).toBe('table');
    expect(level.rows[0].cells[0].runs[0]).toEqual({ text: 'bottom' });
  });

  it('splits a cell at its tables and writes a table as text', () => {
    const t = inner([['a', 'b']]);
    expect(cellPieces([{ text: 'One' }])).toEqual([{ runs: [{ text: 'One' }] }]);
    expect(cellPieces([{ text: 'One\n' }, objectRun(t), { text: '\nTwo' }])).toEqual([{ runs: [{ text: 'One' }] }, { table: t }, { runs: [{ text: 'Two' }] }]);
    expect(cellPieces([objectRun(t)])).toEqual([{ table: t }]);
    expect(nestedTableText(inner([['a', 'b'], ['c', 'd']]))).toBe('a\tb\nc\td');
    const { document, found } = flattenNestedTables(doc([objectRun(t)]));
    expect(found).toBe(true);
    expect(document.blocks[1].rows[0].cells[1].runs).toEqual([{ text: 'a\tb' }]);
  });

  it('counts the words of a table inside a cell', () => {
    expect(new PaperModel(doc([{ text: 'Top\n' }, objectRun(inner([['one two', 'three']]))])).counts().words).toBe(6);
  });

  it('puts a table inside the cell at the cursor', () => {
    const model = new PaperModel({ blocks: [outer([{ text: 'Cell' }])] });
    insertObject(model, collapsed(point('t1', 4, 1)), nestedFromClipboard([], [[[{ text: 'x' }], [{ text: 'y' }]]]));
    const runs = model.blocks[0].rows[0].cells[1].runs;
    expect(runs[0].text).toBe('Cell');
    expect(texts(runs[1].object)).toEqual([['x', 'y']]);
  });
});

describe('Files', () => {
  const runs = [{ text: 'Top' }, { text: '\n' }, objectRun(inner([['a', 'b'], ['c', 'd']], 'rows')), { text: '\nEnd' }];

  it('go to ODT as a table inside the cell and come back, the same after a second round', () => {
    const written = writeOdt(doc(runs), new Map());
    const content = part(written, 'content.xml');
    expect(content).toMatch(/<table:table-cell[^>]*><text:p[^>]*>Top<\/text:p><table:table table:name="Table2"/);
    const back = odt(doc(runs));
    expect(back.losses.lines().join(' ')).not.toContain('Tables inside tables');
    const cell = back.document.blocks.find((b) => b.kind === 'table').rows[0].cells[1].runs;
    expect(cell.map((r) => (r.object ? '[T]' : r.text)).join('')).toBe('Top\n[T]\nEnd');
    expect(texts(nestedOf(back.document))).toEqual([['a', 'b'], ['c', 'd']]);
    expect(nestedOf(back.document).borders).toBe('rows');
    const again = odt(new PaperModel(back.document).toJSON()).document;
    expect(again.blocks.find((b) => b.kind === 'table').rows[0].cells[1].runs).toEqual(cell);
  });

  it('go to Word with a paragraph after a table at the end of a cell, and come back', () => {
    const last = [{ text: 'Top\n' }, objectRun(inner([['a', 'b']]))];
    const written = writeDocx(doc(last), new Map());
    expect(part(written, 'word/document.xml')).toMatch(/<w:tc>.*?<w:tbl>.*?<\/w:tbl><w:p\/><\/w:tc>/s);
    const back = docx(doc(last));
    expect(back.losses.lines().join(' ')).not.toContain('Tables inside tables');
    const cell = back.document.blocks.find((b) => b.kind === 'table').rows[0].cells[1].runs;
    expect(cell.map((r) => (r.object ? '[T]' : r.text)).join('')).toBe('Top\n[T]');
    expect(texts(nestedOf(back.document))).toEqual([['a', 'b']]);
    const again = docx(new PaperModel(back.document).toJSON()).document;
    expect(again.blocks.find((b) => b.kind === 'table').rows[0].cells[1].runs).toEqual(cell);
  });

  it.skipIf(!oracleAvailable())('are kept by LibreOffice, in ODT and in Word', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'nested.odt');
      writeBlock(encodeBlock(writeOdt(doc(runs), new Map()).entries), file);
      const again = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(texts(nestedOf(again))).toEqual([['a', 'b'], ['c', 'd']]);
      const word = readDocx(decodeBlock(readBlock(convert(file, 'docx', join(dir, 'word'))))).document;
      expect(texts(nestedOf(word))).toEqual([['a', 'b'], ['c', 'd']]);
      const fromWord = join(dir, 'nested.docx');
      writeBlock(encodeBlock(writeDocx(doc(runs), new Map()).entries), fromWord);
      const back = readOdt(decodeBlock(readBlock(convert(fromWord, 'odt', join(dir, 'odt'))))).document;
      expect(texts(nestedOf(back))).toEqual([['a', 'b'], ['c', 'd']]);
    } finally {
      cleanup(dir);
    }
  });

  it('that cannot hold one keep its text and say so', () => {
    const json = doc(runs);
    const md = writeMarkdown(json);
    expect(md.text).toContain('Top a\tb c\td End');
    expect(md.losses.lines()).toContain('Tables inside tables, kept as text');
    expect(documentText(json)).toContain('Top a\tb c\td End');
    expect(writeDoc(json).losses.lines()).toContain('Tables inside tables, kept as text');
    const book = writeDocbook(json);
    expect(book.text).toContain('a\tb');
    expect(book.losses.lines()).toContain('Tables inside tables, kept as text');
  });
});

describe('HTML', () => {
  it('writes tables, and a table inside a cell inside it, which pasting reads back', () => {
    const model = new PaperModel(doc([{ text: 'Top\n' }, objectRun(inner([['a', 'b']]))]));
    const html = toHtml(model);
    expect(html).toMatch(/<td[^>]*>Left<\/td><td[^>]*>Top<br><table>.*?<td[^>]*>a<\/td><td[^>]*>b<\/td>/s);
    const pasted = blocksFromHtml(html, document).blocks.find((b) => b.kind === 'table');
    expect(texts(pasted.rows[0].cells[1].runs.find((r) => r.object).object)).toEqual([['a', 'b']]);
    expect(toPlainText(model)).toContain('Left\tTop a b');
  });
});

describe('The dialog', () => {
  it('keeps untouched cells, takes typed ones, and grows or shrinks the table', () => {
    const object = nestedFromClipboard([], [[[{ text: 'a', bold: true }], [{ text: 'b' }]]]);
    const next = changedTable(object, { rows: 2, cols: 3, borders: 'none', texts: { '0.0': 'a', '0.1': 'B', '1.2': 'z' } });
    expect(next.borders).toBe('none');
    expect(next.rows[0].cells[0].runs).toEqual([{ text: 'a', bold: true }]);
    expect(texts(next)).toEqual([['a', 'B', ''], ['', '', 'z']]);
    expect(next.widths).toEqual([1, 1, 1]);
    expect(texts(changedTable(next, { rows: 1, cols: 1, borders: 'all', texts: {} }))).toEqual([['a']]);
  });
});
