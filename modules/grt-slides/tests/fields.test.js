// @vitest-environment jsdom

/** Insert › Field, slide names, vertical layouts, and how .odp, .pptx and .ppt keep them; LibreOffice checks the .odp. */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { SlidesModel, LAYOUTS } from '../src/js/model.js';
import { editMarkup, readEdit } from '../src/js/paragraphs.js';
import { writeOdp, readOdp } from '../src/js/core/formats/odp.js';
import { writePptx } from '../src/js/core/formats/pptx-write.js';
import { readPptx } from '../src/js/core/formats/pptx-read.js';
import { writePpt, readPpt } from '../src/js/core/formats/ppt.js';
import { makeField, fieldShown, localStamp } from '../src/js/core/formats/slide-fields.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { OBJECT } from '../src/js/core/editor/model.js';
import {
  oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert, pdfPages,
} from '../../../scripts/oracle.mjs';

const through = (entries) => decodeBlock(encodeBlock(entries));
const field = (kind, extra = {}) => ({ text: OBJECT, object: { ...makeField(kind), ...extra } });
const partText = (entries, name) => { const data = entries.find((e) => e.name === name).data; return typeof data === 'string' ? data : new TextDecoder().decode(data); };
const textOf = (element) => element.content.map((r) => (r.object ? `[${r.object.field}${r.object.fixed ? ' fixed' : ''}]` : r.text)).join('');

/** Two slides: the first named, with every field; the second with its number and name, and a vertical box. */
function fieldDeck() {
  const model = new SlidesModel();
  model.setCanvas({ w: 1280, h: 720 });
  const [first] = model.slides;
  model.renameSlide(first.id, 'Opening');
  model.addElement(first.id, {
    kind: 'text', x: 40, y: 40, w: 1200, h: 200,
    content: [{ text: 'N=' }, field('page'), { text: ' C=' }, field('pages'), { text: ' T=' }, field('slide-name'), { text: ' F=' }, field('filename'),
      { text: '\nD=' }, field('date', { fixed: '2020-03-04T05:06:07' }), { text: ' H=' }, field('time', { fixed: '2020-03-04T05:06:07' }), { text: ' V=' }, field('date')],
  });
  const second = model.addSlide();
  model.addElement(second.id, { kind: 'text', x: 40, y: 40, w: 1200, h: 100, content: [{ text: 'N=' }, field('page', {}), { text: ' T=' }, field('slide-name')] });
  model.addElement(second.id, { kind: 'text', x: 1000, y: 200, w: 120, h: 480, content: [{ text: 'Down the box' }], vertical: true });
  return model;
}

describe('fields on slides', () => {
  it('show their slide, the count, the name and the file', () => {
    const model = fieldDeck();
    model.path = '/home/someone/Talk.odp';
    const [one, two] = model.slides;
    const shown = (slide) => model.renderList(slide.id).filter((e) => e.kind === 'text').map((e) => e.content.map((r) => r.text).join(''));
    expect(shown(one)[0]).toBe(`N=1 C=2 T=Opening F=Talk.odp\nD=${new Date(2020, 2, 4).toLocaleDateString()} H=05:06:07 V=${new Date().toLocaleDateString()}`);
    expect(shown(two)[0]).toBe('N=2 T=Slide 2');
    // The model keeps the fields themselves.
    expect(one.elements[0].content.filter((r) => r.object).map((r) => r.object.field)).toEqual(['page', 'pages', 'slide-name', 'filename', 'date', 'time', 'date']);
  });

  it('are one character while their box is edited, and come back from the editor whole', () => {
    const model = fieldDeck();
    const element = model.slides[0].elements[0];
    const node = document.createElement('div');
    node.innerHTML = editMarkup(element, (object) => fieldShown(object, { number: 1, count: 2 }));
    const span = node.querySelector('.field');
    expect(span.getAttribute('contenteditable')).toBe('false');
    expect(span.dataset.shown).toBe('1');
    expect(span.textContent).toBe(OBJECT);
    expect(textOf({ content: readEdit(node).content })).toBe(textOf(element));
  });

  it('keep a fixed moment, and are cleaned when read from a file', () => {
    expect(makeField('date', { fixed: true, now: new Date(2026, 11, 24, 9, 5, 3) })).toEqual({ type: 'field', field: 'date', fixed: '2026-12-24T09:05:03' });
    expect(makeField('page', { fixed: true })).toEqual({ type: 'field', field: 'page' });
    expect(makeField('author')).toBeNull();
    expect(localStamp(new Date(2001, 0, 2, 3, 4, 5))).toBe('2001-01-02T03:04:05');
    const model = new SlidesModel({ slides: [{ elements: [{ kind: 'text', content: [
      { text: OBJECT, object: { type: 'field', field: 'date', fixed: 'not a date', script: 'x' } },
      { text: OBJECT, object: { type: 'field', field: 'nothing' } },
      { text: 'a' },
    ] }] }] });
    const runs = model.slides[0].elements[0].content;
    expect(runs[0].object).toEqual({ type: 'field', field: 'date' });
    expect(runs.map((r) => r.text).join('')).toBe(`${OBJECT}a`);
  });
});

describe('slide names and layouts', () => {
  it('are each slide’s own', () => {
    const model = new SlidesModel();
    const [first] = model.slides;
    const second = model.addSlide();
    model.renameSlide(first.id, '  Opening\u0007 ');
    expect(first.name).toBe('Opening');
    expect(() => model.renameSlide(second.id, 'Opening')).toThrow(/Another slide/);
    // A slide's own number as its name is no name at all.
    model.renameSlide(second.id, 'Slide 2');
    expect(second.name).toBeUndefined();
    model.renameSlide(first.id, '');
    expect(first.name).toBeUndefined();
    expect(() => model.renameSlide(second.id, 'Slide 1')).toThrow(/Another slide/);
    model.renameSlide(first.id, 'Opening');
    expect(model.duplicateSlide(first.id).name).toBeUndefined();
    expect(new SlidesModel({ slides: [{ name: '', elements: [] }, { name: 'x'.repeat(300), elements: [] }] }).slides.map((s) => s.name?.length)).toEqual([undefined, 100]);
  });

  it('write text down the boxes of the vertical layouts, and across again in the others', () => {
    const model = new SlidesModel();
    const [slide] = model.slides;
    for (const id of ['vTitleVText', 'vTitleTextChart', 'titleVText', 'titleTwoVText']) expect(LAYOUTS[id].places.some((p) => p[6])).toBe(true);
    model.setLayout(slide.id, 'vTitleVText');
    expect(slide.elements.map((e) => [e.placeholder, e.vertical])).toEqual([['title', true], ['body', true]]);
    model.setLayout(slide.id, 'titleVText');
    expect(slide.elements.map((e) => [e.placeholder, e.vertical])).toEqual([['title', undefined], ['body', true]]);
    model.setLayout(slide.id, 'titleContent');
    expect(slide.elements.every((e) => !e.vertical)).toBe(true);
  });
});

describe('the formats', () => {
  it('.odp keeps the fields, the names and the vertical box', () => {
    const json = { ...fieldDeck().toJSON(), fileName: 'Talk.odp' };
    const { entries } = writeOdp(json, new Map());
    const content = partText(entries, 'content.xml');
    expect(content).toContain('draw:name="Opening"');
    expect(content).toContain('<text:page-number>1</text:page-number>');
    expect(content).toContain('<text:page-count>2</text:page-count>');
    expect(content).toContain('<loext:page-name>Opening</loext:page-name>');
    expect(content).toContain('<text:file-name text:display="name-and-extension">Talk.odp</text:file-name>');
    expect(content).toContain('text:fixed="true" text:date-value="2020-03-04"');
    expect(content).toContain('style:writing-mode="tb-rl"');
    const back = readOdp(through(entries)).document;
    expect(back.slides.map((s) => s.name)).toEqual(['Opening', undefined]);
    expect(textOf(back.slides[0].elements[0])).toBe('N=[page] C=[pages] T=[slide-name] F=[filename]\nD=[date fixed] H=[time fixed] V=[date]');
    expect(back.slides[0].elements[0].content.find((r) => r.object?.field === 'time').object.fixed).toBe('2020-03-04T05:06:07');
    expect(back.slides[1].elements.map((e) => Boolean(e.vertical))).toEqual([false, true]);
  });

  it('.pptx keeps the number and the dates that follow the day, the names and the vertical box', () => {
    const { entries, losses } = writePptx({ ...fieldDeck().toJSON(), fileName: 'Talk.pptx' }, new Map());
    const slide = partText(entries, 'ppt/slides/slide1.xml');
    expect(slide).toContain('<p:cSld name="Opening">');
    expect(slide).toMatch(/<a:fld id="\{[0-9A-F-]+\}" type="slidenum">/);
    expect(slide).toContain('type="datetime1"');
    expect(slide).toContain('<a:t>Talk.pptx</a:t>');
    expect(losses.lines().join(' ')).toMatch(/Slide Title, Slide Count and File Name/);
    const back = readPptx(through(entries)).document;
    expect(back.slides[0].name).toBe('Opening');
    expect(textOf(back.slides[0].elements[0])).toBe(`N=[page] C=2 T=Opening F=Talk.pptx\nD=${new Date(2020, 2, 4).toLocaleDateString()} H=05:06:07 V=[date]`);
    expect(back.slides[1].elements.find((e) => e.vertical)?.content[0].text).toBe('Down the box');
  });

  it('.ppt writes each field as its text on its slide', () => {
    const { bytes } = writePpt({ ...fieldDeck().toJSON(), fileName: 'Talk.ppt' }, new Map());
    const back = readPpt(bytes).document;
    const texts = back.slides.flatMap((s) => s.elements.filter((e) => e.kind === 'text').map((e) => e.content.map((r) => r.text).join('')));
    expect(texts[0]).toContain('N=1 C=2 T=Opening F=Talk.ppt');
    expect(texts[1]).toBe('N=2 T=Slide 2');
    expect(texts.join('')).not.toContain(OBJECT);
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and the fields Slides writes', () => {
  let dir;
  beforeAll(() => { dir = scratch(); });
  afterAll(() => cleanup(dir));

  it('shows each slide’s number, name and the count, and keeps the vertical box', () => {
    const file = join(dir, 'Talk.odp');
    writeBlock(encodeBlock(writeOdp({ ...fieldDeck().toJSON(), fileName: 'Talk.odp' }, new Map()).entries), file);
    const pages = pdfPages(convert(file, 'pdf', join(dir, 'pdf')));
    expect(pages[0]).toContain('N=1 C=2 T=Opening F=Talk.odp');
    expect(pages[0]).toContain('H=05:06:07');
    expect(pages[1]).toContain('N=2 T=Slide 2');
    const again = readOdp(decodeBlock(readBlock(convert(file, 'odp', join(dir, 'odp'))))).document;
    expect(again.slides.map((s) => s.name)).toEqual(['Opening', undefined]);
    expect(textOf(again.slides[0].elements[0])).toBe('N=[page] C=[pages] T=[slide-name] F=[filename]\nD=[date fixed] H=[time fixed] V=[date]');
    expect(again.slides[1].elements.some((e) => e.vertical)).toBe(true);
  }, 120000);
});
