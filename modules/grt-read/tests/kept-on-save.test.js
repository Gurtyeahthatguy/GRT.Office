/** What a PDF had and a save must keep, or must not carry along: links, layers, metadata of its parts, pages with a turn of their own. */

import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFString, PDFRef } from 'pdf-lib';
import * as pdfjs from '../src/vendor/pdf.mjs';
import { DocumentModel } from '../src/js/document-model.js';
import { buildBytesFromPlan } from '../src/js/save.js';
import { UndoStack } from '../src/js/core/undo.js';
import { contains } from './helpers.js';

const N = (name) => PDFName.of(name);
const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const build = (model, options = {}) => buildBytesFromPlan(model, model.buildPlan(), { audit: false, ...options });

async function pagesOf(count, change = () => {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i += 1) doc.addPage([600, 800]).drawText(`PAGE${i + 1}`, { x: 50, y: 700, size: 20 });
  await change(doc, doc.context);
  return doc.save({ useObjectStreams: false });
}

/** Adds a link on a page. */
function link(doc, index, entries) {
  const annot = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 600, 150, 620], ...entries }));
  doc.getPage(index).node.addAnnot(annot);
}

/** Which page of a saved file each link of its first page leads to, from 0. */
async function targets(bytes) {
  const doc = await PDFDocument.load(bytes);
  const refs = doc.getPages().map((page) => page.ref.toString());
  const annots = doc.getPage(0).node.lookup(N('Annots'));
  return (annots instanceof PDFArray ? annots.asArray() : []).map((entry) => {
    const annot = doc.context.lookup(entry);
    const dest = annot.lookup(N('Dest')) ?? annot.lookup(N('A'))?.lookup(N('D'));
    return dest instanceof PDFArray && dest.get(0) instanceof PDFRef ? refs.indexOf(dest.get(0).toString()) : null;
  });
}

async function open(bytes) {
  return pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
}

/** Where a piece of text is on a page as seen, in fractions from the top left, and how it is turned. */
async function seenAt(bytes, text) {
  const doc = await open(bytes);
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const item = (await page.getTextContent()).items.find((i) => i.str.includes(text));
  await doc.loadingTask.destroy();
  if (!item) return null;
  const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
  const turned = (Math.atan2(item.transform[1], item.transform[0]) * 180) / Math.PI - page.rotate;
  return { x: x / viewport.width, y: y / viewport.height, turned: Math.round(((turned % 360) + 360) % 360) };
}

describe('links to the pages of the document', () => {
  const linked = (entries) => pagesOf(3, (doc) => { link(doc, 0, entries(doc)); });
  const toThird = (doc) => ({ Dest: [doc.getPage(2).ref, N('Fit')] });

  it('still lead there when pages are stamped, numbered or redacted', async () => {
    const source = await linked(toThird);
    const model = () => new DocumentModel(source, 3);
    expect(await targets(await build(model()))).toEqual([2]);
    expect(await targets(await build(model(), { watermark: { text: 'DRAFT' } }))).toEqual([2]);
    const covered = model();
    covered.addMark(2, 'redact', { x: 0, y: 0, width: 1, height: 0.2 });
    expect(await targets(await build(covered))).toEqual([2]);
  });

  it('a link to a named place, as LaTeX writes them, still leads there', async () => {
    const byName = await linked((doc) => {
      const dest = doc.context.register(doc.context.obj({ D: [doc.getPage(2).ref, N('Fit')] }));
      doc.catalog.set(N('Names'), doc.context.obj({ Dests: { Kids: [{ Limits: [PDFString.of('a'), PDFString.of('z')], Names: [PDFString.of('section.3'), dest] }] } }));
      return { A: { S: 'GoTo', D: PDFString.of('section.3') } };
    });
    expect(await targets(await build(new DocumentModel(byName, 3)))).toEqual([2]);
    const old = await linked((doc) => {
      doc.catalog.set(N('Dests'), doc.context.obj({ chap: [doc.getPage(1).ref, N('Fit')] }));
      return { Dest: N('chap') };
    });
    const model = new DocumentModel(old, 3);
    expect(await targets(await build(model))).toEqual([1]);
    model.deletePage(1);
    expect(await targets(await build(model))).toEqual([]);
  });
});

describe('what a page carries beside its content', () => {
  it('the metadata of its pictures and pages does not reach the saved file', async () => {
    const source = await pagesOf(1, (doc, context) => {
      const xmp = (text) => context.register(context.stream(latin1(text), { Type: 'Metadata', Subtype: 'XML' }));
      const { node } = doc.getPage(0);
      node.set(N('Metadata'), xmp('<x:xmpmeta>PAGEAUTHOR</x:xmpmeta>'));
      node.set(N('PieceInfo'), context.obj({ InDesign: { Private: PDFString.of('/home/PRIVATEPATH') } }));
      node.newXObject('Im', context.register(context.stream(latin1('12345'), { Type: 'XObject', Subtype: 'Image', Width: 5, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Metadata: xmp('PICTUREAUTHOR') })));
      node.Resources().set(N('Properties'), context.obj({ MC0: { Metadata: xmp('PASSAGEAUTHOR') } }));
    });
    const out = await build(new DocumentModel(source, 1));
    for (const word of ['PAGEAUTHOR', 'PRIVATEPATH', 'PICTUREAUTHOR', 'PASSAGEAUTHOR']) expect(contains(out, word)).toBe(false);
    expect(contains(out, '12345')).toBe(true);
  });

  it('a layer the PDF keeps hidden stays hidden', async () => {
    const source = await pagesOf(1, (doc, context) => {
      const layer = (name) => context.register(context.obj({ Type: 'OCG', Name: PDFString.of(name) }));
      const [on, off] = [layer('Shown'), layer('Hidden')];
      doc.getPage(0).node.Resources().set(N('Properties'), context.obj({ L0: on, L1: off }));
      doc.catalog.set(N('OCProperties'), context.obj({ OCGs: [on, off], D: { Order: [on, off], OFF: [off] } }));
    });
    const doc = await open(await build(new DocumentModel(source, 1)));
    const config = await doc.getOptionalContentConfig();
    const groups = [...config].map(([, group]) => [group.name, group.visible]);
    await doc.loadingTask.destroy();
    expect(groups.sort()).toEqual([['Hidden', false], ['Shown', true]]);
  });

  it('files attached to a page do not reach a clean copy', async () => {
    const source = await pagesOf(1, (doc, context) => {
      const file = context.register(context.stream(latin1('ATTACHEDDATA'), { Type: 'EmbeddedFile' }));
      doc.getPage(0).node.set(N('AF'), context.obj([{ Type: 'Filespec', EF: { F: file } }]));
    });
    expect(contains(await build(new DocumentModel(source, 1), { clean: true }), 'ATTACHEDDATA')).toBe(false);
  });
});

describe('pages with a turn or a box of their own', () => {
  const at = (rotate, crop = null) => pagesOf(1, (doc, context) => {
    doc.getPage(0).node.set(N('Rotate'), context.obj(rotate));
    if (crop) doc.getPage(0).node.set(N('CropBox'), context.obj(crop));
  });

  it('page numbers and added text stand where they are seen, upright', async () => {
    for (const rotate of [0, 90, 180, 270, -90]) {
      const model = new DocumentModel(await at(rotate, [100, 100, 500, 700]), 1);
      model.addMark(0, 'text', { x: 0.5, y: 0.25, width: 0.3, height: 0.1 }, { text: 'ADDED', size: 10 });
      const out = await build(model, { pageNumbers: { start: 7, format: 'No.{n}', position: 'bottom-right' }, watermark: { text: 'WATER' } });
      const number = await seenAt(out, 'No.7');
      expect(number).toMatchObject({ turned: 0 });
      expect(number.x).toBeGreaterThan(0.8);
      expect(number.x).toBeLessThan(1);
      expect(number.y).toBeGreaterThan(0.9);
      expect(number.y).toBeLessThan(1);
      const added = await seenAt(out, 'ADDED');
      expect(added.turned).toBe(0);
      expect(added.x).toBeCloseTo(0.5, 1);
      expect(added.y).toBeCloseTo(0.27, 1);
      const water = await seenAt(out, 'WATER');
      expect(water.x).toBeGreaterThan(0);
      expect(water.turned).toBeGreaterThan(20);
      expect(water.turned).toBeLessThan(70);
    }
  });

  it('a crop trims the sides as seen, and never shows more than the PDF did', async () => {
    const model = new DocumentModel(await at(90, [100, 100, 500, 700]), 1);
    model.cropPages([0], { top: 0.1, bottom: 0, left: 0, right: 0.5 });
    const box = (await PDFDocument.load(await build(model))).getPage(0).getCropBox();
    // Turned a quarter clockwise, the top as seen is the page's left and its right is the page's top.
    expect(box).toEqual({ x: 140, y: 100, width: 360, height: 300 });
    model.rotatePage(0, 90);
    expect((await PDFDocument.load(await build(model))).getPage(0).getCropBox()).toEqual(box);
  });
});

describe('two pages that share one list', () => {
  it('a note on one is not on the other', async () => {
    const source = await pagesOf(2, (doc, context) => {
      const shared = context.register(context.obj([]));
      for (const page of doc.getPages()) page.node.set(N('Annots'), shared);
    });
    const model = new DocumentModel(source, 2);
    model.addMark(0, 'note', { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, { text: 'one' });
    const out = await PDFDocument.load(await build(model));
    const count = (i) => { const list = out.getPage(i).node.lookup(N('Annots')); return list instanceof PDFArray ? list.size() : 0; };
    expect([count(0), count(1)]).toEqual([1, 0]);
  });
});

describe('undo of an append', () => {
  it('redone, the pages added can be saved again', async () => {
    const model = new DocumentModel(await pagesOf(1), 1);
    const undo = new UndoStack(model);
    undo.do(() => model.appendSource(new Uint8Array([]), 1));
    model.sources[1].bytes = await pagesOf(1);
    undo.undo();
    undo.redo();
    expect((await PDFDocument.load(await build(model))).getPageCount()).toBe(2);
    undo.undo();
    expect(model.sources).toHaveLength(1);
  });
});

void PDFDict;
