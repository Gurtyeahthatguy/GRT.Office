// @vitest-environment jsdom

/** Draw's Insert menu in Graphs: tables and Format › Table, sounds and films, codes, Fontwork, fields, form controls and layers. */

import { describe, it, expect, beforeEach } from 'vitest';
import { GraphModel } from '../src/js/model.js';
import { graphsDrawing } from '../src/js/drawing.js';
import { graphsMenus } from '../src/js/menus.js';
import { objectElement, Renderer } from '../src/js/render.js';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { tableSvg, cellAt } from '../src/js/core/draw/tables.js';
import { fieldMark, fieldParts, showFields, editableText, storedText } from '../src/js/core/formats/text-fields.js';

const SVG = 'http://www.w3.org/2000/svg';
const noop = () => {};

beforeEach(() => {
  document.body.innerHTML = '<div id="overlay" class="hidden"><h2 id="panel-title"></h2><div id="panel-body"></div><div><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div>';
});

/** Fills the open dialog's fields and presses its OK, or a choice's button. */
async function answer(promise, values = {}, choice = null) {
  for (const [key, value] of Object.entries(values)) {
    const field = document.querySelector(`#panel-body [data-field="${key}"]`);
    if (field.type === 'checkbox') field.checked = value; else field.value = value;
  }
  (choice ? document.querySelector(`[data-choice="${choice}"]`) : document.getElementById('panel-confirm')).click();
  return promise;
}

function harness(extra = {}) {
  const model = new GraphModel();
  const toasts = [];
  const canvas = document.createElementNS(SVG, 'svg');
  document.body.append(canvas);
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  const app = {
    canvas, renderer: { toDiagram: (x, y) => ({ x, y }), view: { x: 0, y: 0, scale: 1 } }, interaction: { selection: new Set() },
    model: () => model, change: (mutate) => { const before = model.snapshot(); if (mutate() === false) model.restore(before); },
    draw: noop, refresh: noop, toast: (t) => toasts.push(t), snapshot: () => model.snapshot(), commit: noop, ...extra,
  };
  const g = graphsDrawing(app);
  return { model, g, toasts, app, canvas };
}

const odg = (model, options) => writeOdg(model.toJSON(), options);
const content = (written) => written.entries.find((e) => e.name === 'content.xml').data;
const back = (written) => readOdg(decodeBlock(encodeBlock(written.entries)));

describe('Insert › Table… and Format › Table', () => {
  it('puts in a table of the columns and rows asked for', async () => {
    const { model, g } = harness();
    await answer(g.insert.table(), { cols: 3, rows: 4 });
    const t = model.objects[0];
    expect(t).toMatchObject({ kind: 'table', rows: 4, cols: 3, header: true, w: 288, h: 120 });
    expect(t.cells).toEqual(Array.from({ length: 4 }, () => ['', '', '']));
    expect(g.layer.selection.has(t.id)).toBe(true);
  });

  it('chooses cells with a press, and puts in, takes out, merges and sizes rows and columns', async () => {
    const { model, g, toasts } = harness();
    await answer(g.insert.table(), { cols: 3, rows: 3 });
    let t = model.objects[0];
    g.tables.press(t, { row: 1, col: 1 }, false);
    expect(g.tables.cells(t)).toEqual({ top: 1, left: 1, bottom: 1, right: 1 });
    g.tables.insertRows();
    expect(t.rows).toBe(4);
    g.tables.insertCols();
    expect(t.cols).toBe(4);
    g.tables.press(t, { row: 0, col: 0 }, false);
    g.tables.press(t, { row: 0, col: 2 }, true);
    t.cells[0][0] = 'North'; t.cells[0][1] = 'South';
    g.tables.merge();
    expect(t.merges).toEqual([{ top: 0, left: 0, bottom: 0, right: 2 }]);
    expect(t.cells[0][0]).toBe('North\nSouth');
    g.tables.unmerge();
    expect(t.merges).toBeUndefined();
    g.tables.selectRow();
    expect(g.tables.cells(t)).toEqual({ top: 0, left: 0, bottom: 0, right: 3 });
    g.tables.deleteRows();
    expect(t.rows).toBe(3);
    g.tables.selectAll();
    g.tables.deleteRows();
    expect(toasts.at(-1)).toMatch(/keeps one row/);
    // A change refused leaves the drawing as it was, a copy of it.
    t = model.objects[0];
    expect(t.rows).toBe(3);
    g.tables.press(t, { row: 0, col: 0 }, false);
    t.cells[0][0] = 'A long line of text in one cell';
    const before = t.w;
    g.tables.minimalCols();
    expect(t.w).not.toBe(before);
    g.tables.distributeCols();
    expect(t.colW).toBeUndefined();
    g.tables.selectCol();
    g.tables.deleteCols();
    expect(t.cols).toBe(3);
    g.tables.remove();
    expect(model.objects).toHaveLength(0);
  });

  it('edits a cell with a double click, and sets the table\'s look in Properties', async () => {
    const { model, g } = harness();
    await answer(g.insert.table(), { cols: 2, rows: 2 });
    const t = model.objects[0];
    const edit = g.layer.host.doubleClick({ kind: 'object', id: t.id }, { x: t.x + t.w * 0.75, y: t.y + t.h * 0.75 });
    expect(document.getElementById('panel-title').textContent).toBe('Cell');
    await answer(Promise.resolve(edit), { text: 'Total' });
    await new Promise((r) => setTimeout(r, 0));
    expect(t.cells[1][1]).toBe('Total');
    await answer(g.tables.properties(), { banded: true, firstCol: true, width: 2, line: '#ff0000', noFill: true });
    expect(t).toMatchObject({ banded: true, firstCol: true, line: { color: '#ff0000', width: 2 }, fillLook: { type: 'none' } });
  });

  it('is drawn with its cells, the header row in bold and the chosen cells marked', () => {
    const t = { id: 't', kind: 'table', x: 0, y: 0, w: 200, h: 60, rows: 2, cols: 2, header: true, cells: [['Head', 'B'], ['c', 'd']], merges: [] };
    const svg = tableSvg(t, { chosen: { top: 1, left: 0, bottom: 1, right: 1 } });
    expect(svg).toContain('font-weight="700">Head</text>');
    expect((svg.match(/fill-opacity="0.18"/g) ?? []).length).toBe(2);
    expect(cellAt({ ...t, merges: [{ top: 0, left: 0, bottom: 0, right: 1 }] }, 150, 10)).toEqual({ row: 0, col: 0 });
    const element = objectElement(t, [t], (s) => s.toUpperCase());
    expect(element.textContent).toContain('HEAD');
  });

  it('goes through ODG as Draw keeps it: columns, rows, merged cells, header and banded rows', async () => {
    const { model, g } = harness();
    await answer(g.insert.table(), { cols: 3, rows: 2 });
    const t = model.objects[0];
    Object.assign(t, { cells: [['Q1', '', 'Q3'], ['10', '20', '30']], merges: [{ top: 0, left: 0, bottom: 0, right: 1 }], colW: [0.5, 0.25, 0.25], banded: true });
    const written = odg(model);
    const xml = content(written);
    expect(xml).toContain('<table:table table:use-first-row-styles="true" table:use-banding-rows-styles="true">');
    expect(xml).toContain('table:number-columns-spanned="2"');
    expect(xml).toContain('<table:covered-table-cell/>');
    const read = back(written).document.pages[0].objects[0];
    expect(read).toMatchObject({ kind: 'table', rows: 2, cols: 3, header: true, banded: true, merges: [{ top: 0, left: 0, bottom: 0, right: 1 }] });
    expect(read.cells).toEqual([['Q1', '', 'Q3'], ['10', '20', '30']]);
    expect(read.colW.map((v) => Math.round(v * 100) / 100)).toEqual([0.5, 0.25, 0.25]);
  });
});

describe('Insert › Media and OLE Object', () => {
  const song = { bytes: new Uint8Array([73, 68, 51, 4, 0, 0]), name: 'song.mp3' };

  it('keeps a sound in the drawing and never plays it; ODG packs it as Draw does', async () => {
    const { model, g, toasts } = harness({ pickMedia: async () => song });
    await g.insert.media();
    const o = model.objects[0];
    expect(o).toMatchObject({ kind: 'media', w: 200, h: 40, name: 'song.mp3', media: { mime: 'audio/mpeg', name: 'song.mp3' } });
    expect(o.media.resource).toMatch(/^data:audio\/mpeg;base64,/);
    expect(toasts.at(-1)).toMatch(/does not play/);
    const written = odg(model);
    const entry = written.entries.find((e) => e.name === 'Media/media1.mp3');
    expect(entry).toMatchObject({ store: true });
    expect(content(written)).toContain('<draw:plugin xlink:href="Media/media1.mp3"');
    const read = back(written).document.pages[0].objects[0];
    expect(read).toMatchObject({ kind: 'media', media: { resource: o.media.resource, mime: 'audio/mpeg' } });
    const flat = writeOdg(model.toJSON(), { flat: true });
    expect(flat.losses.lines().join(' ')).toMatch(/flat file cannot hold/);
  });

  it('keeps a linked film as a link it never follows, and turns away what is no sound or film', async () => {
    const { model, g, toasts } = harness({ pickMedia: async () => ({ bytes: new Uint8Array(4), name: 'notes.txt' }) });
    await g.insert.media();
    expect(model.objects).toHaveLength(0);
    expect(toasts.at(-1)).toMatch(/not a sound or a film/);
    model.addObject({ kind: 'media', x: 0, y: 0, w: 240, h: 135, media: { link: 'https://example.org/film.mp4', mime: 'video/mp4' } });
    const read = back(odg(model)).document.pages[0].objects[0];
    expect(read.media).toMatchObject({ link: 'https://example.org/film.mp4' });
    expect(read.media.resource).toBeUndefined();
  });

  it('draws a QR code as a picture, its text kept as the picture\'s description', async () => {
    const { model, g } = harness();
    await answer(g.insert.barcode(), { text: 'https://example.org' });
    const o = model.objects[0];
    expect(o).toMatchObject({ kind: 'image', name: 'QR code', description: 'https://example.org' });
    expect(o.resource).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(content(odg(model))).toContain('<svg:desc>https://example.org</svg:desc>');
  });

  it('opens the Gallery from Insert › Media', () => {
    const { g } = harness();
    const decks = [];
    const actions = new Proxy({ drawing: g, deck: (id) => decks.push(id), tools: new Proxy({ marks: [], bar: { open: noop } }, { get: (o, k) => (k in o ? o[k] : noop) }) }, { get: (o, k) => (k in o ? o[k] : noop) });
    const insert = graphsMenus(actions).find((m) => m.label === 'Insert');
    insert.items.find((i) => i.label === 'Media').items.find((i) => i.label === 'Gallery').run();
    expect(decks).toEqual(['gallery']);
  });
});

describe('Insert › Fontwork…', () => {
  it('sets the text along the curve chosen, and ODG keeps it as Fontwork with its text', async () => {
    const { model, g } = harness();
    await answer(g.insert.fontwork(), { text: 'Hello', shape: 'circle' });
    const o = model.objects[0];
    expect(o).toMatchObject({ kind: 'shape', shape: 'circle', textPath: true, text: 'Hello', name: 'Fontwork' });
    expect(o.w).toBe(o.h);
    const element = objectElement(o, [o]);
    expect(element.querySelector('textPath').textContent).toBe('Hello');
    const written = odg(model);
    expect(content(written)).toContain('draw:text-path="true"');
    const read = back(written).document.pages[0];
    expect(read.nodes).toHaveLength(0);
    // A circle is Draw's ellipse in a square box.
    expect(read.objects[0]).toMatchObject({ kind: 'shape', shape: 'ellipse', textPath: true, text: 'Hello' });
  });
});

describe('Insert › Field and Page Number', () => {
  it('keeps fields as marks that show their values and can be typed around', () => {
    const text = `Page ${fieldMark('page')} of ${fieldMark('pages')}`;
    expect(showFields(text, { number: 2, count: 5 })).toBe('Page 2 of 5');
    const typed = editableText(text);
    expect(typed.text).toBe('Page ⟦Page Number⟧ of ⟦Page Count⟧');
    expect(storedText(`${typed.text}!`, typed.marks)).toBe(`${text}!`);
    expect(fieldParts(fieldMark('date', { fixed: true, now: new Date(2026, 4, 3, 9, 8, 7) }))).toEqual([{ field: 'date', value: '2026-05-03T09:08:07' }]);
    expect(fieldParts('\uE000page|<b>\uE001')).toEqual([{ field: 'page' }]);
  });

  it('puts a field in the chosen shape, or in a text box of its own; an author is the name typed', async () => {
    const { model, g, app, toasts } = harness();
    const node = model.addNode({ x: 0, y: 0, text: 'Page ' });
    app.interaction.selection = new Set([node.id]);
    g.insert.field('page');
    expect(showFields(node.text, { number: 3 })).toBe('Page 3');
    app.interaction.selection = new Set();
    g.insert.field('filename');
    expect(fieldParts(model.nodes[1].text)).toEqual([{ field: 'filename' }]);
    expect(model.nodes[1].style).toBe('text');
    await answer(g.insert.author(), { name: '' });
    expect(toasts.at(-1)).toMatch(/Type a name/);
    app.interaction.selection = new Set([node.id]);
    await answer(g.insert.author(), { name: 'Ada' });
    expect(fieldParts(node.text).at(-1)).toEqual({ field: 'author', value: 'Ada' });
  });

  it('writes LibreOffice\'s field elements, each showing its page\'s value, and reads them back as fields', () => {
    const model = new GraphModel();
    model.addPage();
    model.renamePage('Plans');
    const fixed = fieldMark('date', { fixed: true, now: new Date(2026, 0, 2, 3, 4, 5) });
    model.addNode({ x: 0, y: 0, text: `${fieldMark('page')}/${fieldMark('pages')} ${fieldMark('slide-name')} ${fixed} ${fieldMark('time')} ${fieldMark('filename')} ${fieldMark('author', { name: 'Ada' })}` });
    const written = odg(model, { fileName: 'plan.odg' });
    const xml = content(written);
    expect(xml).toContain('<text:page-number text:select-page="current">2</text:page-number>');
    expect(xml).toContain('<text:page-count>2</text:page-count>');
    expect(xml).toContain('<loext:page-name>Plans</loext:page-name>');
    expect(xml).toContain('<text:date text:fixed="true" text:date-value="2026-01-02T03:04:05">');
    expect(xml).toContain('<text:time text:fixed="false"/>');
    expect(xml).toContain('<text:file-name text:display="name-and-extension">plan.odg</text:file-name>');
    expect(xml).toContain('<text:author-name text:fixed="true">Ada</text:author-name>');
    const read = back(written).document.pages[1].nodes[0];
    expect(read.text).toBe(model.pages[1].nodes[0].text);
  });

  it('shows the values in what is exported, and leaves the marks in the drawing', () => {
    const model = new GraphModel();
    model.addNode({ x: 0, y: 0, text: `p${fieldMark('page')}` });
    const copy = model.shownCopy({ fields: (t, i) => showFields(t, { number: i + 1 }) });
    expect(copy.nodes[0].text).toBe('p1');
    expect(model.nodes[0].text).toContain('\uE000');
  });
});

describe('Insert › Form Control', () => {
  it('puts each control in, in design mode, on the Controls layer; push buttons are left out', () => {
    const { model, g } = harness();
    expect(g.forms.insert('button')).toBeNull();
    const id = g.forms.insert('checkbox');
    const o = model.objects.find((x) => x.id === id);
    expect(o).toMatchObject({ kind: 'control', layer: 'controls', w: 120, h: 22, control: { type: 'checkbox', label: 'Check Box', name: 'CheckBox1', state: false } });
    expect(g.forms.design()).toBe(true);
    for (const type of ['label', 'text', 'radio', 'list', 'combo', 'formatted', 'date', 'time', 'number', 'currency', 'pattern', 'group', 'image', 'file', 'table', 'navigation']) expect(g.forms.insert(type)).toBeTruthy();
    expect(model.objects.filter((x) => x.kind === 'control')).toHaveLength(17);
  });

  it('is used out of design mode: filled in, ticked, one option of a group on', () => {
    const { model, g } = harness();
    const box = g.forms.insert('checkbox');
    const a = g.forms.insert('radio');
    const b = g.forms.insert('radio');
    const text = g.forms.insert('text');
    for (const id of [a, b]) model.objects.find((x) => x.id === id).control.group = 'size';
    expect(g.forms.live(model.objects[0])).toBeNull();
    g.forms.toggleDesign();
    expect(g.forms.inUse()).toBe(true);
    expect(g.forms.live(model.objects.find((x) => x.id === text))).toContain('<input type="text"');
    g.forms.filled(box, true);
    g.forms.filled(a, true);
    g.forms.filled(b, true);
    g.forms.filled(text, 'Ada');
    const control = (id) => model.objects.find((x) => x.id === id).control;
    expect([control(box).state, control(a).state, control(b).state, control(text).value]).toEqual([true, false, true, 'Ada']);
    const live = objectElement(model.objects.find((x) => x.id === text), model.objects, null, { control: g.forms.live });
    expect(live.querySelector('foreignObject input').value).toBe('Ada');
  });

  it('goes through ODG in the page\'s office:forms, each draw:control naming its control', () => {
    const { model, g } = harness();
    const id = g.forms.insert('checkbox');
    g.forms.toggleDesign();
    g.forms.filled(id, true);
    const xml = content(odg(model));
    expect(xml).toMatch(/<draw:page [^>]*><office:forms [^>]*><form:form [^>]*form:name="Form"/);
    expect(xml).toContain('draw:control="control1"');
    expect(xml).toContain('draw:layer="controls"');
    const read = back(odg(model)).document.pages[0].objects[0];
    expect(read).toMatchObject({ kind: 'control', layer: 'controls', control: { type: 'checkbox', name: 'CheckBox1', state: true } });
  });
});

describe('Insert › Layer… and Format › Layer…', () => {
  it('has Draw\'s own layers, and new shapes go on the layer chosen', async () => {
    const { model, g } = harness();
    expect(model.layers.map((l) => l.name)).toEqual(['layout', 'controls', 'measurelines']);
    await answer(g.layers.add(), { name: 'Notes', title: 'Side notes' });
    expect(model.currentLayer).toBe('Notes');
    const node = model.addNode({ x: 0, y: 0, text: 'aside' });
    expect(node.layer).toBe('Notes');
    model.currentLayer = 'layout';
    expect(model.addNode({ x: 0, y: 0 }).layer).toBeUndefined();
  });

  it('hides, locks and keeps from print what is on a layer', async () => {
    const { model, g } = harness();
    await answer(g.layers.add(), { name: 'Notes' });
    const node = model.addNode({ x: 0, y: 0, text: 'aside' });
    const o = model.addObject({ kind: 'shape', shape: 'rectangle', x: 0, y: 0, w: 10, h: 10 });
    await answer(g.layers.modify(), { visible: false, printable: true, locked: true });
    expect(model.layer('Notes')).toMatchObject({ hidden: true, locked: true });
    expect([model.shows(node), model.prints(node), model.locks(o), g.layer.host.locked(o)]).toEqual([false, true, true, true]);
    const renderer = new Renderer(document.createElementNS(SVG, 'svg'));
    renderer.draw(model, new Set(), { shown: (item) => model.shows(item) });
    expect(renderer.layers.nodes.textContent).not.toContain('aside');
    await answer(g.layers.modify(), { visible: true, printable: false, locked: false });
    expect(model.shownCopy({ print: true }).nodes).toHaveLength(0);
    expect(model.shownCopy().nodes).toHaveLength(1);
  });

  it('renames a layer with what is on it, keeps Draw\'s own names, and deletes a layer with its shapes', async () => {
    const { model, g, toasts } = harness();
    await answer(g.layers.add(), { name: 'Notes' });
    model.addNode({ x: 0, y: 0, text: 'aside' });
    await answer(g.layers.modify(), { name: 'Remarks' });
    expect(model.nodes[0].layer).toBe('Remarks');
    model.currentLayer = 'layout';
    await answer(g.layers.modify(), { name: 'Other' });
    expect(model.layer('layout')).not.toBeNull();
    await g.layers.remove('layout');
    expect(toasts.at(-1)).toMatch(/own layers stay/);
    await answer(g.layers.remove('Remarks'), {}, 'delete');
    expect(model.nodes).toHaveLength(0);
    expect(model.layer('Remarks')).toBeNull();
  });

  it('goes through ODG in draw:layer-set, each shape naming its layer', async () => {
    const { model, g } = harness();
    await answer(g.layers.add(), { name: 'Notes', description: 'For the team' });
    model.addNode({ x: 0, y: 0, text: 'aside' });
    await answer(g.layers.modify(), { visible: false, locked: true });
    const written = odg(model);
    const styles = written.entries.find((e) => e.name === 'styles.xml').data;
    expect(styles).toContain('<draw:layer-set><draw:layer draw:name="layout"/><draw:layer draw:name="background"/><draw:layer draw:name="backgroundobjects"/><draw:layer draw:name="controls"/><draw:layer draw:name="measurelines"/><draw:layer draw:name="Notes" draw:display="printer" draw:protected="true"><svg:desc>For the team</svg:desc></draw:layer></draw:layer-set>');
    expect(content(written)).toContain('draw:layer="Notes"');
    const read = back(written).document;
    expect(read.pages[0].nodes[0].layer).toBe('Notes');
    const again = new GraphModel(read);
    expect(again.layer('Notes')).toEqual({ name: 'Notes', description: 'For the team', hidden: true, locked: true });
  });

  it('shows the layer tabs, the current one marked', async () => {
    const { g } = harness();
    await answer(g.layers.add(), { name: 'Notes' });
    const bar = document.createElement('nav');
    g.layers.render(bar);
    expect([...bar.children].map((t) => t.textContent)).toEqual(['Layout', 'Controls', 'Dimension Lines', 'Notes']);
    expect(bar.querySelector('.current').textContent).toBe('Notes');
    bar.children[0].click();
    expect(bar.ownerDocument).toBeTruthy();
  });
});

describe('the Insert and Format menus', () => {
  it('follow Draw, with aliases on every new entry', () => {
    const { g } = harness();
    const actions = new Proxy({ drawing: g, tools: new Proxy({ marks: [], bar: { open: noop } }, { get: (o, k) => (k in o ? o[k] : noop) }) }, { get: (o, k) => (k in o ? o[k] : noop) });
    const menus = graphsMenus(actions);
    const insert = menus.find((m) => m.label === 'Insert').items.filter((i) => i !== 'separator').map((i) => i.label);
    for (const label of ['Table…', 'Media', 'OLE Object', 'Layer…', 'Fontwork…', 'Page Number', 'Field', 'Form Control']) expect(insert).toContain(label);
    const format = menus.find((m) => m.label === 'Format').items;
    const table = format.find((i) => i.label === 'Table').items.filter((i) => i !== 'separator');
    expect(table.map((i) => i.label)).toEqual(['Minimal Row Height', 'Optimal Height…', 'Distribute Rows Evenly', 'Select Row', 'Insert Rows', 'Delete Rows',
      'Minimal Column Width', 'Optimal Width…', 'Distribute Columns Evenly', 'Select Column', 'Insert Columns', 'Delete Columns', 'Merge Cells', 'Unmerge Cells',
      'Delete Table', 'Select…', 'Properties…']);
    const all = [...table, format.find((i) => i.label === 'Layer…'), ...menus.find((m) => m.label === 'Insert').items.filter((i) => ['Field', 'Form Control', 'Media'].includes(i.label)).flatMap((i) => i.items).filter((i) => i !== 'separator')];
    for (const item of all) expect(item.aliases?.length, item.label).toBeGreaterThan(0);
  });
});
