// @vitest-environment jsdom
// Tools › Scenarios: made, shown, copied back, moved with rows, and kept in ODS and XLSX.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx, readXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));
const at = (r, c) => model.sheets[0].valueAt(r, c);

beforeEach(() => {
  document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
  model = new GridModel();
  sheet = new SheetController(model);
  for (const [r, c, v] of [[1, 1, '10'], [1, 2, '12'], [2, 1, '100'], [2, 2, '80'], [4, 1, '=B2*B3+C2*C3']]) sheet.setCell(r, c, v);
  sheet.selectRange(1, 1, 2, 2);
});

/** Two scenarios on B2:C3: Low as typed now, then High with other prices. */
function twoScenarios() {
  expect(sheet.addScenario({ name: 'Low', comment: 'Prices low' })).toBe(null);
  sheet.setCell(1, 1, '20');
  sheet.setCell(1, 2, '25');
  sheet.selectRange(1, 1, 2, 2);
  expect(sheet.addScenario({ name: 'High' })).toBe(null);
}

describe('Tools › Scenarios', () => {
  it('shows one scenario at a time, its values in the cells and the formulas worked out again', () => {
    twoScenarios();
    expect(model.sheets[0].scenarios.map((s) => [s.name, Boolean(s.active)])).toEqual([['Low', false], ['High', true]]);
    expect(at(4, 1)).toBe(20 * 100 + 25 * 80);
    sheet.showScenario('Low');
    expect([at(1, 1), at(1, 2), at(4, 1)]).toEqual([10, 12, 1960]);
    sheet.step(-1);
    expect(at(1, 1)).toBe(20);
  });

  it('copies back what was typed into the scenario shown before', () => {
    twoScenarios();
    sheet.setCell(2, 1, '50');
    sheet.showScenario('Low');
    sheet.showScenario('High');
    expect(at(2, 1)).toBe(50);
    expect(sheet.addScenario({ name: 'high' })).toMatch(/already/);
  });

  it('moves with rows inserted above, and draws its border and button', async () => {
    twoScenarios();
    sheet.select(0, 0);
    sheet.insertRows(0, 1);
    expect(model.sheets[0].scenarios[0].areas[0]).toEqual({ top: 2, left: 1, bottom: 3, right: 2 });
    expect(Object.keys(model.sheets[0].scenarios[0].cells)).toContain('2,1');
    const { GridView } = await import('../src/js/grid.js');
    new GridView(document.getElementById('grid'), sheet).draw();
    expect(document.querySelectorAll('.scenario-button')).toHaveLength(1);
    expect(document.querySelector('.scenario-button').textContent).toContain('High');
  });

  it('goes through ODS as LibreOffice keeps it, a table after its sheet', () => {
    twoScenarios();
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<table:table table:name="Low"><table:scenario');
    expect(content).toContain('table:scenario-ranges="Low.B2:Low.C3" table:comment="Prices low"');
    const back = readOds(through(ods.entries)).document;
    expect(back.sheets.map((s) => s.name)).toEqual(['Sheet1']);
    const restored = new GridModel(back);
    expect(restored.sheets[0].scenarios).toEqual(model.sheets[0].scenarios);
  });

  it('goes through ODS when the sheet and the scenario have a space in their names', () => {
    model.sheets[0].name = "Dati dell'anno 2024";
    expect(sheet.addScenario({ name: 'Prezzi alti' })).toBe(null);
    const { entries } = writeOds(model.exportJSON());
    expect(entries.find((e) => e.name === 'content.xml').data).toContain("table:scenario-ranges=\"'Prezzi alti'.B2:'Prezzi alti'.C3\"");
    const back = new GridModel(readOds(through(entries)).document);
    expect(back.sheets.map((s) => s.name)).toEqual(["Dati dell'anno 2024"]);
    expect(back.sheets[0].scenarios).toEqual(model.sheets[0].scenarios);
  });

  it('goes through XLSX as input cells and their values', () => {
    twoScenarios();
    const xlsx = writeXlsx(model.exportJSON());
    const part = xlsx.entries.find((e) => e.name === 'xl/worksheets/sheet1.xml').data;
    expect(part).toContain('<scenarios current="1" show="1"><scenario name="Low" locked="1" count="4" comment="Prices low"><inputCells r="B2" val="10"/>');
    const back = new GridModel(readXlsx(through(xlsx.entries)).document);
    expect(back.sheets[0].scenarios.map((s) => [s.name, s.cells['1,1'].v, Boolean(s.active)])).toEqual([['Low', 10, false], ['High', 20, true]]);
  });
});
