// @vitest-environment jsdom

/** View: the zoom's sums, Snap Guides on a move, the Outline view's text, room for the caret by a field, the Color Bar's line. */

import { describe, it, expect } from 'vitest';
import { zoomOnto, clampPan, clampScale, boundsOf, rulerStep, BAR_COLOURS } from '../src/js/view-tools.js';
import { outlineBoxes, outlineText, outlineRuns } from '../src/js/outline-view.js';
import { editMarkup, readEdit, offsetIn, selectIn } from '../src/js/paragraphs.js';
import { DrawLayer } from '../src/js/core/draw/layer.js';
import { SlidesModel } from '../src/js/model.js';
import { OBJECT } from '../src/js/core/editor/model.js';
import { slidesMenus } from '../src/js/menus.js';

describe('the zoom', () => {
  it('shows a part of the slide whole in the middle, and keeps the slide from leaving the stage', () => {
    const stage = { w: 1048, h: 648 };
    const canvas = { w: 1920, h: 1080 };
    const z = zoomOnto(stage, canvas, { x: 960, y: 540, w: 500, h: 300 });
    expect(z.scale).toBeCloseTo(2);
    // The part's middle, 250 and 150 past the slide's, lands on the stage's.
    expect(z.pan).toEqual({ x: -500, y: -300 });
    expect(clampPan(stage, canvas, 2, { x: -5000, y: 5000 })).toEqual({ x: -1420, y: 780 });
    // A slide smaller than the stage stays in the middle.
    expect(clampPan(stage, canvas, 0.25, { x: 300, y: -40 })).toEqual({ x: 0, y: 0 });
    expect(clampScale(100)).toBe(8);
    expect(clampScale(Number.NaN)).toBe(1);
  });

  it('finds the box round objects, and a ruler step that keeps the marks apart', () => {
    expect(boundsOf([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 5, w: 10, h: 10 }])).toEqual({ x: 10, y: 5, w: 100, h: 55 });
    expect(boundsOf([{ x: 1 }])).toBe(null);
    expect(rulerStep(37.8)).toBe(1);
    expect(rulerStep(9.45)).toBe(5);
    expect(BAR_COLOURS).toHaveLength(43);
    expect(BAR_COLOURS.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });

  it('has every entry of Impress’s View, Zoom, and the snap entries, each checked by what it reads', () => {
    const calls = [];
    const views = {
      zoom: new Proxy({}, { get: (_, k) => (...args) => { if (k === 'is') return args[0] === 100; calls.push(['zoom', k, ...args]); return undefined; } }),
      bars: { toggle: (w) => calls.push(['bar', w]), shown: (w) => w !== 'colors' },
      quality: { is: (q) => q === 'grayscale' },
      mode: (m) => calls.push(['mode', m]),
      modeIs: () => false,
    };
    const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
    const a = new Proxy({ views, view: (k) => calls.push(['view', k]), viewOn: (k) => k === 'snapGuides' }, { get: (t, k) => t[k] ?? any });
    const menus = slidesMenus({ a, has: any });
    const viewMenu = menus.find((m) => m.label === 'View').items;
    const sub = (label) => viewMenu.find((i) => i.label === label).items.filter((i) => typeof i === 'object');
    expect(sub('Zoom').map((i) => i.label)).toEqual(['Entire Page', 'Page Width', 'Optimal View', '50%', '75%', '100%', '150%', '200%', 'Zoom & Pan', 'Zoom Previous', 'Zoom Next', 'Object Zoom', 'Zoom…']);
    expect(sub('Zoom').find((i) => i.label === '100%').checked()).toBe(true);
    expect(sub('Snap Guides').map((i) => i.label)).toEqual(['Display Snap Guides', 'Snap Guides to Front', 'Snap to Grid', 'Snap to Snap Guides', 'Snap to Object Border', 'Snap to Object Points', 'Snap to Page Margins']);
    expect(sub('Snap Guides').find((i) => i.label === 'Snap to Snap Guides').checked()).toBe(true);
    expect(sub('Color/Grayscale').find((i) => i.checked()).label).toBe('Grayscale');
    sub('Snap Guides').find((i) => i.label === 'Snap to Object Border').run();
    viewMenu.find((i) => i.label === 'Color Bar').run();
    viewMenu.find((i) => i.label === 'Shift').run();
    sub('Zoom').find((i) => i.label === '150%').run();
    expect(calls).toEqual([['view', 'snapBorders'], ['bar', 'colors'], ['mode', 'hand'], ['zoom', 'percent', 150]]);
  });
});

describe('View, Snap Guides, on a move', () => {
  const layer = (objects, want, guides = []) => ({
    host: { snapTo: () => want, snapLines: () => guides, page: () => ({ w: 1920, h: 1080 }), snapReach: () => 8 },
    objects: () => objects,
  });
  const move = (that, dx, dy) => DrawLayer.prototype.snapToTargets.call(that, { ids: ['a'], applied: { dx: 0, dy: 0 } }, dx, dy);
  const moving = { id: 'a', x: 100, y: 100, w: 200, h: 100 };
  const other = { id: 'b', x: 500, y: 400, w: 100, h: 100 };

  it('draws the box to a guide, another object’s edge or point, or the slide’s edge within reach, and nowhere when off', () => {
    expect(move(layer([moving, other], { guides: true }, [{ vertical: true, at: 403 }]), 98, 0)).toEqual({ dx: 103, dy: 0 });
    // The right edge, at 300 + 195, goes to the other's left edge at 500.
    expect(move(layer([moving, other], { borders: true }), 195, 0)).toEqual({ dx: 200, dy: 0 });
    // The corner at 300, 200 moved by 296, 196 lands on the other's corner at 600, 400.
    expect(move(layer([moving, other], { points: true }), 296, 196)).toEqual({ dx: 300, dy: 200 });
    expect(move(layer([moving, other], { margins: true }), -96, 0)).toEqual({ dx: -100, dy: 0 });
    expect(move(layer([moving, other], { borders: false }), 195, 0)).toEqual({ dx: 195, dy: 0 });
    expect(move(layer([moving, other], null), 195, 0)).toEqual({ dx: 195, dy: 0 });
  });
});

describe('View, Outline', () => {
  const model = new SlidesModel();
  model.setLayout(model.slides[0].id, 'titleContent');
  const slide = model.slides[0];
  const { title, body } = outlineBoxes(slide);
  model.setContent(slide.id, title.id, [{ text: 'Plan' }]);
  model.setContent(slide.id, body.id, [{ text: 'First', bold: true }, { text: '\nDeeper ' }, { text: OBJECT, object: { type: 'field', field: 'page' } }, { text: '\nLast' }], [{ level: 0, list: 'bullet' }, { level: 1, list: 'bullet' }, { level: 0, list: 'bullet' }]);

  it('shows the title and the points, two spaces a level', () => {
    expect(outlineText(title)).toBe('Plan');
    expect(outlineText(model.slides[0].elements.find((e) => e.id === body.id))).toBe(`First\n  Deeper ${OBJECT}\nLast`);
  });

  it('keeps an unchanged line’s look and a field kept in a changed one, and moves lines between levels', () => {
    const box = model.slides[0].elements.find((e) => e.id === body.id);
    const { content, paras } = outlineRuns(box, `First\nDeeper still ${OBJECT}\n    Last\nNew`);
    expect(content[0]).toMatchObject({ text: 'First', bold: true });
    expect(content.some((r) => r.object?.field === 'page')).toBe(true);
    expect(paras.map((p) => p.level)).toEqual([0, 0, 2, 0]);
    expect(paras.every((p) => p.list === 'bullet')).toBe(true);
    expect(content.map((r) => (r.object ? '#' : r.text)).join('')).toBe('First\nDeeper still #\nLast\nNew');
  });
});

describe('a field first or last in its paragraph', () => {
  it('has room beside it for the caret, which no offset counts and the text read back leaves out', () => {
    const element = { kind: 'text', content: [{ text: OBJECT, object: { type: 'field', field: 'page' } }, { text: '\nab' }] };
    const node = document.createElement('div');
    document.body.append(node);
    node.innerHTML = editMarkup(element);
    expect(node.textContent).toBe(`\u200B${OBJECT}\u200Bab`);
    const room = node.querySelectorAll('.para')[0].lastChild.firstChild;
    expect(offsetIn(node, room, 1)).toBe(1);
    room.nodeValue = '\u200Bxy';
    const back = readEdit(node);
    expect(back.content.map((r) => (r.object ? '#' : r.text)).join('')).toBe('#xy\nab');
    // The caret put after the field goes into the room, not into the character hidden in the field.
    selectIn(node, 1, 1);
    const at = getSelection().getRangeAt(0);
    expect(at.startContainer.parentNode.closest('.field')).toBe(null);
  });
});

describe('the Color Bar’s right click', () => {
  it('colours the line of a drawing, and leaves a box without one alone', () => {
    const model = new SlidesModel();
    const id = model.slides[0].id;
    const shape = model.addElement(id, { kind: 'shape', shape: 'rectangle', x: 0, y: 0, w: 10, h: 10, line: { color: '#000000', width: 2, style: 'none' } });
    const text = model.addElement(id, { kind: 'text', x: 0, y: 0, w: 10, h: 10, content: [{ text: 'a' }] });
    expect(model.setElementLine(id, [shape.id, text.id], '#ff0000')).toBe(true);
    expect(model.element(id, shape.id).line).toMatchObject({ color: '#ff0000', style: 'solid' });
    expect(model.element(id, text.id).line).toBeUndefined();
    expect(model.setElementLine(id, [shape.id], 'red; x')).toBe(false);
  });
});
