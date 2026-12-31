// @vitest-environment jsdom

/** Numbers in text tables: formats, Number Recognition, formulas worked out, protected cells, and fields and bookmarks protected; kept through .odt. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel, OBJECT } from '../src/js/core/editor/model.js';
import { formatCellNumber, parseCellNumber, recalculate, recogniseCell, cellName, cellPlace, cleanCellFormat } from '../src/js/core/editor/table-cells.js';
import { protectionRefusal } from '../src/js/core/editor/protection.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const odt = (json) => readOdt(decodeBlock(encodeBlock(writeOdt(json, new Map()).entries))).document;
const cell = (text, extra = {}) => ({ runs: [{ text }], ...extra });
const sheet = () => new PaperModel({
  blocks: [{
    id: 't', kind: 'table', rows: [
      { cells: [cell('Item'), cell('Price')] },
      { cells: [cell('Tea'), cell('2.50', { value: 2.5, format: { kind: 'currency', symbol: '€', decimals: 2 } })] },
      { cells: [cell('Cake'), cell('4', { value: 4, protect: true })] },
      { cells: [cell('Total'), cell('', { formula: 'sum <B2:B3>', format: { kind: 'number', decimals: 2 } })] },
    ],
  }],
});
const text = (model, r, c) => model.blocks[0].rows[r].cells[c].runs.map((run) => run.text).join('');

describe('cell numbers', () => {
  it('are shown in their format and read back from what was typed', () => {
    expect(formatCellNumber(1234.5, { kind: 'number', decimals: 2, thousands: true })).toBe('1,234.50');
    expect(formatCellNumber(-3, { kind: 'currency', symbol: '$', decimals: 2 })).toBe('-$3.00');
    expect(formatCellNumber(0.125, { kind: 'percent', decimals: 1 })).toBe('12.5%');
    expect(formatCellNumber(46380, { kind: 'date' })).toBe('2026-12-24');
    expect(formatCellNumber(0.5, { kind: 'time' })).toBe('12:00:00');
    expect(parseCellNumber('1,234.5')).toBe(1234.5);
    expect(parseCellNumber('12%')).toBe(0.12);
    expect(parseCellNumber('€5')).toBe(5);
    expect(parseCellNumber('2026-12-24')).toBe(46380);
    expect(parseCellNumber('12 apples')).toBe(null);
    expect(cleanCellFormat({ kind: 'general' })).toBe(null);
    expect([cellName(0, 0), cellName(9, 27)]).toEqual(['A1', 'AB10']);
    expect(cellPlace('AB10')).toEqual({ row: 9, col: 27 });
  });

  it('are recognised when typed, taking a format from how they were written', () => {
    const c = cell('12.5%');
    expect(recogniseCell(c)).toBe(true);
    expect(c).toMatchObject({ value: 0.125, format: { kind: 'percent', decimals: 1 }, align: 'right' });
    expect(c.runs[0].text).toBe('12.5%');
    const words = cell('hello');
    expect(recogniseCell(words)).toBe(false);
  });

  it('are worked out by formulas, and a formula typed over becomes text', () => {
    const model = sheet();
    expect(recalculate(model.blocks)).toBe(true);
    expect(text(model, 3, 1)).toBe('6.50');
    expect(model.blocks[0].rows[3].cells[1].value).toBe(6.5);
    expect(recalculate(model.blocks)).toBe(false);
    model.blocks[0].rows[3].cells[1].runs = [{ text: 'none' }];
    recalculate(model.blocks);
    expect(model.blocks[0].rows[3].cells[1].formula).toBeUndefined();
    expect(text(model, 3, 1)).toBe('none');
  });

  it('go through .odt with their values, formats and formulas', () => {
    const model = sheet();
    recalculate(model.blocks);
    const json = model.toJSON();
    const content = String(writeOdt(json, new Map()).entries.find((e) => e.name === 'content.xml').data);
    expect(content).toMatch(/table:formula="ooow:sum &lt;B2:B3&gt;"/);
    expect(content).toMatch(/office:value-type="currency" office:value="2.5" office:currency="EUR"/);
    expect(content).toMatch(/style:cell-protect="protected"/);
    expect(content).toMatch(/<number:currency-style style:name="N\d+"><number:currency-symbol>€<\/number:currency-symbol>/);
    const back = odt(json).blocks[0].rows;
    expect(back[1].cells[1]).toMatchObject({ value: 2.5, format: { kind: 'currency', symbol: '€', decimals: 2 } });
    expect(back[2].cells[1].protect).toBe(true);
    expect(back[3].cells[1]).toMatchObject({ formula: 'sum <B2:B3>', value: 6.5, shown: '6.50' });
    expect([...writeDocx(json).losses.counts.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/Table formulas/), expect.stringMatching(/Protected table cells/)]));
  });

  // LibreOffice's headless conversion writes 0 for a formula it has not laid out; Paper works formulas out again on opening.
  it.skipIf(!oracleAvailable())('are kept by LibreOffice, the formula worked out again on opening', () => {
    const dir = scratch();
    try {
      const model = sheet();
      model.blocks[0].rows[2].cells[1].runs = [{ text: '5' }];
      model.blocks[0].rows[2].cells[1].value = 5;
      recalculate(model.blocks);
      const file = join(dir, 'cells.odt');
      writeBlock(encodeBlock(writeOdt(model.toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document.blocks;
      recalculate(back);
      expect(back[0].rows[3].cells[1]).toMatchObject({ formula: 'sum <B2:B3>', value: 7.5 });
      expect(back[0].rows[3].cells[1].runs[0].text).toBe('7.50');
      back.rows = back[0].rows;
      expect(back.rows[2].cells[1]).toMatchObject({ protect: true, value: 5 });
      expect(back.rows[1].cells[1].format).toMatchObject({ kind: 'currency', decimals: 2 });
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

describe('protection', () => {
  it('refuses a change to a protected cell, and lets the rest change', () => {
    const model = sheet();
    const before = model.snapshot();
    model.blocks[0].rows[2].cells[1].runs = [{ text: '5' }];
    expect(protectionRefusal(before, model)).toMatch(/protected/);
    model.restore(before);
    model.blocks[0].rows[1].cells[1].runs = [{ text: '3' }];
    expect(protectionRefusal(before, model)).toBe(null);
    model.restore(before);
    delete model.blocks[0].rows[2].cells[1].protect;
    expect(protectionRefusal(before, model)).toBe(null);
    model.restore(before);
    model.blocks = [];
    expect(protectionRefusal(before, model)).toMatch(/Unprotect/);
  });

  it('keeps fields and bookmarks while Protect Document says so, and through .odt', () => {
    const field = { type: 'field', field: 'date' };
    const model = new PaperModel({ protection: { fields: true, bookmarks: true }, blocks: [{ id: 'p', kind: 'paragraph', style: 'body', runs: [{ text: 'On ' }, { text: OBJECT, object: field }, { text: OBJECT, object: { type: 'bookmark', name: 'here' } }] }] });
    const before = model.snapshot();
    model.blocks[0].runs = [{ text: 'On ' }, { text: OBJECT, object: { type: 'bookmark', name: 'here' } }];
    expect(protectionRefusal(before, model)).toMatch(/Fields are protected/);
    model.blocks[0].runs = [{ text: 'On ' }, { text: OBJECT, object: field }];
    expect(protectionRefusal(before, model)).toMatch(/Bookmarks are protected/);
    model.restore(before);
    model.blocks[0].runs[0].text = 'Since ';
    expect(protectionRefusal(before, model)).toBe(null);
    expect(odt(model.toJSON()).protection).toEqual({ fields: true, bookmarks: true });
  });
});
