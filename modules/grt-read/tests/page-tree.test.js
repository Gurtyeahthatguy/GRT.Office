// @vitest-environment jsdom
/** Pages listed in odd ways, and pages appended, undone and appended again: what is seen is what is saved. */

import { it, expect, beforeAll } from 'vitest';
import { resolve } from 'node:path';
import { doc } from './pdfs.js';
import { DocumentModel } from '../src/js/document-model.js';
import { buildOutputBytes, buildBytesFromPlan } from '../src/js/save.js';
import { UndoStack } from '../src/js/core/undo.js';
import { deepText } from './helpers.js';

let pdfjs; let Viewer;
beforeAll(async () => {
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  pdfjs = await import('../src/vendor/pdf.mjs');
  Object.defineProperty(pdfjs.GlobalWorkerOptions, 'workerSrc', { configurable: true, get: () => resolve('src/vendor/pdf.worker.mjs'), set: () => {} });
  ({ Viewer } = await import('../src/js/viewer.js'));
});
const open = async (bytes) => pdfjs.getDocument({ data: bytes.slice(0), verbosity: 0 }).promise;
const texts = async (bytes) => { const d = await open(bytes); const out = []; for (let i = 1; i <= d.numPages; i += 1) { const p = await d.getPage(i); out.push(`${(await p.getTextContent()).items.map((x) => x.str).join(' ')}@${p.rotate}`); } return out; };
const words = async (bytes) => (await texts(bytes)).map((text) => text.split('@')[0]);

it('a page without its type counts as the viewer counts it', async () => {
  const bytes = doc([{ text: 'UNO', type: '' }, { text: 'DUE' }, { text: 'TRE' }, { text: 'QUATTRO' }]);
  const model = new DocumentModel(bytes, (await texts(bytes)).length);
  model.deletePage(3);
  expect(await words(await buildOutputBytes(model))).toEqual(['UNO', 'DUE', 'TRE']);
});

it('a box drawn on the page after one without its type covers that page', async () => {
  const model = new DocumentModel(doc([{ text: 'UNO', type: '' }, { text: 'SEGRETO' }, { text: 'TRE' }]), 3);
  model.addMark(1, 'redact', { x: 0, y: 0, width: 1, height: 1 });
  expect(await words(await buildOutputBytes(model))).toEqual(['UNO', '', 'TRE']);
});

it('a page listed twice is turned or covered in one place only', async () => {
  const bytes = doc([{ text: 'UNO' }, { text: 'DUE' }], { kids: '10 0 R 12 0 R 10 0 R', count: 3 });
  const turned = new DocumentModel(bytes, 3);
  turned.rotatePage(0, 90);
  expect(await texts(await buildOutputBytes(turned))).toEqual(['UNO@90', 'DUE@0', 'UNO@0']);
  const covered = new DocumentModel(bytes, 3);
  covered.addMark(0, 'redact', { x: 0, y: 0, width: 1, height: 1 });
  expect(await words(await buildOutputBytes(covered))).toEqual(['', 'DUE', 'UNO']);
});

it('a list of pages with gaps or a wrong count is saved as seen, or refused in words', async () => {
  const three = [{ text: 'UNO' }, { text: 'DUE' }, { text: 'TRE' }];
  for (const bytes of [
    doc(three.slice(0, 2), { kids: '10 0 R 2 0 R 12 0 R', count: 3 }),
    doc(three, { count: 1 }),
    doc(three, { kids: '10 0 R 99 0 R 12 0 R 14 0 R', count: 4 }),
    doc(three, { kids: '10 0 R null 12 0 R 14 0 R', count: 4 }),
  ]) {
    let seen;
    try { seen = await texts(bytes); } catch { continue; }
    const saved = await buildOutputBytes(new DocumentModel(bytes, seen.length)).then(texts, (error) => error);
    if (saved instanceof Error) expect(saved.message).toMatch(/cannot save safely/);
    else expect(saved).toEqual(seen);
  }
});

it('odd turns are read as the viewer reads them', async () => {
  const model = new DocumentModel(doc([{ text: 'UNO', extra: '/Rotate -90' }, { text: 'DUE', extra: '/Rotate 45' }, { text: 'TRE', extra: '/Rotate 450' }]), 3);
  for (let i = 0; i < 3; i += 1) model.rotatePage(i, 90);
  expect(await texts(await buildOutputBytes(model))).toEqual(['UNO@0', 'DUE@90', 'TRE@180']);
});

it('a page appended after an append undone has its own size', async () => {
  const c = document.createElement('div');
  const v = new Viewer(c);
  const a = doc([{ text: 'A' }]); const b = doc([{ text: 'B' }]); const w = doc([{ text: 'C', box: '0 0 842 595' }]);
  const m = new DocumentModel(a, await v.addSource(0, a)); const u = new UndoStack(m);
  await v.layout(m);
  const append = async (x) => { const id = m.sources.length; const n = await v.addSource(id, x); u.do(() => m.appendSource(x, n)); await v.layout(m); };
  await append(b); u.undo(); await v.layout(m); await append(w);
  const el = v.pageElements[1];
  const real = (await v.docs.get(1).getPage(1)).getViewport({ scale: 1 });
  expect(el.style.width).toBe(`${real.width}px`);
});

it('a box drawn on it covers the word under it', async () => {
  const c = document.createElement('div'); const v = new Viewer(c);
  const a = doc([{ text: 'A' }]); const b = doc([{ text: 'B' }]); const w = doc([{ content: 'BT /F1 18 Tf 300 300 Td (SEGRETO) Tj ET', box: '0 0 842 595' }]);
  for (const between of [false, true]) {
    await v.reset(); const m = new DocumentModel(a, await v.addSource(0, a)); const u = new UndoStack(m); await v.layout(m);
    const append = async (x) => { const id = m.sources.length; const n = await v.addSource(id, x); u.do(() => m.appendSource(x, n)); await v.layout(m); };
    if (between) { await append(b); u.undo(); await v.layout(m); }
    await append(w);
    // The word as drawn on the canvas: x 300 to 390, y 275 to 300 from the top, in pixels at scale 1.
    const el = v.pageElements[1]; const W = parseFloat(el.style.width); const H = parseFloat(el.style.height);
    m.addMark(1, 'redact', { x: 295 / W, y: 272 / H, width: 105 / W, height: 32 / H });
    const text = deepText(await buildOutputBytes(m));
    expect(text.includes('SEGRETO')).toBe(false);
  }
});

it('a long added text is wrapped inside the page', async () => {
  const a = doc([{ text: 'A' }]); const m = new DocumentModel(a, 1);
  const words = 'Il sottoscritto dichiara di aver letto e accettato tutte le condizioni riportate nel presente documento e di non avere altro a pretendere FINE';
  m.addMark(0, 'text', { x: 0.1, y: 0.5, width: 0.4, height: 0.2 }, { text: words, size: 12 });
  const out = await buildOutputBytes(m);
  const d = await open(out); const p = await d.getPage(1);
  const found = (await p.getTextContent()).items.filter((i) => /sottoscritto|FINE/.test(i.str)).map((i) => ({ x: i.transform[4], right: i.transform[4] + i.width, str: i.str.length }));
  expect(found[0].right).toBeLessThan(595);
});

it('a watermark or number format with letters the standard font lacks is written without them', async () => {
  const model = new DocumentModel(doc([{ text: 'A' }]), 1);
  let dropped = 0;
  const options = { watermark: { text: 'POUFNE Ł' }, pageNumbers: { start: 1, format: 'Стр. {n}' }, onDropped: (n) => { dropped = n; } };
  const [text] = await words(await buildBytesFromPlan(model, model.buildPlan(), options));
  expect(text).toContain('POUFNE');
  expect(dropped).toBe(4);
});
