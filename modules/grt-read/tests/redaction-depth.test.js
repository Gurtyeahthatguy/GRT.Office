/** Redaction in the places a page hides its content: pictures, forms, annotations, turned pages, widths and shared parts. */

import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFName, PDFArray, PDFString, PDFRawStream, StandardFonts } from 'pdf-lib';
import * as pdfjs from '../src/vendor/pdf.mjs';
import { DocumentModel } from '../src/js/document-model.js';
import { buildBytesFromPlan } from '../src/js/save.js';
import { redactContent } from '../src/js/redact.js';
import { tokenize, serialize } from '../src/js/content-stream.js';
import { contains, deepText } from './helpers.js';

const N = (name) => PDFName.of(name);
const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const build = (model, options = {}) => buildBytesFromPlan(model, model.buildPlan(), { audit: false, ...options });

/** A document whose pages are written by hand; `make` gives each page's entries. */
async function rawPdf(...pages) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const stream = (text, dict = {}) => context.register(context.stream(latin1(text), dict));
  const helvetica = context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
  for (const make of pages) {
    const page = doc.addPage([600, 800]);
    const entries = make({ context, stream, helvetica, page, doc });
    for (const [key, value] of Object.entries(entries)) page.node.set(N(key), value?.constructor === Object || Array.isArray(value) ? context.obj(value) : value);
  }
  return doc.save({ useObjectStreams: false });
}

async function redacted(bytes, rect, pages = 1, change = () => {}) {
  const model = new DocumentModel(bytes, pages);
  model.addMark(0, 'redact', rect);
  change(model);
  return build(model);
}

/** Every piece of text pdf.js finds on a page, with where it starts. */
async function textOf(bytes, number = 1) {
  const task = pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const { items } = await (await doc.getPage(number)).getTextContent();
  await task.destroy();
  return items.filter((i) => i.str.trim()).map((i) => ({ text: i.str, x: i.transform[4], y: i.transform[5] }));
}

/** A band over the middle of a 600 by 800 page: 350 to 450 points from the bottom. */
const BAND = { x: 0, y: 0.4375, width: 1, height: 0.125 };

describe('what a covered place leaves in the file', () => {
  const picture = (context) => context.register(context.stream(latin1('PIXELSOFTHECOVEREDPICTURE'), {
    Type: 'XObject', Subtype: 'Image', Width: 5, Height: 5, ColorSpace: 'DeviceGray', BitsPerComponent: 8,
  }));

  it('CANARY: the picture is found when nothing is redacted', async () => {
    const source = await rawPdf(({ context, stream }) => ({ Contents: stream('q 100 0 0 50 100 380 cm /Im1 Do Q'), Resources: { XObject: { Im1: picture(context) } } }));
    expect(contains(await build(new DocumentModel(source, 1)), 'PIXELSOFTHECOVEREDPICTURE')).toBe(true);
  });

  it('a covered picture leaves the file, not only the page', async () => {
    const source = await rawPdf(({ context, stream }) => ({ Contents: stream('q 100 0 0 50 100 380 cm /Im1 Do Q'), Resources: { XObject: { Im1: picture(context) } } }));
    expect(contains(await redacted(source, BAND), 'PIXELSOFTHECOVEREDPICTURE')).toBe(false);
  });

  it('nor does it stay through the resources another page shares without drawing it', async () => {
    let shared;
    const source = await rawPdf(
      ({ context, stream }) => {
        shared = context.register(context.obj({ XObject: { Im1: picture(context) } }));
        return { Contents: stream('q 100 0 0 50 100 380 cm /Im1 Do Q'), Resources: shared };
      },
      ({ stream }) => ({ Contents: stream('0 0 10 10 re f'), Resources: shared }),
    );
    expect(contains(await redacted(source, BAND, 2), 'PIXELSOFTHECOVEREDPICTURE')).toBe(false);
  });

  it('a picture another page does draw stays there', async () => {
    let shared;
    const source = await rawPdf(
      ({ context, stream }) => {
        shared = context.register(context.obj({ XObject: { Im1: picture(context) } }));
        return { Contents: stream('q 100 0 0 50 100 380 cm /Im1 Do Q'), Resources: shared };
      },
      ({ stream }) => ({ Contents: stream('q 100 0 0 50 100 380 cm /Im1 Do Q'), Resources: shared }),
    );
    expect(contains(await redacted(source, BAND, 2), 'PIXELSOFTHECOVEREDPICTURE')).toBe(true);
  });

  it('text inside a form drawn on the page goes, the rest of the form stays', async () => {
    const source = await rawPdf(({ context, stream, helvetica }) => {
      const inner = stream('BT /F1 20 Tf 60 400 Td (INNERSECRET) Tj ET BT /F1 20 Tf 60 700 Td (INNERPUBLIC) Tj ET', {
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: { Font: { F1: helvetica } },
      });
      const outer = stream('q /Fm0 Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Resources: { XObject: { Fm0: inner } } });
      void context;
      return { Contents: stream('q /Fm1 Do Q'), Resources: { XObject: { Fm1: outer } } };
    });
    const out = await redacted(source, BAND);
    expect(contains(out, 'INNERSECRET')).toBe(false);
    expect(contains(out, 'INNERPUBLIC')).toBe(true);
    expect((await textOf(out)).map((t) => t.text)).toEqual(['INNERPUBLIC']);
  });

  it('an annotation over the place goes with its words and its pop-up; one elsewhere stays', async () => {
    const source = await rawPdf(({ context, stream, page }) => {
      const popup = context.nextRef();
      const note = context.register(context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [100, 390, 120, 410], Contents: PDFString.of('NOTESECRET'), Popup: popup, P: page.ref,
      }));
      context.assign(popup, context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [400, 600, 500, 700], Parent: note }));
      const link = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [100, 390, 200, 410], A: { S: 'URI', URI: PDFString.of('mailto:SECRETPERSON') } }));
      const kept = context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [100, 700, 120, 720], Contents: PDFString.of('NOTEPUBLIC') }));
      return { Contents: stream(''), Annots: [note, popup, link, kept] };
    });
    const out = await redacted(source, BAND);
    expect(contains(out, 'NOTESECRET')).toBe(false);
    expect(contains(out, 'SECRETPERSON')).toBe(false);
    expect(contains(out, 'NOTEPUBLIC')).toBe(true);
  });

  it('a covered field is not kept through the other fields of its group', async () => {
    const source = await rawPdf(({ context, stream }) => {
      const group = context.nextRef();
      const field = (name, value, y) => context.register(context.obj({
        Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of(name), V: PDFString.of(value), Rect: [100, y, 200, y + 20], Parent: group,
      }));
      const a = field('a', 'FIELDSECRET', 390);
      const b = field('b', 'FIELDPUBLIC', 700);
      context.assign(group, context.obj({ T: PDFString.of('g'), Kids: [a, b] }));
      return { Contents: stream(''), Annots: [a, b] };
    });
    const out = await redacted(source, BAND);
    expect(contains(out, 'FIELDSECRET')).toBe(false);
    expect(contains(out, 'FIELDPUBLIC')).toBe(true);
  });

  it('the words a marked passage says it stands for go too', async () => {
    const source = await rawPdf(({ context, stream, helvetica }) => ({
      Contents: stream('/Span <</ActualText (ACTUALSECRET) /MCID 1>> BDC BT /F1 20 Tf 60 400 Td (xxxx) Tj ET EMC /Span /P1 BDC EMC'),
      Resources: { Font: { F1: helvetica }, Properties: { P1: context.register(context.obj({ ActualText: PDFString.of('LISTSECRET') })) } },
    }));
    const out = await redacted(source, BAND);
    expect(contains(out, 'ACTUALSECRET')).toBe(false);
    expect(contains(out, 'LISTSECRET')).toBe(false);
  });

  it('the page keeps no miniature, private data or metadata of what it was', async () => {
    const source = await rawPdf(({ context, stream }) => ({
      Contents: stream(''),
      Thumb: context.register(context.stream(latin1('MINIATURESECRET'), { Width: 5, Height: 3, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })),
      PieceInfo: { App: { Private: context.register(context.stream(latin1('PRIVATESECRET'))) } },
      Metadata: context.register(context.stream(latin1('METADATASECRET'), { Type: 'Metadata', Subtype: 'XML' })),
    }));
    const out = await redacted(source, BAND);
    for (const word of ['MINIATURESECRET', 'PRIVATESECRET', 'METADATASECRET']) expect(contains(out, word)).toBe(false);
  });

  it('a drawing under the box goes, a rule that only crosses it and a background stay', async () => {
    const source = await rawPdf(({ stream }) => ({
      Contents: stream('0 0 600 800 re f 0 401 m 600 401 l S 100 380 m 111.25 420.5 l 140 390 l h 20 20 m 33.25 20 l f'),
    }));
    const text = deepText(await redacted(source, { x: 0.1, y: 0.4375, width: 0.3, height: 0.125 }));
    expect(text).not.toContain('111.25');
    expect(text).toContain('33.25');
    expect(text).toContain('0\n401\nm\n600\n401\nl\nS');
    expect(text).toMatch(/600\n800\nre/);
  });
});

describe('where the box is on the page', () => {
  const lines = ({ stream, helvetica }) => ({
    Contents: stream('BT /F1 10 Tf 1 0 0 1 20 40 Tm (NEARORIGIN) Tj 1 0 0 1 450 740 Tm (FARCORNER) Tj ET'), Resources: { Font: { F1: helvetica } },
  });
  /** The words left after covering a corner of the page as it is seen. */
  const left = async (source, rect, change) => (await textOf(await redacted(source, rect, 1, change))).map((t) => t.text);
  const corner = (x, y) => ({ x, y, width: 0.4, height: 0.2 });

  it('on a page the PDF itself turns', async () => {
    // Turned a quarter clockwise, the page's own bottom left is seen at the top left.
    const quarter = await rawPdf((tools) => ({ ...lines(tools), Rotate: tools.context.obj(90) }));
    expect(await left(quarter, corner(0, 0))).toEqual(['FARCORNER']);
    expect(await left(quarter, corner(0.6, 0.8))).toEqual(['NEARORIGIN']);
    const half = await rawPdf((tools) => ({ ...lines(tools), Rotate: tools.context.obj(180) }));
    expect(await left(half, corner(0.6, 0))).toEqual(['FARCORNER']);
    const back = await rawPdf((tools) => ({ ...lines(tools), Rotate: tools.context.obj(-90) }));
    expect(await left(back, corner(0.6, 0.8))).toEqual(['FARCORNER']);
  });

  it('on a page turned here, before the box is drawn or after', async () => {
    const source = await rawPdf(lines);
    const before = new DocumentModel(source, 1);
    before.rotatePage(0, 90);
    before.addMark(0, 'redact', corner(0, 0));
    expect((await textOf(await build(before))).map((t) => t.text)).toEqual(['FARCORNER']);
    expect(await left(source, corner(0, 0.8), (model) => model.rotatePage(0, 90))).toEqual(['FARCORNER']);
    expect(await left(source, corner(0, 0.8), (model) => model.rotatePage(0, -90))).toEqual(['FARCORNER']);
    expect(await left(source, corner(0, 0.8), (model) => { model.rotatePage(0, 180); model.rotatePage(0, 90); })).toEqual(['FARCORNER']);
  });

  it('on a page shown through a crop box', async () => {
    const source = await rawPdf((tools) => ({ ...lines(tools), CropBox: [400, 700, 600, 800] }));
    const out = await redacted(source, { x: 0, y: 0.4, width: 1, height: 0.4 });
    expect(contains(out, 'FARCORNER')).toBe(false);
    // Out of sight, but not under the box.
    expect(contains(out, 'NEARORIGIN')).toBe(true);
  });

  it('the black box lands on the place even when the page leaves its scale changed', async () => {
    const source = await rawPdf(({ stream, helvetica }) => ({
      Contents: stream('0.1 0 0 0.1 0 0 cm BT /F1 200 Tf 600 4000 Td (SCALED) Tj ET'), Resources: { Font: { F1: helvetica } },
    }));
    const out = await redacted(source, BAND);
    expect(contains(out, 'SCALED')).toBe(false);
    // The page's own content is closed off before anything is drawn over it.
    const page = (await PDFDocument.load(out)).getPage(0);
    expect(page.node.Contents().size()).toBeGreaterThan(3);
  });
});

describe('text whose place depends on what came before it', () => {
  const region = (x, x2) => [{ x, y: 390, x2, y2: 420 }];
  const left = (content, regions) => new TextDecoder('latin1').decode(redactContent(latin1(content), regions).bytes);

  it('words set apart by a large move inside one line are found where they are drawn', () => {
    expect(left('BT /F1 12 Tf 50 400 Td [(Name) -20000 (SECRET)] TJ ET', region(280, 400))).not.toContain('SECRET');
  });

  it('narrow letters before a covered word do not hide it', async () => {
    const source = await rawPdf(({ stream, helvetica }) => ({
      Contents: stream(`BT /F1 12 Tf 50 400 Td (${'i'.repeat(60)}) Tj (SECRET) Tj ET`), Resources: { Font: { F1: helvetica } },
    }));
    // Sixty times 2.664 points: the word is drawn from 210 to 260.
    const out = await redacted(source, { x: 225 / 600, y: 0.47, width: 25 / 600, height: 0.04 });
    expect(contains(out, 'SECRET')).toBe(false);
  });

  it('wide letters reach a box the average width would not', async () => {
    const source = await rawPdf(({ stream, helvetica }) => ({
      Contents: stream('BT /F1 12 Tf 50 400 Td (WWWWWWWWWWWWWWWWWWWW) Tj ET'), Resources: { Font: { F1: helvetica } },
    }));
    // Twenty times 11.33 points: the word ends at 276, where the average ends at 206.
    const out = await redacted(source, { x: 240 / 600, y: 0.47, width: 30 / 600, height: 0.04 });
    expect((await textOf(out))).toEqual([]);
  });

  it('widths written in the font count, simple or by character number', async () => {
    const source = await rawPdf(({ context, stream }) => {
      const wide = context.register(context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'Wide', FirstChar: 65, LastChar: 66, Widths: [3000, 3000], Encoding: 'WinAnsiEncoding' }));
      const descendant = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Cid', CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: 100, W: [1, [4000], 5, 6, 200] }));
      const cid = context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Cid', Encoding: 'Identity-H', DescendantFonts: [descendant] }));
      return {
        Contents: stream('BT /F1 10 Tf 50 400 Td (AAAAAAAAAA) Tj ET BT /F2 10 Tf 50 500 Td <00010001000100010001> Tj ET BT /F2 10 Tf 50 600 Td <0005000600050006> Tj ET'),
        Resources: { Font: { F1: wide, F2: cid } },
      };
    });
    const narrow = (y) => ({ x: 200 / 600, y: 1 - (y + 8) / 800, width: 40 / 600, height: 8 / 800 });
    expect(contains(await redacted(source, narrow(400)), 'AAAAAAAAAA')).toBe(false);
    expect(deepText(await redacted(source, narrow(500)))).not.toContain('<00010001000100010001>');
    expect(deepText(await redacted(source, narrow(600)))).toContain('<0005000600050006>');
  });

  it('the text after a covered word, and the lines under it, stay where they were', async () => {
    const source = await rawPdf(({ stream, helvetica }) => ({
      Contents: stream("BT /F1 12 Tf 14 TL 50 440 Td (Above) ' (HIDDEN) Tj ( after) Tj T* (Below) Tj ET"), Resources: { Font: { F1: helvetica } },
    }));
    const place = (items, word) => { const t = items.find((i) => i.text.includes(word)); return [Math.round(t.x), Math.round(t.y)]; };
    const before = await textOf(source);
    // Only the second word: 'Above' ends at 83.
    const out = await redacted(source, { x: 90 / 600, y: 1 - 436 / 800, width: 30 / 600, height: 8 / 800 });
    expect(contains(out, 'HIDDEN')).toBe(false);
    const after = await textOf(out);
    expect(place(after, 'Below')).toEqual(place(before, 'Below'));
    expect(after.find((i) => i.text.includes('after')).x).toBeGreaterThan(130);
    const quoted = left("BT /F1 12 Tf 40 TL 50 440 Td (HIDDEN) ' (Below) ' ET", region(0, 600));
    expect(quoted.match(/T\*/g)).toHaveLength(1);
    const spaced = left('BT /F1 12 Tf 40 TL 50 440 Td 3 1 (HIDDEN) " (Below) \' ET', region(0, 600));
    expect(spaced).toMatch(/3\nTw\n1\nTc\nT\*/);
  });

  it('text written downwards is found below where it starts', async () => {
    const source = await rawPdf(({ context, stream }) => {
      const descendant = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Cid', DW: 1000, CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 } }));
      const cid = context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Cid', Encoding: 'Identity-V', DescendantFonts: [descendant] }));
      return { Contents: stream('BT /F1 20 Tf 300 600 Td <0001000200030004000500060007000800090010> Tj ET'), Resources: { Font: { F1: cid } } };
    });
    const out = await redacted(source, { x: 0.45, y: 0.4375, width: 0.1, height: 0.05 });
    expect(deepText(out)).not.toContain('<0001000200030004');
  });
});

describe('the rest of the document', () => {
  it('a word covered in one place and left in another is saved, not refused', async () => {
    const source = await rawPdf(({ stream, helvetica }) => ({
      Contents: stream('BT /F1 20 Tf 1 0 0 1 60 400 Tm (Rossi) Tj 1 0 0 1 60 700 Tm (Rossi) Tj ET'), Resources: { Font: { F1: helvetica } },
    }));
    expect((await textOf(await redacted(source, BAND))).map((t) => [t.text, t.y])).toEqual([['Rossi', 700]]);
  });

  it('bytes from 0x80 to 0x9F, such as curly quotes and dashes, are not changed', () => {
    const source = latin1('(\x80\x93\x94\x96\x9c\xe9) Tj');
    expect([...serialize(tokenize(source))]).toEqual([...latin1('(\x80\x93\x94\x96\x9c\xe9)\nTj')]);
  });

  it('the text after an inline picture is still read when its data ends without a space', () => {
    const bytes = latin1('q 10 0 0 10 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID 00>EI Q BT /F1 12 Tf 50 400 Td (SECRET) Tj ET');
    expect(new TextDecoder('latin1').decode(redactContent(bytes, [{ x: 0, y: 380, x2: 600, y2: 420 }]).bytes)).not.toContain('SECRET');
  });

  it('a page that shares its content with a redacted one keeps it', async () => {
    let shared;
    const make = (own) => ({ context, stream, helvetica }) => {
      shared ??= [stream('q'), stream('BT /F1 20 Tf 60 400 Td (LETTERHEAD) Tj ET Q')];
      return { Contents: context.obj([shared[0], shared[1], stream(`BT /F1 20 Tf 60 700 Td (${own}) Tj ET`)]), Resources: { Font: { F1: helvetica } } };
    };
    const source = await rawPdf(make('ONE'), make('TWO'));
    const out = await redacted(source, BAND, 2);
    expect((await textOf(out, 1)).map((t) => t.text)).toEqual(['ONE']);
    expect((await textOf(out, 2)).map((t) => t.text).sort()).toEqual(['LETTERHEAD', 'TWO']);
  });

  it('the answers of a filled form stay outside the box and go inside it', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const form = doc.getForm();
    form.createTextField('in').addToPage(page, { x: 60, y: 390, width: 200, height: 24 });
    form.createTextField('out').addToPage(page, { x: 60, y: 690, width: 200, height: 24 });
    const model = new DocumentModel(await doc.save(), 1);
    model.forms = { 0: { in: 'ANSWERSECRET', out: 'ANSWERPUBLIC' } };
    model.addMark(0, 'redact', BAND);
    const out = await build(model);
    expect(contains(out, 'ANSWERSECRET')).toBe(false);
    expect((await textOf(out)).map((t) => t.text)).toEqual(['ANSWERPUBLIC']);
  });

  it('recognised words under the box are not written back over it', async () => {
    const model = new DocumentModel(await rawPdf(({ stream }) => ({ Contents: stream('') })), 1);
    const word = (text, y) => ({ text, x: 0.1, y, w: 0.2, h: 0.02, l: Math.round(y * 100) });
    model.addMark(0, 'ocr', { x: 0, y: 0, width: 1, height: 1 }, { words: [word('SCANSECRET', 0.49), word('SCANPUBLIC', 0.2)] });
    model.addMark(0, 'redact', BAND);
    expect((await textOf(await build(model))).map((t) => t.text)).toEqual(['SCANPUBLIC']);
    model.rotatePage(0, 90);
    expect((await textOf(await build(model))).map((t) => t.text)).toEqual(['SCANPUBLIC']);
  });

  it('a note or a text added here and then covered goes; one put on the box after stays', async () => {
    const model = new DocumentModel(await rawPdf(({ stream }) => ({ Contents: stream('') })), 1);
    const at = { x: 0.1, y: 0.48, width: 0.2, height: 0.05 };
    model.addMark(0, 'note', at, { text: 'ADDEDNOTESECRET' });
    model.addMark(0, 'text', at, { text: 'ADDEDTEXTSECRET' });
    model.addMark(0, 'redact', BAND);
    model.addMark(0, 'text', at, { text: 'WITHHELD', color: '#ffffff' });
    const out = await build(model);
    expect(contains(out, 'ADDEDNOTESECRET')).toBe(false);
    expect((await textOf(out)).map((t) => t.text)).toEqual(['WITHHELD']);
  });
});

describe('what a page deleted here leaves in the file', () => {
  it('a field of the deleted page is not kept through its group, nor the page through the field', async () => {
    let group;
    const field = ({ context, stream, helvetica, page }, name, value) => {
      group ??= context.nextRef();
      const ref = context.register(context.obj({
        Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of(name), V: PDFString.of(value), Rect: [100, 390, 200, 410], Parent: group, P: page.ref,
      }));
      return { ref, entries: { Contents: stream(`BT /F1 20 Tf 60 400 Td (${value}PAGE) Tj ET`), Resources: { Font: { F1: helvetica } }, Annots: [ref] } };
    };
    let first;
    const source = await rawPdf(
      (tools) => { const made = field(tools, 'a', 'KEPT'); first = made.ref; return made.entries; },
      (tools) => { const made = field(tools, 'b', 'DELETED'); tools.context.assign(group, tools.context.obj({ T: PDFString.of('g'), Kids: [first, made.ref] })); return made.entries; },
    );
    const model = new DocumentModel(source, 2);
    model.deletePage(1);
    const out = await build(model);
    expect(contains(out, 'KEPTPAGE')).toBe(true);
    expect(contains(out, 'DELETED')).toBe(false);
  });

  it('nor through the threads of articles', async () => {
    const source = await rawPdf(
      ({ context, stream, doc }) => {
        const second = context.nextRef();
        const bead = context.register(context.obj({ Type: 'Bead', N: second, P: doc.getPage(0).ref }));
        doc.grtBead = [bead, second];
        return { Contents: stream('(FIRST) Tj'), B: [bead] };
      },
      ({ context, stream, doc, page }) => {
        context.assign(doc.grtBead[1], context.obj({ Type: 'Bead', N: doc.grtBead[0], P: page.ref }));
        return { Contents: stream('(BEADSECRET) Tj'), B: [doc.grtBead[1]] };
      },
    );
    const model = new DocumentModel(source, 2);
    model.deletePage(1);
    expect(contains(await build(model), 'BEADSECRET')).toBe(false);
  });
});

void PDFArray; void PDFRawStream; void StandardFonts;
