// @vitest-environment jsdom

/** Linked frames, title pages, phonetic guides and watermarks: kept by the model, drawn, and kept through .odt as LibreOffice keeps them. */

import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { PaperModel, slotFor, titlePages, OBJECT } from '../src/js/core/editor/model.js';
import { Renderer } from '../src/js/core/editor/render.js';
import { cleanTextDrawings, frameChain, chainHead, flowChains } from '../src/js/core/editor/drawings.js';
import { cleanWatermark, watermarkElement } from '../src/js/core/editor/watermark.js';
import { phoneticParts, phoneticRuns, phoneticRange } from '../src/js/phonetic.js';
import { writeOdt } from '../src/js/core/formats/odt-write.js';
import { readOdt } from '../src/js/core/formats/odt-read.js';
import { writeDocx } from '../src/js/core/formats/docx-write.js';
import { readDocx } from '../src/js/core/formats/docx-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const odt = (json) => readOdt(decodeBlock(encodeBlock(writeOdt(json, new Map()).entries)));
const text = (data) => (typeof data === 'string' ? data : new TextDecoder().decode(data));
const unzip = (json, name) => text(writeOdt(json, new Map()).entries.find((e) => e.name === name).data);
const frame = (id, extra = {}) => ({ id, kind: 'shape', shape: 'rectangle', x: 0, y: 0, w: 120, h: 40, frame: true, name: 'Frame', anchor: { type: 'char' }, wrap: 'optimal', ...extra });
const body = (text, extra = {}) => ({ kind: 'paragraph', style: 'body', runs: [{ text }], ...extra });

describe('linked frames', () => {
  const linked = () => new PaperModel({
    blocks: [{ id: 'p1', ...body('Text') }],
    drawings: [frame('f1', { text: 'One two three four five six seven eight nine ten', chain: 'f2' }), frame('f2', { name: 'Frame' }), frame('f3', { text: 'own words' })],
  });

  it('keep a link only to an empty frame that nothing else runs into, and never in a loop', () => {
    const blocks = [{ id: 'p1' }];
    const kept = (list) => Object.fromEntries(cleanTextDrawings(list, blocks).map((o) => [o.id, o.chain ?? null]));
    expect(kept([frame('a', { chain: 'b' }), frame('b')])).toEqual({ a: 'b', b: null });
    expect(kept([frame('a', { chain: 'b' }), frame('b', { text: 'full' })])).toEqual({ a: null, b: null });
    expect(kept([frame('a', { chain: 'c' }), frame('b', { chain: 'c' }), frame('c')])).toEqual({ a: 'c', b: null, c: null });
    expect(kept([frame('a', { chain: 'b' }), frame('b', { chain: 'a' })]).a === null || kept([frame('a', { chain: 'b' }), frame('b', { chain: 'a' })]).b === null).toBe(true);
    expect(kept([frame('a', { chain: 'missing' })])).toEqual({ a: null });
    const list = linked().drawings;
    expect(frameChain(list, 'f1').map((o) => o.id)).toEqual(['f1', 'f2']);
    expect(chainHead(list, 'f2')).toBe('f1');
  });

  it('pass on to the next frame the words the first cannot hold', () => {
    const model = linked();
    const surface = document.createElement('div');
    new Renderer(surface).draw(model);
    const one = surface.querySelector('[data-id="f1"] .drawing-text');
    // jsdom lays nothing out, so a height is given: a box holds 20 characters.
    const measure = (box) => {
      Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 20 });
      Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => box.textContent.length });
    };
    measure(one);
    flowChains(surface, model.drawings);
    const two = surface.querySelector('[data-id="f2"] .drawing-text');
    expect(one.textContent).toBe('One two three four');
    expect(two.textContent).toBe('five six seven eight nine ten');
  });

  it('are written as LibreOffice links them, each frame named once', () => {
    const json = linked().toJSON();
    const content = unzip(json, 'content.xml');
    expect(content).toMatch(/draw:name="Frame"[^>]*>\s*<draw:text-box draw:chain-next-name="Frame2">/);
    expect(content).toMatch(/draw:name="Frame2"/);
    const back = odt(json).document.drawings;
    expect(back.find((o) => o.text?.startsWith('One')).chain).toBe(back.find((o) => o.name === 'Frame2').id);
    expect([...writeDocx(json).losses.counts.keys()]).toEqual(expect.arrayContaining([expect.stringMatching(/Linked frames/)]));
  });

  it.skipIf(!oracleAvailable())('are kept linked by LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'frames.odt');
      writeBlock(encodeBlock(writeOdt(linked().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document.drawings;
      const head = back.find((o) => o.text?.startsWith('One'));
      expect(head.chain).toBeTruthy();
      expect(back.find((o) => o.id === head.chain).text ?? '').toBe('');
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

describe('title pages', () => {
  const titled = () => new PaperModel({
    page: { running: { header: { default: { text: 'Report', align: 'center' } }, footer: { default: { text: 'Page {page}', align: 'center' } } } },
    blocks: [
      { id: 't1', ...body('The Title'), titlePage: true },
      { id: 'b1', ...body('Chapter one'), breakBefore: true, pageNumber: 1 },
      { id: 'b2', ...body('Not a title page'), titlePage: true },
    ],
  });

  it('are kept on blocks that start a page, and take the first page\'s empty header', () => {
    const model = titled();
    expect(model.block('t1').titlePage).toBe(true);
    expect(model.block('b2').titlePage).toBeUndefined();
    expect(titlePages(['t1', 'b1', null], model)).toEqual([true, false, false]);
    expect(slotFor(model.page.running, 'header', 1, 2, 1, true)).toBe(null);
    expect(slotFor(model.page.running, 'header', 2, 2, 1, false).text).toBe('Report');
  });

  it('are written with Writer\'s First Page style and read back', () => {
    const json = titled().toJSON();
    expect(unzip(json, 'styles.xml')).toMatch(/<style:master-page style:name="First_20_Page" style:display-name="First Page" style:page-layout-name="Mpm1" style:next-style-name="Standard"/);
    expect(unzip(json, 'content.xml')).toMatch(/style:master-page-name="First_20_Page"/);
    const back = odt(json).document;
    expect(back.blocks[0].titlePage).toBe(true);
    expect(back.blocks[1]).toMatchObject({ breakBefore: true, pageNumber: 1 });
    expect(back.page.running.header.default.text).toBe('Report');
    const docx = text(writeDocx(json).entries.find((e) => e.name === 'word/document.xml').data);
    expect(docx).toMatch(/<w:titlePg\/>/);
  });

  it.skipIf(!oracleAvailable())('are kept by LibreOffice, the title page without a header', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'title.odt');
      writeBlock(encodeBlock(writeOdt(titled().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.blocks[0].titlePage).toBe(true);
      expect(back.page.running.header.default.text).toBe('Report');
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

describe('phonetic guides', () => {
  const ruby = { type: 'ruby', base: '漢字', text: 'かんじ' };
  const guided = () => new PaperModel({ blocks: [{ id: 'p', kind: 'paragraph', style: 'body', runs: [{ text: 'Read ' }, { text: OBJECT, object: ruby }, { text: ' aloud' }] }] });

  it('turn words into guided characters and back', () => {
    const parts = phoneticParts([{ text: '日本 語', bold: true }]);
    expect(parts.map((p) => p.base ?? p.keep.text)).toEqual(['日本', ' ', '語']);
    parts[0].text = 'にほん';
    const runs = phoneticRuns(parts, { position: 'below' });
    expect(runs[0]).toMatchObject({ bold: true, object: { type: 'ruby', base: '日本', text: 'にほん', position: 'below' } });
    expect(runs.slice(1).map((r) => r.text).join('')).toBe(' 語');
    const model = guided();
    expect(phoneticRange(model, { anchor: { blockId: 'p', offset: 6 }, focus: { blockId: 'p', offset: 6 } })).toMatchObject({ from: 5, to: 6 });
    expect(phoneticRange(model, { anchor: { blockId: 'p', offset: 1 }, focus: { blockId: 'p', offset: 1 } })).toMatchObject({ from: 0, to: 4 });
  });

  it('are drawn as ruby over the base text', () => {
    const surface = document.createElement('div');
    new Renderer(surface).draw(guided());
    expect(surface.querySelector('ruby').textContent).toBe('漢字かんじ');
    expect(surface.querySelector('ruby rt').textContent).toBe('かんじ');
  });

  it('go through .odt and .docx', () => {
    const json = guided().toJSON();
    expect(unzip(json, 'content.xml')).toMatch(/<text:ruby text:style-name="Ru1"><text:ruby-base>漢字<\/text:ruby-base><text:ruby-text>かんじ<\/text:ruby-text><\/text:ruby>/);
    expect(odt(json).document.blocks[0].runs[1].object).toEqual(ruby);
    const back = readDocx(decodeBlock(encodeBlock(writeDocx(json).entries))).document;
    expect(back.blocks[0].runs.find((r) => r.object)?.object).toEqual(ruby);
  });

  it.skipIf(!oracleAvailable())('are kept by LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'ruby.odt');
      writeBlock(encodeBlock(writeOdt(guided().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.blocks[0].runs.find((r) => r.object)?.object).toEqual(ruby);
      const word = readDocx(decodeBlock(readBlock(convert(file, 'docx:MS Word 2007 XML', join(dir, 'docx'))))).document;
      expect(word.blocks[0].runs.find((r) => r.object)?.object).toMatchObject({ base: '漢字', text: 'かんじ' });
    } finally {
      cleanup(dir);
    }
  }, 180000);
});

describe('a watermark', () => {
  const marked = () => new PaperModel({ page: { watermark: { text: 'DRAFT', angle: 45, transparency: 60, color: '#FF0000' } }, blocks: [body('Words')] });

  it('is cleaned, and drawn turned and pale in the middle of a page', () => {
    expect(cleanWatermark({ text: '  ' })).toBe(null);
    expect(cleanWatermark({ text: 'X', angle: 400, transparency: 300, color: 'red' })).toEqual({ text: 'X', angle: 0, transparency: 100, color: '#c0c0c0' });
    expect(cleanWatermark({ text: 'X', angle: -45 }).angle).toBe(315);
    expect(marked().page.watermark).toEqual({ text: 'DRAFT', angle: 45, transparency: 60, color: '#ff0000' });
    const mark = watermarkElement(marked().page.watermark, { left: '105mm', top: '148.5mm', width: 210, height: 297 });
    expect(mark.style.transform).toBe('translate(-50%, -50%) rotate(-45deg)');
    expect(Number(mark.style.opacity)).toBeCloseTo(0.4);
  });

  it('is written as Writer\'s watermark and read back', () => {
    const json = marked().toJSON();
    const styles = unzip(json, 'styles.xml');
    expect(styles).toMatch(/<style:header><text:p text:style-name="Header"><draw:custom-shape [^>]*draw:name="PowerPlusWaterMarkObject1"/);
    expect(styles).toMatch(/draw:fill-color="#ff0000" draw:opacity="40%"/);
    expect(odt(json).document.page.watermark).toEqual({ text: 'DRAFT', font: 'Liberation Sans', angle: 45, transparency: 60, color: '#ff0000' });
    expect(odt(json).document.page.running.header.default).toBe(null);
  });

  it.skipIf(!oracleAvailable())('is kept by LibreOffice', () => {
    const dir = scratch();
    try {
      const file = join(dir, 'mark.odt');
      writeBlock(encodeBlock(writeOdt(marked().toJSON(), new Map()).entries), file);
      const back = readOdt(decodeBlock(readBlock(convert(file, 'odt', join(dir, 'again'))))).document;
      expect(back.page.watermark).toMatchObject({ text: 'DRAFT', angle: 45, transparency: 60, color: '#ff0000' });
    } finally {
      cleanup(dir);
    }
  }, 180000);
});
