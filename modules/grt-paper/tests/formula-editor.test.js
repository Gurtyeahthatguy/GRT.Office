// @vitest-environment jsdom

/** The formula editor as LibreOffice Math's: its View, Format and Tools menus, the format each formula keeps, and the files that keep it. */

import { describe, it, expect, beforeEach } from 'vitest';
import { join } from 'node:path';
import { PaperModel, OBJECT } from '../src/js/core/editor/model.js';
import { cleanFormulaFormat, fullFormat, formattedMathml, formulaBoxStyle, formulaSettingsXml, readFormulaSettings } from '../src/js/core/formula-format.js';
import { formulaDialog, cleanEditorPrefs, keyName, editorMenus, sheetHtml, formatFromSheet } from '../src/js/core/formula-dialog.js';
import { formulaPackage, readFormulaFile } from '../src/js/core/formats/math-ml.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const MATH = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mi>x</mi><mo>=</mo><mfrac><mrow><mi>sin</mi><mn>2</mn></mrow><mtext>two</mtext></mfrac><mo>+</mo><munderover><mo>∑</mo><mi>i</mi><mi>n</mi></munderover><msup><mi>a</mi><mi>i</mi></msup></mrow></math>';
const FORMAT = {
  fonts: { variables: { family: 'DejaVu Sans', bold: true, italic: false }, text: { family: 'Noto Serif', italic: true } },
  size: 14, sizes: { text: 120, indexes: 50, operators: 150, limits: 40 },
  spacing: { fractionBar: 10, superscript: 30, left: 20, right: 20, top: 10, bottom: 5 },
  align: 'left', textMode: true,
};
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

describe('A formula\'s format', () => {
  it('keeps only what differs from LibreOffice Math\'s defaults', () => {
    expect(cleanFormulaFormat(null)).toBeNull();
    expect(cleanFormulaFormat(fullFormat({}))).toBeNull();
    expect(cleanFormulaFormat({ align: 'middle', size: 999, sizes: { text: 1 }, fonts: { numbers: { family: '<b>Bad;</b>' } } })).toEqual({ size: 96, sizes: { text: 5 }, fonts: { numbers: { family: 'bBadb', bold: false, italic: false } } });
    expect(cleanFormulaFormat(FORMAT)).toMatchObject({ align: 'left', textMode: true, size: 14 });
  });

  it('changes the MathML: fonts, slant and weight, sizes, bars, script shifts and text mode', () => {
    const out = formattedMathml(MATH, cleanFormulaFormat(FORMAT));
    expect(out).toMatch(/<mstyle scriptsizemultiplier="0.5" displaystyle="false">/);
    expect(out).toMatch(/<mi mathvariant="bold" fontfamily="DejaVu Sans">x<\/mi>/);
    expect(out).toMatch(/<mi mathvariant="normal">sin<\/mi>/);
    expect(out).toMatch(/<mtext mathvariant="italic" fontfamily="Noto Serif" mathsize="120%">two<\/mtext>/);
    expect(out).toMatch(/<mfrac linethickness="0.1em">/);
    expect(out).toMatch(/<mo mathsize="150%">∑<\/mo>/);
    expect(out).toMatch(/<munderover><mo mathsize="150%">∑<\/mo><mi mathsize="80%" mathvariant="bold" fontfamily="DejaVu Sans">i<\/mi>/);
    expect(out).toMatch(/<msup superscriptshift="0.54em">/);
    expect(formattedMathml(MATH, null)).toBe(MATH);
    expect(formattedMathml('not xml', FORMAT)).toBe('not xml');
    expect(formulaBoxStyle(cleanFormulaFormat(FORMAT))).toBe('font-size:14pt;padding:0.10em 0.20em 0.05em 0.20em;box-sizing:content-box');
    expect(formulaBoxStyle(null)).toBe('');
  });

  it('is written in settings.xml by LibreOffice Math\'s names, and read back', () => {
    const format = cleanFormulaFormat(FORMAT);
    const xml = formulaSettingsXml(format);
    expect(xml).toMatch(/<config:config-item config:name="Alignment" config:type="short">0<\/config:config-item>/);
    expect(xml).toMatch(/config:name="FontNameVariables" config:type="string">DejaVu Sans</);
    expect(xml).toMatch(/config:name="RelativeFontHeightIndices" config:type="short">50</);
    expect(xml).toMatch(/config:name="RelativeFractionBarLineWeight" config:type="short">10</);
    expect(xml).toMatch(/config:name="IsTextMode" config:type="boolean">true</);
    expect(readFormulaSettings(xml)).toEqual(format);
    expect(formulaSettingsXml(null)).toBeNull();
    expect(readFormulaSettings('<x/>')).toBeNull();
  });

  it('goes with the formula into .odt and .odf, and Word is told it is lost', () => {
    const format = cleanFormulaFormat(FORMAT);
    const object = { type: 'math', tex: 'x^2', mathml: MATH, format };
    const model = new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: OBJECT, object }] }] });
    expect(model.blocks[0].runs[0].object.format).toEqual(format);
    const written = writeOdt(model.toJSON(), new Map());
    expect(written.entries.map((e) => e.name)).toContain('Object 1/settings.xml');
    const back = readOdt(decodeBlock(encodeBlock(written.entries))).document;
    expect(back.blocks[0].runs.find((r) => r.object).object.format).toEqual(format);
    const odf = decodeBlock(encodeBlock(formulaPackage(object)));
    expect(readFormulaFile(odf.text('content.xml'), odf.text('settings.xml')).format).toEqual(format);
    expect([...writeDocx(model.toJSON(), new Map()).losses.counts.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/fonts, sizes and spacing of formulas/)]));
  });

  it.skipIf(!oracleAvailable())('is kept by LibreOffice Math', () => {
    const dir = scratch();
    try {
      const format = cleanFormulaFormat(FORMAT);
      const file = join(dir, 'f.odf');
      writeBlock(encodeBlock(formulaPackage({ type: 'math', tex: 'x^2', mathml: MATH, format })), file);
      const again = decodeBlock(readBlock(convert(file, 'odf', join(dir, 'again'))));
      expect(readFormulaSettings(again.text('settings.xml'))).toEqual(format);
      const model = new PaperModel({ blocks: [{ id: 'p1', kind: 'paragraph', style: 'body', runs: [{ text: OBJECT, object: { type: 'math', tex: 'x^2', mathml: MATH, format } }] }] });
      const doc = join(dir, 'f.odt');
      writeBlock(encodeBlock(writeOdt(model.toJSON(), new Map()).entries), doc);
      const read = readOdt(decodeBlock(readBlock(convert(doc, 'odt', join(dir, 'doc'))))).document;
      expect(read.blocks[0].runs.find((r) => r.object).object.format).toEqual(format);
    } finally {
      cleanup(dir);
    }
  });
});

describe('The editor\'s settings and menus', () => {
  it('are cleaned, and the menus show what is on', () => {
    const prefs = cleanEditorPrefs({ view: { zoom: 5000, sidebar: true }, userFormulas: [{ name: ' Area ', tex: '\\pi r^2' }, { name: '', tex: 'x' }], keys: { next: 'F8' } });
    expect(prefs.view).toEqual({ toolbar: true, status: true, sidebar: true, zoom: 800 });
    expect(prefs.userFormulas).toEqual([{ name: 'Area', tex: '\\pi r^2' }]);
    expect(prefs.keys).toMatchObject({ next: 'F8', previous: 'Shift+F4', update: 'F9' });
    const menus = editorMenus({ view: { ...prefs.view, zoom: 150 }, full: false, format: fullFormat({ textMode: true }), canImport: false, canStore: true });
    expect(Object.keys(menus)).toEqual(['View', 'Format', 'Tools']);
    expect(menus.View.find(([id]) => id === 'zoom150')[2]).toBe(true);
    expect(menus.Format.find(([id]) => id === 'textMode')[2]).toBe(true);
    expect(menus.Tools.find(([id]) => id === 'import')[3]).toBe(true);
    expect(keyName({ key: 'F4', shiftKey: true })).toBe('Shift+F4');
    expect(keyName({ key: 'a', ctrlKey: true })).toBe('Ctrl+A');
    expect(keyName({ key: 'Shift', shiftKey: true })).toBe('');
  });

  it('turn a sheet\'s fields into the format', () => {
    document.body.innerHTML = `<div>${sheetHtml('fonts', null, cleanEditorPrefs())}</div>`;
    expect(document.querySelectorAll('[data-fe^="font-"]')).toHaveLength(4);
    expect(formatFromSheet('sizes', { size: 0, 'rel-text': 100, 'rel-indexes': 70, 'rel-functions': 100, 'rel-operators': 100, 'rel-limits': 60 }, null)).toEqual({ sizes: { indexes: 70 } });
    expect(formatFromSheet('align', { align: 'right' }, { size: 10 })).toEqual({ size: 10, align: 'right' });
    expect(formatFromSheet('zoom', { zoom: 10 }, null)).toBeNull();
  });
});

describe('The editor', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="hidden"><div class="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div><button id="panel-cancel">Close</button><button id="panel-confirm" class="hidden">OK</button></div></div></div>`;
  });
  const click = (css) => document.querySelector(css).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const menuItem = async (menu, id) => { click(`[data-fe-menu="${menu}"]`); await tick(); click(`[data-fe-cmd="${id}"]`); await tick(); };

  it('sets the format from the Format menu, saves a user-defined formula and keeps the view', async () => {
    let stored = { view: { zoom: 100 } };
    const store = { get: () => stored, set: (p) => { stored = structuredClone(p); } };
    const pending = formulaDialog({ tex: 'a^2' }, { store });
    await tick();
    await menuItem('Format', 'fonts');
    expect(document.querySelector('.fe-sheet').classList.contains('hidden')).toBe(false);
    document.querySelector('[data-fe="bold-variables"]').checked = true;
    document.querySelector('[data-fe="font-text"]').value = 'Noto Sans';
    click('[data-sheet="ok"]');
    await menuItem('Format', 'align');
    document.querySelector('[data-fe="align"][value="right"]').checked = true;
    click('[data-sheet="default"]');
    await menuItem('Format', 'textMode');
    await menuItem('View', 'sidebar');
    expect(document.querySelector('.fe-main').classList.contains('fe-side')).toBe(true);
    await menuItem('View', 'zoom200');
    expect(document.querySelector('.fe-status').textContent).toMatch(/200%/);
    await menuItem('View', 'full');
    expect(document.querySelector('.panel').classList.contains('fe-full')).toBe(true);
    await menuItem('Tools', 'save');
    document.querySelector('[data-fe="name"]').value = 'Square';
    click('[data-sheet="ok"]');
    expect(document.querySelector('.fe-user-list').textContent).toMatch(/Square/);
    click('#panel-confirm');
    const result = await pending;
    expect(result).toMatchObject({ type: 'math', tex: 'a^2', format: { fonts: { variables: { bold: true, italic: true }, text: { family: 'Noto Sans' } }, align: 'right', textMode: true } });
    expect(stored.view).toMatchObject({ sidebar: true, zoom: 200 });
    expect(stored.userFormulas).toEqual([{ name: 'Square', tex: 'a^2' }]);
    expect(stored.defaultFormat).toMatchObject({ align: 'right' });
    expect(document.querySelector('.panel').classList.contains('fe-full')).toBe(false);
  });

  it('imports a formula with its format, and moves between places with the keys chosen in Customize', async () => {
    let stored = {};
    const store = { get: () => stored, set: (p) => { stored = structuredClone(p); } };
    const odf = decodeBlock(encodeBlock(formulaPackage({ type: 'math', tex: '\\frac{1}{2}', mathml: MATH, format: { align: 'left' } })));
    const pending = formulaDialog({}, { store, pickFormula: async () => ({ text: odf.text('content.xml'), settings: odf.text('settings.xml') }) });
    await tick();
    await menuItem('Tools', 'import');
    expect(document.querySelector('[data-field="tex"]').value).toBe('\\frac{1}{2}');
    await menuItem('Tools', 'customize');
    const box = document.querySelector('[data-fe="key-next"]');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true }));
    expect(box.value).toBe('F8');
    click('[data-sheet="ok"]');
    expect(stored.keys.next).toBe('F8');
    const area = document.querySelector('[data-field="tex"]');
    area.value = '<?> + <?>';
    area.setSelectionRange(0, 0);
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true }));
    expect([area.selectionStart, area.selectionEnd]).toEqual([0, 3]);
    click('#panel-confirm');
    const result = await pending;
    expect(result.format).toEqual({ align: 'left' });
  });

  it('leaves nothing listening on the shared panel once it is closed', async () => {
    let picks = 0;
    const pickFormula = async () => { picks += 1; return null; };
    const first = formulaDialog({ tex: 'a' }, { pickFormula });
    await tick();
    click('#panel-cancel');
    await first;
    const second = formulaDialog({ tex: 'b' }, { pickFormula });
    await tick();
    await menuItem('Tools', 'import');
    expect(picks).toBe(1);
    click('#panel-cancel');
    expect(await second).toBeNull();
  });
});
