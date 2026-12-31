// @vitest-environment jsdom
// Edit › Track Changes: recorded, accepted, rejected, protected, compared and merged, and kept in ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { lockFor } from '../src/js/core/sheet-protection.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));
const at = (r, c) => model.sheets[0].valueAt(r, c);
const kinds = () => model.changes.items.map((c) => (c.type === 'content' ? `${c.row},${c.col}` : `${c.type} ${c.axis} ${c.at}`));

beforeEach(() => {
  model = new GridModel();
  sheet = new SheetController(model);
  for (const [r, c, v] of [[0, 0, 'one'], [1, 0, '2'], [0, 1, 'gone'], [0, 2, 'stay']]) sheet.setCell(r, c, v);
});

/** What LibreOffice was asked to record: a value changed, a new cell, a row put in and a column taken out. */
function recordFour() {
  sheet.setRecording(true);
  sheet.setCell(0, 0, 'uno');
  sheet.setCell(2, 0, '=A2*2');
  sheet.insertRows(1, 1);
  sheet.deleteColumns(1, 1);
}

describe('Edit › Track Changes', () => {
  it('records what changes, with no name and no date, and moves it with the rows', () => {
    recordFour();
    expect(kinds()).toEqual(['0,0', '3,0', 'insert row 1', 'delete col 1']);
    expect(model.changes.items[0].before).toEqual({ v: 'one' });
    expect(model.changes.items[3].cells).toEqual({ '0,0': { v: 'gone' } });
    expect(JSON.stringify(model.changes)).not.toMatch(/author|date|time/i);
    sheet.setCell(0, 0, 'one');
    expect(kinds()).not.toContain('0,0');
  });

  it('rejects changes back to what was there, and accepts them by taking them off the list', () => {
    recordFour();
    sheet.rejectChanges(model.changes.items.map((c) => c.id));
    expect(model.changes.items).toEqual([]);
    expect([at(0, 0), at(1, 0), at(0, 1), at(0, 2), at(2, 0)]).toEqual(['one', 2, 'gone', 'stay', null]);
    recordFour();
    sheet.acceptChanges([model.changes.items[0].id]);
    expect(kinds()).toEqual(['3,0', 'insert row 1', 'delete col 1']);
    expect(at(0, 0)).toBe('uno');
  });

  it('keeps recording on and the changes as they are once protected', async () => {
    recordFour();
    sheet.setChangesLock(await lockFor('pw'));
    expect(sheet.setRecording(false)).toBe(false);
    expect(sheet.acceptChanges([1])).toBe(false);
    expect(sheet.rejectChanges([1])).toBe(false);
    expect(model.changes.record).toBe(true);
    sheet.commentChange(1, 'Translated');
    expect(model.changes.items[0].comment).toBe('Translated');
  });

  it('compares with an older copy, and merges the changes another copy recorded', () => {
    const older = model.exportJSON();
    sheet.setCell(0, 0, 'uno');
    sheet.setCell(5, 5, '9');
    expect(sheet.compareWith(older)).toBe(2);
    expect(kinds()).toEqual(['0,0', '5,5']);
    const other = new GridModel(older);
    const theirs = new SheetController(other);
    theirs.setRecording(true);
    theirs.setCell(1, 0, '7');
    const fresh = new GridModel(older);
    const mine = new SheetController(fresh);
    expect(mine.mergeFrom(readOds(through(writeOds(other.exportJSON()).entries)).document)).toBe(1);
    expect(fresh.sheets[0].valueAt(1, 0)).toBe(7);
    expect(fresh.changes.items.map((c) => c.before)).toEqual([{ v: 2 }]);
  });

  it('goes through ODS as LibreOffice keeps it', () => {
    recordFour();
    sheet.commentChange(1, 'Translated');
    const content = writeOds(model.exportJSON()).entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<table:tracked-changes table:track-changes="true"><table:cell-content-change table:id="ct1"><table:cell-address table:column="0" table:row="0" table:table="0"/><office:change-info><dc:date>1970-01-01T00:00:00</dc:date><text:p>Translated</text:p>');
    expect(content).toContain('<table:deletion table:id="ct4" table:type="column" table:position="1" table:table="0">');
    const back = new GridModel(readOds(through(writeOds(model.exportJSON()).entries)).document);
    expect(back.changes.items.map((c) => ({ ...c, sheet: 0 }))).toEqual(model.changes.items.map((c) => ({ ...c, sheet: 0 })));
    expect(back.changes.items[0].sheet).toBe(back.sheets[0].id);
  });

  it('goes through XLSX as a revision log', () => {
    recordFour();
    const xlsx = writeXlsx(model.exportJSON());
    const log = xlsx.entries.find((e) => e.name === 'xl/revisions/revisionLog1.xml').data;
    expect(log).toContain('<rcc rId="1" ua="false" sId="1"><oc r="A1" t="inlineStr"><is><t xml:space="preserve">one</t></is></oc><nc r="A1" t="inlineStr">');
    expect(log).toContain('<rrc rId="4" ua="false" sId="1" eol="0" ref="B:B" action="deleteCol">');
    const back = new GridModel(readXlsx(through(xlsx.entries)).document);
    expect(back.changes.items.map(({ id, sheet: s, ...rest }) => rest)).toEqual(model.changes.items.map(({ id, sheet: s, ...rest }) => rest));
  });
});
