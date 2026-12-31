// @vitest-environment jsdom
// File › Wizards: the Euro Converter at the fixed rates, and the Document Converter over several files.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { EURO_RATES, euroConverterDialog, documentConverterDialog, currencyFormat } from '../src/js/wizards.js';
import { readOds, writeOds } from '../src/js/core/formats/ods.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const value = (r, c, s = 0) => model.sheets[s].valueAt(r, c);
const format = (r, c, s = 0) => sheet.formatOfStyle(model.sheets[s].cell(r, c)?.s);
const choose = (field, v) => { document.querySelector(`#panel-body [data-field="${field}"][value="${v}"]`).checked = true; };
const pick = (field, v) => { document.querySelector(`#panel-body [data-field="${field}"]`).value = v; };

beforeEach(() => {
  document.body.innerHTML = `<div id="overlay" class="overlay hidden"><div class="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
    <div class="panel-actions"><button id="panel-cancel">Cancel</button><button id="panel-confirm" class="primary">OK</button></div></div></div>`;
  model = new GridModel();
  sheet = new SheetController(model);
});

describe('Euro Converter', () => {
  it('turns lire in the selection to euros at 1936.27, rounded to the cent, leaving formulas and text alone', async () => {
    [['100000', '=A1*2', 'note'], ['1936.27', '', '']].forEach((row, r) => row.forEach((v, c) => sheet.setCell(r, c, v)));
    sheet.selectRange(0, 0, 1, 2);
    const said = [];
    const done = euroConverterDialog(sheet, (m) => said.push(m));
    await tick();
    document.getElementById('panel-confirm').click();
    expect(await done).toBe(2);
    expect(value(0, 0)).toBe(51.65);
    expect(value(1, 0)).toBe(1);
    expect(value(0, 1)).toBe(103.3);
    expect(value(0, 2)).toBe('note');
    expect(format(0, 0)).toBe('#,##0.00 [$€-x-euro]');
    expect(said[0]).toBe('2 amounts converted from Italian lira to euros');
    sheet.step(-1);
    expect(value(0, 0)).toBe(100000);
  });

  it('over the document changes only the cells shown in that currency, and goes back from euros', async () => {
    const lira = EURO_RATES.find((c) => c.code === 'ITL');
    sheet.setCell(0, 0, '3872.54');
    sheet.selectRange(0, 0, 0, 0);
    sheet.setNumberFormat(currencyFormat(lira, false));
    sheet.setCell(1, 0, '500');
    sheet.addSheet();
    sheet.setCell(0, 0, '19362.7');
    sheet.selectRange(0, 0, 0, 0);
    sheet.setNumberFormat(currencyFormat(lira, false));
    let done = euroConverterDialog(sheet, () => {});
    await tick();
    choose('scope', 'document');
    document.getElementById('panel-confirm').click();
    expect(await done).toBe(2);
    expect([value(0, 0, 0), value(1, 0, 0), value(0, 0, 1)]).toEqual([2, 500, 10]);
    sheet.selectRange(0, 0, 0, 0);
    done = euroConverterDialog(sheet, () => {});
    await tick();
    pick('currency', 'DEM');
    choose('way', 'from');
    document.getElementById('panel-confirm').click();
    expect(await done).toBe(1);
    expect(value(0, 0, 1)).toBe(19.56);
    expect(format(0, 0, 1)).toBe('#,##0.00 "DM"');
  });
});

describe('Currencies in ODS', () => {
  it('are written as a currency style with its symbol, so LibreOffice takes the cells for money, and read back the same', () => {
    sheet.setCell(0, 0, '12.5');
    sheet.selectRange(0, 0, 0, 0);
    sheet.setNumberFormat('#,##0.00 [$€-x-euro]');
    const { entries } = writeOds(model.exportJSON());
    const content = entries.find((e) => e.name === 'content.xml').data;
    expect(content).toMatch(/<number:currency-style style:name="N\d+"><number:number number:decimal-places="2" number:min-integer-digits="1" number:grouping="true"\/><number:text> <\/number:text><number:currency-symbol>€<\/number:currency-symbol><\/number:currency-style>/);
    const back = new GridModel(readOds(decodeBlock(encodeBlock(entries))).document);
    expect(back.styles[back.sheets[0].cell(0, 0).s].format).toBe('#,##0.00 [$€]');
  });
});

describe('Document Converter', () => {
  it('converts each chosen file into the folder and lists what was written, what was not and what was lost', async () => {
    const calls = [];
    const host = {
      pickFiles: async () => ['/in/a.xlsx', '/in/b.xls'],
      pickFolder: async () => '/out',
      convert: async (path, folder, fmt) => {
        calls.push([path, folder, fmt]);
        if (path.endsWith('b.xls')) throw new Error('Cannot read <b.xls>');
        return { name: 'a.xlsx', written: true, losses: ['Macros, left out'] };
      },
    };
    const done = documentConverterDialog(host);
    await tick();
    document.querySelector('[data-pick="files"]').click();
    document.querySelector('[data-pick="folder"]').click();
    await tick();
    expect(document.querySelector('.converter-files').textContent).toBe('2 files: a.xlsx, b.xls');
    pick('format', 'xlsx');
    document.getElementById('panel-confirm').click();
    await tick();
    await tick();
    const log = document.getElementById('panel-body');
    expect(log.textContent).toContain('1 of 2 written into /out.');
    expect(log.innerHTML).toContain('Cannot read &lt;b.xls&gt;');
    expect(log.textContent).toContain('Macros, left out');
    document.getElementById('panel-cancel').click();
    const results = await done;
    expect(calls).toEqual([['/in/a.xlsx', '/out', 'xlsx'], ['/in/b.xls', '/out', 'xlsx']]);
    expect(results.map((r) => r.written)).toEqual([true, false]);
  });
});
