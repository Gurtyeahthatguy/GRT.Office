// @vitest-environment jsdom

/** Draw's Page menu in Graphs: masters, backgrounds, Page Properties, pages from another file and Go to Page, kept in ODG. */

import { describe, it, expect, beforeEach } from 'vitest';
import { GraphModel, cleanBackground } from '../src/js/model.js';
import { graphsDrawing } from '../src/js/drawing.js';
import { graphsMenus } from '../src/js/menus.js';
import { Renderer } from '../src/js/render.js';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { fieldMark } from '../src/js/core/formats/text-fields.js';

const SVG = 'http://www.w3.org/2000/svg';
const noop = () => {};
const MM = 96 / 25.4;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
  document.body.innerHTML = '<div id="overlay" class="hidden"><h2 id="panel-title"></h2><div id="panel-body"></div><div><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div>';
});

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
  const saved = [];
  const canvas = document.createElementNS(SVG, 'svg');
  document.body.append(canvas);
  const app = {
    canvas, renderer: { toDiagram: (x, y) => ({ x, y }), view: { x: 0, y: 0, scale: 1 } }, interaction: { selection: new Set() },
    model: () => model, change: (mutate) => { const before = model.snapshot(); if (mutate() === false) model.restore(before); },
    draw: noop, refresh: noop, fitPage: noop, toast: (t) => toasts.push(t), snapshot: () => model.snapshot(), commit: noop,
    saveBytes: async (bytes, name) => { saved.push({ bytes, name }); }, ...extra,
  };
  return { model, g: graphsDrawing(app), toasts, saved };
}

const box = (id, x = 40, y = 40) => ({ id, x, y, w: 100, h: 50, text: id });
const part = (written, name) => written.entries.find((e) => e.name === name).data;
const back = (written) => readOdg(decodeBlock(encodeBlock(written.entries)));

describe('master pages', () => {
  it('has Default, adds Default 1, and keeps one a page uses or the last one', () => {
    const model = new GraphModel();
    expect(model.masters.map((m) => m.name)).toEqual(['Default']);
    expect(model.deleteMaster('Default')).toBe(false);
    const made = model.addMaster();
    expect(made.name).toBe('Default 1');
    expect(model.addMaster().name).toBe('Default 2');
    model.useMaster('Default 1');
    expect(model.pages[0].master).toBe('Default 1');
    expect(model.deleteMaster('Default 1')).toBe(false);
    expect(model.deleteMaster('Default 2')).toBe(true);
    expect(model.renameMaster('Default 1', 'Title')).toBe(true);
    expect(model.pages[0].master).toBe('Title');
    expect(model.renameMaster('Title', 'Default')).toBe(false);
    model.useMaster('Default', true);
    expect(model.pages[0].master).toBeUndefined();
  });

  it('draws on the master in View › Master, and every page using it shows that under its own drawing', () => {
    const { model, g } = harness();
    model.addNode(box('own', 300, 40));
    g.pages.masterView(true);
    expect(model.page).toBe(model.masters[0]);
    model.addNode({ ...box('logo', 10, 10), text: `Page ${fieldMark('page')}` });
    g.pages.masterView(false);
    expect(model.page).toBe(model.pages[0]);
    expect(model.nodes.map((n) => n.text)).toEqual(['own']);
    model.addPage();
    const copy = model.shownCopy({ fields: (text, i) => text.replace(/\uE000page\uE001/, String(i + 1)) });
    expect(copy.pages.map((p) => p.nodes.map((n) => n.text))).toEqual([['Page 1', 'own'], ['Page 2']]);
    expect(model.shownCopy({ every: true }).pages[0].nodes).toHaveLength(1);
  });

  it('lists the masters in the pane, and New Master, Delete Master and Change Master Page work as in Draw', async () => {
    const { model, g, toasts } = harness();
    g.pages.newMaster();
    expect(model.masterView).toBe('Default 1');
    const pane = document.createElement('aside');
    g.renderPages(pane);
    expect([...pane.children].map((b) => b.title)).toEqual(['Default', 'Default 1']);
    expect(pane.querySelector('.current').title).toBe('Default 1');
    pane.children[0].click();
    expect(model.masterView).toBe('Default');
    g.pages.masterView(false);
    model.addPage();
    await answer(g.pages.changeMaster(), { master: 'Default 1', all: true });
    expect(model.pages.map((p) => p.master)).toEqual(['Default 1', 'Default 1']);
    g.pages.masterView(true);
    expect(model.masterView).toBe('Default 1');
    await g.pages.deleteMaster();
    expect(toasts.pop()).toBe('A page uses this master, so it stays');
    g.pages.masterView(false);
    await answer(g.pages.changeMaster(), { master: 'Default', all: false });
    expect(model.pages.map((p) => p.master)).toEqual(['Default 1', undefined]);
    await g.pages.deleteMaster();
    expect(toasts.pop()).toContain('Every master is used');
    model.useMaster('Default 1', true);
    const shown = g.pages.deleteMaster();
    expect([...document.querySelectorAll('#panel-body option')].map((o) => o.value)).toEqual(['Default']);
    await answer(shown);
    expect(model.masters.map((m) => m.name)).toEqual(['Default 1']);
    expect(model.masterOf(model.pages[1]).name).toBe('Default 1');
  });

  it('works the Page menu on masters in View › Master', async () => {
    const { model, g, toasts } = harness();
    g.pages.masterView(true);
    g.pages.add();
    expect(model.masters).toHaveLength(2);
    expect(model.pages).toHaveLength(1);
    await answer(g.pages.rename(), { name: 'Plans' });
    expect(model.masters[1].name).toBe('Plans');
    expect(model.masterView).toBe('Plans');
    g.pages.duplicate();
    expect(toasts.pop()).toContain('View › Normal');
    expect(model.pages).toHaveLength(1);
    await g.pages.remove();
    expect(model.masters.map((m) => m.name)).toEqual(['Default']);
  });

  it('keeps masters through saving, loading and undo', () => {
    const model = new GraphModel();
    model.addMaster();
    model.useMaster('Default 1');
    model.masterView = 'Default 1';
    model.addNode(box('logo'));
    const before = model.snapshot();
    expect(model.deleteMaster('Default')).toBe(true);
    model.masters[0].nodes = [];
    model.restore(before);
    expect(model.masters.map((m) => m.nodes.length)).toEqual([0, 1]);
    const again = new GraphModel(JSON.parse(JSON.stringify(model.toJSON())));
    expect(again.masters.map((m) => m.name)).toEqual(['Default', 'Default 1']);
    expect(again.masters[1].nodes[0].text).toBe('logo');
    expect(again.pages[0].master).toBe('Default 1');
    expect(again.masterView).toBeNull();
    expect(new GraphModel().toJSON().masters).toBeUndefined();
    // A page naming a master the drawing lacks uses the first.
    expect(new GraphModel({ pages: [{ nodes: [], master: 'Gone' }] }).pages[0].master).toBeUndefined();
  });
});

describe('backgrounds and Page Properties', () => {
  it('keeps a colour or a picture, and nothing else', () => {
    expect(cleanBackground({ type: 'solid', color: '#ABCDEF' })).toEqual({ type: 'solid', color: '#abcdef' });
    expect(cleanBackground({ type: 'image', resource: PNG })).toEqual({ type: 'image', resource: PNG });
    const metafile = { type: 'image', resource: 'data:image/x-emf;base64,AAAA' };
    expect(cleanBackground(metafile)).toEqual(metafile);
    expect(cleanBackground({ type: 'image', resource: 'https://example.org/a.png' })).toBeNull();
    expect(cleanBackground({ type: 'image', resource: 'data:text/html;base64,PGI+' })).toBeNull();
    expect(cleanBackground({ type: 'solid', color: 'red' })).toBeNull();
  });

  it('sets the background picture of one page or of every page, and saves it again', async () => {
    const { model, g, saved, toasts } = harness({ pickImage: async () => ({ bytes: Uint8Array.from(atob(PNG.split(',')[1]), (c) => c.charCodeAt(0)), type: 'image/png', name: 'paper.png' }) });
    await g.pages.saveBackground();
    expect(toasts.pop()).toBe('This page has no background picture');
    model.addPage();
    let shown = g.pages.setBackground();
    await tick();
    await answer(shown, {}, 'one');
    expect(model.pages[1].background.type).toBe('image');
    expect(model.backgroundOf(model.pages[0])).toBeNull();
    shown = g.pages.setBackground();
    await tick();
    await answer(shown, {}, 'all');
    expect(model.pages.map((p) => model.backgroundOf(p)?.type)).toEqual(['image', 'image']);
    expect(model.masters[0].background.type).toBe('image');
    await g.pages.saveBackground();
    expect(saved[0].name).toBe('Background.png');
    expect(saved[0].bytes.slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
  });

  it('gives every page an A4 landscape paper with margins, a colour on one page, and back to fitting the drawing', async () => {
    const { model, g } = harness();
    model.addPage();
    await answer(g.pages.properties(), { paper: 'A4', orientation: 'landscape', left: 10, right: 10, top: 15, bottom: 15, fill: 'solid', color: '#ffeedd' });
    const frame = model.pageFrame();
    expect(frame.fixed).toBe(true);
    expect([Math.round(frame.w / MM), Math.round(frame.h / MM)]).toEqual([297, 210]);
    expect(Math.round(frame.margins.t / MM)).toBe(15);
    expect(model.pages[1].background).toEqual({ type: 'solid', color: '#ffeedd' });
    expect(model.pages[0].background).toBeUndefined();
    await answer(g.pages.properties(), { paper: 'Custom', width: 100, height: 50, orientation: 'landscape' });
    expect(Math.round(model.pageFrame().w / MM)).toBe(100);
    await answer(g.pages.properties(), { paper: 'fit', fill: 'none', all: true });
    expect(model.pageFrame().fixed).toBe(false);
    expect(model.pages.map((p) => model.backgroundOf(p))).toEqual([null, null]);
  });

  it('shows the paper with its background and the master under the page, and exports them', () => {
    const model = new GraphModel();
    model.setPageFormat({ w: 400, h: 300 });
    model.setBackground({ type: 'solid', color: '#ffeedd' });
    model.masters[0].nodes.push(box('logo', 5, 5));
    const renderer = new Renderer(document.createElementNS(SVG, 'svg'));
    renderer.draw(model, new Set(), { frame: model.pageFrame(), background: model.backgroundOf(), master: { ...model.masterOf(), styles: model.styles } });
    expect(renderer.layers.page.querySelector('.page-paper').getAttribute('fill')).toBe('#ffeedd');
    expect(renderer.layers.master.textContent).toContain('logo');
    expect(renderer.layers.master.querySelector('[data-id]')).toBeNull();
    const copy = model.shownCopy();
    expect(copy.objects[0]).toMatchObject({ kind: 'shape', x: 0, y: 0, w: 400, h: 300, fillLook: { type: 'solid', color: '#ffeedd' } });
    expect(copy.nodes[0].text).toBe('logo');
  });
});

describe('the pages of another file, and Go to Page', () => {
  it('puts the pages chosen after the current one, with ids, masters, layers and styles of their own', async () => {
    const other = new GraphModel();
    other.renamePage('Cover');
    const a = other.addNode(box('a'));
    const b = other.addNode(box('b', 200));
    other.addEdge({ from: a.id, to: b.id });
    other.addPage('Back');
    other.addMaster();
    other.useMaster('Default 1');
    other.layers.push({ name: 'Notes' });
    other.styles.house = { fill: '#000000', stroke: '#ffffff', strokeWidth: 1 };
    const picked = { document: JSON.parse(JSON.stringify(other.toJSON())), name: 'other.odg' };
    const { model, g, toasts } = harness({ pickDrawing: async () => picked });
    model.addNode(box('a'));
    model.renamePage('Mine');
    const shown = g.pages.insertFromFile();
    await tick();
    expect([...document.querySelectorAll('#panel-body label.check')].map((l) => l.textContent.trim())).toEqual(['Cover', 'Back']);
    await answer(shown, { page0: true, page1: false });
    expect(model.pages.map((p) => p.name)).toEqual(['Mine', 'Cover']);
    expect(model.current).toBe(1);
    expect(model.pages[1].nodes.map((n) => n.text)).toEqual(['a', 'b']);
    expect(model.pages[1].nodes[0].id).not.toBe(a.id);
    expect(model.pages[1].edges[0]).toMatchObject({ from: model.pages[1].nodes[0].id, to: model.pages[1].nodes[1].id });
    expect(model.layers.some((l) => l.name === 'Notes')).toBe(true);
    expect(model.styles.house).toBeDefined();
    expect(model.masters.map((m) => m.name)).toEqual(['Default']);
    expect(toasts.pop()).toBe('1 page(s) inserted from other.odg');
    const all = g.pages.insertFromFile();
    await tick();
    await answer(all);
    expect(model.pages.map((p) => p.name)).toEqual(['Mine', 'Cover', 'Cover', 'Back']);
    expect(model.pages[3].master).toBe('Default 1');
    expect(model.masters.map((m) => m.name)).toEqual(['Default', 'Default 1']);
  });

  it('goes to a page by its number or its name', async () => {
    const { model, g, toasts } = harness();
    model.addPage('Plans');
    model.addPage('Sections');
    await answer(g.pages.goTo(), { page: '1' });
    expect(model.current).toBe(0);
    await answer(g.pages.goTo(), { page: 'sections' });
    expect(model.current).toBe(2);
    await answer(g.pages.goTo(), { page: '9' });
    expect(toasts.pop()).toBe('There is no page “9”');
    expect(model.current).toBe(2);
  });
});

describe('pages in ODG', () => {
  it('writes the paper Page Properties gives, and reads it back; a page that fits the drawing stays so', () => {
    const model = new GraphModel();
    model.addNode(box('a', -100, -50));
    let written = writeOdg(model.toJSON());
    expect(part(written, 'styles.xml')).toContain('style:name="PMfit"');
    expect(back(written).document.meta.page).toBeUndefined();
    model.setPageFormat({ w: 210 * MM, h: 297 * MM, margins: { l: 10 * MM, t: 10 * MM, r: 10 * MM, b: 20 * MM } });
    written = writeOdg(model.toJSON());
    const styles = part(written, 'styles.xml');
    expect(styles).toContain('<style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="1cm" fo:margin-bottom="2cm" fo:margin-left="1cm" fo:margin-right="1cm" fo:page-width="21cm" fo:page-height="29.7cm" style:print-orientation="portrait"/></style:page-layout>');
    // A page of its own size is not moved to hold the drawing.
    expect(part(written, 'content.xml')).toContain('svg:x="-2.646cm"');
    const page = back(written).document.meta.page;
    expect([page.w, page.h, page.margins.b].map((v) => Math.round(v / MM))).toEqual([210, 297, 20]);
    expect(new GraphModel(back(written).document).pageFrame().fixed).toBe(true);
  });

  it('writes masters with their drawing, which page uses which, and backgrounds as Draw keeps them', () => {
    const model = new GraphModel();
    model.setBackground({ type: 'solid', color: '#ffeedd' });
    model.addPage('Second');
    model.addMaster();
    model.useMaster('Default 1');
    model.masterView = 'Default 1';
    model.addNode({ ...box('logo'), text: fieldMark('page') });
    model.setBackground({ type: 'image', resource: PNG });
    model.masterView = null;
    const written = writeOdg(model.toJSON());
    const content = part(written, 'content.xml');
    const styles = part(written, 'styles.xml');
    expect(content).toContain('<draw:page draw:name="Page 1" draw:style-name="dp1" draw:master-page-name="Default"/>');
    expect(content).toContain('<draw:page draw:name="Second" draw:master-page-name="Default_20_1"/>');
    expect(content).toContain('<style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#ffeedd" draw:background-size="full"/></style:style>');
    expect(styles).toContain('<style:master-page style:name="Default" style:page-layout-name="PMfit"/>');
    expect(styles).toMatch(/<style:master-page style:name="Default_20_1" style:display-name="Default 1" style:page-layout-name="PMfit" draw:style-name="Mdp1"><draw:custom-shape draw:style-name="Mgr1"[^>]* draw:layer="backgroundobjects"/);
    expect(styles).toContain('<text:page-number text:select-page="current">&lt;number&gt;</text:page-number>');
    expect(styles).toMatch(/<draw:fill-image draw:name="Background_1" xlink:href="Pictures\/[^"]+\.png"/);
    expect(styles).toContain('draw:fill="bitmap" draw:fill-image-name="Background_1" style:repeat="stretch"');
    expect(styles).toMatch(/<office:automatic-styles><style:page-layout [^]*<style:style style:name="Mgr1"/);

    const read = back(written).document;
    expect(read.masters.map((m) => m.name)).toEqual(['Default', 'Default 1']);
    expect(read.masters[1].nodes[0]).toMatchObject({ text: fieldMark('page') });
    expect(read.masters[1].nodes[0].layer).toBeUndefined();
    expect(read.masters[1].background).toEqual({ type: 'image', resource: PNG });
    expect(read.pages.map((p) => [p.name, p.master, p.background])).toEqual([['Page 1', undefined, { type: 'solid', color: '#ffeedd' }], ['Second', 'Default 1', undefined]]);
    const again = new GraphModel(read);
    expect(again.backgroundOf(again.pages[1]).type).toBe('image');
    expect(writeOdg(again.toJSON()).losses.empty).toBe(true);
  });

  it('reads a page as LibreOffice Draw writes it: an A4 master with margins and a gradient it leaves out', () => {
    const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
    const flat = `<?xml version="1.0"?><office:document ${NS} office:mimetype="application/vnd.oasis.opendocument.graphics">
      <office:automatic-styles>
        <style:page-layout style:name="PM0"><style:page-layout-properties fo:margin-top="1cm" fo:margin-bottom="1cm" fo:margin-left="1cm" fo:margin-right="1cm" fo:page-width="21cm" fo:page-height="29.7cm"/></style:page-layout>
        <style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:background-size="full"/></style:style>
        <style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="gradient"/></style:style>
      </office:automatic-styles>
      <office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM0" draw:style-name="Mdp1"/></office:master-styles>
      <office:body><office:drawing><draw:page draw:name="page1" draw:style-name="dp1" draw:master-page-name="Default"/></office:drawing></office:body>
    </office:document>`;
    const { document, losses } = readOdg(flat);
    expect([document.meta.page.w, document.meta.page.h, document.meta.page.margins.l].map((v) => Math.round(v / MM))).toEqual([210, 297, 10]);
    expect(document.masters).toEqual([{ name: 'Default', nodes: [], edges: [], objects: [], comments: [] }]);
    expect(document.pages[0].background).toBeUndefined();
    expect([...losses.counts.keys()]).toContain('Gradient and hatched page backgrounds, left out');
  });
});

describe('the Page menu', () => {
  it('follows Draw in its order and names, every entry with aliases', () => {
    const actions = new Proxy({ tools: new Proxy({ marks: [], bar: { open: noop } }, { get: (o, k) => (k in o ? o[k] : noop) }) }, { get: (o, k) => (k in o ? o[k] : noop), set: (o, k, v) => { o[k] = v; return true; } });
    const { g } = harness();
    actions.drawing = g;
    const menus = graphsMenus(actions);
    const menu = menus.find((m) => m.label === 'Page');
    expect(menu.items.filter((i) => i !== 'separator').map((i) => i.label)).toEqual(['New Page', 'Duplicate Page', 'Insert Page from File…', 'Rename Page…', 'Delete Page',
      'Save Background Image…', 'Set Background Image…', 'Page Properties…', 'Change Master Page…', 'New Master', 'Delete Master', 'Move', 'Navigate']);
    const sub = (label) => menu.items.find((i) => i.label === label).items.map((i) => i.label);
    expect(sub('Move')).toEqual(['Page to Start', 'Page Up', 'Page Down', 'Page to End']);
    expect(sub('Navigate')).toEqual(['First Page', 'Previous Page', 'Next Page', 'Last Page', 'Go to Page…']);
    const leaves = (items) => items.flatMap((i) => (i === 'separator' ? [] : i.items ? leaves(i.items) : [i]));
    expect(leaves(menu.items).filter((i) => !i.aliases?.length).map((i) => i.label)).toEqual([]);
    const view = menus.find((m) => m.label === 'View').items.filter((i) => i !== 'separator').slice(0, 2);
    expect(view.map((i) => [i.label, i.checked()])).toEqual([['Normal', true], ['Master', false]]);
    view[1].run();
    expect(view.map((i) => i.checked())).toEqual([false, true]);
  });
});
