// @vitest-environment jsdom

/** Graphs' View menu as Draw has it: zooms, Shift, rulers, grid and snap guides, colour or greys, bars and the sidebar's decks. */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GraphModel } from '../src/js/model.js';
import { Renderer } from '../src/js/render.js';
import { Interaction } from '../src/js/interaction.js';
import { graphsView, paintItems, boundsOf } from '../src/js/view.js';
import { graphsMenus } from '../src/js/menus.js';
import { graphsDrawing } from '../src/js/drawing.js';
import {
  BAR_COLOURS, colorBarElement, rulerStep, zoomHistory, snapTargets, snapOffset, drawRuler,
} from '../src/js/core/draw/view.js';
import { DrawLayer } from '../src/js/core/draw/layer.js';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';

const SVG = 'http://www.w3.org/2000/svg';

/** A screen of 800 by 600 holding the canvas, with a status bar, the bars and a sidebar as Graphs has them. */
function screen() {
  document.body.innerHTML = `
    <div id="toolbar-standard"></div><div id="toolbar-draw"></div><div id="toolbar-drawing"></div>
    <div class="body-row"><aside id="pages-pane"></aside><main class="workspace"><svg id="canvas"></svg><div id="draw-host"></div></main><aside id="properties"></aside></div>
    <footer id="statusbar"></footer>`;
  const canvas = document.getElementById('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  return { canvas, workspace: canvas.parentElement };
}

function setup({ prefs = {}, model = new GraphModel() } = {}) {
  const { canvas, workspace } = screen();
  const renderer = new Renderer(canvas);
  const stored = { showGrid: true, helplines: true, showSnapGuides: true, snapGuidesFront: true, snapGuides: true, ...prefs };
  const seen = { toasts: [], styles: [], shapes: [], pages: [], selected: [], colours: [] };
  const app = {
    workspace, canvas, renderer, model: () => model, draw: () => renderer.draw(model, new Set(), { snapLines: view.snapLines() }),
    toast: (t) => seen.toasts.push(t), settings: () => stored, updateSettings: async (patch) => { Object.assign(stored, patch); return true; },
    chosen: () => seen.chosen ?? [], colour: (c, line) => seen.colours.push([c, line]), applyStyle: (k) => seen.styles.push(k),
    drawShape: (t) => seen.shapes.push(t), goToPage: (i) => { seen.pages.push(i); model.goToPage(i); }, select: (ids) => seen.selected.push(...ids),
    setSnapToGrid: (on) => { model.meta.snapToGrid = on; },
  };
  const view = graphsView(app);
  return { view, renderer, model, canvas, workspace, stored, seen };
}

describe('the pieces the drawing programs share', () => {
  it('snap a box to guides, borders, points and the page, within reach only', () => {
    const box = { x: 103, y: 50, r: 203, b: 90 };
    expect(snapOffset(box, snapTargets({ guides: true }, { lines: [{ vertical: true, at: 100 }] }))).toEqual({ dx: -3, dy: 0 });
    expect(snapOffset(box, snapTargets({ guides: true }, { lines: [{ vertical: true, at: 120 }] }))).toEqual({ dx: 0, dy: 0 });
    expect(snapOffset(box, snapTargets({ guides: false }, { lines: [{ vertical: true, at: 100 }] }))).toEqual({ dx: 0, dy: 0 });
    expect(snapOffset(box, snapTargets({ borders: true }, { boxes: [{ x: 0, y: 0, w: 207, h: 95 }] }))).toEqual({ dx: 4, dy: 5 });
    expect(snapOffset(box, snapTargets({ points: true }, { boxes: [{ x: 205, y: 44, w: 0, h: 0 }] }))).toEqual({ dx: 2, dy: -6 });
    expect(snapOffset(box, snapTargets({ margins: true }, { page: { x: 0, y: 46, w: 205, h: 400 } }))).toEqual({ dx: 2, dy: -4 });
  });

  it('keep the zooms gone back from, a ruler step that stays readable, and a Color Bar that colours area and line', () => {
    const h = zoomHistory();
    expect(h.previous('c')).toBeNull();
    h.push('a');
    h.push('b');
    expect(h.previous('c')).toBe('b');
    expect(h.next('b')).toBe('c');
    expect(h.canNext()).toBe(false);
    expect(rulerStep(37.8)).toBe(1);
    expect(rulerStep(3.78)).toBe(10);
    expect(BAR_COLOURS).toHaveLength(43);
    expect(new Set(BAR_COLOURS).size).toBe(43);
    const picked = [];
    const bar = colorBarElement(document, (c, line) => picked.push([c, line]));
    bar.querySelector('[data-colour="#000000"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    bar.querySelector('[data-colour="none"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(picked).toEqual([['#000000', false], ['none', true]]);
  });

  it('draw a ruler in centimetres from the page corner', () => {
    const texts = [];
    const ctx = new Proxy({ fillText: (t) => texts.push(t) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
    const canvas = { getContext: () => ctx };
    expect(drawRuler(canvas, { vertical: false, length: 400, origin: 50, size: 300, perCm: 37.8 })).toBe(true);
    expect(texts.slice(0, 4)).toEqual(['-2', '-1', '0', '1']);
    expect(drawRuler({ getContext: () => null }, { vertical: true, length: 10, origin: 0, size: 1, perCm: 1 })).toBe(false);
  });

  it('let a program add its own boxes and page to what objects snap to, and lock objects away from the pointer', () => {
    const objects = [{ id: 'a', kind: 'shape', shape: 'rectangle', x: 100, y: 100, w: 50, h: 50 }];
    const host = {
      objects: () => objects, page: () => ({ w: 1000, h: 1000 }), snapTo: () => ({ borders: true }), snapBoxes: () => [{ x: 0, y: 0, w: 97, h: 30 }],
      snapPage: () => null, locked: (o) => o.id === 'a', toPage: (x, y) => ({ x, y }), redraw: () => {}, snapshot: () => null, commit: () => {},
    };
    const layer = new DrawLayer(document.createElementNS(SVG, 'svg'), host);
    expect(layer.snapToTargets({ ids: ['a'], applied: { dx: 0, dy: 0 } }, -5, 0)).toEqual({ dx: -3, dy: 0 });
    expect(layer.selectable(objects[0])).toBe(false);
  });
});

describe('Zoom', () => {
  let t;
  beforeEach(() => {
    const model = new GraphModel();
    model.meta.page = { w: 768, h: 1000, margins: { l: 0, t: 0, r: 0, b: 0 } };
    model.load(model.toJSON());
    t = setup({ model });
  });

  it('shows the whole page, its width, a percentage, and goes back and forth through what it showed', () => {
    const { view, renderer } = t;
    view.zoom.percent(150);
    expect(renderer.view.scale).toBeCloseTo(1.5);
    expect(view.zoom.is(150)).toBe(true);
    view.zoom.entire();
    expect(renderer.view.scale).toBeCloseTo(600 / 1032);
    view.zoom.pageWidth();
    expect(renderer.view.scale).toBeCloseTo(1);
    expect(renderer.view.x).toBeCloseTo(-16);
    view.zoom.previous();
    expect(renderer.view.scale).toBeCloseTo(600 / 1032);
    view.zoom.previous();
    expect(renderer.view.scale).toBeCloseTo(1.5);
    view.zoom.next();
    view.zoom.next();
    expect(renderer.view.scale).toBeCloseTo(1);
    view.zoom.next();
    expect(t.seen.toasts).toContain('No zoom after this one');
  });

  it('zooms onto what is chosen, and says so when nothing is', () => {
    const { view, renderer, seen } = t;
    view.zoom.objects();
    expect(seen.toasts[0]).toMatch(/Choose/);
    seen.chosen = [{ x: 100, y: 100, w: 100, h: 50 }, { x: 300, y: 100, w: 100, h: 100 }];
    expect(boundsOf(seen.chosen)).toEqual({ x: 100, y: 100, w: 300, h: 100 });
    view.zoom.objects();
    expect(renderer.view.scale).toBeCloseTo(800 / 348);
    const centre = renderer.toDiagram(400, 300);
    expect(centre.x).toBeCloseTo(250);
    expect(centre.y).toBeCloseTo(150);
  });

  it('Shift drags the view about, and Zoom & Pan zooms in on a click and out with Shift, Esc ending either', () => {
    const { view, renderer, canvas, workspace } = t;
    view.mode('hand');
    expect(workspace.classList.contains('hand-tool')).toBe(true);
    const before = { ...renderer.view };
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 150, clientY: 130 }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 150, clientY: 130 }));
    expect(renderer.view.x).toBeCloseTo(before.x - 50 / before.scale);
    expect(renderer.view.y).toBeCloseTo(before.y - 30 / before.scale);
    view.mode('zoom');
    expect(view.modeIs('zoom')).toBe(true);
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 400, clientY: 300 }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 400, clientY: 300 }));
    expect(renderer.view.scale).toBeCloseTo(before.scale * 1.5);
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 400, clientY: 300, shiftKey: true }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 400, clientY: 300, shiftKey: true }));
    expect(renderer.view.scale).toBeCloseTo(before.scale);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(view.modeIs('zoom')).toBe(false);
    expect(workspace.classList.contains('zoom-tool')).toBe(false);
  });

  it('keeps a press in Shift away from the nodes and objects under it', () => {
    const { view, canvas } = t;
    const pressed = vi.fn();
    canvas.addEventListener('mousedown', pressed);
    view.mode('hand');
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 10, clientY: 10 }));
    expect(pressed).not.toHaveBeenCalled();
    view.mode('hand');
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    expect(pressed).toHaveBeenCalledTimes(1);
  });
});

describe('the grid, the snap guides and the bars', () => {
  it('puts the grid and the snap guides in front or behind, shows guides only when asked, and hides the grid', async () => {
    const { view, renderer, model } = setup();
    model.meta.guides = [{ vertical: true, at: 120 }];
    view.apply();
    const order = () => [...renderer.root.children].map((g) => Object.entries(renderer.layers).find(([, l]) => l === g)?.[0]);
    expect(order().indexOf('grid')).toBeLessThan(order().indexOf('nodes'));
    expect(order().indexOf('guides')).toBeGreaterThan(order().indexOf('nodes'));
    renderer.draw(model, new Set(), { snapLines: view.snapLines() });
    expect(renderer.layers.guides.querySelectorAll('.snap-line')).toHaveLength(1);
    await view.toggle('gridFront');
    await view.toggle('snapGuidesFront');
    expect(order().indexOf('grid')).toBeGreaterThan(order().indexOf('nodes'));
    expect(order().indexOf('guides')).toBeLessThan(order().indexOf('objects'));
    await view.toggle('showSnapGuides');
    expect(view.snapLines()).toEqual([]);
    await view.toggle('showGrid');
    expect(renderer.layers.grid.style.display).toBe('none');
    // The drawing keeps the grid's options, as Draw keeps them in the file; the program keeps the others.
    expect(model.view).toEqual({ gridFront: true, showGrid: false });
  });

  it('snaps a moved node onto a snap guide, the border of another node and the page margins', () => {
    const { view, model, renderer, stored } = setup();
    const a = model.addNode({ x: 100, y: 100, w: 100, h: 50 });
    const b = model.addNode({ x: 400, y: 300, w: 100, h: 50 });
    model.meta.snapToGrid = false;
    model.meta.guides = [{ vertical: true, at: 250 }];
    const interaction = new Interaction(renderer.svg, renderer);
    interaction.attach(model);
    interaction.snapMove = (box, ids) => view.snapMove(box, ids);
    renderer.draw(model, interaction.selection);
    const press = (id, from, to) => {
      renderer.svg.querySelector(`g.node[data-id="${id}"] > :first-child`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: from[0], clientY: from[1] }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: to[0], clientY: to[1] }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: to[0], clientY: to[1] }));
    };
    press(a.id, [150, 120], [295, 120]);
    expect(model.node(a.id).x).toBe(250);
    stored.snapBorders = true;
    press(a.id, [300, 120], [300, 317]);
    expect(model.node(a.id).y).toBe(300);
    stored.snapBorders = false;
    stored.snapGuides = false;
    model.meta.page = { w: 700, h: 500, margins: { l: 20, t: 20, r: 20, b: 20 } };
    stored.snapMargins = true;
    press(b.id, [450, 320], [626, 320]);
    expect(model.node(b.id).x).toBe(580);
  });

  it('shows and hides the bars, the Color Bar above the status bar, and the screen in greys', async () => {
    const { view, canvas } = setup();
    view.apply();
    expect(document.getElementById('color-bar')).toBeNull();
    await view.bars.toggle('colors');
    expect(document.getElementById('color-bar').nextElementSibling.id).toBe('statusbar');
    for (const which of ['standard', 'draw', 'lines', 'status', 'pages', 'sidebar']) {
      await view.bars.toggle(which);
      expect(view.bars.shown(which)).toBe(false);
    }
    expect(document.getElementById('statusbar').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('properties').classList.contains('hidden')).toBe(true);
    await view.quality.set('grayscale');
    expect(canvas.classList.contains('quality-grayscale')).toBe(true);
    await view.quality.set('bw');
    expect(canvas.classList.contains('quality-bw')).toBe(true);
    expect(canvas.classList.contains('quality-grayscale')).toBe(false);
    expect(view.quality.is('bw')).toBe(true);
  });

  it('sets the bars of a layout from View › User Interface…', async () => {
    const { view, stored } = setup();
    expect(view.bars.layout()).toBe('standard');
    document.body.insertAdjacentHTML('beforeend', '<div id="overlay" class="hidden"><h2 id="panel-title"></h2><div id="panel-body"></div><button id="panel-cancel"></button><button id="panel-confirm"></button></div>');
    const done = view.bars.choose();
    expect(document.getElementById('panel-title').textContent).toBe('Select Your Preferred User Interface');
    document.querySelector('#panel-body [value="single"]').checked = true;
    document.getElementById('panel-confirm').click();
    expect(await done).toBe(true);
    expect(stored).toMatchObject({ toolbarStandard: true, toolbarDraw: false, toolbarLines: false, sidebar: false });
    expect(document.getElementById('toolbar-draw').classList.contains('hidden')).toBe(true);
    expect(view.bars.layout()).toBe('single');
    await view.bars.toggle('sidebar');
    expect(view.bars.layout()).toBeNull();
  });

  it('paints the area or the line of nodes and objects from the Color Bar', () => {
    const node = { id: 'n', line: { color: '#333333', width: 3, style: 'none' } };
    const object = { id: 'o' };
    paintItems([node, object], '#ff0000');
    expect(node.fillLook).toEqual({ type: 'solid', color: '#ff0000' });
    paintItems([node, object], '#00ff00', true);
    expect(node.line).toEqual({ width: 3, color: '#00ff00' });
    expect(object.line).toEqual({ width: 2, color: '#00ff00' });
    paintItems([object], 'none');
    paintItems([object], 'none', true);
    expect(object).toMatchObject({ fillLook: { type: 'none' }, line: { style: 'none' } });
  });

  it('draws the rulers when asked, from the page corner', async () => {
    const texts = [];
    const ctx = new Proxy({ fillText: (x) => texts.push(x) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx);
    const { view } = setup();
    view.drawRulers();
    expect(document.getElementById('ruler-h')).toBeNull();
    await view.toggle('rulers');
    expect(document.getElementById('ruler-h').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('ruler-v')).not.toBeNull();
    expect(texts).toContain('0');
    await view.toggle('rulers');
    expect(document.getElementById('ruler-h').classList.contains('hidden')).toBe(true);
    spy.mockRestore();
  });
});

describe('the sidebar decks', () => {
  it('apply a style, go to a page or a node from the Navigator, and draw a shape from the Gallery', () => {
    const { view, model, seen } = setup();
    model.addNode({ x: 0, y: 0, text: 'First' });
    model.addPage('Second');
    const n = model.addNode({ x: 0, y: 0, text: 'On the second' });
    const deck = (id) => view.decks.find((d) => d.id === id);
    const holder = document.createElement('div');
    holder.innerHTML = deck('navigator').html();
    expect(holder.textContent).toContain('2. Second');
    expect(holder.textContent).toContain('On the second');
    deck('navigator').click({ target: holder.querySelector(`[data-nav-item="${n.id}"]`) });
    expect(seen.selected).toEqual([n.id]);
    holder.innerHTML = deck('styles').html();
    deck('styles').click({ target: holder.querySelector('[data-deck-style="accent"]') });
    expect(seen.styles).toEqual(['accent']);
    holder.innerHTML = deck('gallery').html();
    deck('gallery').click({ target: holder.querySelector('[data-gallery-shape]') });
    expect(seen.shapes).toHaveLength(1);
  });
});

describe('the View menu', () => {
  it('follows Draw in its order, with every zoom of Draw', () => {
    const noop = () => {};
    const actions = new Proxy({ tools: new Proxy({ marks: [], bar: { open: noop } }, { get: (o, k) => (k in o ? o[k] : noop) }) }, { get: (o, k) => (k in o ? o[k] : noop), set: (o, k, v) => { o[k] = v; return true; } });
    const model = new GraphModel();
    actions.drawing = graphsDrawing({ canvas: document.createElementNS(SVG, 'svg'), renderer: { toDiagram: (x, y) => ({ x, y }), view: { x: 0, y: 0, scale: 1 } }, interaction: { selection: new Set() }, model: () => model, change: noop, draw: noop, refresh: noop, toast: noop, snapshot: noop, commit: noop });
    const menu = graphsMenus(actions).find((m) => m.label === 'View');
    const labels = menu.items.filter((i) => i !== 'separator').map((i) => i.label);
    const order = ['Toolbars', 'Status Bar', 'Page Pane', 'Rulers', 'Grid and Helplines', 'Snap Guides', 'Comments', 'Color/Grayscale', 'Sidebar', 'Styles', 'Gallery', 'Navigator', 'Color Bar', 'Shift', 'Zoom'];
    expect(labels.filter((l) => order.includes(l))).toEqual(order);
    const sub = (label) => menu.items.find((i) => i.label === label).items.filter((i) => i !== 'separator').map((i) => i.label);
    expect(sub('Grid and Helplines')).toEqual(['Display Grid', 'Grid to Front', 'Helplines While Moving']);
    expect(sub('Snap Guides')).toEqual(['Display Snap Guides', 'Snap Guides to Front', 'Snap to Grid', 'Snap to Snap Guides', 'Snap to Object Border', 'Snap to Object Points', 'Snap to Page Margins']);
    expect(sub('Color/Grayscale')).toEqual(['Color', 'Grayscale', 'Black and White']);
    expect(sub('Zoom')).toEqual(expect.arrayContaining(['Entire Page', 'Page Width', 'Optimal View', '50%', '75%', '100%', '150%', '200%', 'Zoom & Pan', 'Zoom Previous', 'Zoom Next', 'Object Zoom', 'Zoom…']));
    const leaves = (items) => items.flatMap((i) => (i === 'separator' ? [] : i.items ? leaves(i.items) : [i]));
    expect(leaves(menu.items).filter((i) => !i.aliases?.length).map((i) => i.label)).toEqual([]);
  });
});

describe('the options a drawing keeps, in ODG as Draw keeps them', () => {
  it('come back from settings.xml, packed or flat: the grid, what moves snap to, the rulers and the snap guides', () => {
    const model = new GraphModel();
    model.addNode({ x: 40, y: 40 });
    model.meta.gridSize = 20;
    model.meta.snapToGrid = false;
    model.meta.guides = [{ vertical: true, at: 100 }, { vertical: false, at: 60 }];
    const json = model.toJSON();
    json.meta.view = { showGrid: true, gridFront: true, snapGuides: false, snapBorders: true, snapPoints: true, snapMargins: false, rulers: true };
    const { entries } = writeOdg(json);
    const settings = String(entries.find((e) => e.name === 'settings.xml').data);
    expect(settings).toContain('config:name="ooo:view-settings"');
    expect(settings).toContain('<config:config-item config:name="IsSnapToObjectFrame" config:type="boolean">true</config:config-item>');
    expect(settings).toContain('<config:config-item config:name="GridFineWidth" config:type="int">529</config:config-item>');
    expect(settings).toMatch(/SnapLinesDrawing" config:type="string">V2646H1587</);
    for (const back of [readOdg(decodeBlock(encodeBlock(entries))).document, readOdg(writeOdg(json, { flat: true }).text).document]) {
      const again = new GraphModel(back);
      expect(again.meta.snapToGrid).toBe(false);
      expect(again.meta.gridSize).toBe(20);
      expect(again.view).toEqual(json.meta.view);
      expect(again.meta.guides).toEqual([{ vertical: true, at: 100.01 }, { vertical: false, at: 59.98 }]);
    }
  });

  it('read the settings LibreOffice writes, keeping its snap width, and say what is left out', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" office:mimetype="application/vnd.oasis.opendocument.graphics"><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry><config:config-item config:name="GridIsVisible" config:type="boolean">true</config:config-item><config:config-item config:name="IsSnapToGrid" config:type="boolean">true</config:config-item><config:config-item config:name="GridFineWidth" config:type="int">250</config:config-item><config:config-item config:name="GridSnapWidthXNumerator" config:type="int">1000</config:config-item><config:config-item config:name="GridSnapWidthXDenominator" config:type="int">4</config:config-item><config:config-item config:name="SnapLinesDrawing" config:type="string">H5000P100,200V1000</config:config-item></config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings><office:body><office:drawing><draw:page draw:name="p"/></office:drawing></office:body></office:document>`;
    const { document: read, losses } = readOdg(xml);
    const model = new GraphModel(read);
    expect(model.meta.gridSize).toBe(9.45);
    expect(model.view).toEqual({ showGrid: true });
    expect(model.meta.guides).toEqual([{ vertical: false, at: 188.98 }, { vertical: true, at: 37.8 }]);
    expect(losses.lines().join(' ')).toMatch(/Snap points/);
    // Written again, the snap width is LibreOffice's.
    expect(writeOdg(model.toJSON(), { flat: true }).text).toContain('<config:config-item config:name="GridFineWidth" config:type="int">250</config:config-item>');
  });

  it('keep the snap guides and the options in Graphs\' own file, outside what Undo takes back', () => {
    const model = new GraphModel();
    model.meta.guides = [{ vertical: true, at: 5 }, { bad: true }];
    model.view.rulers = true;
    const before = model.snapshot();
    model.view.gridFront = true;
    model.restore(before);
    const again = new GraphModel(JSON.parse(JSON.stringify(model.toJSON())));
    expect(again.meta.guides).toEqual([{ vertical: true, at: 5 }]);
    expect(again.view).toEqual({ rulers: true, gridFront: true });
  });
});
