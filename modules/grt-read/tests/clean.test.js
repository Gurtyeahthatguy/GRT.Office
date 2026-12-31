/** Active content taken out of saved PDFs: scripts always, files and outside links in a clean copy. */

import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFDict, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib';
import { DocumentModel } from '../src/js/document-model.js';
import { buildOutputBytes, buildBytesFromPlan } from '../src/js/save.js';
import { picturePdf } from '../src/js/clean.js';
import { pagePoint, seenPoint } from '../src/js/operations.js';
import { contains } from './helpers.js';

const JPEG = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5r8J/BT7n+j/pXs3hP4Kfc/cfpXtvhTwpp3yfua9m8KeFNO+T9zUZzxfiNdzzPDbjzF+5v0P/2Q=='), (c) => c.charCodeAt(0));

/** A one-page PDF carrying every kind of active content Read takes out. */
async function activePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('ACTIVEPROBE', { x: 50, y: 700, size: 24, font });
  const ctx = doc.context;
  const script = (text) => ctx.obj({ S: 'JavaScript', JS: PDFString.of(text) });
  const file = (name, text) => ctx.obj({
    Type: 'Filespec', F: PDFString.of(name), EF: ctx.obj({ F: ctx.register(ctx.flateStream(text, { Type: 'EmbeddedFile' })) }),
  });
  doc.catalog.set(PDFName.of('OpenAction'), ctx.register(script('app.alert("docjs")')));
  doc.catalog.set(PDFName.of('AA'), ctx.obj({ WC: script('app.alert("willclose")') }));
  doc.catalog.set(PDFName.of('Names'), ctx.register(ctx.obj({
    JavaScript: ctx.obj({ Names: [PDFString.of('a'), ctx.register(script('app.alert("named")'))] }),
    EmbeddedFiles: ctx.obj({ Names: [PDFString.of('secret.txt'), ctx.register(file('secret.txt', 'attached secret'))] }),
  })));
  page.node.set(PDFName.of('AA'), ctx.obj({ O: script('app.alert("pageopen")') }));
  const annot = (subtype, rect, extra) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: subtype, Rect: rect, ...extra }));
  const goTo = ctx.obj({ S: 'GoTo', D: [page.ref, 'Fit'] });
  page.node.set(PDFName.of('Annots'), ctx.obj([
    annot('Link', [0, 0, 100, 100], { A: ctx.obj({ S: 'URI', URI: PDFString.of('https://example.invalid/track') }) }),
    annot('Link', [100, 0, 200, 100], { A: script('app.alert("linkjs")') }),
    annot('Link', [200, 0, 300, 100], { A: ctx.obj({ S: 'Launch', F: PDFString.of('/bin/sh') }) }),
    annot('Link', [300, 0, 400, 100], { A: ctx.obj({ S: 'GoTo', D: [page.ref, 'Fit'], Next: script('app.alert("chained")') }) }),
    annot('Link', [400, 0, 500, 100], { A: goTo }),
    annot('FileAttachment', [500, 0, 520, 20], { FS: file('pin.txt', 'pinned secret') }),
  ]));
  return doc.save({ useObjectStreams: false });
}

/** Every word in the file, object streams and compressed streams opened. */
function textOf(bytes) {
  const raw = Buffer.from(bytes).toString('latin1');
  let text = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const end = raw.indexOf('endstream', m.index);
    try { text += inflateSync(Buffer.from(raw.slice(m.index + m[0].length, end), 'latin1')).toString('latin1'); } catch { /* not compressed */ }
  }
  return text;
}

async function save(options) {
  const model = new DocumentModel(await activePdf(), 1);
  let removed = null;
  const bytes = await buildOutputBytes(model, { audit: false, ...options, onRemoved: (r) => { removed = r; } });
  return { bytes, text: textOf(bytes), removed };
}

describe('Every save', () => {
  it('takes out scripts, programs to start and actions run on events', async () => {
    const { text, removed } = await save({});
    for (const gone of ['/JavaScript', 'docjs', 'named', 'willclose', 'pageopen', 'linkjs', 'chained', '/Launch', '/bin/sh', '/OpenAction', '/AA']) {
      expect(text.includes(gone), gone).toBe(false);
    }
    // The page's own action, the script link, the program link and the script chained after a jump.
    expect(removed.scripts).toBe(4);
  });

  it('keeps links inside the file, links outside and attached files', async () => {
    const { bytes, text } = await save({});
    // Files attached to the whole document stay behind with its catalog, which a save never copies.
    for (const kept of ['example.invalid', 'pinned secret', '/FileAttachment']) expect(text.includes(kept), kept).toBe(true);
    const doc = await PDFDocument.load(bytes);
    const links = doc.getPage(0).node.Annots().asArray().map((ref) => doc.context.lookup(ref))
      .filter((a) => a.get(PDFName.of('Subtype'))?.decodeText() === 'Link');
    // The outside link and the plain jump stay; a jump with a script chained after it goes whole.
    expect(links).toHaveLength(2);
  });

  it('keeps the text of the page', async () => {
    const { bytes } = await save({});
    expect(await contains(bytes, 'ACTIVEPROBE')).toBe(true);
  });
});

describe('Links to a page of the same file', () => {
  it('point at the page kept, so no second copy of the page is written', async () => {
    const { bytes } = await save({});
    const doc = await PDFDocument.load(bytes);
    const page = doc.getPage(0);
    const pages = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/Page');
    expect(pages).toHaveLength(1);
    const jump = page.node.Annots().asArray().map((ref) => doc.context.lookup(ref)).find((a) => a.get(PDFName.of('A'))?.get(PDFName.of('S'))?.toString() === '/GoTo');
    expect(jump.get(PDFName.of('A')).get(PDFName.of('D')).get(0).toString()).toBe(page.ref.toString());
  });

  it('go when the page they lead to was not kept', async () => {
    const two = await PDFDocument.create();
    const first = two.addPage([595, 842]);
    const second = two.addPage([595, 842]);
    first.node.set(PDFName.of('Annots'), two.context.obj([two.context.register(two.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], Dest: [second.ref, 'Fit'],
    }))]));
    const model = new DocumentModel(await two.save(), 2);
    const bytes = await buildBytesFromPlan(model, [{ sourceId: 0, originalIndex: 0, rotation: 0 }], { audit: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    expect(doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/Page')).toHaveLength(1);
  });
});

describe('A clean copy', () => {
  it('also takes out attached files and links that lead outside', async () => {
    const { text, removed } = await save({ clean: true });
    for (const gone of ['example.invalid', 'attached secret', 'pinned secret', '/EmbeddedFile', '/FileAttachment', '/URI']) {
      expect(text.includes(gone), gone).toBe(false);
    }
    expect(removed.links).toBe(1);
    expect(removed.files).toBe(1);
  });

  it('keeps a link to a page of the same file', async () => {
    const { bytes } = await save({ clean: true });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPage(0).node.Annots().size()).toBe(1);
  });
});

describe('A copy made of pictures', () => {
  it('has one picture a page, at the page size, and nothing else of the original', async () => {
    const bytes = await picturePdf([{ bytes: JPEG, width: 595, height: 842 }, { bytes: JPEG, width: 842, height: 595 }]);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[595, 842], [842, 595]]);
    // No font is embedded: there is no text, only pictures.
    expect(textOf(bytes).includes('/Type /Font')).toBe(false);
    expect(doc.getProducer() ?? '').not.toMatch(/pdf-lib/);
  });

  it('lays the recognised words over the picture, invisible and searchable', async () => {
    const words = [{ text: 'Ricevuta', x: 0.1, y: 0.1, w: 0.3, h: 0.05 }];
    const frame = { box: { x: 0, y: 0, width: 595, height: 842 }, rotation: 0 };
    const bytes = await picturePdf([{ bytes: JPEG, width: 595, height: 842, words, seen: frame, onto: frame }]);
    expect(await contains(bytes, 'Ricevuta')).toBe(true);
  });
});

describe('Where recognised words land', () => {
  const box = { x: 10, y: 20, width: 600, height: 800 };

  it('turns a point of the page as seen into the page space and back, at every turn', () => {
    for (const rotation of [0, 90, 180, 270]) {
      for (const [fx, fy] of [[0, 0], [0.25, 0.1], [1, 1], [0.7, 0.4]]) {
        const [ux, uy] = pagePoint(box, rotation, fx, fy);
        const [bx, by] = seenPoint(box, rotation, ux, uy);
        expect(bx).toBeCloseTo(fx, 9);
        expect(by).toBeCloseTo(fy, 9);
      }
    }
    // The top left as seen, in the page's own space, at each turn.
    expect(pagePoint(box, 0, 0, 0)).toEqual([10, 820]);
    expect(pagePoint(box, 90, 0, 0)).toEqual([10, 20]);
    expect(pagePoint(box, 180, 0, 0)).toEqual([610, 20]);
    expect(pagePoint(box, 270, 0, 0)).toEqual([610, 820]);
  });

  /** Where pdf.js, seeing the page as a reader does, finds a word: fractions from the top left. */
  async function foundAt(bytes, word) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const item = (await page.getTextContent()).items.find((i) => i.str === word);
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    return [x / viewport.width, y / viewport.height];
  }

  for (const rotation of [0, 90, 180, 270]) {
    it(`puts a word where it was seen on a page turned ${rotation} with a crop box`, async () => {
      const src = await PDFDocument.create();
      const page = src.addPage([600, 800]);
      page.setCropBox(50, 100, 500, 600);
      page.setRotation(degrees(rotation));
      const model = new DocumentModel(await src.save(), 1);
      model.addMark(0, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words: [{ text: 'Ricevuta', x: 0.2, y: 0.3, w: 0.2, h: 0.04 }] });
      const bytes = await buildOutputBytes(model, { audit: false });
      const [x, y] = await foundAt(bytes, 'Ricevuta');
      expect(x).toBeCloseTo(0.2, 2);
      // The baseline: a little above the bottom of the box.
      expect(y).toBeCloseTo(0.3 + 0.04 * 0.85, 2);
    });
  }

  it('in a copy made of pictures, follows a turn given in GRT', async () => {
    const seen = { box: { x: 0, y: 0, width: 600, height: 800 }, rotation: 0 };
    // Turned a quarter in GRT: the picture is landscape.
    const onto = { box: { x: 0, y: 0, width: 600, height: 800 }, rotation: 90 };
    const words = [{ text: 'Ricevuta', x: 0.2, y: 0.3, w: 0.2, h: 0.04 }];
    const bytes = await picturePdf([{ bytes: JPEG, width: 800, height: 600, words, seen, onto }]);
    const [x, y] = await foundAt(bytes, 'Ricevuta');
    // A quarter turn clockwise: what was at (0.2, baseline) is now at (1 - baseline, 0.2).
    expect(x).toBeCloseTo(1 - (0.3 + 0.04 * 0.85), 2);
    expect(y).toBeCloseTo(0.2, 2);
  });
});

describe('Recognised lines', () => {
  /** The text pieces pdf.js reads off the first page, left to right. */
  async function pieces(bytes) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    const items = (await (await doc.getPage(1)).getTextContent()).items.filter((i) => i.str);
    return items.sort((p, q) => p.transform[4] - q.transform[4]);
  }

  const line = (words, b) => words.map(([text, x, w]) => ({ text, x, y: 0.2, w, h: 0.02, l: 1, b, lh: 0.025 }));

  it('are written as one line, with their spaces, on one baseline, invisibly', async () => {
    const src = await PDFDocument.create();
    src.addPage([600, 800]);
    const model = new DocumentModel(await src.save(), 1);
    const words = line([['Sala', 0.1, 0.06], ['grande,', 0.18, 0.1], ['dal', 0.3, 0.04], ['lunedì', 0.36, 0.09]], [0.1, 0.218, 0.45, 0.218]);
    model.addMark(0, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words });
    const bytes = await buildOutputBytes(model, { audit: false });
    const items = await pieces(bytes);
    expect(items.map((i) => i.str).join('')).toBe('Sala grande, dal lunedì');
    expect(new Set(items.map((i) => i.transform[5].toFixed(2))).size).toBe(1);
    expect(textOf(bytes)).toMatch(/3 Tr/);
  });

  it('stay level on a scan a little askew, so readers do not mix them with the line above', async () => {
    const src = await PDFDocument.create();
    src.addPage([600, 800]);
    const model = new DocumentModel(await src.save(), 1);
    // A fall of 1.5 degrees, as a scanner leaves it.
    const fall = 0.5 * 600 * Math.tan((1.5 * Math.PI) / 180) / 800;
    const words = line([['Uno', 0.1, 0.1], ['due', 0.5, 0.1]], [0.1, 0.2, 0.6, 0.2 + fall]);
    model.addMark(0, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words });
    const items = await pieces(await buildOutputBytes(model, { audit: false }));
    expect(items.every((i) => i.transform[1] === 0)).toBe(true);
    expect(new Set(items.map((i) => i.transform[5].toFixed(2))).size).toBe(1);
  });

  it('follow the slope of a scan that is not straight', async () => {
    const src = await PDFDocument.create();
    src.addPage([600, 800]);
    const model = new DocumentModel(await src.save(), 1);
    // The baseline falls 0.02 of the page height over half its width, about three degrees: kept tilted.
    const words = line([['Uno', 0.1, 0.1], ['due', 0.3, 0.1]], [0.1, 0.2, 0.6, 0.22]);
    model.addMark(0, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words });
    const items = await pieces(await buildOutputBytes(model, { audit: false }));
    const [a, b] = items[0].transform;
    const expected = -Math.atan((0.02 * 800) / (0.5 * 600));
    expect(Math.atan2(b, a)).toBeCloseTo(expected, 3);
    // The second word sits lower on the page than the first.
    expect(items[1].transform[5]).toBeLessThan(items[0].transform[5]);
  });
});
