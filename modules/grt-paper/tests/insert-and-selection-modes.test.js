// @vitest-environment jsdom

/** The status bar's modes, as Writer's: Insert or Overwrite, and Standard, Extending, Adding or Block selection. */

import { describe, it, expect, afterEach } from 'vitest';
import { PaperModel, OBJECT, runsText } from '../src/js/core/editor/model.js';
import { EditorController } from '../src/js/core/editor/controller.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { point, collapsed, toDom } from '../src/js/core/editor/selection.js';
import { editTools, SELECTION_MODES } from '../src/js/edit-tools.js';
import { paperMenus } from '../src/js/menus.js';

function setup(runs = [{ text: 'Hello world' }]) {
  document.body.innerHTML = '<div id="page"><div id="surface" contenteditable="true"></div></div>';
  const surface = document.getElementById('surface');
  const model = new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs }] });
  const editor = new EditorController(surface, new Renderer(surface));
  editor.attach(model);
  const modes = [];
  const tools = editTools({
    model: () => model, editor, edit: (mutate, options) => editor.edit(mutate, options), toast: () => {}, surface, invalidate: () => {}, readOnlyChanged: () => {},
    pageCount: () => 1, layout: () => 'single', numberOf: () => null, modeChanged: () => modes.push(tools.selectionMode()), clipboard: async () => {},
  });
  const choose = (from, to) => { editor.selection = { anchor: point('p1', from), focus: point('p1', to) }; toDom(surface, editor.selection); };
  const key = (k, extra = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }); surface.dispatchEvent(e); return e; };
  return { model, editor, tools, surface, modes, choose, key, text: () => runsText(model.blocks[0].runs) };
}

afterEach(() => {
  delete Selection.prototype.modify;
  delete document.caretRangeFromPoint;
});

describe('Insert and Overwrite', () => {
  it('writes over the characters after the caret, in its paragraph only, one undo step for a word', () => {
    const { editor, text } = setup();
    editor.overwrite = true;
    editor.selection = collapsed(point('p1', 0));
    editor.draw();
    for (const ch of 'Jel') editor.handlers.insertText(ch);
    expect(text()).toBe('Jello world');
    expect(editor.undo.past).toHaveLength(1);
    editor.selection = collapsed(point('p1', 9));
    editor.draw();
    editor.handlers.insertText('LDS!');
    expect(text()).toBe('Jello worLDS!');
    editor.overwrite = false;
    editor.selection = collapsed(point('p1', 0));
    editor.draw();
    editor.handlers.insertText('<');
    expect(text()).toBe('<Jello worLDS!');
  });

  it('leaves an object in the line and a line break where they are', () => {
    const { editor, text } = setup([{ text: 'ab' }, { text: OBJECT, object: { type: 'bookmark', name: 'here' } }, { text: 'c\nd' }]);
    editor.overwrite = true;
    editor.selection = collapsed(point('p1', 1));
    editor.draw();
    editor.handlers.insertText('XY');
    expect(text()).toBe(`aXY${OBJECT}c\nd`);
    editor.selection = collapsed(point('p1', 5));
    editor.draw();
    editor.handlers.insertText('Z');
    expect(text()).toBe(`aXY${OBJECT}cZ\nd`);
  });

  it('marks what it writes over as taken out while changes are recorded', () => {
    const { model, editor } = setup();
    model.review = { recording: true };
    editor.overwrite = true;
    editor.selection = collapsed(point('p1', 0));
    editor.draw();
    editor.handlers.insertText('J');
    const runs = model.blocks[0].runs;
    expect(runs.filter((r) => r.del).map((r) => r.text).join('')).toBe('H');
    expect(runs.filter((r) => r.ins).map((r) => r.text).join('')).toBe('J');
  });
});

describe('the selection modes', () => {
  it('are switched from Edit › Selection Mode by F8, Shift+F8 and Alt+Shift+F8, and Block by Ctrl+Shift+F8 anywhere', () => {
    const { tools, modes } = setup();
    expect(tools.selectionLabel()).toBe('Standard selection');
    const any = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* none() {} : any), apply: () => any });
    const edit = paperMenus({ inTable: () => false, actions: new Proxy({}, { get: (_, k) => (k === 'tools' ? tools : any) }) }).find((m) => m.label === 'Edit');
    const items = edit.items.find((i) => i.label === 'Selection Mode').items;
    expect(items.map((i) => [i.label, i.shortcut ?? ''])).toEqual([['Standard', ''], ['Extending Selection', 'F8'], ['Adding Selection', 'Shift+F8'], ['Block Area', 'Alt+Shift+F8']]);
    items[1].run();
    expect(tools.selectionLabel()).toBe(SELECTION_MODES.extend);
    items[1].run();
    items[2].run();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    expect(modes).toEqual(['extend', 'standard', 'add', 'block']);
  });

  it('extend the selection with the keys that move the cursor, and with a click, in Extending selection', () => {
    const { editor, tools, surface, choose, key } = setup();
    const calls = [];
    Selection.prototype.modify = function modify(...args) { calls.push(args); if (args[2] === 'word') this.extend(this.focusNode, 5); };
    tools.setSelectionMode('extend');
    choose(0, 0);
    const right = key('ArrowRight');
    key('End');
    key('ArrowRight', { ctrlKey: true });
    expect(right.defaultPrevented).toBe(true);
    expect(calls).toEqual([['extend', 'forward', 'character'], ['extend', 'forward', 'lineboundary'], ['extend', 'forward', 'word']]);
    expect(editor.selection).toEqual({ anchor: point('p1', 0), focus: point('p1', 5) });
    const words = surface.querySelector('[data-block="p1"]').firstChild.firstChild ?? surface.querySelector('[data-block="p1"]').firstChild;
    document.caretRangeFromPoint = () => { const r = document.createRange(); r.setStart(words.nodeType === 3 ? words : words.firstChild, 8); return r; };
    surface.querySelector('[data-block="p1"]').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
    expect(editor.selection).toEqual({ anchor: point('p1', 0), focus: point('p1', 8) });
    key('Escape');
    expect(tools.selectionMode()).toBe('standard');
  });

  it('keep the selections made before in Adding selection, which Copy and Delete reach', () => {
    const { tools, choose, key, text, editor } = setup();
    tools.setSelectionMode('add');
    choose(0, 2);
    key('ArrowRight');
    choose(6, 8);
    expect(tools.chosenParts().map((p) => [p.from, p.to])).toEqual([[0, 2], [6, 8]]);
    key('ArrowLeft');
    choose(1, 3);
    expect(tools.chosenParts().map((p) => [p.from, p.to])).toEqual([[0, 3], [6, 8]]);
    expect(tools.blockText()).toBe('Hel\nwo');
    key('Delete');
    expect(text()).toBe('lo rld');
    expect(tools.chosenParts()).toBeNull();
    expect(editor.selection).toEqual(collapsed(point('p1', 0)));
  });

  it('put bold on every part of an Adding selection at once, and take it off them all', () => {
    const { tools, choose, key, model } = setup();
    tools.setSelectionMode('add');
    choose(0, 5);
    key('ArrowRight');
    choose(6, 11);
    expect(tools.markParts('bold')).toBe(true);
    const bold = () => model.blocks[0].runs.filter((r) => r.bold).map((r) => r.text);
    expect(bold()).toEqual(['Hello', 'world']);
    expect(tools.markParts('bold')).toBe(true);
    expect(bold()).toEqual([]);
    // The part made last stays chosen after the formatting, even if the page lets go of the selection.
    choose(3, 3);
    expect(tools.chosenParts().map((p) => [p.from, p.to])).toEqual([[0, 5], [6, 11]]);
    tools.setSelectionMode('standard');
    expect(tools.markParts('bold')).toBe(false);
  });

  it('let go of the parts whose text has changed, and of all of them on Escape', () => {
    const { tools, choose, key, editor, model } = setup();
    tools.setSelectionMode('add');
    choose(0, 2);
    key('ArrowRight');
    editor.edit(() => { model.blocks[0].runs = [{ text: 'Changed' }]; return collapsed(point('p1', 0)); });
    expect(tools.chosenParts()).toBeNull();
    choose(0, 2);
    key('ArrowRight');
    choose(3, 4);
    expect(tools.chosenParts()).toHaveLength(2);
    key('Escape');
    expect(tools.chosenParts()).toBeNull();
    expect(tools.selectionMode()).toBe('add');
  });
});
