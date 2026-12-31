// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { packObjects, unpackObjects, pasteOffset, renumber, installObjectClipboard } from '../src/js/core/draw/object-clipboard.js';
import { SlidesModel } from '../src/js/model.js';

/** Edit › Cut, Copy and Paste of the objects on a slide. */

const transfer = (held = {}) => ({ held, setData(type, value) { held[type] = value; }, getData: (type) => held[type] ?? '' });
const fire = (type, data, target = document.body) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.clipboardData = data;
  target.dispatchEvent(event);
  return event;
};

const app = {
  kind: 'slides', busy: vi.fn(() => false), chosen: vi.fn(() => true), collect: () => ({ payload: { elements: [{ id: 'a', x: 1 }] }, text: 'Ciao <b>\nmondo' }),
  remove: vi.fn(), put: vi.fn(), putText: vi.fn(), putPicture: vi.fn(), run: (fn) => fn(),
};
installObjectClipboard(app);

beforeEach(() => {
  document.body.innerHTML = '<input id="field"><div id="canvas" tabindex="0"></div>';
  vi.clearAllMocks();
  app.busy.mockReturnValue(false);
  app.chosen.mockReturnValue(true);
});

describe('the clipboard of drawing objects', () => {
  it('copies the objects chosen, with their text for other programs, and pastes them back', () => {
    const data = transfer();
    expect(fire('copy', data).defaultPrevented).toBe(true);
    expect(data.held['text/plain']).toBe('Ciao <b>\nmondo');
    expect(data.held['text/html']).toContain('<p>Ciao &lt;b&gt;</p><p>mondo</p>');
    expect(app.remove).not.toHaveBeenCalled();
    fire('paste', data);
    expect(app.put).toHaveBeenCalledWith({ elements: [{ id: 'a', x: 1 }] });
  });

  it('cuts them', () => {
    fire('cut', transfer());
    expect(app.remove).toHaveBeenCalledOnce();
  });

  it('leaves a field being typed in, a busy window and an empty choice to the browser', () => {
    const field = document.getElementById('field');
    for (const type of ['copy', 'cut', 'paste']) expect(fire(type, transfer({ 'text/plain': 'x' }), field).defaultPrevented).toBe(false);
    app.busy.mockReturnValue(true);
    expect(fire('paste', transfer({ 'text/plain': 'x' })).defaultPrevented).toBe(false);
    app.busy.mockReturnValue(false);
    app.chosen.mockReturnValue(false);
    expect(fire('copy', transfer()).defaultPrevented).toBe(false);
    expect(app.remove).not.toHaveBeenCalled();
  });

  it('pastes text and pictures from other programs, and nothing from an empty clipboard', async () => {
    fire('paste', transfer({ 'text/plain': 'solo testo' }));
    expect(app.putText).toHaveBeenCalledWith({ text: 'solo testo', html: '' });
    const read = vi.fn(async () => ({ text: null, html: null, picture: btoa('\x01\x02') }));
    window.__TAURI__ = { core: { invoke: read } };
    fire('paste', transfer());
    await vi.waitFor(() => expect(app.putPicture).toHaveBeenCalledWith(new Uint8Array([1, 2]), 'image/png'));
    read.mockResolvedValue({ text: null, html: null, picture: null });
    fire('paste', transfer());
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(app.putPicture).toHaveBeenCalledOnce();
  });

  it('reads another window\'s copy from the HTML, and refuses another program\'s or a broken one', () => {
    const { html } = packObjects('slides', { elements: [{ id: 'q', text: '"&<è' }] }, '');
    packObjects('slides', {}, '');
    expect(unpackObjects('slides', html)).toEqual({ elements: [{ id: 'q', text: '"&<è' }] });
    expect(unpackObjects('graphs', html)).toBeNull();
    expect(unpackObjects('slides', '<div data-grt-objects="slides" data-grt-payload="{">')).toBeNull();
    expect(unpackObjects('slides', '<p>testo</p>')).toBeNull();
  });

  it('moves a copy off what it was copied from, and joins connectors to the copies alone', () => {
    expect(pasteOffset([{ x: 5, y: 5 }], [])).toBe(0);
    expect(pasteOffset([{ x: 5, y: 5 }], [{ x: 5, y: 5 }, { x: 25, y: 25 }])).toBe(40);
    let n = 0;
    const out = renumber([{ id: 'a' }, { id: 'c', from: { id: 'a', glue: 1 }, to: { id: 'gone', glue: 0 } }], () => `n${(n += 1)}`);
    expect(out).toEqual([{ id: 'n1' }, { id: 'n2', from: { id: 'n1', glue: 1 }, to: null }]);
  });
});

describe('SlidesModel.pasteElements', () => {
  it('gives copies new ids, over the rest, with one title a slide, and cleans what it is given', () => {
    const model = new SlidesModel();
    const slide = model.slides[0];
    slide.elements = [];
    const title = model.addElement(slide.id, { kind: 'text', placeholder: 'title', x: 10, y: 10, content: [{ text: 'Titolo' }] });
    const [id] = model.pasteElements(slide.id, [structuredClone(title)]);
    const made = model.element(slide.id, id);
    expect(id).not.toBe(title.id);
    expect(made.placeholder).toBeUndefined();
    expect([made.x, made.y]).toEqual([30, 30]);
    expect(made.z).toBeGreaterThan(title.z);
    const [odd] = model.pasteElements(slide.id, [{ id: 'x', kind: 'shape', shape: 'no-such', x: '"><script>', w: null }]);
    expect(model.element(slide.id, odd)).toMatchObject({ x: 0, w: 100 });
  });
});

describe('renumber', () => {
  it('gives the members of a group ids of their own, connectors inside it joined to them', () => {
    let n = 0;
    const [group] = renumber([{ id: 'g', kind: 'group', children: [{ id: 'a' }, { id: 'c', from: { id: 'a', glue: 1 }, to: null }] }], () => `n${(n += 1)}`);
    expect(group.children[0].id).not.toBe('a');
    expect(group.children[1].from.id).toBe(group.children[0].id);
    expect(new Set([group.id, ...group.children.map((c) => c.id)]).size).toBe(3);
  });
});
