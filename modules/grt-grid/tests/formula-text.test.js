/** Formulas written back as text, after a copy, a sort, a rename or a row put in. */

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { parse } from '../src/js/parser/parser.js';
import { print } from '../src/js/engine/recalc.js';

const open = (document) => new SheetController(new GridModel(document));

describe('a formula written back from its tree', () => {
  it('keeps the brackets its meaning needs', () => {
    for (const text of [
      '=-(A1+B1)', '=(A1+B1)%', '=-(A1^2)', '=(A1&"x")%', '=(A1=1)=(B1=2)', '=1>(2>3)', '=A1<>(B1<>C1)', '=A1-(B1-C1)',
      '=-(A1=B1)', '=2^(3^2)', '=(A1*B1)%%',
    ]) {
      const { ast, error } = parse(text);
      expect(error).toBeNull();
      const back = parse(print(ast));
      expect(back.ast, text).toEqual(ast);
    }
  });

  it('adds no brackets where none are needed', () => {
    for (const text of ['=-A1+B1', '=-A1^2', '=A1%*2', '=A1=1=B1', '=A1+B1+C1', '=--A1']) expect(`=${print(parse(text).ast)}`).toBe(text);
  });

  it('keeps its value when it is filled down', () => {
    const s = open();
    s.setCell(0, 0, '1'); s.setCell(0, 1, '2'); s.setCell(1, 0, '3'); s.setCell(1, 1, '4');
    s.setCell(0, 2, '=-(A1+B1)');
    s.selectRange(0, 2, 1, 2);
    s.fillDown();
    expect(s.sheet.formulaAt(1, 2)).toBe('=-(A2+B2)');
    expect(s.sheet.valueAt(1, 2)).toBe(-7);
  });

  it('keeps text in an array constant that starts with a number sign', () => {
    const { ast } = parse('={"#abc",#N/A,1}');
    expect(print(ast)).toBe('{"#abc",#N/A,1}');
  });
});

describe('a sheet whose name holds an apostrophe', () => {
  it('is read and written with the apostrophe doubled', () => {
    const { ast, error } = parse("='It''s'!A1");
    expect(error).toBeNull();
    expect(ast.sheet).toBe("It's");
    expect(print(ast)).toBe("'It''s'!A1");
  });

  it('is still found by the formulas after a rename', () => {
    const s = open();
    s.setCell(0, 0, '5');
    const first = s.sheetId;
    s.addSheet();
    s.setCell(0, 0, `=${s.model.sheetById(first).name}!A1*2`);
    s.renameSheet(first, "It's");
    s.recalculateHard();
    expect(s.sheet.valueAt(0, 0)).toBe(10);
  });

  it('quotes a name that looks like a cell', () => {
    expect(print(parse("='Q1'!A1").ast)).toBe("'Q1'!A1");
  });
});

describe('names with letters outside English', () => {
  it('are read in formulas', () => {
    const s = open({ version: 1, type: 'grid', sheets: [{ id: 'sh1', name: 'Città', cells: { '0,0': { v: 4 }, '1,0': { f: '=Città!A1+QUANTITÀ' } } }], styles: {}, names: { 'QUANTITÀ': '=3' } });
    s.recalculateHard();
    expect(s.sheet.valueAt(1, 0)).toBe(7);
  });
});
