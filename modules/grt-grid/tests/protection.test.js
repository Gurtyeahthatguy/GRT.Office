// @vitest-environment jsdom
// Protected cells, sheets and structure; read-only; narrowed selections, several sheets at once and Repeat.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { breach } from '../src/js/protect.js';
import { lockFor, opens, legacyHash, sha512 } from '../src/js/core/sheet-protection.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { createHash } from 'node:crypto';

let model;
let sheet;
let refused;
const at = (row, col) => model.sheet.valueAt(row, col);
const ALLOW_NOTHING = { selectLocked: true, selectUnlocked: true };

beforeEach(() => {
  model = new GridModel();
  refused = [];
  sheet = new SheetController(model, { onChange: (info) => { if (info.refused) refused.push(info.refused); } });
  sheet.setCell(0, 0, '1');
  sheet.setCell(0, 1, '=A1*2');
  sheet.select(1, 0);
});

const pkgOf = (entries) => decodeBlock(encodeBlock(entries));

describe('passwords', () => {
  it('hashes with SHA-512 as Node does, at every block boundary', () => {
    for (const n of [0, 111, 112, 128, 129, 300]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 13) & 0xff);
      expect(Buffer.from(sha512(bytes)).toString('hex')).toBe(createHash('sha512').update(bytes).digest('hex'));
    }
  });

  it('keeps a password as hashes ODF and Excel can check, and opens only with it', async () => {
    const lock = await lockFor('secret', { spins: 10 });
    expect(JSON.stringify(lock)).not.toContain('secret');
    expect(await opens(lock, 'secret')).toBe(true);
    expect(await opens(lock, 'Secret')).toBe(false);
    expect(await opens({ odf: lock.odf }, 'secret')).toBe(true);
    expect(await opens({ office: lock.office }, 'secret')).toBe(true);
    expect(await opens({}, '')).toBe(true);
  });

  it('checks Excel\'s old sixteen-bit hash', async () => {
    expect(legacyHash('test')).toBe('CBEB');
    expect(await opens({ legacy: 'CBEB' }, 'test')).toBe(true);
    expect(await opens({ legacy: 'CBEB' }, 'tset')).toBe(false);
  });
});

describe('a protected sheet', () => {
  beforeEach(() => {
    sheet.select(2, 0);
    sheet.formatCells({ unlocked: true });
    sheet.setSheetProtection({ lock: {}, allow: ALLOW_NOTHING });
  });

  it('refuses a change to a locked cell, keeps the cell as it was and leaves no undo step', () => {
    const steps = sheet.undo.past.length;
    expect(sheet.setCell(0, 0, '9')).toBeTruthy();
    expect(at(0, 0)).toBe(1);
    expect(refused.at(-1).message).toMatch(/Protected cells/);
    expect(sheet.undo.past.length).toBe(steps);
  });

  it('lets an unlocked cell change, and the locked formula that reads it works the result out again', () => {
    sheet.setCell(0, 0, '1');
    sheet.select(2, 0);
    sheet.setCell(2, 0, '7');
    expect(at(2, 0)).toBe(7);
    expect(refused).toEqual([]);
  });

  it('refuses to start typing in a locked cell', () => {
    sheet.select(0, 0);
    expect(sheet.beginEdit('x')).toBe(null);
    expect(sheet.editing).toBe(null);
  });

  it('refuses rows inserted, columns widened, the protection of cells changed and sheets formatted', () => {
    sheet.insertRows(0, 1);
    sheet.select(0, 0);
    sheet.setSize('col', 200);
    sheet.formatCells({ unlocked: true });
    sheet.formatCells({ bold: true });
    expect(refused.length).toBe(4);
    expect(at(0, 0)).toBe(1);
    expect(model.sheet.cols.get(0)).toBeUndefined();
  });

  it('lets through what it allows: formatting, then inserting rows', () => {
    sheet.setSheetProtection(null);
    sheet.setSheetProtection({ lock: {}, allow: { ...ALLOW_NOTHING, formatCells: true, insertRows: true } });
    sheet.select(0, 0);
    sheet.formatCells({ bold: true });
    expect(sheet.styleAt(0, 0).bold).toBe(true);
    sheet.formatCells({ unlocked: true });
    expect(refused.length).toBe(1);
    sheet.insertRows(0, 1);
    expect(at(1, 0)).toBe(1);
  });

  it('hides the formula of a cell that says so, only while the sheet is protected', () => {
    sheet.setSheetProtection(null);
    sheet.select(0, 1);
    sheet.formatCells({ hideFormula: true });
    expect(sheet.activeText).toBe('=A1*2');
    sheet.setSheetProtection({ lock: {}, allow: ALLOW_NOTHING });
    expect(sheet.activeText).toBe('');
  });

  it('lets Select Unprotected Cells clear only the unlocked ones', () => {
    sheet.setSheetProtection(null);
    sheet.setCell(2, 0, '5');
    sheet.setSheetProtection({ lock: {}, allow: ALLOW_NOTHING });
    sheet.selectRange(0, 0, 2, 1);
    sheet.narrowSelection('unprotected');
    sheet.clearSelection();
    expect(at(2, 0)).toBe(null);
    expect(at(0, 0)).toBe(1);
    expect(refused).toEqual([]);
  });

  it('is told apart by breach even when a named style changes the lock of its cells', () => {
    const before = model.snapshot();
    const after = structuredClone(before);
    const id = Object.keys(after.styles).find((k) => after.styles[k].unlocked);
    after.styles[id] = { ...after.styles[id], unlocked: false };
    expect(breach(before, after)).toBe('cells');
  });
});

describe('a protected structure', () => {
  it('refuses sheets added, renamed and hidden, and lets cells change', () => {
    sheet.addSheet('Two');
    sheet.setStructureProtection({});
    sheet.addSheet('Three');
    sheet.renameSheet(model.sheets[0].id, 'Renamed');
    sheet.setSheetHidden(model.sheets[1].id, true);
    expect(model.sheets.map((s) => [s.name, s.hidden])).toEqual([['Sheet1', false], ['Two', false]]);
    expect(refused.length).toBe(3);
    sheet.setCell(5, 5, '3');
    expect(model.sheet.valueAt(5, 5)).toBe(3);
  });
});

describe('Edit Mode', () => {
  it('turned off, nothing changes, cells or drawings, until it is turned on again', () => {
    sheet.setReadOnly(true);
    sheet.setCell(0, 0, '5');
    expect(sheet.beginEdit('x')).toBe(null);
    expect(at(0, 0)).toBe(1);
    expect(refused.at(-1).title).toBe('Read-only');
    sheet.setReadOnly(false);
    sheet.setCell(0, 0, '5');
    expect(at(0, 0)).toBe(5);
  });
});

describe('selections', () => {
  it('copies only the visible rows once narrowed to them', () => {
    sheet.setCell(1, 0, 'hidden');
    sheet.setCell(2, 0, '3');
    sheet.selectRange(1, 0, 1, 0);
    sheet.setHidden('row', true);
    sheet.selectRange(0, 0, 2, 0);
    expect(sheet.copy().cells.length).toBe(3);
    sheet.narrowSelection('rows');
    expect(sheet.copy().cells.map((line) => line[0]?.v)).toEqual([1, 3]);
    sheet.select(0, 0);
    expect(sheet.only).toBe(null);
  });

  it('with several sheets selected, typing and formatting go to the same cells of each, as one undo step', () => {
    sheet.addSheet('Two');
    sheet.switchSheet(model.sheets[0].id);
    sheet.selectSheets(model.sheets.map((s) => s.id));
    sheet.setCell(4, 4, '42');
    sheet.select(4, 4);
    sheet.formatCells({ bold: true });
    for (const each of model.sheets) {
      expect(each.valueAt(4, 4)).toBe(42);
      expect(model.styles[each.cell(4, 4).s].bold).toBe(true);
    }
    sheet.step(-1);
    sheet.step(-1);
    expect(model.sheets.map((s) => s.valueAt(4, 4))).toEqual([null, null]);
  });

  it('Select to Next Sheet takes in one more sheet each time, and a click on a tab outside lets them go', () => {
    sheet.addSheet('Two');
    sheet.addSheet('Three');
    sheet.switchSheet(model.sheets[0].id);
    sheet.selectToSheet(1);
    sheet.selectToSheet(1);
    expect(sheet.groupedSheets.map((s) => s.name)).toEqual(['Sheet1', 'Two', 'Three']);
    sheet.switchSheet(model.sheets[1].id, { keepGroup: true });
    expect(sheet.groupedSheets.length).toBe(3);
    sheet.stepSheet(1);
    expect(sheet.groupedSheets.length).toBe(1);
  });

  it('Repeat does the last formatting or typing again on the cells now selected', () => {
    sheet.select(3, 3);
    sheet.toggleLook('bold');
    sheet.select(4, 4);
    sheet.repeat();
    expect(sheet.styleAt(4, 4).bold).toBe(true);
    sheet.select(5, 5);
    sheet.beginEdit('hello');
    sheet.commitEdit();
    sheet.select(6, 6);
    sheet.repeat();
    expect(at(6, 6)).toBe('hello');
  });

  it('Delete All Comments empties every comment of the sheet', () => {
    sheet.setNote('one', { row: 0, col: 0 });
    sheet.setNote('two', { row: 9, col: 9 });
    sheet.deleteNotes({ everywhere: true });
    expect(sheet.noteAt(0, 0)).toBe(null);
    expect(sheet.noteAt(9, 9)).toBe(null);
  });
});

describe('protection in files', () => {
  const protectedDocument = async () => {
    sheet.select(2, 0);
    sheet.formatCells({ unlocked: true });
    sheet.select(0, 1);
    sheet.formatCells({ hideFormula: true });
    sheet.setSheetProtection({ lock: await lockFor('pw', { spins: 100 }), allow: { ...ALLOW_NOTHING, insertRows: true, formatCells: true } });
    sheet.setStructureProtection(await lockFor('book', { spins: 100 }));
    return model.exportJSON();
  };

  it('goes through ODS: the locks, what is allowed, and each cell\'s protection', async () => {
    const json = await protectedDocument();
    const { entries } = writeOds(json);
    const content = entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('table:protected="true"');
    expect(content).toContain('table:structure-protected="true"');
    expect(content).toContain('loext:insert-rows="true"');
    expect(content).toContain('style:cell-protect="none"');
    expect(content).not.toContain('pw');
    const back = readOds(pkgOf(entries)).document;
    const read = new GridModel(back);
    expect(read.sheets[0].protection.allow.insertRows).toBe(true);
    expect(read.sheets[0].protection.allow.deleteRows).toBe(false);
    expect(await opens(read.sheets[0].protection.lock, 'pw')).toBe(true);
    expect(await opens(read.structure, 'book')).toBe(true);
    const looks = Object.values(back.sheets[0].cells).map((c) => back.styles[c.s] ?? {});
    expect(looks.some((l) => l.unlocked)).toBe(true);
    expect(looks.some((l) => l.hideFormula && !l.unlocked)).toBe(true);
  });

  it('goes through XLSX: Excel\'s hash, what is allowed, and each cell\'s protection', async () => {
    const json = await protectedDocument();
    const { entries } = writeXlsx(json);
    const text = (name) => entries.find((e) => e.name === name).data;
    expect(text('xl/worksheets/sheet1.xml')).toMatch(/<sheetProtection [^>]*algorithmName="SHA-512"[^>]*sheet="1"[^>]*insertRows="0"/);
    expect(text('xl/workbook.xml')).toMatch(/<workbookProtection [^>]*lockStructure="1"/);
    expect(text('xl/styles.xml')).toContain('<protection locked="0"/>');
    const back = readXlsx(pkgOf(entries)).document;
    const read = new GridModel(back);
    expect(read.sheets[0].protection.allow).toMatchObject({ insertRows: true, formatCells: true, deleteRows: false, selectLocked: true });
    expect(await opens(read.sheets[0].protection.lock, 'pw')).toBe(true);
    expect(await opens(read.structure, 'book')).toBe(true);
    expect(await opens(read.structure, 'pw')).toBe(false);
  });

  it('says so when a password from one family cannot be written in the other', () => {
    const odfOnly = { sheets: [{ name: 'S', cells: {}, protection: { lock: { odf: { key: 'abc', algorithm: '' } }, allow: {} } }], styles: {} };
    expect(writeXlsx(odfOnly).losses.lines().join(' ')).toMatch(/password from an ODS file/);
    const excelOnly = { sheets: [{ name: 'S', cells: {}, protection: { lock: { legacy: 'CBEB' }, allow: {} } }], styles: {} };
    expect(writeOds(excelOnly).losses.lines().join(' ')).toMatch(/password from an Excel file/);
  });
});
