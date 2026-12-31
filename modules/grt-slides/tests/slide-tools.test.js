// @vitest-environment jsdom

/** Slide › Summary, Expand and Insert Slide from File, Edit › Fields and Paste Special, on the model, the dialogs answered. */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SlidesModel } from '../src/js/model.js';
import { slideTools, outlineGroups, fillFromOutline } from '../src/js/slide-tools.js';
import { htmlToRuns } from '../src/js/text.js';
import { OBJECT } from '../src/js/core/editor/model.js';

// The panels answer as a person would: OK, with the fields set below.
let fields = {};
vi.mock('../src/js/core/panel.js', () => ({
  showPanel: async () => true,
  showChoice: async () => 'ok',
  readFields: () => fields,
  escapeHtml: (v) => String(v),
}));

const text = (element) => element.content.map((r) => (r.object ? `[${r.object.field}]` : r.text)).join('');

function host(model, extra = {}) {
  let current = model.slides[0].id;
  const toasts = [];
  const app = {
    model: () => model,
    slideId: () => current,
    goTo: (id) => { current = id; },
    change: (mutate) => mutate(),
    toast: (m) => toasts.push(m),
    text: { insertField: () => false, insertText: () => false, insertRuns: () => false, fieldNearCaret: () => null },
    select: () => {},
    chosen: () => [],
    editing: () => null,
    lastEdited: () => null,
    ...extra,
  };
  return { tools: slideTools(app), toasts, at: () => current, go: (id) => { current = id; } };
}

/** A deck of three slides with titles, the second with an outline of two points, each with points below it. */
function outlined() {
  const model = new SlidesModel();
  const [first] = model.slides;
  model.setLayout(first.id, 'titleContent');
  const title = (slide, words) => model.setContent(slide.id, slide.elements.find((e) => e.placeholder === 'title').id, [{ text: words }]);
  title(first, 'Welcome');
  const second = model.addSlide(1, 'titleContent');
  title(second, 'Plan');
  const body = second.elements.find((e) => e.placeholder === 'body');
  model.setContent(second.id, body.id, [{ text: 'First' }, { text: ' point', bold: true }, { text: '\nA\nB\nSecond\nC' }], [
    { level: 0, list: 'bullet' }, { level: 1, list: 'bullet' }, { level: 2, list: 'bullet' }, { level: 0, list: 'bullet' }, { level: 1, list: 'number' },
  ]);
  const third = model.addSlide(2, 'titleOnly');
  third.name = 'Named only';
  return model;
}

describe('Summary Slide and Expand Slide', () => {
  beforeEach(() => { fields = {}; });

  it('lists the titles from the slide chosen on, on a new last slide', () => {
    const model = outlined();
    const { tools, at } = host(model);
    tools.summarySlide();
    expect(model.slides).toHaveLength(4);
    const made = model.slides[3];
    expect(at()).toBe(made.id);
    const body = made.elements.find((e) => e.placeholder === 'body');
    expect(text(body)).toBe('Welcome\nPlan\nNamed only');
    expect(body.paras.every((p) => p.list === 'bullet' && p.level === 0)).toBe(true);
  });

  it('makes a slide of each first-level point, its points one level up', () => {
    const model = outlined();
    const { tools, go } = host(model);
    go(model.slides[1].id);
    tools.expandSlide();
    expect(model.slides.map((s) => text(s.elements.find((e) => e.placeholder === 'title')))).toEqual(['Welcome', 'Plan', 'First point', 'Second', '']);
    const first = model.slides[2];
    const body = first.elements.find((e) => e.placeholder === 'body');
    expect(text(body)).toBe('A\nB');
    expect(body.paras).toEqual([{ level: 0, list: 'bullet' }, { level: 1, list: 'bullet' }]);
    expect(first.elements.find((e) => e.placeholder === 'title').content.find((r) => r.bold)?.text).toBe(' point');
    expect(model.slides[3].elements.find((e) => e.placeholder === 'body').paras).toEqual([{ level: 0, list: 'number' }]);
  });

  it('says so when there is nothing to expand', () => {
    const model = new SlidesModel();
    const { tools, toasts } = host(model);
    tools.expandSlide();
    expect(model.slides).toHaveLength(1);
    expect(toasts.at(-1)).toMatch(/no outline/);
  });
});

describe('Insert Slide from File', () => {
  it('brings the slides chosen, with new ids, their pictures, fonts and masters', async () => {
    const source = new SlidesModel();
    const master = source.addMaster('Brand');
    master.elements.push({ id: 'logo', kind: 'image', resource: 'resources/logo.png', x: 0, y: 0, w: 10, h: 10, z: 1, rotation: 0, data: {} });
    source.addFont('Pretty', 'resources/pretty.ttf');
    const [a] = source.slides;
    a.name = 'Taken';
    source.addElement(a.id, { kind: 'text', content: [{ text: 'From A' }] }).font = 'custom-1';
    const b = source.addSlide();
    b.name = 'Fresh';
    source.assignMaster(b.id, master.id);
    source.addElement(b.id, { kind: 'image', resource: 'resources/logo.png' });

    const target = new SlidesModel();
    target.slides[0].name = 'Taken';
    target.addSlide();
    const kept = [];
    fields = { s0: true, s1: true };
    const { tools, at } = host(target, {
      pickPresentation: async () => '/somewhere/Other.odp',
      readPresentation: async () => ({ document: source.toJSON(), images: new Map([['resources/logo.png', new Uint8Array([1])], ['resources/pretty.ttf', new Uint8Array([2])]]) }),
      keepResource: async (bytes, name) => { kept.push(name); return `resources/kept-${bytes[0]}`; },
    });
    await tools.insertFromFile();
    expect(target.slides).toHaveLength(4);
    const [, one, two] = target.slides;
    expect(at()).toBe(one.id);
    expect(one.name).toBeUndefined();
    expect(two.name).toBe('Fresh');
    expect(text(one.elements[0])).toBe('From A');
    expect(one.elements[0].font).toBe('custom-1');
    expect(target.fonts).toEqual([{ id: 'custom-1', name: 'Pretty', resource: 'resources/kept-2' }]);
    expect(two.elements[0].resource).toBe('resources/kept-1');
    expect(target.masters).toHaveLength(1);
    expect(two.master).toBe(target.masters[0].id);
    expect(target.masters[0].elements[0].resource).toBe('resources/kept-1');
    expect(new Set(target.slides.map((s) => s.id)).size).toBe(4);
    expect(one.elements[0].id).not.toBe(source.slides[0].elements[0].id);
    expect(kept.sort()).toEqual(['resources/logo.png', 'resources/pretty.ttf']);
    expect(target.dirty).toBe(true);
  });

  it('leaves out the slides not ticked', async () => {
    const source = new SlidesModel();
    source.addSlide();
    const target = new SlidesModel();
    fields = { s0: false, s1: true };
    const { tools } = host(target, {
      pickPresentation: async () => 'x.odp', readPresentation: async () => ({ document: source.toJSON(), images: new Map() }), keepResource: async () => '',
    });
    await tools.insertFromFile();
    expect(target.slides).toHaveLength(2);
    expect(target.slides[1].id).not.toBe(source.slides[1].id);
  });
});

describe('Fields and Paste Special', () => {
  it('Insert › Field outside a box makes a box holding the field', () => {
    const model = new SlidesModel();
    const { tools } = host(model);
    tools.insertField('page');
    const [box] = model.slides[0].elements;
    expect(box.content).toEqual([{ text: OBJECT, object: { type: 'field', field: 'page' } }]);
  });

  it('Edit › Fields changes the first field of the box chosen', async () => {
    const model = new SlidesModel();
    const box = model.addElement(model.slides[0].id, { kind: 'text', content: [{ text: 'At ' }, { text: OBJECT, object: { type: 'field', field: 'date' }, bold: true }] });
    fields = { kind: 'time', fixed: 'yes' };
    const { tools } = host(model, { chosen: () => [box] });
    await tools.editFields();
    const run = model.slides[0].elements[0].content[1];
    expect(run.bold).toBe(true);
    expect(run.object.field).toBe('time');
    expect(run.object.fixed).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  });

  it('pastes the clipboard as plain text or as formatted runs, never its markup', async () => {
    const model = new SlidesModel();
    fields = { as: 'html' };
    const { tools } = host(model, {
      clipboard: async () => ({ text: 'Plain\r\nlines', html: '<b>Bold</b> <script>alert(1)</script><img src=x onerror=alert(2)> and <i>more</i>' }),
      htmlRuns: (html) => htmlToRuns(new DOMParser().parseFromString(html, 'text/html').body),
    });
    await tools.pasteSpecial();
    const formatted = model.slides[0].elements[0];
    expect(formatted.content.find((r) => r.bold)?.text).toBe('Bold');
    expect(formatted.content.find((r) => r.italic)?.text).toBe('more');
    await tools.pasteUnformatted();
    expect(model.slides[0].elements[1].content).toEqual([{ text: 'Plain\nlines' }]);
  });
});

describe('the Presentation wizard', () => {
  it('makes a slide of each line at the margin, the lines indented below it its points', () => {
    const groups = outlineGroups('Our plan\n  Where we are\n\n  - Where we go\n      deeper\nNext steps\r\n\tLast');
    expect(groups).toEqual([
      { title: 'Our plan', points: [{ text: 'Where we are', level: 0 }, { text: 'Where we go', level: 1 }, { text: 'deeper', level: 2 }] },
      { title: 'Next steps', points: [{ text: 'Last', level: 0 }] },
    ]);
    const model = new SlidesModel();
    fillFromOutline(model, groups);
    expect(model.slides).toHaveLength(2);
    const [first, second] = model.slides;
    expect(text(first.elements.find((e) => e.placeholder === 'title'))).toBe('Our plan');
    expect(text(first.elements.find((e) => e.placeholder === 'subtitle'))).toBe('Where we are\nWhere we go\ndeeper');
    const body = second.elements.find((e) => e.placeholder === 'body');
    expect(text(body)).toBe('Last');
    expect(body.paras).toEqual([{ level: 0, list: 'bullet' }]);
    expect(outlineGroups('x\n'.repeat(900))).toHaveLength(500);
  });
});

describe('Insert Slide from File', () => {
  it('keeps the animations, the connectors and the clicks to other slides that came with them', async () => {
    const source = new SlidesModel();
    const [one] = source.slides;
    const two = source.addSlide();
    const three = source.addSlide();
    const a = source.addElement(one.id, { kind: 'shape', x: 0, y: 0, w: 100, h: 100 });
    const b = source.addElement(one.id, { kind: 'shape', x: 500, y: 0, w: 100, h: 100 });
    source.addDrawing(one.id, { kind: 'connector', routing: 'line', x: 0, y: 0, w: 1, h: 1, from: { id: a.id, glue: 1 }, to: { id: b.id, glue: 3 } });
    a.action = { type: 'slide', target: two.id };
    b.action = { type: 'slide', target: three.id };
    one.animations = [{ element: b.id, type: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0 }];
    const model = new SlidesModel();
    fields = { s0: true, s1: true, s2: false };
    const { tools } = host(model, { pickPresentation: async () => '/x.grt', readPresentation: async () => ({ document: source.toJSON(), images: new Map() }), keepResource: async (b_, n) => n });
    await tools.insertFromFile();
    expect(model.slides).toHaveLength(3);
    const [, first, second] = model.slides;
    const [a2, b2, line] = first.elements;
    expect(first.animations?.[0].element).toBe(b2.id);
    expect([line.from?.id, line.to?.id]).toEqual([a2.id, b2.id]);
    expect(a2.action).toEqual({ type: 'slide', target: second.id });
    // A click to a slide left behind leads nowhere, and goes.
    expect(b2.action).toBeUndefined();
  });
});
