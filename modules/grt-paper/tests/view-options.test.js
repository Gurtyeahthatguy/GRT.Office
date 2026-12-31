// @vitest-environment jsdom

/** View's switches and Edit's commands that need little of their own: shown on the page, kept for next time. */

import { describe, it, expect } from 'vitest';
import { viewOptions, cleanViewOptions, VIEW_DEFAULTS } from '../src/js/view-options.js';
import { editTools } from '../src/js/edit-tools.js';
import { DocumentModel } from '../src/js/core/editor/model.js';
import { EditorController } from '../src/js/core/editor/controller.js';
import { Renderer } from '../src/js/core/editor/render.js';

describe('the view switches', () => {
  it('start as LibreOffice starts them and keep only what they know', () => {
    expect(cleanViewOptions(null)).toEqual(VIEW_DEFAULTS);
    expect(cleanViewOptions({ web: true, images: 'no', other: 1 })).toEqual({ ...VIEW_DEFAULTS, web: true });
  });

  it('put their classes on the page and draw the marks when asked', () => {
    const settings = {};
    const sheet = document.createElement('div');
    const scroll = document.createElement('div');
    const renderer = { marks: false };
    let saved = 0;
    let redrawn = 0;
    let laidOut = 0;
    const views = viewOptions({ settings: () => settings, save: () => { saved += 1; }, sheet, scroll, renderer, redraw: () => { redrawn += 1; }, layoutChanged: () => { laidOut += 1; }, toast: () => {} });
    views.apply();
    expect(sheet.className).toBe('');
    views.toggle('formattingMarks');
    views.toggle('images');
    views.toggle('web');
    views.toggle('fieldShadings');
    views.toggle('vScroll');
    expect([...sheet.classList].sort()).toEqual(['hide-images', 'no-field-shadings', 'show-marks', 'web-view']);
    expect(scroll.classList.contains('no-vscroll')).toBe(true);
    expect(renderer.marks).toBe(true);
    expect([saved, redrawn, laidOut]).toEqual([5, 1, 2]);
    expect(settings.view.web).toBe(true);
  });
});

describe('Edit and Insert', () => {
  const setup = () => {
    const surface = document.createElement('div');
    document.body.append(surface);
    const model = new DocumentModel({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Before after' }] }] });
    const messages = [];
    const editor = new EditorController(surface, new Renderer(surface), { onRefused: (m) => messages.push(m) });
    editor.attach(model);
    const edit = (mutate) => editor.edit(mutate);
    const tools = editTools({ model: () => model, editor, edit, toast: (m) => messages.push(m), surface, invalidate: () => {}, readOnlyChanged: () => {}, pageCount: () => 1, layout: () => 'single', numberOf: () => null });
    editor.readSelection = () => {};
    return { model, editor, tools, messages, surface };
  };

  it('breaks the line, the column or the page where the cursor is', () => {
    const { model, editor, tools } = setup();
    const id = model.blocks[0].id;
    editor.selection = { anchor: { blockId: id, offset: 6, itemIndex: null }, focus: { blockId: id, offset: 6, itemIndex: null } };
    tools.breakHere('page', 5);
    expect(model.blocks.map((b) => [b.runs.map((r) => r.text).join(''), b.breakBefore ?? false, b.pageNumber ?? null])).toEqual([['Before', false, null], [' after', true, 5]]);
    const second = model.blocks[1].id;
    editor.selection = { anchor: { blockId: second, offset: 0, itemIndex: null }, focus: { blockId: second, offset: 0, itemIndex: null } };
    tools.breakHere('column');
    expect(model.blocks[1].breakBefore).toBe('column');
    expect(model.blocks[1].pageNumber).toBeUndefined();
    editor.selection = { anchor: { blockId: second, offset: 3, itemIndex: null }, focus: { blockId: second, offset: 3, itemIndex: null } };
    tools.breakHere('line');
    expect(model.blocks[1].runs.map((r) => r.text).join('')).toBe(' af\nter');
  });

  it('refuses every change while the document is read-only, and says why', () => {
    const { model, tools, messages, editor } = setup();
    tools.toggleEditMode();
    expect(editor.readOnly).toBe(true);
    const id = model.blocks[0].id;
    editor.selection = { anchor: { blockId: id, offset: 2, itemIndex: null }, focus: { blockId: id, offset: 2, itemIndex: null } };
    tools.breakHere('page');
    expect(model.blocks).toHaveLength(1);
    expect(messages.some((m) => /read-only/.test(m))).toBe(true);
    tools.toggleEditMode();
    tools.breakHere('page');
    expect(model.blocks).toHaveLength(2);
  });
});
