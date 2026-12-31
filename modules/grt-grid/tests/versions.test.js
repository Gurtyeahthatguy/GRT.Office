// @vitest-environment jsdom
// File › Versions: each version a whole document kept in the file, as LibreOffice keeps them, with no names and no dates.

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { cleanVersions } from '../src/js/core/formats/odf-versions.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
// A ZIP's first bytes, all a version needs to be taken for one here; the real ones are made in Rust.
const zipLike = (n) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, n, n, n]);

describe('Versions', () => {
  it('go into ODS as VersionList.xml and Versions/VersionN, stored, and come back without names or dates', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.addVersion('The first draft', zipLike(1));
    sheet.addVersion('The <second> draft', zipLike(2));
    const { entries } = writeOds(model.exportJSON());
    const list = entries.find((e) => e.name === 'VersionList.xml').data;
    expect(list).toContain('VL:title="Version2" VL:comment="The &lt;second&gt; draft" VL:creator="" dc:date-time="1970-01-01T00:00:00"');
    expect(entries.find((e) => e.name === 'Versions/Version1')).toMatchObject({ store: true });
    expect(entries.find((e) => e.name === 'META-INF/manifest.xml').data).toContain('manifest:full-path="Versions/Version2" manifest:media-type=""');
    const back = readOds(through(entries));
    expect(back.losses.lines()).toEqual([]);
    expect(back.document.versions.map((v) => [v.comment, [...v.data]])).toEqual([['The first draft', [...zipLike(1)]], ['The <second> draft', [...zipLike(2)]]]);
  });

  it('keep through the .grt file as base64, leave undo alone, and are said to be lost in XLSX and flat ODS', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.setCell(0, 0, 'now');
    sheet.addVersion('kept', zipLike(3));
    const again = new GridModel(JSON.parse(JSON.stringify(model.toJSON())));
    expect([...again.versions[0].data]).toEqual([...zipLike(3)]);
    sheet.step(-1);
    expect(model.versions.length).toBe(1);
    expect(writeXlsx(model.exportJSON()).losses.lines().join()).toMatch(/Versions/);
    expect(writeOds(model.exportJSON(), { flat: true }).losses.lines().join()).toMatch(/Versions/);
    expect(cleanVersions([{ comment: 'x', data: new Uint8Array([1, 2, 3]) }, { comment: 'y', data: 'not base64!' }])).toEqual([]);
  });

  it('restore a version in one step undo takes back, and compare one cell by cell', () => {
    const model = new GridModel();
    const sheet = new SheetController(model);
    sheet.setCell(0, 0, 'first');
    sheet.setCell(1, 0, '=1+1');
    const then = model.exportJSON();
    sheet.addVersion('then', zipLike(4));
    sheet.setCell(0, 0, 'now');
    expect(sheet.compareWith(then)).toBe(1);
    sheet.rejectChanges?.(model.changes.items.map((c) => c.id));
    sheet.setCell(0, 0, 'later');
    sheet.restoreVersion(then);
    expect(model.sheets[0].valueAt(0, 0)).toBe('first');
    expect(model.sheets[0].valueAt(1, 0)).toBe(2);
    expect(model.versions.length).toBe(1);
    sheet.step(-1);
    expect(model.sheets[0].valueAt(0, 0)).toBe('later');
  });
});
