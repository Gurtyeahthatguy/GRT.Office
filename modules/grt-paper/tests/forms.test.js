// @vitest-environment jsdom

/** Form controls and content controls: kept in the model, drawn live or in design mode, and kept through .odt and .docx. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel, OBJECT } from '../src/js/core/editor/model.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { cleanControl, controlHtml, resetControl } from '../src/js/core/draw/controls.js';
import { collapsed, point } from '../src/js/core/editor/selection.js';
import { paperDrawing } from '../src/js/drawing.js';
import { paperForms } from '../src/js/forms.js';
import { cleanContentControl, contentShown, formatContentDate } from '../src/js/core/editor/content-controls.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const text = (d) => (typeof d === 'string' ? d : new TextDecoder().decode(d));
const control = (id, c, y) => ({ id, kind: 'control', x: 0, y, w: 140, h: 24, rotation: 0, wrap: 'parallel', anchor: { type: 'char', block: 'p1' }, control: cleanControl(c) });
const formDoc = () => new PaperModel({
  forms: [{ name: 'Order' }],
  formOptions: { autoFocus: true },
  blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'Fill this in.' }] }],
  drawings: [
    control('c1', { type: 'text', name: 'Who', value: 'Ada', form: 'Order' }, 0),
    control('c2', { type: 'checkbox', name: 'Paid', label: 'Paid', state: true, form: 'Order' }, 30),
    control('c3', { type: 'list', name: 'Size', entries: ['Small', 'Large'], value: 'Large', dropdown: true, form: 'Order' }, 60),
    control('c4', { type: 'radio', name: 'Tea', label: 'Tea', group: 'drink', state: true, form: 'Order' }, 90),
    control('c5', { type: 'radio', name: 'Coffee', label: 'Coffee', group: 'drink', form: 'Order' }, 120),
  ],
});
const contentDoc = () => new PaperModel({
  blocks: [{
    id: 'p1', kind: 'paragraph', style: 'body', runs: [
      { text: 'Agreed ' },
      { text: OBJECT, object: { type: 'content', kind: 'checkbox', checked: true } },
      { text: ' size ' },
      { text: OBJECT, object: { type: 'content', kind: 'dropdown', text: 'Large', items: [{ display: 'Small', value: 's' }, { display: 'Large', value: 'l' }], alias: 'Size' } },
      { text: ' on ' },
      { text: OBJECT, object: { type: 'content', kind: 'date', date: '2026-12-24', format: 'd MMMM yyyy', text: '24 December 2026' } },
      { text: ' by ' },
      { text: OBJECT, object: { type: 'content', kind: 'plain', text: 'Click here to enter text', placeholder: true, tag: 'name' } },
      { text: ' note ' },
      { text: OBJECT, object: { type: 'content', kind: 'rich', text: 'All well' } },
      { text: ' ' },
      { text: OBJECT, object: { type: 'content', kind: 'combo', text: 'Blue', items: [{ display: 'Red' }, { display: 'Blue' }] } },
      { text: ' ' },
      { text: OBJECT, object: { type: 'content', kind: 'picture', resource: 'dot.png', w: 20, h: 20 } },
    ],
  }],
});
const contents = (doc) => doc.blocks.flatMap((b) => b.runs ?? []).filter((r) => r.object?.type === 'content').map((r) => r.object);

describe('form controls', () => {
  it('keep their entries, choice and form, and are drawn live or still', () => {
    const c = cleanControl({ type: 'list', entries: ['A', '', 'B'], value: 'B' });
    expect(c).toMatchObject({ entries: ['A', 'B'], value: 'B' });
    expect(cleanControl({ type: 'list' })).not.toHaveProperty('entries');
    const o = { id: 'x', control: c };
    expect(controlHtml(o, { items: c.entries })).toMatch(/<option selected>B<\/option>/);
    expect(controlHtml(o, { items: c.entries, design: true })).toMatch(/disabled/);
    const model = formDoc();
    expect(model.toJSON()).toMatchObject({ forms: [{ name: 'Order' }], formOptions: { autoFocus: true } });
    const before = model.snapshot();
    model.formOptions = { openInDesign: true };
    model.restore(before);
    expect(model.formOptions).toEqual({ autoFocus: true });
  });

  it('go through .odt as office:forms and draw:control, as Writer writes them', () => {
    const json = formDoc().toJSON();
    const content = text(writeOdt(json, new Map()).entries.find((e) => e.name === 'content.xml').data);
    expect(content).toMatch(/<office:text><office:forms form:automatic-focus="true" form:apply-design-mode="false"><form:form form:name="Order"/);
    expect(content).toMatch(/<form:listbox [^>]*form:name="Size"[^>]*><form:option form:label="Small"\/><form:option form:label="Large" form:current-selected="true"\/>/);
    expect(content).toMatch(/<draw:control [^>]*draw:control="control1"/);
    const back = readOdt(decodeBlock(encodeBlock(writeOdt(json, new Map()).entries))).document;
    expect(back.forms).toEqual([{ name: 'Order' }]);
    expect(back.formOptions).toEqual({ autoFocus: true });
    const read = back.drawings.map((d) => d.control);
    expect(read.map((c) => [c.type, c.name])).toEqual([['text', 'Who'], ['checkbox', 'Paid'], ['list', 'Size'], ['radio', 'Tea'], ['radio', 'Coffee']]);
    expect(read[0].value).toBe('Ada');
    expect(read[1].state).toBe(true);
    expect(read[2]).toMatchObject({ entries: ['Small', 'Large'], value: 'Large', form: 'Order' });
    expect(read[3]).toMatchObject({ group: 'drink', state: true });
    expect(back.drawings[0].anchor.block).toBeTruthy();
    expect([...writeDocx(json).losses.counts.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/^Form controls/)]));
  });

  it.skipIf(!oracleAvailable())('are kept by LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'form.odt');
      writeBlock(encodeBlock(writeOdt(formDoc().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      const read = back.drawings.filter((d) => d.kind === 'control').map((d) => d.control);
      expect(read.map((c) => c.name)).toEqual(['Who', 'Paid', 'Size', 'Tea', 'Coffee']);
      expect(read[0].value).toBe('Ada');
      expect(read[1].state).toBe(true);
      expect(read[2]).toMatchObject({ entries: ['Small', 'Large'], value: 'Large' });
      expect(back.formOptions).toEqual({ autoFocus: true });
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

const PNG_URL = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`;
const fullForm = () => new PaperModel({
  forms: [{ name: 'Order', cycle: 'current', action: 'https://example.org/order', method: 'post', hidden: [{ name: 'ref', value: '42' }] }, { name: 'Other' }],
  blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'Fill this in.' }] }],
  drawings: [
    control('d1', { type: 'text', name: 'Who', value: 'Ada', default: 'Name', form: 'Order' }, 0),
    control('d2', { type: 'checkbox', name: 'Paid', label: 'Paid', state: false, defaultState: true, form: 'Order' }, 30),
    control('d3', { type: 'list', name: 'Size', entries: ['Small', 'Large'], value: 'Large', default: 'Small', form: 'Order' }, 60),
    control('d4', { type: 'number', name: 'Count', value: 7, default: 5, form: 'Order' }, 90),
    control('d5', { type: 'time', name: 'At', value: '11:30:00', default: '10:00:00', form: 'Order' }, 120),
    control('d6', { type: 'button', name: 'Clear', label: 'Clear', action: 'reset', form: 'Order' }, 150),
    control('d7', { type: 'button', name: 'Web', label: 'Web', action: 'url', url: 'https://example.org/', defaultButton: true, form: 'Order' }, 180),
    control('d8', { type: 'button', name: 'Next', label: 'Next', action: 'next', form: 'Order' }, 210),
    control('d9', { type: 'imagebutton', name: 'Send', action: 'submit', picture: PNG_URL, form: 'Order' }, 240),
    control('d10', { type: 'radio', name: 'drink', label: 'Tea', group: 'drink', refValue: 'tea', defaultState: true, state: false, form: 'Other' }, 270),
    control('d11', { type: 'radio', name: 'drink', label: 'Coffee', group: 'drink', refValue: 'coffee', state: true, form: 'Other' }, 300),
  ],
});
const byName = (doc) => Object.fromEntries(doc.drawings.filter((d) => d.kind === 'control').map((d) => [d.control.label && d.control.type === 'radio' ? d.control.label : d.control.name, d.control]));
const entry = (entries, name) => text(entries.find((e) => e.name === name).data);
const expectFullForm = (doc) => {
  const c = byName(doc);
  expect(c.Who).toMatchObject({ value: 'Ada', default: 'Name' });
  expect(c.Paid).toMatchObject({ state: false, defaultState: true });
  expect(c.Size).toMatchObject({ value: 'Large', default: 'Small' });
  expect(c.Count).toMatchObject({ value: 7, default: 5 });
  expect(c.At).toMatchObject({ value: '11:30:00', default: '10:00:00' });
  expect(c.Clear).toMatchObject({ type: 'button', action: 'reset' });
  expect(c.Web).toMatchObject({ action: 'url', url: 'https://example.org/', defaultButton: true });
  expect(c.Next.action).toBe('next');
  expect(c.Send).toMatchObject({ type: 'imagebutton', action: 'submit' });
  expect(c.Send.picture).toMatch(/^data:image\/png;base64,/);
  expect(c.Tea).toMatchObject({ defaultState: true, state: false, form: 'Other' });
  expect(c.Coffee).toMatchObject({ defaultState: false, state: true });
  const order = doc.forms.find((f) => f.name === 'Order');
  expect(order).toMatchObject({ cycle: 'current', action: 'https://example.org/order', method: 'post', hidden: [{ name: 'ref', value: '42' }] });
};

describe('forms as Writer keeps them', () => {
  it('keep a default apart from what was filled in, which Reset form gives back', () => {
    expect(resetControl(cleanControl({ type: 'text', value: 'Ada', default: 'Name' })).value).toBe('Name');
    expect(resetControl(cleanControl({ type: 'checkbox', state: true })).state).toBe(false);
    expect(resetControl(cleanControl({ type: 'list', entries: ['A', 'B'], value: 'B', default: 'A' })).value).toBe('A');
    expect(resetControl(cleanControl({ type: 'list', entries: ['A', 'B'], value: 'B' }))).not.toHaveProperty('value');
    expect(resetControl(cleanControl({ type: 'number', value: 7 })).value).toBeNull();
    expect(resetControl(cleanControl({ type: 'spin', value: 7, min: 2 })).value).toBe(2);
  });

  it('have push and image buttons whose actions run nothing', () => {
    expect(cleanControl({ type: 'button', action: 'macro', url: 'x' })).toMatchObject({ action: 'none', label: '' });
    expect(cleanControl({ type: 'button', action: 'url', url: ' https://a.example/\n' }).url).toBe('https://a.example/');
    expect(cleanControl({ type: 'button', action: 'reset', url: 'https://a.example/' })).not.toHaveProperty('url');
    expect(controlHtml({ id: 'b', control: cleanControl({ type: 'button', label: '<b>Go</b>', action: 'reset' }) })).toMatch(/<button type="button" class="form-push" data-action="reset">&lt;b&gt;Go&lt;\/b&gt;<\/button>/);
    expect(controlHtml({ id: 'b', control: cleanControl({ type: 'imagebutton', picture: 'javascript:alert(1)' }) })).not.toMatch(/javascript/);
  });

  it('go through .odt with their defaults, buttons, hidden controls and form settings', () => {
    const json = fullForm().toJSON();
    const { entries } = writeOdt(json, new Map());
    const content = entry(entries, 'content.xml');
    expect(content).toMatch(/<form:form form:name="Order" [^>]*form:tab-cycle="current" xlink:href="https:\/\/example.org\/order" xlink:type="simple" form:method="post"/);
    expect(content).toMatch(/<form:hidden form:name="ref" form:control-implementation="ooo:com.sun.star.form.component.HiddenControl" form:value="42"\/>/);
    expect(content).toMatch(/<form:text form:name="Who" [^>]*form:value="Name" [^>]*form:current-value="Ada"/);
    expect(content).toMatch(/<form:checkbox [^>]*form:state="checked" form:current-state="unchecked"/);
    expect(content).toMatch(/<form:option form:label="Small" form:selected="true"\/><form:option form:label="Large" form:current-selected="true"\/>/);
    expect(content).toMatch(/<form:time [^>]*form:value="PT10H0M0S" form:current-value="PT11H30M0S"/);
    expect(content).toMatch(/<form:button form:name="Clear" [^>]*form:button-type="reset"/);
    expect(content).toMatch(/<form:button form:name="Web" [^>]*form:button-type="url" xlink:href="https:\/\/example.org\/" form:default-button="true"/);
    expect(content).toMatch(/<form:button form:name="Next" [^>]*xlink:href=".uno:FormController\/moveToNext"/);
    expect(content).toMatch(/<form:image form:name="Send" [^>]*form:button-type="submit"[^>]*form:image-data="Pictures\/control1.png"/);
    expect(content).toMatch(/<form:radio form:name="drink" [^>]*form:value="tea" form:selected="true"/);
    expectFullForm(readOdt(decodeBlock(encodeBlock(entries))).document);
  });

  it('read macros and LibreOffice commands bound to buttons as losses, and run none of them', () => {
    const { entries } = writeOdt(fullForm().toJSON(), new Map());
    const xml = entry(entries, 'content.xml')
      .replace(/(<form:button form:name="Clear"[^>]*?)\/>/, '$1><office:event-listeners/></form:button>')
      .replace('.uno:FormController/moveToNext', '.uno:Open');
    const patched = entries.map((e) => (e.name === 'content.xml' ? { ...e, data: new TextEncoder().encode(xml) } : e));
    const read = readOdt(decodeBlock(encodeBlock(patched)));
    expect(byName(read.document).Next.action).toBe('none');
    expect(read.losses.lines().join('\n')).toMatch(/Macros bound to forms[^\n]*GRT runs no macros/);
    expect(read.losses.lines().join('\n')).toMatch(/Buttons that run LibreOffice commands or macros/);
  });

  it.skipIf(!oracleAvailable())('are read and written back by LibreOffice as they were', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'full.odt');
      writeBlock(encodeBlock(writeOdt(fullForm().toJSON(), new Map()).entries), file);
      expectFullForm(readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document);
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

/** Paper's drawing layer over a rendered document, for the form commands. */
function rig(model) {
  document.body.innerHTML = '<div id="sheet"><div id="draw-overlay"></div><div id="page-drawings"></div><div id="surface" contenteditable="true"></div></div><div id="panel-title"></div>';
  const $ = (id) => document.getElementById(id);
  const renderer = new Renderer($('surface'));
  const editor = {
    readOnly: false, selection: collapsed(point('p1', 0)), readSelection() {}, undo: { past: [], future: [], limit: 100 },
    draw() { renderer.draw(model, new Map()); },
  };
  const pressed = [];
  const drawing = paperDrawing({
    surface: $('surface'), sheet: $('sheet'), overlay: $('draw-overlay'), pageLayer: $('page-drawings'), model: () => model, editor,
    images: () => new Map(), toast: () => {}, changed: () => {}, refresh: () => {}, press: (o) => pressed.push(o.control.name),
  });
  renderer.control = (o) => drawing.forms.markup(o);
  editor.draw();
  drawing.layout();
  return { drawing, forms: drawing.forms, editor, pressed, input: (name) => document.querySelector(`.text-drawing[data-id="${model.drawings.find((d) => d.control?.name === name).id}"] input, .text-drawing[data-id="${model.drawings.find((d) => d.control?.name === name).id}"] button`) };
}
const asChar = (id, c) => ({ id, kind: 'control', x: 0, y: 0, w: 140, h: 24, rotation: 0, wrap: 'none', anchor: { type: 'as-char', block: 'p1' }, control: cleanControl(c) });
const lineDoc = (forms, controls) => new PaperModel({
  forms,
  blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: 'Form: ' }, ...controls.map((c) => ({ text: OBJECT, object: { type: 'drawing', id: c.id } }))] }],
  drawings: controls,
});

describe('forms filled in and designed', () => {
  it('go round their own form with Tab when its cycle says so, and on to the next form otherwise', () => {
    const controls = [
      asChar('a1', { type: 'text', name: 'A1', form: 'A' }), asChar('a2', { type: 'text', name: 'A2', form: 'A' }),
      asChar('b1', { type: 'text', name: 'B1', form: 'B' }),
    ];
    const tab = (r, name, shiftKey = false) => { r.input(name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })); return document.activeElement; };
    let r = rig(lineDoc([{ name: 'A' }, { name: 'B' }], controls.map((c) => structuredClone(c))));
    expect(tab(r, 'A2')).toBe(r.input('B1'));
    expect(tab(r, 'B1')).toBe(r.input('A1'));
    r = rig(lineDoc([{ name: 'A', cycle: 'current' }, { name: 'B' }], controls.map((c) => structuredClone(c))));
    expect(tab(r, 'A2')).toBe(r.input('A1'));
    expect(tab(r, 'A1', true)).toBe(r.input('A2'));
  });

  it('reset a form to its defaults in one step, and press its default button with Enter', async () => {
    const model = lineDoc([{ name: 'Form' }], [
      asChar('t', { type: 'text', name: 'Who', value: 'Ada', default: 'Name' }), asChar('c', { type: 'checkbox', name: 'Paid', state: true }),
      asChar('k', { type: 'button', name: 'Go', label: 'Go', action: 'submit', defaultButton: true }),
    ]);
    const r = rig(model);
    r.forms.reset('Form');
    expect(model.drawings.find((d) => d.id === 't').control.value).toBe('Name');
    expect(model.drawings.find((d) => d.id === 'c').control.state).toBe(false);
    expect(r.input('Who').value).toBe('Name');
    expect(r.editor.undo.past).toHaveLength(1);
    r.input('Who').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 5));
    expect(r.pressed).toEqual(['Go']);
  });

  it('put a group box with its option buttons in one group, and take a control out of the line with its character', () => {
    const model = lineDoc([], [asChar('x', { type: 'text', name: 'Gone' })]);
    const r = rig(model);
    r.forms.remove('x');
    expect(model.drawings).toEqual([]);
    expect(model.blocks[0].runs.map((run) => run.text).join('')).toBe('Form: ');
    r.forms.insertGroup({ caption: 'Drink', options: ['Tea', 'Coffee'], chosen: 1 });
    const [box, ...radios] = model.drawings;
    expect(box.control).toMatchObject({ type: 'group', label: 'Drink' });
    expect(radios.map((d) => [d.control.label, d.control.group, d.control.state, d.control.defaultState])).toEqual([['Tea', 'Group1', false, false], ['Coffee', 'Group1', true, true]]);
    expect(radios.every((d) => d.anchor.type === 'paragraph' && d.y > box.y && d.y + d.h <= box.y + box.h)).toBe(true);
  });

  it('move a control dragged in design mode into the line where it is let go', () => {
    const model = lineDoc([], [asChar('m', { type: 'text', name: 'Moved' })]);
    const r = rig(model);
    r.forms.toggleDesign();
    r.drawing.layout();
    const walker = document.createTreeWalker(document.querySelector('[data-block="p1"]'), NodeFilter.SHOW_TEXT);
    let words = walker.nextNode();
    while (words && !words.nodeValue.includes('Form')) words = walker.nextNode();
    document.caretRangeFromPoint = () => { const range = document.createRange(); range.setStart(words, 2); return range; };
    try {
      const holder = document.querySelector('.text-drawing[data-id="m"]');
      holder.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 5, bubbles: true, detail: 1 }));
      document.body.dispatchEvent(new MouseEvent('mousemove', { clientX: 60, clientY: 5, bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('mouseup', { clientX: 60, clientY: 5, bubbles: true }));
    } finally {
      delete document.caretRangeFromPoint;
    }
    expect(model.blocks[0].runs.map((run) => run.text).join('')).toBe(`Fo${OBJECT}rm: `);
    expect(model.drawings[0].anchor).toEqual({ type: 'as-char', block: 'p1' });
  });

  it('send nothing: Submit lists what the form holds, its hidden controls too', () => {
    const model = lineDoc([{ name: 'Form', hidden: [{ name: 'ref', value: '42' }] }], [
      asChar('t', { type: 'text', name: 'Who', value: 'Ada' }), asChar('c', { type: 'checkbox', name: 'Paid', state: true }),
      asChar('o', { type: 'checkbox', name: 'Late', state: false }), asChar('b', { type: 'button', name: 'Go' }),
    ]);
    const r = rig(model);
    const tools = paperForms({ model: () => model, forms: r.forms, editor: r.editor, edit: () => {}, toast: () => {}, done: () => {} });
    expect(tools.formData('Form')).toEqual([['Who', 'Ada'], ['Paid', 'on'], ['ref', '42']]);
  });
});

describe('content controls', () => {
  it('are made safe and show their words, a tick or their placeholder', () => {
    expect(cleanContentControl({ kind: 'nonsense' }).kind).toBe('rich');
    expect(contentShown(cleanContentControl({ kind: 'checkbox', checked: true }))).toBe('☒');
    expect(contentShown(cleanContentControl({ kind: 'dropdown' }))).toBe('Choose an item');
    expect(cleanContentControl({ kind: 'date', date: '24/12/2026', format: 'dd<b>' })).toEqual({ type: 'content', kind: 'date', text: '', format: 'dd', placeholder: false });
    expect(formatContentDate('2026-12-24', 'dddd d MMM yy')).toBe('Thursday 24 Dec 26');
    const surface = document.createElement('div');
    new Renderer(surface).draw(contentDoc(), new Map([['dot.png', 'data:image/png;base64,AA==']]));
    const shown = [...surface.querySelectorAll('.content-control')];
    expect(shown.map((s) => s.textContent)).toEqual(['☒', 'Large', '24 December 2026', 'Click here to enter text', 'All well', 'Blue', '']);
    expect(shown[3].classList.contains('placeholder')).toBe(true);
    expect(surface.querySelector('.content-picture img').getAttribute('src')).toBe('data:image/png;base64,AA==');
  });

  it('go through .odt as LibreOffice writes them', () => {
    const json = contentDoc().toJSON();
    const images = new Map([['dot.png', PNG]]);
    const content = text(writeOdt(json, images).entries.find((e) => e.name === 'content.xml').data);
    expect(content).toMatch(/<loext:content-control loext:checkbox="true" loext:checked="true" loext:checked-state="☒" loext:unchecked-state="☐">☒<\/loext:content-control>/);
    expect(content).toMatch(/<loext:content-control loext:date="true" loext:date-format="D MMMM YYYY" loext:current-date="2026-12-24T00:00:00Z">24 December 2026/);
    const back = readOdt(decodeBlock(encodeBlock(writeOdt(json, images).entries)));
    const read = contents(back.document);
    expect(read.map((o) => o.kind)).toEqual(['checkbox', 'dropdown', 'date', 'plain', 'rich', 'combo', 'picture']);
    expect(read[1]).toMatchObject({ text: 'Large', alias: 'Size', items: [{ display: 'Small', value: 's' }, { display: 'Large', value: 'l' }] });
    expect(read[2]).toMatchObject({ date: '2026-12-24', format: 'd MMMM yyyy' });
    expect(read[3]).toMatchObject({ placeholder: true, tag: 'name' });
    expect(back.images.get(read[6].resource)).toEqual(PNG);
  });

  it('go through .docx as Word content controls', () => {
    const json = contentDoc().toJSON();
    const images = new Map([['dot.png', PNG]]);
    const { entries } = writeDocx(json, images);
    const xml = text(entries.find((e) => e.name === 'word/document.xml').data);
    expect(xml).toMatch(/<w14:checkbox><w14:checked w14:val="1"\/><w14:checkedState w14:val="2612"/);
    expect(xml).toMatch(/<w:dropDownList><w:listItem w:displayText="Small" w:value="s"\/>/);
    const read = contents(readDocx(decodeBlock(encodeBlock(entries))).document);
    expect(read.map((o) => o.kind)).toEqual(['checkbox', 'dropdown', 'date', 'plain', 'rich', 'combo', 'picture']);
    expect(read[0].checked).toBe(true);
    expect(read[2]).toMatchObject({ date: '2026-12-24', format: 'd MMMM yyyy', text: '24 December 2026' });
    expect(read[3].placeholder).toBe(true);
    expect(read[6].resource).toBeTruthy();
  });

  it.skipIf(!oracleAvailable())('are kept by LibreOffice, in .odt and through .docx', () => {
    const dir = scratch();
    try {
      const images = new Map([['dot.png', PNG]]);
      const file = join(dir, 'cc.odt');
      writeBlock(encodeBlock(writeOdt(contentDoc().toJSON(), images).entries), file);
      const again = contents(readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document);
      expect(again.map((o) => o.kind)).toEqual(['checkbox', 'dropdown', 'date', 'plain', 'rich', 'combo', 'picture']);
      expect(again[1].items.map((i) => i.display)).toEqual(['Small', 'Large']);
      const word = join(dir, 'cc.docx');
      writeBlock(encodeBlock(writeDocx(contentDoc().toJSON(), images).entries), word);
      const fromWord = contents(readOdt(decodeBlock(readBlock(convert(word, 'odt', join(dir, 'fromword'))))).document);
      expect(fromWord.map((o) => o.kind)).toEqual(['checkbox', 'dropdown', 'date', 'plain', 'rich', 'combo', 'picture']);
      expect(fromWord[0].checked).toBe(true);
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
