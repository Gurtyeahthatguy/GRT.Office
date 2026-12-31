// @vitest-environment jsdom
// Insert › Form Control and Tools › Forms: controls linked to cells, used out of design mode, kept in ODS as LibreOffice keeps them.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { GridView } from '../src/js/grid.js';
import { gridDrawing } from '../src/js/drawing.js';
import { controlState, valueFor, resolve, printedControl } from '../src/js/forms.js';
import { drawingPrimitives } from '../src/js/core/draw/print.js';
import { cleanControl, controlHtml, controlSvg, maskedText } from '../src/js/core/draw/controls.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
let model;
let sheet;
let drawing;

beforeEach(() => {
  document.body.innerHTML = '<div id="grid" class="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
  model = new GridModel();
  sheet = new SheetController(model);
  for (const [r, c, v] of [[0, 5, 'red'], [1, 5, 'green'], [2, 5, 'blue']]) sheet.setCell(r, c, v);
  const view = new GridView(document.getElementById('grid'), sheet);
  drawing = gridDrawing({ view: () => view, sheet: () => sheet, model: () => model, toast: () => {}, refresh: () => { view.draw(); drawing.layout(); } });
  view.draw();
});

/** A control put in at a cell and given its fields, as Control Properties does. */
function add(type, at, fields) {
  sheet.select(...at);
  const id = drawing.forms.insert(type);
  drawing.forms.update(id, fields);
  return id;
}

const holder = (id) => document.querySelector(`.sheet-drawing[data-id="${id}"]`);

describe('Form controls', () => {
  it('write their linked cells when used, and are inert in design mode', () => {
    const check = add('checkbox', [0, 0], { label: 'Done', link: 'A1' });
    const list = add('list', [1, 0], { link: 'A2', source: 'F1:F3', dropdown: true });
    const spin = add('spin', [2, 0], { link: 'A3', min: 0, max: 10, step: 2 });
    drawing.layout();
    expect(holder(check).querySelector('input').disabled).toBe(true);
    drawing.forms.toggleDesign();
    const box = holder(check).querySelector('input');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(model.sheets[0].valueAt(0, 0)).toBe(true);
    expect([...holder(list).querySelectorAll('option')].map((o) => o.textContent)).toEqual(['red', 'green', 'blue']);
    const select = holder(list).querySelector('select');
    select.value = 'blue';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(model.sheets[0].valueAt(1, 0)).toBe('blue');
    holder(spin).querySelector('[data-step="1"]').click();
    holder(spin).querySelector('[data-step="1"]').click();
    expect(model.sheets[0].valueAt(2, 0)).toBe(4);
    sheet.step(-1);
    expect(model.sheets[0].valueAt(2, 0)).toBe(2);
  });

  it('show a form’s records, moved through with the Navigation Bar', () => {
    for (const [r, c, v] of [[10, 0, 'Name'], [11, 0, 'Ada'], [12, 0, 'Bea']]) sheet.setCell(r, c, v);
    sheet.setForms([{ name: 'Form', source: 'A11:A13' }]);
    const text = add('text', [0, 2], { field: 'Name' });
    const nav = add('navigation', [3, 2], {});
    drawing.forms.toggleDesign();
    drawing.layout();
    expect(holder(text).querySelector('input').value).toBe('Ada');
    holder(nav).querySelector('[data-record="next"]').click();
    expect(holder(text).querySelector('input').value).toBe('Bea');
    expect(holder(nav).textContent).toContain('Record 2 of 2');
    const input = holder(text).querySelector('input');
    input.value = 'Cy';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(model.sheets[0].valueAt(12, 0)).toBe('Cy');
  });

  it('keep option buttons to one value, a pattern to its mask, and text from becoming a formula', () => {
    const o = { id: 'x', sheet: model.sheets[0].id, control: cleanControl({ type: 'radio', label: 'Yes', refValue: 'yes', link: 'B1' }) };
    expect(valueFor(model, o, true)).toBe('yes');
    sheet.setCell(0, 1, 'yes');
    expect(controlState(model, o).value).toBe('yes');
    expect(controlHtml(o, controlState(model, o))).toContain('checked');
    expect(maskedText('1234', 'NNLNN', '__-__')).toBe('12-34');
    const t = { id: 't', sheet: model.sheets[0].id, control: cleanControl({ type: 'text', link: 'B2' }) };
    expect(valueFor(model, t, '=1+1')).toBe("'=1+1");
    expect(cleanControl({ type: 'text', link: 'A1"><script>' }).link).toBe(undefined);
    expect(resolve(model, model.sheets[0].id, "'Sheet1'!B2:C3")).toMatchObject({ top: 1, left: 1, bottom: 2, right: 2 });
  });

  it('print as their cells stand, drawn for the PDF, and leave off those not printable', () => {
    const check = add('checkbox', [0, 0], { label: 'Done', link: 'A1' });
    add('text', [1, 0], { link: 'F2', printable: false });
    sheet.setCell(0, 0, 'TRUE');
    const printed = printedControl(model, model.drawings.find((d) => d.id === check));
    expect(printed.control.state).toBe(true);
    const marks = drawingPrimitives({ ...printed, x: 0, y: 0 });
    expect(marks.map((m) => m.type)).toEqual(['rect', 'path', 'text']);
    expect(marks.at(-1).text).toBe('Done');
    expect(controlSvg({ ...model.drawings[1] })).toBe('');
  });

  it('draws a group box as a line that hides nothing, and an open list with the entries that fit', () => {
    const drawn = (control, h = 40) => controlSvg({ w: 140, h, control: cleanControl(control) });
    const group = drawn({ type: 'group', label: 'Size' });
    expect(group).toContain('>Size</text>');
    expect(group).not.toMatch(/<rect|fill="#ffffff"/);
    const list = drawn({ type: 'list', entries: ['One', 'Two', 'Three'], default: 'Two' });
    expect(list).toContain('>One</text>');
    expect(list).toContain('>Two</text>');
    expect(list).not.toContain('>Three</text>');
    expect(list.match(/#cfe0f7/g)).toHaveLength(1);
    expect(drawn({ type: 'list', entries: ['One'], dropdown: true })).not.toContain('One');
  });

  it('go through ODS as office:forms and draw:control, and XLSX says it leaves them out', () => {
    add('checkbox', [0, 0], { label: 'Done', link: 'A1' });
    add('list', [1, 0], { link: 'A2', source: 'F1:F3', dropdown: true });
    add('radio', [2, 0], { label: 'Yes', group: 'answer', refValue: 'yes', link: 'A3' });
    sheet.setFormOption('autoFocus', true);
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<office:forms form:automatic-focus="true" form:apply-design-mode="false"><form:form form:name="Form" form:control-implementation="ooo:com.sun.star.form.component.Form">');
    expect(content).toContain('form:linked-cell="Sheet1.A2" form:source-cell-range="Sheet1.F1:Sheet1.F3" form:list-linkage-type="selection"');
    expect(content).toMatch(/<draw:control [^>]*draw:control="control1"/);
    const back = new GridModel(readOds(through(ods.entries)).document);
    expect(back.drawings.map((d) => d.control)).toEqual(model.drawings.map((d) => d.control));
    expect(back.formOptions.autoFocus).toBe(true);
    expect(writeXlsx(model.exportJSON()).losses.lines().join()).toMatch(/Form controls/);
  });
});
