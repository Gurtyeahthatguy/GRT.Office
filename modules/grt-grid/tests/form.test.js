// @vitest-environment jsdom
// Data › Form: one record at a time, changed, found, added and deleted through the dialog.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { formDialog, formRecords } from '../src/js/database-dialogs.js';

let model;
let sheet;
const at = (r, c) => model.sheets[0].valueAt(r, c);
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const field = (name) => document.querySelector(`#panel-body [data-field="${name}"]`);
const choose = async (id) => { await tick(); document.querySelector(`[data-choice="${id}"]`).click(); };

beforeEach(() => {
  document.body.innerHTML = `<div id="overlay" class="overlay hidden"><div class="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
    <div class="panel-actions"><button id="panel-cancel">Cancel</button><button id="panel-confirm" class="primary">OK</button></div></div></div>`;
  model = new GridModel();
  sheet = new SheetController(model);
  [['Name', 'Age', 'Twice'], ['Ann', '30', '=B2*2'], ['Bob', '41', '=B3*2'], ['Cid', '25', '=B4*2']].forEach((row, r) => row.forEach((v, c) => sheet.setCell(r, c, v)));
  sheet.select(0, 0);
});

describe('Data › Form', () => {
  it('reads the labels and each record, formulas marked', () => {
    const { labels, count, record } = formRecords(model.sheets[0], { top: 0, left: 0, bottom: 3, right: 2 });
    expect(labels).toEqual(['Name', 'Age', 'Twice']);
    expect(count).toBe(3);
    expect(record(1)).toEqual([{ formula: false, text: 'Ann' }, { formula: false, text: '30' }, { formula: true, text: '60' }]);
  });

  it('keeps what is typed, moves, finds, adds and deletes', async () => {
    const done = formDialog(sheet, () => {});
    await tick();
    expect(document.getElementById('panel-body').textContent).toContain('Record 1 of 3');
    expect(field('f2').readOnly).toBe(true);
    field('f1').value = '31';
    await choose('next');
    expect(at(1, 1)).toBe(31);
    expect(at(1, 2)).toBe(62);
    expect(field('f0').value).toBe('Bob');
    field('find').value = 'cid';
    await choose('find');
    await tick();
    expect(field('f0').value).toBe('Cid');
    await choose('new');
    await tick();
    expect(document.getElementById('panel-body').textContent).toContain('Record 4 of 4');
    field('f0').value = 'Dee';
    field('f1').value = '50';
    await choose('previous');
    expect(at(4, 0)).toBe('Dee');
    expect(field('f0').value).toBe('Cid');
    await choose('delete');
    await choose('yes');
    await tick();
    expect(at(3, 0)).toBe('Dee');
    expect(at(4, 0)).toBe(null);
    await choose('close');
    await done;
  });
});
