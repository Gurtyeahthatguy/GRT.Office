// @vitest-environment jsdom
// Tools › Thesaurus and Tools › Language › Chinese and Hangul/Hanja Conversion on Grid's cells.

import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { SheetController } from '../src/js/controller.js';
import { gridMenus } from '../src/js/menus.js';

let calls;
let tools;
beforeAll(async () => {
  window.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === 'thesaurus_lookup') return args.word === 'quick' ? [{ pos: 'adj', words: ['fast', 'rapid (formal)'] }] : [];
        if (command === 'hanja_words') {
          const at = args.text.indexOf('한자');
          return at < 0 ? [] : [{ word: '한자', from: at, to: at + 2, choices: [{ text: '漢字', meaning: 'Chinese characters' }] }];
        }
        return null;
      },
    },
  };
  tools = await import('../src/js/language-tools.js');
});

function open(cells) {
  const model = new GridModel({ version: 1, sheets: [{ name: 'S', cells }] });
  return new SheetController(model, { onChange: () => {} });
}
// A window's own button, or the confirm button of a plain panel.
const press = async (id) => {
  const find = () => (id === 'ok' ? document.getElementById('panel-confirm') : document.querySelector(`[data-choice="${id}"]`));
  for (let i = 0; i < 40 && !find(); i += 1) await new Promise((r) => setTimeout(r, 5));
  find().click();
};

describe('Grid language tools', () => {
  beforeEach(() => {
    calls = [];
    document.body.innerHTML = `<div id="overlay" class="hidden"><div id="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div class="actions"><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div></div>`;
  });
  const toasts = [];
  const toast = (t) => toasts.push(t);

  it('take the thesaurus word from a one-word cell, or from the cursor while editing', () => {
    const sheet = open({ '0,0': { v: 'quick' }, '0,1': { v: 'two words' }, '0,2': { f: '=A1' }, '0,3': { v: 5 } });
    expect(tools.thesaurusTarget(sheet, null)).toMatchObject({ editing: false, word: 'quick' });
    for (const col of [1, 2, 3]) {
      sheet.select(0, col);
      expect(tools.thesaurusTarget(sheet, null)).toBe(null);
    }
    sheet.select(0, 1);
    sheet.beginEdit('two words');
    const input = document.createElement('input');
    input.value = 'two words';
    input.setSelectionRange(5, 5);
    expect(tools.thesaurusTarget(sheet, input)).toMatchObject({ editing: true, from: 4, to: 9, word: 'words' });
  });

  it('put the synonym chosen in the cell, with its capital, as one step', async () => {
    const sheet = open({ '0,0': { v: 'Quick' } });
    const done = tools.gridThesaurus({ sheet, input: null, lang: 'en-US', toast });
    for (let i = 0; i < 20 && !document.querySelector('[data-th-pick]'); i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(calls.map((c) => c[1].word)).toEqual(['Quick', 'quick']);
    document.querySelector('[data-th-pick="rapid"]').click();
    await press('replace');
    expect(await done).toBe(true);
    expect(sheet.sheet.valueAt(0, 0)).toBe('Rapid');
    sheet.step(-1);
    expect(sheet.sheet.valueAt(0, 0)).toBe('Quick');
  });

  it('convert Chinese in text cells only, keeping text that looks like a number as text', async () => {
    const sheet = open({ '0,0': { v: '汉字' }, '1,0': { v: '1,000' }, '2,0': { v: 7 }, '3,0': { f: '="汉"' }, '4,0': { v: '简体中文' } });
    sheet.selectRange(0, 0, 4, 0);
    const done = tools.gridChinese({ sheet, toast });
    await press('ok');
    expect(await done).toBe(true);
    expect([0, 1, 2, 4].map((r) => sheet.sheet.valueAt(r, 0))).toEqual(['漢字', '1,000', 7, '簡體中文']);
    expect(sheet.sheet.formulaAt(3, 0)).toBe('="汉"');
    expect(toasts.at(-1)).toBe('2 cell(s) converted');
    sheet.step(-1);
    expect(sheet.sheet.valueAt(4, 0)).toBe('简体中文');
  });

  it('convert Hangul to Hanja word by word, written as chosen', async () => {
    const sheet = open({ '0,0': { v: '한자 공부' }, '1,0': { v: 'nothing' } });
    const done = tools.gridHanja({ sheet, toast });
    document.querySelector('#panel-body [data-field="format"]').value = 'after';
    await press('ok');
    await press('replace');
    expect(await done).toBe(true);
    expect(sheet.sheet.valueAt(0, 0)).toBe('한자(漢字) 공부');
    expect(toasts.at(-1)).toBe('1 word(s) converted');
  });

  it('are in the Tools menu as Calc has them', () => {
    const sheet = open({});
    const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
    const tools = gridMenus({ sheet: () => sheet, actions: any, toast }).find((m) => m.label === 'Tools').items;
    expect(tools.find((i) => i.label === 'Thesaurus…')?.shortcut).toBe('Ctrl+F7');
    const language = tools.find((i) => i.label === 'Language').items.filter((i) => i !== 'separator').map((i) => i.label);
    expect(language).toEqual(['For All Text…', 'Hyphenation', 'Chinese Conversion…', 'Hangul/Hanja Conversion…']);
  });
});
