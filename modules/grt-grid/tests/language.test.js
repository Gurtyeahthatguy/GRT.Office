// @vitest-environment jsdom
// Tools › Language, Hyphenation, Automatic Spell Checking and AutoCorrect, in the controller, the view and ODS.

import { describe, it, expect, beforeEach } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { writeOds, readOds } from '../src/js/core/formats/ods.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { correctText, DEFAULT_OPTIONS, DEFAULT_REPLACEMENTS } from '../src/js/core/autocorrect.js';

let model;
let sheet;
const through = (entries) => decodeBlock(encodeBlock(entries));

beforeEach(() => {
  document.body.innerHTML = '<div id="grid"><div class="grid-column-header"></div><div class="grid-row-header"></div><div class="grid-body"></div></div>';
  model = new GridModel();
  sheet = new SheetController(model);
});

describe('For All Text', () => {
  it('sets the document language, which Undo takes back and ODS keeps', () => {
    sheet.setLanguage('it-IT');
    expect(model.language).toBe('it-IT');
    const ods = writeOds(model.exportJSON());
    const styles = ods.entries.find((e) => e.name === 'styles.xml').data;
    expect(styles).toContain('<style:default-style style:family="table-cell"><style:text-properties fo:language="it" fo:country="IT"/>');
    expect(readOds(through(ods.entries)).document.language).toBe('it-IT');
    sheet.step(-1);
    expect(model.language).toBe(null);
    sheet.setLanguage('nonsense');
    expect(model.language).toBe(null);
    sheet.setLanguage('zxx');
    expect(readOds(through(writeOds(model.exportJSON()).entries)).document.language).toBe('zxx');
  });
});

describe('Hyphenation', () => {
  it('is a look of the cells, drawn with hyphens and kept in ODS', async () => {
    sheet.setCell(0, 0, 'Precipitevolissimevolmente');
    sheet.setLanguage('it-IT');
    sheet.toggleLook('hyphenate');
    expect(sheet.styleAt(0, 0).hyphenate).toBe(true);
    const { GridView } = await import('../src/js/grid.js');
    const view = new GridView(document.getElementById('grid'), sheet);
    view.draw();
    const node = document.querySelector('.cell[data-row="0"][data-col="0"]');
    expect(node.style.hyphens).toBe('auto');
    expect(node.lang).toBe('it-IT');
    const back = readOds(through(writeOds(model.exportJSON()).entries)).document;
    const style = back.sheets[0].cells['0,0'].s;
    expect(back.styles[style].hyphenate).toBe(true);
  });
});

describe('Automatic Spell Checking', () => {
  it('underlines only the words the checker gave back, and asks for texts it has not seen', async () => {
    sheet.setCell(0, 0, 'good wrod here');
    sheet.setCell(1, 0, 'unchecked');
    const { GridView } = await import('../src/js/grid.js');
    const view = new GridView(document.getElementById('grid'), sheet);
    const wanted = [];
    view.spelling = { ranges: (t) => (t === 'good wrod here' ? [{ from: 5, to: 9 }] : undefined), want: (t) => wanted.push(t), language: () => 'en-US' };
    view.draw();
    const marked = document.querySelectorAll('.cell[data-row="0"][data-col="0"] .misspelt');
    expect([...marked].map((n) => n.textContent)).toEqual(['wrod']);
    expect(document.querySelector('.cell[data-row="0"][data-col="0"]').textContent).toBe('good wrod here');
    expect(wanted).toEqual(['unchecked']);
  });
});

describe('AutoCorrect while typing', () => {
  it('corrects text typed into a cell, never numbers or formulas', () => {
    const options = { ...DEFAULT_OPTIONS, capitalise: false };
    sheet.correct = (text) => (/^[='+\-@]/.test(text) ? text : correctText(text, options, DEFAULT_REPLACEMENTS));
    sheet.beginEdit('teh end (c)');
    sheet.commitEdit();
    expect(model.sheets[0].valueAt(0, 0)).toBe('the end ©');
    sheet.select(1, 0);
    sheet.beginEdit('=1+2');
    sheet.commitEdit();
    expect(model.sheets[0].valueAt(1, 0)).toBe(3);
    sheet.select(2, 0);
    sheet.beginEdit('ann');
    sheet.commitEdit();
    expect(model.sheets[0].valueAt(2, 0)).toBe('ann');
  });
});
