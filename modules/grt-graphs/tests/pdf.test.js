/** Exporting through the suite's shared print engine. */

import { describe, it, expect } from 'vitest';
import { PDFDocument } from '../src/vendor/pdf-lib.esm.js';
import { GraphModel } from '../src/js/model.js';
import { toPrintPage, toSvg } from '../src/js/export.js';
import { onPaper } from '../src/js/printing.js';
import { renderToPdf } from '../src/js/core/pdf.js';
import { auditBytes, readableForms } from '../src/js/core/metadata.js';

function sample() {
  const model = new GraphModel();
  const a = model.addNode({ x: 40, y: 40, text: 'START', shape: 'ellipse' });
  const b = model.addNode({ x: 340, y: 40, text: 'CHOICE', shape: 'diamond' });
  const c = model.addNode({ x: 340, y: 200, text: 'FINISH' });
  model.addEdge({ from: a.id, to: b.id, label: 'GO' });
  model.addEdge({ from: b.id, to: c.id });
  return model;
}

describe('The exported PDF', () => {
  it('is a readable PDF with one page', async () => {
    const bytes = await renderToPdf(toPrintPage(sample()), { audit: false });
    const doc = await PDFDocument.load(bytes);

    expect(doc.getPageCount()).toBe(1);
  });

  it('carries no metadata at all', async () => {
    const bytes = await renderToPdf(toPrintPage(sample()), { audit: false });
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });

    expect(doc.getAuthor()).toBe('');
    expect(doc.getProducer()).toBe('');
    expect(doc.getCreator()).toBe('');
    expect(doc.getCreationDate()?.getUTCFullYear()).toBe(1970);
  });

  it('leaves no generator fingerprint in the bytes', async () => {
    const bytes = await renderToPdf(toPrintPage(sample()), { audit: false });

    // The same check GRT Read runs on everything it writes.
    expect(auditBytes(bytes)).toEqual([]);
    expect(readableForms(bytes)).not.toContain('xmpmeta');
  });

  it('is a single-trailer file, never an incremental append', async () => {
    const bytes = await renderToPdf(toPrintPage(sample()), { audit: false });
    const raw = new TextDecoder('latin1').decode(bytes);

    expect(raw.split('%%EOF').length - 1).toBe(1);
  });

  it('embeds no font program', async () => {
    // Standard fonts only: a font program would carry a foundry's own
    // strings.
    const bytes = await renderToPdf(toPrintPage(sample()), { audit: false });

    expect(new TextDecoder('latin1').decode(bytes)).not.toContain('/FontFile');
  });
});

describe('The page handed to the engine', () => {
  it('covers the whole drawing', () => {
    const page = toPrintPage(sample());

    expect(page.width).toBeGreaterThan(400);
    expect(page.height).toBeGreaterThan(200);
  });

  it('shifts a diagram drawn at negative coordinates onto the paper', () => {
    const model = new GraphModel();
    model.addNode({ x: -400, y: -300, w: 100, h: 40 });

    const page = toPrintPage(model);
    const outline = page.primitives.find((p) => p.type === 'path');
    const numbers = outline.d.match(/-?[\d.]+/g).map(Number);

    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
  });

  it('describes every node and every connector', () => {
    const page = toPrintPage(sample());

    expect(page.primitives.filter((p) => p.type === 'polyline')).toHaveLength(2);
    // Each node is one outline, whatever its shape, and each connector ends in a filled head.
    expect(page.primitives.filter((p) => p.type === 'path')).toHaveLength(5);
  });

  it('skips a connector whose endpoint is gone', () => {
    const model = new GraphModel({
      nodes: [{ id: 'n1', x: 0, y: 0, w: 100, h: 40 }],
      edges: [{ id: 'e1', from: 'n1', to: 'missing' }],
    });

    expect(toPrintPage(model).primitives.some((p) => p.type === 'polyline')).toBe(false);
  });
});

describe('Filled shapes', () => {
  it('a diamond is filled, not just outlined', async () => {
    // The engine had no filled-polygon primitive at first, so diamonds and
    // parallelograms came out as bare outlines.
    const model = new GraphModel();
    model.addNode({ x: 0, y: 0, shape: 'diamond', text: 'D', style: 'accent' });

    const bytes = await renderToPdf(toPrintPage(model), { audit: false });
    const doc = await PDFDocument.load(bytes);
    const page = doc.getPage(0);

    expect(page).toBeDefined();
    // The polygon primitive must carry a fill for the engine to have anything
    // to fill with.
    const outline = toPrintPage(model).primitives.find((p) => p.type === 'path');
    expect(outline.fill).toBeTruthy();
  });

  it('still writes a clean PDF once shapes are filled', async () => {
    const model = new GraphModel();
    model.addNode({ x: 0, y: 0, shape: 'diamond' });
    model.addNode({ x: 300, y: 0, shape: 'parallelogram' });

    const bytes = await renderToPdf(toPrintPage(model), { audit: false });

    expect(auditBytes(bytes)).toEqual([]);
    expect(new TextDecoder('latin1').decode(bytes).split('%%EOF').length - 1).toBe(1);
  });

  it('puts the drawing on the page Print uses, fitted inside the margins and centred', async () => {
    const drawn = toPrintPage(sample());
    const page = onPaper(drawn, { size: 'A4', orientation: 'landscape', margin: 10 });
    const doc = await PDFDocument.load(await renderToPdf(page, { audit: false }));
    const { width, height } = doc.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([842, 595]);
    const margin = 10 * 72 / 25.4;
    const { scale, x, y } = page.content;
    expect(Math.min(x, y)).toBeCloseTo(margin, 3);
    expect(x + drawn.width * scale).toBeCloseTo(width - x, 3);
    expect(y + drawn.height * scale).toBeCloseTo(height - y, 3);
    expect(Math.max(drawn.width * scale, 0)).toBeLessThanOrEqual(width - 2 * margin + 1e-6);
  });

  it('gives a page with a size of its own that size, its drawing where it lies on it, as Draw exports it', async () => {
    const model = sample();
    const MM = 96 / 25.4;
    model.setPageFormat({ w: 297 * MM, h: 210 * MM });
    model.setBackground({ type: 'solid', color: '#ffeedd' });
    const shown = model.shownCopy({ print: true });
    const page = onPaper(toPrintPage(shown, { page: true }), { size: 'A5', orientation: 'portrait', margin: 10 }, shown.pageFrame());
    const doc = await PDFDocument.load(await renderToPdf(page, { audit: false }));
    const { width, height } = doc.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([842, 595]);
    expect(page.content.scale).toBe(0.75);
    const svg = toSvg(shown, { page: true });
    expect(svg).toMatch(/^<svg [^>]*width="1122\.52" height="793\.7" viewBox="0 0 1122\.52 793\.7"/);
    // Without a size of its own, the drawing with the room round it.
    expect(toPrintPage(sample(), { page: true }).width).toBe(toPrintPage(sample()).width);
  });
});
