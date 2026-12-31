// @vitest-environment jsdom
/** What a covering box takes away beyond the words under it is counted, said, and asked about before a file is written. */

import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { DocumentModel } from '../src/js/document-model.js';
import { buildBytesFromPlan } from '../src/js/save.js';
import { deepText } from './helpers.js';
import { S, toasts, boot, el, wait, until, calls, panel, title, choose, thumbs, UNASKED } from './program.js';

const N = (name) => PDFName.of(name);
const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const PLACED = 'q 200 0 0 100 100 400 cm /Im Do Q';

/** A 600 by 800 page showing a picture from 100, 400 to 300, 500: on the page, in a form, in a tile, or written in the page itself. */
async function scan(where = 'page', change = () => {}) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const stream = (text, dict = {}) => context.register(context.stream(latin1(text), dict));
  const image = stream('PIXELSOFTHECOVEREDPICTURE', { Type: 'XObject', Subtype: 'Image', Width: 5, Height: 5, ColorSpace: 'DeviceGray', BitsPerComponent: 8 });
  const page = doc.addPage([600, 800]);
  const own = { XObject: { Im: image } };
  const [content, resources] = {
    page: [PLACED, own],
    form: ['/Fm Do', { XObject: { Fm: stream(PLACED, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: own }) } }],
    tile: ['/Pattern cs /P scn 0 0 600 800 re f', { Pattern: { P: stream(PLACED, { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 600, 800], XStep: 600, YStep: 800, Resources: own }) } }],
    inline: ['q 200 0 0 100 100 400 cm BI /W 5 /H 5 /CS /G /BPC 8 ID PIXELSOFTHECOVEREDPICTURE EI Q', {}],
  }[where];
  page.node.set(N('Contents'), stream(content));
  page.node.set(N('Resources'), context.obj(resources));
  await change(doc);
  return doc.save({ useObjectStreams: false });
}

/** A box given in points from the bottom left, as the fractions a mark holds. */
const box = (x, y, width, height) => ({ x: x / 600, y: (800 - y - height) / 800, width: width / 600, height: height / 800 });

async function covering(bytes, rect) {
  const model = new DocumentModel(bytes, 1);
  model.addMark(0, 'redact', rect);
  let pictures = [];
  const out = await buildBytesFromPlan(model, model.buildPlan(), { audit: false, onPictures: (list) => { pictures = list; } });
  return { pictures, left: deepText(out).includes('PIXELSOFTHECOVEREDPICTURE') };
}

describe('a picture under a box', () => {
  for (const where of ['page', 'form', 'tile', 'inline']) {
    it(`goes whole and is counted when only part of it is covered: ${where}`, async () => {
      expect(await covering(await scan(where), box(150, 420, 40, 20))).toEqual({ pictures: [{ page: 1, count: 1 }], left: false });
    });
    it(`goes and is not counted when all of it is covered: ${where}`, async () => {
      expect(await covering(await scan(where), box(90, 390, 220, 120))).toEqual({ pictures: [], left: false });
    });
    it(`stays when the box is elsewhere: ${where}`, async () => {
      expect(await covering(await scan(where), box(150, 100, 40, 20))).toEqual({ pictures: [], left: true });
    });
  }
});

/** Opens a PDF and covers part of its picture as a person does. */
async function cover(bytes, options = {}) {
  await boot({ files: { '/d/a.pdf': bytes }, first: '/d/a.pdf', settings: UNASKED, ...options });
  await until(() => thumbs() === 1);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true }));
  const page = document.querySelector('#pages .page');
  page.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 800 });
  const mouse = (type, x, y) => page.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
  mouse('mousedown', 150, 340); mouse('mousemove', 190, 360); mouse('mouseup', 190, 360);
  await until(() => /unsaved/.test(el('page-indicator').textContent));
  await wait(30);
}

describe('a save', () => {
  it('asks before a whole picture is lost, and writes nothing until told', async () => {
    await cover(await scan());
    el('btn-save').click();
    await until(panel);
    expect(title()).toBe('Take out the whole picture?');
    choose('cancel');
    await wait(50);
    expect(calls('write_pdf')).toHaveLength(0);
    el('btn-save').click();
    await until(panel);
    choose('save');
    await until(() => calls('write_pdf').length === 1);
    expect(deepText(calls('write_pdf')[0].payload)).not.toContain('PIXELSOFTHECOVEREDPICTURE');
  }, 30000);

  it('that asks nothing leaves the file alone and keeps a recovery copy', async () => {
    await cover(await scan(), { settings: { ...UNASKED, autosave: 'file' } });
    await until(() => calls('recovery_saved').length > 0);
    expect(calls('write_pdf')).toHaveLength(0);
  }, 30000);

  it('of pieces asks once, before the first is written', async () => {
    await cover(await scan());
    const start = async () => { S.dir.push('/d'); el('btn-split').click(); await until(() => document.querySelector('[data-field="size"]') && panel()); el('panel-confirm').click(); await until(() => document.querySelector('[data-choice="save"]')); };
    await start();
    choose('cancel');
    await wait(50);
    expect(calls('write_pdf')).toHaveLength(0);
    await start();
    choose('save');
    await until(() => calls('write_pdf').length === 1);
  }, 30000);

  it('says that bookmarks and attached files were left out, only when there were some', async () => {
    const withBoth = await scan('page', async (doc) => {
      await doc.attach(latin1('DATA'), 'data.csv');
      const { context } = doc;
      const root = context.nextRef();
      const item = context.register(context.obj({ Title: PDFString.of('One'), Parent: root }));
      context.assign(root, context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
      doc.catalog.set(N('Outlines'), root);
    });
    for (const [bytes, said] of [[withBoth, true], [await scan(), false]]) {
      await cover(bytes);
      el('btn-save').click();
      await until(panel);
      choose('save');
      await until(() => toasts.some((t) => /^Saved/.test(t)));
      expect(toasts.at(-1).includes('bookmarks and 1 attached file left out')).toBe(said);
    }
  }, 30000);
});

it('a watermark says at once which letters the standard font cannot write', async () => {
  await boot({ files: { '/d/a.pdf': await scan() }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 1);
  for (const [text, said] of [['Łódź Ł', true], ['Città', false]]) {
    el('btn-stamp').click();
    await until(panel);
    document.querySelector('[data-field="watermarkText"]').value = text;
    toasts.length = 0;
    el('panel-confirm').click();
    await until(() => toasts.length > 0);
    expect(toasts.at(-1).includes('cannot write Ł ź,')).toBe(said);
    await wait(30);
  }
}, 30000);
