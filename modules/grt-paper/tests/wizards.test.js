// @vitest-environment jsdom

/** File › Wizards and File › Versions: letters, faxes and agendas laid out from answers, and versions kept inside .odt files. */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PaperModel } from '../src/js/core/editor/model.js';
import { letterDocument, faxDocument, agendaDocument, agendaItems, envelopeDocument } from '../src/js/wizards.js';
import { pageDimensions } from '../src/js/core/editor/model.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, convert } from '../../../scripts/oracle.mjs';

const text = (doc) => doc.blocks.map((b) => (b.runs ?? []).map((r) => r.text).join('')
  || (b.rows ?? []).map((row) => row.cells.map((c) => c.runs.map((r) => r.text).join('')).join('|')).join('/')
  || (b.items ?? []).map((i) => i.runs.map((r) => r.text).join('')).join(',')).join('#');

describe('the wizards', () => {
  it('lay out a business letter with addresses, subject, close and footer', () => {
    const doc = new PaperModel(letterDocument({ kind: 'business', sender: 'Ann Lee\n1 High St', recipient: 'Bob Ray\n2 Low Rd', place: 'Leeds', date: '3 May 2026', subject: 'Your order', signature: 'Ann Lee', footer: 'Lee Ltd' })).toJSON();
    expect(text(doc)).toBe('Ann Lee\n1 High St##Bob Ray\n2 Low Rd##Leeds, 3 May 2026##Your order##Dear Sir or Madam,##Write the letter here.##Yours faithfully,##Ann Lee');
    expect(doc.blocks[0].align).toBe('right');
    expect(doc.blocks.find((b) => b.runs?.[0]?.text === 'Your order').runs[0].bold).toBe(true);
    expect(doc.page.running.footer.default.text).toBe('Lee Ltd');
  });

  it('leave the subject out of a personal letter and use what was typed', () => {
    const doc = new PaperModel(letterDocument({ kind: 'personal', subject: 'Hidden', salutation: 'Hi Bob,', body: 'See you soon.' })).toJSON();
    expect(text(doc)).toBe('Hi Bob,##See you soon.##Best wishes,#');
  });

  it('make a fax cover with only the facts given', () => {
    const doc = new PaperModel(faxDocument({ to: 'Bob', toFax: '+44 1', from: 'Ann', pages: '3' })).toJSON();
    expect(doc.blocks[0].runs[0].text).toBe('Fax');
    expect(doc.blocks[1].rows.map((r) => r.cells.map((c) => c.runs[0].text))).toEqual([['To', 'Bob'], ['Fax', '+44 1'], ['From', 'Ann'], ['Pages, this one included', '3']]);
    expect(text(doc).endsWith('Regards,#Ann')).toBe(true);
  });

  it('read agenda topics as topic; who; minutes and add up the time', () => {
    expect(agendaItems('Budget; Anna; 15\n\nNews\nPlans;Bo;x\n; nobody; 5')).toEqual([
      { topic: 'Budget', who: 'Anna', minutes: 15 }, { topic: 'News', who: '', minutes: null }, { topic: 'Plans', who: 'Bo', minutes: null },
    ]);
    const doc = new PaperModel(agendaDocument({ title: 'Board', date: '1 June', time: '10:00', place: 'Room 2', attendees: 'Anna\nBo', items: 'Budget; Anna; 15\nPlans; Bo; 30' })).toJSON();
    expect(doc.blocks[0].runs[0].text).toBe('Board');
    expect(doc.blocks[1].runs.map((r) => r.text).join('')).toBe('When: 1 June, 10:00');
    const table = doc.blocks.find((b) => b.kind === 'table');
    expect(table.rows.at(-1).cells.map((c) => c.runs[0].text)).toEqual(['Total', '', '45']);
    expect(doc.blocks.find((b) => b.kind === 'list').items.map((i) => i.runs[0].text)).toEqual(['Anna', 'Bo']);
  });
});

describe('the envelope', () => {
  it('is a landscape page of its size, the sender small and the addressee from the middle', () => {
    const doc = new PaperModel(envelopeDocument({ size: 'C5', sender: 'Ann Lee\n1 High St', addressee: 'Bob Ray\n2 Low Rd\nLeeds' })).toJSON();
    expect(pageDimensions(doc.page)).toEqual({ w: 162, h: 229 });
    expect(doc.page.orientation).toBe('landscape');
    expect(doc.blocks[0].runs[0]).toMatchObject({ text: 'Ann Lee\n1 High St', size: 9 });
    expect(doc.blocks[1].runs[0].text).toBe('Bob Ray\n2 Low Rd\nLeeds');
    expect(doc.blocks[1].para.indent).toBeGreaterThan(200);
    expect(new PaperModel(envelopeDocument({ size: 'nonsense' })).toJSON().blocks.map((b) => b.runs[0].text)).toEqual(['Addressee']);
  });
});

const zipLike = (n) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, n, n, n]);

describe('versions', () => {
  it('are kept by the model as base64 and read back', () => {
    const doc = new PaperModel({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Now' }] }], versions: [{ comment: 'First', data: zipLike(1) }, { comment: 'bad', data: new Uint8Array([1, 2]) }] });
    expect(doc.versions.map((v) => v.comment)).toEqual(['First']);
    const again = new PaperModel(JSON.parse(JSON.stringify(doc.toJSON())));
    expect([...again.versions[0].data]).toEqual([...zipLike(1)]);
  });

  it('go into .odt as LibreOffice keeps them, and are named as lost in .docx and flat files', () => {
    const doc = new PaperModel({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Now' }] }], versions: [{ comment: 'First <draft>', data: zipLike(2) }] }).toJSON();
    const { entries } = writeOdt(doc, new Map());
    expect(entries.map((e) => e.name)).toEqual(expect.arrayContaining(['VersionList.xml', 'Versions/Version1']));
    const back = readOdt(decodeBlock(encodeBlock(entries))).document;
    expect(back.versions.map((v) => [v.comment, [...v.data]])).toEqual([['First <draft>', [...zipLike(2)]]]);
    expect(writeDocx(doc, new Map()).losses.lines().join(' ')).toContain('Versions');
    expect(writeOdt(doc, new Map(), { flat: true }).losses.lines().join(' ')).toContain('Versions');
  });

  it.skipIf(!oracleAvailable())('leave the file one LibreOffice opens, a real earlier .odt inside', () => {
    const dir = scratch();
    try {
      const old = join(dir, 'old.odt');
      writeBlock(encodeBlock(writeOdt(new PaperModel({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Then' }] }] }).toJSON(), new Map()).entries), old);
      const doc = new PaperModel({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Now' }] }], versions: [{ comment: 'Then', data: new Uint8Array(readFileSync(old)) }] }).toJSON();
      const file = join(dir, 'now.odt');
      writeBlock(encodeBlock(writeOdt(doc, new Map()).entries), file);
      expect(readFileSync(convert(file, 'txt', join(dir, 'out')), 'utf8').trim()).toBe('Now');
      const version = readOdt(decodeBlock(encodeBlock(writeOdt(doc, new Map()).entries))).document.versions[0];
      expect(version.comment).toBe('Then');
      expect([...version.data.subarray(0, 2)]).toEqual([0x50, 0x4b]);
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
