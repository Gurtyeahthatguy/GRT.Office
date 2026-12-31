// @vitest-environment jsdom

/** Draw's Shape commands in Graphs, and Format's 3D Effects and Shadow: outlines combined, merged, cut, joined, faded and deformed. */

import { describe, it, expect, beforeEach } from 'vitest';
import { GraphModel } from '../src/js/model.js';
import { graphsDrawing } from '../src/js/drawing.js';
import { graphsMenus } from '../src/js/menus.js';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { booleanOutline, combine, split, connect, breakApart, crossFade, transformed, outlineOnPage } from '../src/js/core/draw/shape-ops.js';

const SVG = 'http://www.w3.org/2000/svg';
const noop = () => {};

beforeEach(() => {
  document.body.innerHTML = '<div id="overlay" class="hidden"><h2 id="panel-title"></h2><div id="panel-body"></div><div><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div>';
});

async function answer(promise, values = {}) {
  for (const [key, value] of Object.entries(values)) {
    const field = document.querySelector(`#panel-body [data-field="${key}"]`);
    if (field.type === 'checkbox') field.checked = value; else field.value = value;
  }
  document.getElementById('panel-confirm').click();
  return promise;
}

function harness() {
  const model = new GraphModel();
  const toasts = [];
  const canvas = document.createElementNS(SVG, 'svg');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
  const app = {
    canvas, renderer: { toDiagram: (x, y) => ({ x, y }), view: { x: 0, y: 0, scale: 1 } }, interaction: { selection: new Set() },
    model: () => model, change: (mutate) => { const before = model.snapshot(); if (mutate() === false) model.restore(before); },
    draw: noop, refresh: noop, toast: (t) => toasts.push(t), snapshot: () => model.snapshot(), commit: noop,
  };
  return { model, g: graphsDrawing(app), toasts, app };
}

const square = (x, y, size, extra = {}) => ({ id: `s${x}-${y}`, kind: 'shape', shape: 'rectangle', x, y, w: size, h: size, rotation: 0, z: 1, ...extra });
/** The area an outline fills the even-odd way, holes taken out. */
const filled = (subpaths) => {
  const area = (nodes) => Math.abs(nodes.reduce((s, p, i) => { const q = nodes[(i + 1) % nodes.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
  const list = subpaths.map((s) => area(s.nodes)).sort((a, b) => b - a);
  return Math.round(list[0] - list.slice(1).reduce((a, b) => a + b, 0));
};

describe('Merge, Subtract and Intersect', () => {
  it('keep all the area, the first\'s less the others\', or only the overlap', () => {
    const a = square(0, 0, 10);
    const b = square(5, 0, 10);
    expect(filled(booleanOutline([a, b], 'merge'))).toBe(150);
    expect(filled(booleanOutline([a, b], 'subtract'))).toBe(50);
    expect(filled(booleanOutline([a, b], 'intersect'))).toBe(50);
  });

  it('join shapes that share an edge into one outline, and cut a hole', () => {
    const joined = booleanOutline([square(0, 0, 10), square(10, 0, 10)], 'merge');
    expect(joined).toHaveLength(1);
    expect(joined[0].nodes).toHaveLength(4);
    const holed = booleanOutline([square(0, 0, 30), square(10, 10, 10)], 'subtract');
    expect(holed).toHaveLength(2);
    expect(filled(holed)).toBe(800);
    expect(booleanOutline([square(0, 0, 10), square(50, 50, 10)], 'intersect')).toBeNull();
  });

  it('take turned shapes as they are drawn, and curves as fine straight pieces', () => {
    const turned = square(0, 0, 10, { rotation: 90 });
    expect(outlineOnPage(turned)[0].nodes.map((n) => [Math.round(n.x) + 0, Math.round(n.y) + 0])).toEqual([[10, 0], [10, 10], [0, 10], [0, 0]]);
    const circle = { kind: 'shape', shape: 'ellipse', x: 0, y: 0, w: 20, h: 20 };
    const area = filled(booleanOutline([circle, square(10, 0, 20)], 'subtract'));
    expect(area).toBeGreaterThan(150);
    expect(area).toBeLessThan(165);
  });
});

describe('Combine, Split, Connect and Break', () => {
  it('combine outlines into one path with the lowest one\'s look, and split it again', () => {
    const a = square(0, 0, 10, { fillLook: { type: 'solid', color: '#ff0000' } });
    const b = square(20, 0, 10, { fillLook: { type: 'solid', color: '#00ff00' } });
    const made = combine([a, b]);
    expect(made).toMatchObject({ kind: 'path', x: 0, y: 0, w: 30, h: 10, fillLook: { color: '#ff0000' } });
    expect(made.subpaths).toHaveLength(2);
    const parts = split(made);
    expect(parts.map((p) => [p.x, p.w])).toEqual([[0, 10], [20, 10]]);
  });

  it('connect lines into one, and break a line into its pieces', () => {
    const one = { kind: 'path', x: 0, y: 0, w: 10, h: 10, subpaths: [{ closed: false, nodes: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] };
    const two = { kind: 'line', x: 20, y: 0, w: 10, h: 10 };
    const joined = connect([one, two]);
    expect(joined.subpaths).toHaveLength(1);
    expect(joined.subpaths[0].closed).toBe(false);
    expect(joined.subpaths[0].nodes).toHaveLength(4);
    const pieces = breakApart(joined);
    expect(pieces).toHaveLength(3);
    expect(pieces[1]).toMatchObject({ x: 10, y: 0, w: 10, h: 10 });
  });
});

describe('Cross-fading and Transformations', () => {
  it('makes the steps between two shapes, their colours blended, grouped with them', () => {
    const a = square(0, 0, 10, { fillLook: { type: 'solid', color: '#000000' } });
    const b = { kind: 'shape', shape: 'ellipse', x: 100, y: 0, w: 20, h: 20, fillLook: { type: 'solid', color: '#ffffff' } };
    const group = crossFade(a, b, { increments: 3 });
    expect(group.kind).toBe('group');
    expect(group.children).toHaveLength(5);
    expect(group.children[2].fillLook.color).toBe('#808080');
    expect(group.children[2].x).toBeGreaterThan(40);
    expect(crossFade(a, b, { increments: 1, attributes: false }).children[1].fillLook.color).toBe('#000000');
  });

  it('slants, sets in perspective and bends an outline', () => {
    const slanted = transformed(square(0, 0, 10), { slant: 45 });
    expect([slanted.x, slanted.w]).toEqual([0, 20]);
    const narrowed = transformed(square(0, 0, 10), { distort: 50 });
    const top = narrowed.subpaths[0].nodes.filter((n) => Math.abs(n.y) < 1e-9).map((n) => n.x + narrowed.x);
    expect(Math.max(...top) - Math.min(...top)).toBeCloseTo(5);
    const arched = transformed(square(0, 0, 10), { bend: 100 });
    expect(arched.y).toBeLessThan(0);
  });
});

describe('the Shape commands in Graphs', () => {
  it('merge chosen nodes into one drawing in their place, as one step to undo', () => {
    const { model, g, app } = harness();
    const a = model.addNode({ x: 0, y: 0, w: 100, h: 50 });
    const b = model.addNode({ x: 50, y: 0, w: 100, h: 50 });
    model.edges.push({ id: 'e1', from: a.id, to: b.id, fromPort: 'auto', toPort: 'auto', routing: 'orthogonal', waypoints: [], data: {} });
    app.interaction.selection = new Set([a.id, b.id]);
    g.shapes.merge();
    expect(model.nodes).toHaveLength(0);
    expect(model.edges).toHaveLength(0);
    expect(model.objects).toHaveLength(1);
    expect(model.objects[0]).toMatchObject({ kind: 'path', x: 0, y: 0, w: 150, h: 50, fillLook: { type: 'solid', color: '#ffffff' } });
    expect(g.layer.selection.has(model.objects[0].id)).toBe(true);
    const back = readOdg(decodeBlock(encodeBlock(writeOdg(model.toJSON()).entries))).document.pages[0].objects[0];
    expect(back.kind).toBe('path');
    expect([back.w, back.h].map(Math.round)).toEqual([150, 50]);
  });

  it('split and break what is chosen, and say when nothing can be made', () => {
    const { model, g, toasts } = harness();
    const o = model.addObject({ kind: 'path', x: 0, y: 0, w: 30, h: 10, subpaths: [{ closed: true, nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }, { closed: true, nodes: [{ x: 20, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }] }] });
    g.layer.selection = new Set([o.id]);
    g.shapes.split();
    expect(model.objects).toHaveLength(2);
    g.layer.selection = new Set([model.objects[0].id]);
    g.shapes.breakApart();
    expect(model.objects).toHaveLength(4);
    g.layer.selection = new Set([model.objects[0].id]);
    g.shapes.split();
    expect(toasts.at(-1)).toMatch(/nothing to make/);
    expect(model.objects).toHaveLength(4);
  });

  it('consolidates text boxes in reading order into one', () => {
    const { model, g, app } = harness();
    const second = model.addNode({ x: 0, y: 100, w: 100, h: 30, text: 'second' });
    const first = model.addNode({ x: 0, y: 0, w: 100, h: 30, text: 'first' });
    const beside = model.addNode({ x: 200, y: 5, w: 100, h: 30, text: 'beside' });
    app.interaction.selection = new Set([second.id, first.id, beside.id]);
    g.shapes.consolidate();
    expect(model.nodes).toHaveLength(1);
    expect(model.nodes[0]).toMatchObject({ text: 'first\nbeside\nsecond', style: 'text', x: 0, y: 0, w: 300, h: 130 });
  });

  it('cross-fades two shapes through the dialog', async () => {
    const { model, g } = harness();
    const a = model.addObject(square(0, 0, 10));
    const b = model.addObject(square(100, 0, 10));
    g.layer.selection = new Set([a.id, b.id]);
    await answer(g.shapes.crossFade(), { increments: 4 });
    expect(model.objects).toHaveLength(1);
    expect(model.objects[0].children).toHaveLength(6);
  });

  it('turns, flips and slants in Transformations', async () => {
    const { model, g } = harness();
    const o = model.addObject(square(0, 0, 10));
    g.layer.selection = new Set([o.id]);
    await answer(g.shapes.transformations(), { rotate: 30, flipH: true, transparency: 40 });
    expect(model.objects[0]).toMatchObject({ kind: 'shape', rotation: 30, flipH: true, fillLook: { transparency: 40 } });
    g.layer.selection = new Set([model.objects[0].id]);
    await answer(g.shapes.transformations(), { rotate: 0, slant: 30 });
    expect(model.objects[0].kind).toBe('path');
  });

  it('puts a shadow on and off, kept in ODG, and makes a flat shape 3D in 3D Effects', async () => {
    const { model, g, app } = harness();
    const node = model.addNode({ x: 0, y: 0, text: 'lit' });
    app.interaction.selection = new Set([node.id]);
    g.shapes.shadow();
    expect(g.shapes.shadowOn()).toBe(true);
    const xml = writeOdg(model.toJSON()).entries.find((e) => e.name === 'content.xml').data;
    expect(xml).toContain('draw:shadow="visible"');
    g.shapes.shadow();
    expect(node.shadow).toBeUndefined();
    app.interaction.selection = new Set();
    const o = model.addObject(square(0, 0, 40));
    g.layer.selection = new Set([o.id]);
    await answer(g.commands.act.effects3d(), { how: 'lathe', rotX: 10, depth: 50 });
    expect(model.objects[0]).toMatchObject({ kind: 'scene3d', solid: 'lathe', rotX: 10, depth: 0.5 });
  });

  it('are in the Shape and Format menus in Draw\'s order, each with aliases', () => {
    const { g } = harness();
    const actions = new Proxy({ drawing: g, tools: new Proxy({ marks: [], bar: { open: noop } }, { get: (o, k) => (k in o ? o[k] : noop) }) }, { get: (o, k) => (k in o ? o[k] : noop) });
    const menus = graphsMenus(actions);
    const shape = menus.find((m) => m.label === 'Shape').items.filter((i) => i !== 'separator');
    const labels = shape.map((i) => i.label);
    const order = ['Rotate', 'Transformations', 'Combine', 'Split', 'Merge', 'Subtract', 'Intersect', 'Consolidate Text', 'Duplicate…', 'Cross-fading…', 'Equalize Width', 'Equalize Height', 'Connect', 'Break'];
    expect(order.map((l) => labels.indexOf(l))).toEqual([...order.map((l) => labels.indexOf(l))].sort((a, b) => a - b));
    const format = menus.find((m) => m.label === 'Format').items.filter((i) => i !== 'separator');
    for (const item of [...shape.filter((i) => order.includes(i.label) && !['Rotate', 'Duplicate…', 'Equalize Width', 'Equalize Height'].includes(i.label)), ...format.filter((i) => ['3D Effects', 'Shadow'].includes(i.label))]) {
      expect(item.aliases?.length, item.label).toBeGreaterThan(0);
    }
    expect(format.map((i) => i.label)).toEqual(expect.arrayContaining(['3D Effects', 'Shadow']));
  });
});
