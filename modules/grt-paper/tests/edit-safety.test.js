// @vitest-environment jsdom

/** Edits that must not take away what they were not asked to: a style on a table, a break on a paragraph, a range from a list, a paste into a cell. */

import { describe, it, expect, vi } from 'vitest';
import { DocumentModel, runsText, makeBlock, OBJECT } from '../src/js/core/editor/model.js';
import {
  setBlockKind, deleteRange, deleteBackward, deleteForward, insertText, insertBlocks, insertObject, splitBlock,
} from '../src/js/core/editor/commands.js';
import { trackedDeleteStep } from '../src/js/core/editor/review.js';
import { insertRow, deleteRows, insertColumn, pasteRows, sortRows, mergeTables, splitTable, textToTable, tableToText } from '../src/js/core/editor/tables.js';
import { recalculate, recogniseCell } from '../src/js/core/editor/table-cells.js';
import { compareInto } from '../src/js/core/editor/compare.js';
import { point, collapsed } from '../src/js/core/editor/selection.js';
import { EditorController } from '../src/js/core/editor/controller.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { fieldText } from '../src/js/core/editor/doc-fields.js';

const p = (id, text, more = {}) => ({ id, kind: 'paragraph', runs: [{ text }], ...more });
const image = (id) => ({ id, kind: 'image', resource: 'resources/a.png', w: 10, h: 10 });
const list = (id, items, more = {}) => ({ id, kind: 'list', listType: 'bullet', items: items.map((it) => (typeof it === 'string' ? { level: 0, runs: [{ text: it }] } : it)), ...more });
const table = (id, rows) => ({ id, kind: 'table', rows: rows.map((cells) => ({ cells: cells.map((text) => ({ runs: [{ text }] })) })) });
const doc = (...blocks) => new DocumentModel({ blocks });
const at = (id, offset, item = null) => point(id, offset, item);
const shape = (model) => model.blocks.map((b) => {
  if (b.kind === 'list') return `list:${b.items.map((i) => runsText(i.runs)).join('|')}`;
  if (b.kind === 'table') return `table:${b.rows.map((r) => r.cells.map((c) => runsText(c.runs)).join('|')).join('/')}`;
  return b.runs && b.kind !== 'image' ? `${b.kind}:${runsText(b.runs)}` : b.kind;
});

describe('a paragraph style or a list', () => {
  it('leaves a table, a picture and a contents as they are', () => {
    const model = doc(table('t', [['a', 'b']]), image('i'), { id: 'c', kind: 'toc' }, p('p', 'x'));
    setBlockKind(model, { anchor: at('t', 0, 0), focus: at('p', 1) }, 'heading', { level: 1 });
    expect(shape(model)).toEqual(['table:a|b', 'image', 'toc', 'heading:x']);
    setBlockKind(model, collapsed(at('t', 0, 1)), 'list', { listType: 'number' });
    expect(shape(model)[0]).toBe('table:a|b');
  });

  it('keeps the page break before the paragraph', () => {
    const model = doc(p('a', 'x'), p('b', 'y', { breakBefore: true, pageNumber: 5, titlePage: true }));
    setBlockKind(model, collapsed(at('b', 0)), 'heading', { level: 1 });
    expect(model.block('b')).toMatchObject({ kind: 'heading', breakBefore: true, pageNumber: 5, titlePage: true });
  });

  it('keeps the levels of a list turned from bullets to numbers', () => {
    const model = doc(list('l', [{ level: 0, runs: [{ text: 'a' }] }, { level: 2, runs: [{ text: 'b' }], unnumbered: true }]));
    setBlockKind(model, collapsed(at('l', 0, 0)), 'list', { listType: 'number' });
    expect(model.block('l').listType).toBe('number');
    expect(model.block('l').items.map((i) => [i.level, !!i.unnumbered])).toEqual([[0, false], [2, true]]);
  });
});

describe('deleting', () => {
  it('from a list into a later paragraph takes every item in the range', () => {
    const model = doc(list('l', ['one', 'two', 'three']), p('m', 'middle'), p('e', 'the end'));
    deleteRange(model, { anchor: at('l', 1, 0), focus: at('e', 4) });
    expect(shape(model)).toEqual(['list:oend']);
  });

  it('from a picture on takes the picture and keeps the text after the range', () => {
    const model = doc(image('i'), p('a', 'one'), p('b', 'two and more'));
    const left = deleteRange(model, { anchor: at('i', 0), focus: at('b', 4) });
    expect(shape(model)).toEqual(['paragraph:and more']);
    expect(left.blockId).toBe(model.blocks[0].id);
  });

  it('forwards beside a picture never hides the next paragraph', () => {
    const model = doc(image('i'), p('a', 'text'));
    deleteForward(model, collapsed(at('i', 0)));
    expect(shape(model).join()).toContain('text');
  });

  it('takes a whole emoji, never half of it', () => {
    for (const step of [
      (m) => deleteBackward(m, collapsed(at('a', 3))),
      (m) => deleteForward(m, collapsed(at('a', 1))),
      (m) => trackedDeleteStep(m, collapsed(at('a', 3)), -1),
      (m) => trackedDeleteStep(m, collapsed(at('a', 1)), 1),
    ]) {
      const model = doc(p('a', 'x😀y'));
      step(model);
      const left = model.block('a').runs.filter((r) => !r.del).map((r) => r.text).join('');
      expect(left).toBe('xy');
    }
  });
});

describe('typing with the caret on a picture', () => {
  it('goes into a paragraph that shows', () => {
    const model = doc(image('i'), p('a', 'text'));
    const after = insertText(model, collapsed(at('i', 0)), 'new');
    expect(shape(model)).toEqual(['image', 'paragraph:new', 'paragraph:text']);
    expect(after.anchor.blockId).toBe(model.blocks[1].id);
    const enter = doc(image('i'), p('a', 'text'));
    splitBlock(enter, collapsed(at('i', 0)));
    expect(shape(enter)).toEqual(['image', 'paragraph:', 'paragraph:text']);
    const noted = doc(image('i'), p('a', 'text'));
    insertObject(noted, collapsed(at('i', 0)), { type: 'bookmark', name: 'here' });
    expect(shape(noted)).toEqual(['image', `paragraph:${OBJECT}`, 'paragraph:text']);
  });
});

describe('pasting several paragraphs', () => {
  const two = () => [makeBlock('paragraph'), makeBlock('paragraph')].map((b, i) => ({ ...b, runs: [{ text: `p${i + 1}` }] }));

  it('into a cell puts them in the cell as lines', () => {
    const model = doc(table('t', [['ab', 'c']]), p('z', 'end'));
    const after = insertBlocks(model, collapsed(at('t', 1, 0)), two());
    expect(shape(model)).toEqual(['table:ap1\np2b|c', 'paragraph:end']);
    expect(after.anchor).toEqual(at('t', 6, 0));
  });

  it('into a list makes them items where the caret is', () => {
    const model = doc(p('a', 'start'), list('l', ['one', 'two']));
    insertBlocks(model, collapsed(at('l', 3, 0)), two());
    expect(shape(model)).toEqual(['paragraph:start', 'list:one|p1|p2|two']);
  });

  it('a table into a list goes after the items before the caret', () => {
    const model = doc(list('l', ['one', 'two']), p('z', 'end'));
    insertBlocks(model, collapsed(at('l', 3, 0)), [{ ...makeBlock('table', { rows: 1, cols: 1 }) }]);
    expect(shape(model)).toEqual(['list:one', 'table:', 'list:two', 'paragraph:end']);
  });
});

function editing(model) {
  const surface = document.createElement('div');
  surface.contentEditable = 'true';
  document.body.replaceChildren(surface);
  const editor = new EditorController(surface, new Renderer(surface), { getSelection: () => null });
  editor.attach(model);
  return editor;
}

describe('while recording changes', () => {
  const recorded = (model) => model.blocks.flatMap((b) => b.runs ?? b.items.flatMap((i) => i.runs)).filter((r) => r.text).map((r) => [r.text, r.ins ? 'in' : r.del ? 'out' : 'as it was']);
  const start = () => {
    const model = doc(p('a', 'one two'));
    model.review.recording = true;
    const editor = editing(model);
    editor.selection = { anchor: at('a', 0), focus: at('a', 3) };
    return { model, editor };
  };

  it('Enter, a paste and an object over a selection keep the text marked as taken out', () => {
    for (const act of [
      (e) => e.handlers.splitBlock(),
      (e) => e.handlers.paste({ text: 'new' }),
      (e) => e.handlers.paste({ text: 'new\nmore' }),
      (e) => e.edit(() => insertObject(e.model, e.selection, { type: 'bookmark', name: 'b' })),
    ]) {
      const { model, editor } = start();
      act(editor);
      expect(recorded(model)).toContainEqual(['one', 'out']);
    }
  });

  it('pasted text is marked as put in', () => {
    for (const text of ['new', 'new\nmore']) {
      const { model, editor } = start();
      editor.handlers.paste({ text });
      expect(recorded(model)).toContainEqual(['new', 'in']);
    }
  });
});

describe('copying', () => {
  const copied = (model, anchor, focus) => {
    const editor = editing(model);
    editor.selection = { anchor, focus };
    return editor.handlers.copy()?.text;
  };

  it('takes only what is chosen, not the paragraphs it touches', () => {
    expect(copied(doc(p('a', 'one two three')), at('a', 4), at('a', 7))).toBe('two');
    expect(copied(doc(p('a', 'one two'), p('b', 'three four')), at('a', 4), at('b', 5))).toBe('two\n\nthree');
    expect(copied(doc(list('l', ['one', 'two', 'three'])), at('l', 1, 1), at('l', 2, 2))).toBe('wo\nth');
    expect(copied(doc(table('t', [['one two', 'b']])), at('t', 4, 0), at('t', 7, 0))).toBe('two');
  });

  it('cut and pasted back, text is as it was', () => {
    const model = doc(p('a', 'one two three'));
    const editor = editing(model);
    editor.selection = { anchor: at('a', 4), focus: at('a', 7) };
    const { html } = editor.handlers.copy();
    editor.handlers.deleteSelection();
    editor.handlers.paste({ html });
    expect(shape(model)).toEqual(['paragraph:one two three']);
  });
});

describe('a date field', () => {
  it('shows the day here, not the one in Greenwich', () => {
    vi.useFakeTimers();
    try {
      for (const hour of [0, 23]) {
        vi.setSystemTime(new Date(2026, 6, 15, hour, 30));
        expect(fieldText({ type: 'field', field: 'date' })).toBe('2026-07-15');
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a table changed whole', () => {
  const cell = (more) => ({ runs: [{ text: '' }], ...more });
  const number = (value) => cell({ runs: [{ text: String(value) }], value });
  const cells = (model, id = 't') => model.block(id).rows.map((r) => r.cells.map((c) => runsText(c.runs)));

  it('keeps its formulas on the cells they counted when a row or a column goes in or out', () => {
    const make = () => {
      const model = doc({ id: 't', kind: 'table', rows: [{ cells: [number(1), number(7)] }, { cells: [number(2), number(8)] }, { cells: [cell({ formula: 'sum <A1:A2>' }), cell({ formula: '<Table1.B1> * 2' })] }] });
      recalculate(model.blocks);
      return model;
    };
    const total = (model) => { recalculate(model.blocks); return cells(model).at(-1); };
    const rowAbove = make();
    insertRow(rowAbove, collapsed(at('t', 0, 0)), false);
    expect(total(rowAbove)).toEqual(['3', '14']);
    const rowGone = make();
    deleteRows(rowGone, collapsed(at('t', 0, 0)));
    expect(total(rowGone)[0]).toBe('2');
    expect(total(rowGone)[1]).toMatch(/faulty/);
    const column = make();
    insertColumn(column, collapsed(at('t', 0, 0)), false);
    expect(total(column)).toEqual(['', '3', '14']);
    const pasted = make();
    pasteRows(pasted, collapsed(at('t', 0, 2)), [[[{ text: '5' }], [{ text: '5' }]]]);
    expect(total(pasted)).toEqual(['8', '14']);
  });

  it('works out a long chain of formulas to its end', () => {
    const model = doc({ id: 't', kind: 'table', rows: [...Array.from({ length: 12 }, (_, i) => ({ cells: [cell({ formula: `<A${i + 2}> + 1` })] })), { cells: [number(1)] }] });
    recalculate(model.blocks);
    expect(cells(model)[0]).toEqual(['13']);
  });

  it('keeps a footnote and a recorded change in a cell whose number is recognised', () => {
    const noted = cell({ runs: [{ text: '1234.5' }, { text: OBJECT, object: { type: 'note', kind: 'foot', runs: [{ text: 'why' }] } }], format: { kind: 'number', decimals: 2 } });
    recogniseCell(noted);
    expect(noted.value).toBe(1234.5);
    expect(noted.runs.map((r) => r.object?.type ?? r.text)).toEqual(['1234.50', 'note']);
    const changed = cell({ runs: [{ text: '5', del: 'd1' }, { text: '6', ins: 'i1' }] });
    recogniseCell(changed);
    expect(changed.runs.map((r) => [r.text, r.del ?? r.ins])).toEqual([['5', 'd1'], ['6', 'i1']]);
  });

  it('sorts numbers by what they are worth', () => {
    const model = doc({ id: 't', kind: 'table', rows: ['1,234', '50', '€9'].map((text, i) => ({ cells: [cell({ runs: [{ text }], value: [1234, 50, 9][i] })] })) });
    sortRows(model, collapsed(at('t', 0, 0)));
    expect(cells(model).flat()).toEqual(['€9', '50', '1,234']);
  });

  it('joined with the next keeps a heading row of its own', () => {
    const model = doc(table('t', [['Name'], ['Ann']]), table('u', [['Town'], ['Rome']]), table('v', [['Name'], ['Bob']]));
    for (const id of ['t', 'u', 'v']) model.block(id).rows[0].header = true;
    mergeTables(model, collapsed(at('t', 0, 0)));
    mergeTables(model, collapsed(at('t', 0, 0)));
    expect(cells(model).flat()).toEqual(['Name', 'Ann', 'Town', 'Rome', 'Bob']);
    expect(model.block('t').rows.map((r) => !!r.header)).toEqual([true, false, false, false, false]);
  });

  it('cut in two starts no new page the first one started', () => {
    const model = doc({ ...table('t', [['a'], ['b']]), breakBefore: true, pageNumber: 3 });
    splitTable(model, collapsed(at('t', 0, 1)));
    expect(model.blocks.map((b) => !!b.breakBefore)).toEqual([true, false, false]);
  });

  it('made from text and back keeps the look, the links and the notes', () => {
    const note = { text: OBJECT, object: { type: 'note', kind: 'foot', runs: [{ text: 'why' }] } };
    const model = doc({ id: 'a', kind: 'paragraph', runs: [{ text: 'on' }, { text: 'e\ttw', bold: true }, { text: 'o', link: 'https://example.org' }, note] });
    const after = textToTable(model, [model.block('a')]);
    const made = model.blocks[0].rows[0].cells.map((c) => c.runs);
    expect(made[0]).toEqual([{ text: 'on' }, { text: 'e', bold: true }]);
    expect(made[1].map((r) => r.object?.type ?? r.text)).toEqual(['tw', 'o', 'note']);
    tableToText(model, after);
    expect(model.blocks[0].runs.some((r) => r.object?.type === 'note') && model.blocks[0].runs.some((r) => r.link)).toBe(true);
  });

  it('made from text loses no word past the widest table', () => {
    const model = doc(p('a', Array.from({ length: 70 }, (_, i) => `w${i}`).join('\t')));
    textToTable(model, [model.block('a')]);
    expect(cells({ block: () => model.blocks[0] })[0].join('\t').split('\t')).toHaveLength(70);
  });
});

describe('merging another copy', () => {
  it('keeps the tables, lists and pictures of this one, and no two blocks with one id', () => {
    const model = doc(p('a', 'same'), table('t', [['mine']]), list('l', ['only here']), p('z', 'end'));
    const other = { blocks: [{ kind: 'paragraph', runs: [{ text: 'same' }] }, table('t', [['theirs']]), { kind: 'paragraph', runs: [{ text: 'new' }] }, { ...p('z', 'end') }] };
    compareInto(model, other, 'merge');
    expect(shape(model)).toEqual(expect.arrayContaining(['table:mine', 'list:only here', 'paragraph:new']));
    const ids = model.blocks.map((b) => b.id);
    expect(ids.every(Boolean) && new Set(ids).size === ids.length).toBe(true);
  });
});
