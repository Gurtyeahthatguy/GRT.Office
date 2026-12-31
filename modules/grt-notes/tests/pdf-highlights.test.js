import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { PDFDocument, StandardFonts, PDFName, PDFString, PDFHexString } from '../src/vendor/pdf-lib.esm.js';
import { readHighlights, highlightsNote, joinGlyphs, PdfRefused, LIMITS } from '../src/js/pdf-highlights.js';
import { readCMap, readOperators, glyphText } from '../src/js/pdf-text.js';
import { NoteDocument, toMarkdown } from '../src/js/note.js';

const LINE = 'The categorical imperative is a rule.';

/** A PDF made here with pdf-lib, and the tools to draw text and add annotations to it. */
async function makePdf(build, { title, objectStreams = false } = {}) {
  const doc = await PDFDocument.create();
  if (title !== undefined) doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { context } = doc;
  const tools = {
    doc, font, context,
    page: (size = [400, 400]) => doc.addPage(size),
    text: (page, text, x, y, size = 12) => page.drawText(text, { x, y, size, font }),
    /** The box of part of a line drawn with text(), as a highlight over it would have. */
    span: (line, part, x, y, size = 12) => {
      const at = line.indexOf(part);
      const x0 = x + font.widthOfTextAtSize(line.slice(0, at), size);
      return [x0, y - size * 0.25, x0 + font.widthOfTextAtSize(part, size), y + size * 0.9];
    },
    quads: (...boxes) => ({
      Rect: [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))],
      QuadPoints: boxes.flatMap(([x0, y0, x1, y1]) => [x0, y1, x1, y1, x0, y0, x1, y0]),
    }),
    annot: (page, fields) => {
      const ref = context.register(context.obj({ Type: 'Annot', ...fields }));
      const list = page.node.lookup(PDFName.of('Annots'));
      if (list) list.push(ref);
      else page.node.set(PDFName.of('Annots'), context.obj([ref]));
      return ref;
    },
    /** A page whose content and resources are written here by hand. */
    rawPage: (content, resources = {}, size = [400, 400]) => {
      const page = doc.addPage(size);
      page.node.set(PDFName.of('Contents'), context.register(context.stream(content)));
      page.node.set(PDFName.of('Resources'), context.obj(resources));
      return page;
    },
    helvetica: () => context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' })),
  };
  await build(tools);
  return doc.save({ useObjectStreams: objectStreams });
}

const text = (s) => PDFHexString.fromText(s);
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** A PDF written byte by byte, its cross-reference table left out, as damaged files often have it. */
function handWritten(...objects) {
  const parts = ['%PDF-1.7\n'];
  objects.forEach((object, i) => parts.push(`${i + 1} 0 obj\n`, object, '\nendobj\n'));
  parts.push(`trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\n%%EOF\n`);
  const chunks = parts.map((p) => (typeof p === 'string' ? ascii(p) : p));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

async function kant() {
  return makePdf(({ page, text: draw, span, quads, annot }) => {
    const one = page();
    draw(one, LINE, 50, 300);
    annot(one, { Subtype: 'Highlight', ...quads(span(LINE, 'categorical imperative', 50, 300)), Contents: text('Kant’s main idea'), T: PDFString.of('A. Reader'), M: PDFString.of('D:20240101120000') });
  }, { title: 'Critique of Practical Reason' });
}

describe('the text under a highlight', () => {
  it('quotes the words a highlight covers, with its comment and its page', async () => {
    const found = await readHighlights(await kant());
    expect(found.title).toBe('Critique of Practical Reason');
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ kind: 'Highlight', quote: 'categorical imperative', comment: 'Kant’s main idea', label: '1', replies: [] });
    expect(found.unread).toBe(0);
  });

  it('reads a highlight over two lines, a word broken at the line end mended', async () => {
    const first = 'the whole of philo-';
    const second = 'sophy is here';
    const bytes = await makePdf(({ page, text: draw, span, quads, annot }) => {
      const one = page();
      draw(one, first, 50, 300);
      draw(one, second, 50, 285);
      annot(one, { Subtype: 'Highlight', ...quads(span(first, 'whole of philo-', 50, 300), span(second, 'sophy is', 50, 285)) });
    });
    const [item] = (await readHighlights(bytes)).items;
    expect(item.quote).toBe('whole of philosophy is');
  });

  it('puts a space where words are drawn apart without one, and none inside a kerned word', async () => {
    const bytes = await makePdf(({ rawPage, helvetica, quads, annot }) => {
      const font = helvetica();
      const one = rawPage(ascii('BT /F1 12 Tf 50 300 Td [(Hel) 20 (lo) -600 (world)] TJ ET'), { Font: { F1: font } });
      annot(one, { Subtype: 'Highlight', ...quads([40, 296, 200, 312]) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('Hello world');
  });

  it('reads a font that maps its codes through a ToUnicode CMap, two bytes a code', async () => {
    const cmap = ascii(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0001> <0047> <0002> <00FC> endbfchar
1 beginbfrange <0003> <0005> <0074> endbfrange
1 beginbfrange <0006> <0007> [<0021> <D83DDE00>] endbfrange
endcmap CMapName currentdict /CMap defineresource pop end end`);
    const bytes = await makePdf(({ context, rawPage, quads, annot }) => {
      const descendant = context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'ABCDEF+Any', CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: 600, W: [1, [700, 500]] });
      const font = context.register(context.obj({
        Type: 'Font', Subtype: 'Type0', BaseFont: 'ABCDEF+Any', Encoding: 'Identity-H',
        DescendantFonts: [context.register(descendant)], ToUnicode: context.register(context.stream(cmap)),
      }));
      const one = rawPage(ascii('BT /F1 10 Tf 50 300 Td <00010002000300040005> Tj <00060007> Tj ET'), { Font: { F1: font } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 295, 200, 310]) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('Gütuv!😀');
  });

  it('reads the names a font gives its codes, and ligatures as letters', async () => {
    const bytes = await makePdf(({ context, rawPage, quads, annot }) => {
      const font = context.register(context.obj({
        Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Roman',
        Encoding: { Type: 'Encoding', BaseEncoding: 'WinAnsiEncoding', Differences: [1, 'fi', 'Adieresis', 'uni00E9', 'a.sc'] },
      }));
      const one = rawPage(ascii('BT /F1 12 Tf 50 300 Td (\\001nd \\002 \\003t\\004) Tj ET'), { Font: { F1: font } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 295, 300, 312]) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('find Ä éta');
    expect(glyphText('uni0041')).toBe('A');
    expect(glyphText('u1F600')).toBe('😀');
    expect(glyphText('f_f_i')).toBe('ffi');
    expect(glyphText('nonsense')).toBe(null);
  });

  it('reads text inside a form placed with a matrix', async () => {
    const bytes = await makePdf(({ context, rawPage, helvetica, quads, annot }) => {
      const font = helvetica();
      const form = context.register(context.stream(ascii('BT /F1 12 Tf 0 0 Td (inside the form) Tj ET'), {
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 50], Matrix: [1, 0, 0, 1, 0, 200], Resources: { Font: { F1: font } },
      }));
      const one = rawPage(ascii('BT /F1 12 Tf 50 100 Td (outside) Tj ET q 1 0 0 1 50 0 cm /X0 Do Q'), { Font: { F1: font }, XObject: { X0: form } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 195, 200, 212]) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('inside the form');
  });

  it('skips dictionaries and inline pictures in the content, whatever bytes they hold', async () => {
    const bytes = await makePdf(({ rawPage, helvetica, quads, annot }) => {
      const font = helvetica();
      const content = 'BT /Span << /ActualText (x) /Nested << /A [1 2] >> >> BDC /F1 12 Tf 50 300 Td (seen) Tj EMC ET\n'
        + 'BI /W 2 /H 1 /BPC 8 /CS /G ID \u0000(Tj) Tj ] EI Q\nBT /F1 12 Tf 90 300 Td (too) Tj ET';
      const one = rawPage(ascii(content), { Font: { F1: font } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 295, 200, 312]) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('seen too');
  });

  it('keeps underline, strike-out and squiggly as quotes, the strike-out struck through', async () => {
    const bytes = await makePdf(({ page, text: draw, span, quads, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      annot(one, { Subtype: 'Underline', ...quads(span(LINE, 'The', 50, 300)) });
      annot(one, { Subtype: 'StrikeOut', ...quads(span(LINE, 'is', 50, 300)) });
      annot(one, { Subtype: 'Squiggly', ...quads(span(LINE, 'rule', 50, 300)) });
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => [i.kind, i.quote])).toEqual([['Underline', 'The'], ['StrikeOut', 'is'], ['Squiggly', 'rule']]);
    const { blocks } = highlightsNote(found, 'kant.pdf');
    expect(blocks.map((b) => b.kind)).toEqual(['quote', 'quote', 'quote']);
    expect(blocks[1].runs[0]).toEqual({ text: 'is', strike: true });
    expect(blocks[0].runs[0]).toEqual({ text: 'The' });
  });

  it('leaves out a comment that only repeats the text marked', async () => {
    const bytes = await makePdf(({ page, text: draw, span, quads, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      annot(one, { Subtype: 'Highlight', ...quads(span(LINE, 'a rule', 50, 300)), Contents: text('A  rule') });
    });
    expect((await readHighlights(bytes)).items[0].comment).toBe('');
  });

  it('uses the rectangle when QuadPoints are missing', async () => {
    const bytes = await makePdf(({ page, text: draw, span, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      annot(one, { Subtype: 'Highlight', Rect: span(LINE, 'imperative', 50, 300) });
    });
    expect((await readHighlights(bytes)).items[0].quote).toBe('imperative');
  });

  it('joins characters into words and lines', () => {
    const g = (t, cx, cy) => ({ text: t, cx, cy, size: 10, width: 5, dx: 10, dy: 0 });
    expect(joinGlyphs([g('a', 0, 0), g('b', 5, 0), g('c', 20, 0)])).toBe('ab c');
    expect(joinGlyphs([g('ﬁ', 0, 0), g('x', 5, 0), g('y', 0, -14)])).toBe('fix y');
    expect(joinGlyphs([g('x', 0, 0), g('y', 5, 0)], 1)).toBe('x');
  });
});

describe('the notes of a PDF', () => {
  it('puts the annotations in page order, top to bottom and then left to right', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const [one, two] = [page(), page()];
      annot(two, { Subtype: 'Text', Rect: [10, 300, 30, 320], Contents: text('page two') });
      annot(one, { Subtype: 'Text', Rect: [200, 100, 220, 120], Contents: text('low') });
      annot(one, { Subtype: 'Text', Rect: [200, 300, 220, 320], Contents: text('high right') });
      annot(one, { Subtype: 'Text', Rect: [10, 300, 30, 320], Contents: text('high left') });
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => i.comment)).toEqual(['high left', 'high right', 'low', 'page two']);
    expect(found.items.map((i) => i.label)).toEqual(['1', '1', '1', '2']);
  });

  it('keeps sticky notes, free text and drawings with a comment, and leaves out popups, links, form fields and bare drawings', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const one = page();
      const note = annot(one, { Subtype: 'Text', Rect: [10, 300, 30, 320], Contents: text('sticky') });
      annot(one, { Subtype: 'Popup', Rect: [10, 200, 100, 300], Parent: note, Contents: text('sticky') });
      annot(one, { Subtype: 'FreeText', Rect: [10, 250, 100, 270], Contents: text('typed on the page') });
      annot(one, { Subtype: 'Link', Rect: [10, 240, 100, 250], Contents: text('a link') });
      annot(one, { Subtype: 'Widget', Rect: [10, 230, 100, 240], Contents: text('a field') });
      annot(one, { Subtype: 'Ink', Rect: [10, 200, 100, 220], Contents: text('circled') });
      annot(one, { Subtype: 'Square', Rect: [10, 100, 100, 120] });
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => [i.kind, i.comment])).toEqual([['Text', 'sticky'], ['FreeText', 'typed on the page'], ['Ink', 'circled']]);
  });

  it('puts the answers to a note under it, however deep, and writes no author or date', async () => {
    const bytes = await makePdf(({ page, text: draw, span, quads, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      const first = annot(one, { Subtype: 'Highlight', ...quads(span(LINE, 'rule', 50, 300)), Contents: text('Which rule?'), T: PDFString.of('A. Reader') });
      const answer = annot(one, { Subtype: 'Text', Rect: [0, 0, 1, 1], IRT: first, Contents: text('The moral one.'), T: PDFString.of('B. Writer') });
      annot(one, { Subtype: 'Text', Rect: [0, 0, 1, 1], IRT: answer, Contents: text('Agreed.'), M: PDFString.of('D:20250101') });
    });
    const found = await readHighlights(bytes);
    expect(found.items).toHaveLength(1);
    expect(found.items[0].replies).toEqual(['The moral one.', 'Agreed.']);
    const markdown = toMarkdown(new NoteDocument({ blocks: highlightsNote(found, 'kant.pdf').blocks }));
    expect(markdown).toContain('Agreed.');
    expect(markdown).not.toMatch(/Reader|Writer|2025|2024/);
  });

  it('cites the page by the labels the file gives it', async () => {
    const bytes = await makePdf(({ doc, context, page, annot }) => {
      const pages = [page(), page(), page(), page(), page(), page()];
      pages.forEach((p, i) => annot(p, { Subtype: 'Text', Rect: [10, 10, 20, 20], Contents: text(`n${i}`) }));
      doc.catalog.set(PDFName.of('PageLabels'), context.obj({
        Nums: [0, { S: 'r' }, 4, { S: 'D', P: PDFString.of('A-'), St: 2 }, 5, { P: PDFString.of('Cover') }],
      }));
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => i.label)).toEqual(['i', 'ii', 'iii', 'iv', 'A-2', 'Cover']);
  });

  it('reads the notes GRT Read saves, as Read writes them', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const one = page();
      annot(one, {
        Subtype: 'Text', Rect: [100, 280, 120, 300], Contents: text('Check this against the second edition.'), Name: 'Comment', C: [1, 0.85, 0.2], F: 4,
        NM: PDFString.of('grt-note-0-100-280'),
      });
    });
    const found = await readHighlights(bytes);
    expect(found.items).toMatchObject([{ kind: 'Text', comment: 'Check this against the second edition.', label: '1' }]);
  });

  it('leaves out hidden annotations', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const one = page();
      annot(one, { Subtype: 'Text', Rect: [10, 10, 20, 20], F: 2, Contents: text('hidden') });
      annot(one, { Subtype: 'Text', Rect: [10, 10, 20, 20], F: 4, Contents: text('shown') });
    });
    expect((await readHighlights(bytes)).items.map((i) => i.comment)).toEqual(['shown']);
  });

  it('takes its title from the file, without the name of the program that made it, or else from the file name', async () => {
    const titled = (title) => makePdf(({ page, annot }) => annot(page(), { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: text('x') }), { title });
    expect((await readHighlights(await titled('Microsoft Word - Essay [draft].docx'))).title).toBe('Essay draft');
    const untitled = await readHighlights(await titled('Untitled'));
    expect(untitled.title).toBe('');
    expect(highlightsNote(untitled, 'Reading list #3.pdf').title).toBe('Reading list 3');
  });
});

describe('the note made of them', () => {
  it('is a quote with where it is from, the comment under it, written as Markdown', async () => {
    const note = highlightsNote(await readHighlights(await kant()), 'kant.pdf');
    expect(note.title).toBe('Critique of Practical Reason');
    const markdown = toMarkdown(new NoteDocument({ blocks: note.blocks }));
    expect(markdown).toBe('> categorical imperative (kant.pdf, p. 1)\n\nKant’s main idea\n');
    expect(markdown).not.toMatch(/Reader|2024/);
  });

  it('says so when no text was found under a highlight, and puts a note\'s page after its last paragraph', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const one = page();
      annot(one, { Subtype: 'Highlight', Rect: [10, 300, 100, 320], Contents: text('a scanned page') });
      annot(one, { Subtype: 'Text', Rect: [10, 100, 20, 120], Contents: text('First thought.\n\nSecond thought.') });
    });
    const { blocks } = highlightsNote(await readHighlights(bytes), 'scan.pdf');
    const markdown = toMarkdown(new NoteDocument({ blocks }));
    expect(markdown).toBe('> *no text found under this highlight* (scan.pdf, p. 1)\n\na scanned page\n\nFirst thought.\n\nSecond thought. (scan.pdf, p. 1)\n');
  });

  it('keeps what the PDF says as text, markup and all', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      annot(page(), { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: text('<img src=x onerror=alert(1)> <script>x</script>') });
    });
    const { blocks } = highlightsNote(await readHighlights(bytes), 'x.pdf');
    expect(blocks[0].runs[0].text).toBe('<img src=x onerror=alert(1)> <script>x</script>');
  });
});

describe('a hostile PDF', () => {
  const refused = async (bytes, message) => {
    const error = await readHighlights(bytes).catch((e) => e);
    expect(error).toBeInstanceOf(PdfRefused);
    expect(error.message).toMatch(message);
  };

  it('refuses what is empty, not a PDF, or larger than the limit', async () => {
    await refused(new Uint8Array(0), /empty/);
    await refused(ascii('PK\u0003\u0004 not a pdf at all'), /not a PDF/);
    await refused(new Uint8Array(LIMITS.fileBytes + 1), /larger than 100 MB/);
  });

  it('refuses an encrypted PDF, saying why', async () => {
    const bytes = await makePdf(({ doc, context, page }) => {
      page();
      context.trailerInfo.Encrypt = context.register(context.obj({ Filter: 'Standard', V: 1, R: 2 }));
      return doc;
    });
    await refused(bytes, /encrypted/);
  });

  it('reads a cut-off PDF as far as it goes, or refuses it as damaged', async () => {
    const whole = await kant();
    for (const fraction of [0.2, 0.5, 0.8, 0.95]) {
      const cut = whole.slice(0, Math.floor(whole.length * fraction));
      const result = await readHighlights(cut).catch((e) => e);
      if (result instanceof Error) expect(result).toBeInstanceOf(PdfRefused);
      else expect(Array.isArray(result.items)).toBe(true);
    }
  });

  it('refuses an object stream that unpacks to more than the limit, before pdf-lib unpacks it', async () => {
    const bomb = zlib.deflateSync(Buffer.alloc(LIMITS.packed + 1024 * 1024, 0x20));
    for (const type of ['/ObjStm', '/Obj#53tm', '/XRef']) {
      const bytes = handWritten(
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [] /Count 0 >>',
        Buffer.concat([Buffer.from(`<< /Type ${type} /N 1 /First 4 /Filter /FlateDecode /Length ${bomb.length} >>\nstream\n`), bomb, Buffer.from('\nendstream')]),
      );
      await refused(bytes, /unpacks to more/);
    }
  });

  it('refuses a file that claims more objects than GRT reads', async () => {
    const packed = zlib.deflateSync(Buffer.from('1 0'));
    const many = handWritten(
      '<< /Type /Catalog /Pages 2 0 R >>',
      Buffer.concat([Buffer.from(`<< /Type /ObjStm /N 999999999 /First 3 /Filter /FlateDecode >>\nstream\n`), packed, Buffer.from('\nendstream')]),
    );
    await refused(many, /more objects/);
  });

  it('reads no more of a page than the limit when its content unpacks to more, and still lists the note', async () => {
    const bomb = zlib.deflateSync(Buffer.alloc(40 * 1024 * 1024, 0x20));
    const bytes = await makePdf(({ context, page, annot }) => {
      const one = page();
      one.node.set(PDFName.of('Contents'), context.register(context.stream(bomb, { Filter: 'FlateDecode' })));
      annot(one, { Subtype: 'Highlight', Rect: [10, 10, 100, 30], Contents: text('still here') });
    });
    const found = await readHighlights(bytes);
    expect(found.unread).toBe(1);
    expect(found.items[0]).toMatchObject({ quote: '', comment: 'still here' });
  });

  it('stops at a form that draws itself', async () => {
    const bytes = await makePdf(({ context, rawPage, helvetica, quads, annot }) => {
      const font = helvetica();
      const ref = context.nextRef();
      const form = context.stream(ascii('BT /F1 12 Tf 0 0 Td (Hello) Tj ET /X0 Do /X0 Do /X0 Do'), {
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], Matrix: [1, 0, 0, 1, 0, -40], Resources: { Font: { F1: font }, XObject: { X0: ref } },
      });
      context.assign(ref, form);
      const one = rawPage(ascii('q 1 0 0 1 50 340 cm /X0 Do Q'), { Font: { F1: font }, XObject: { X0: ref } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 295, 200, 312]) });
    });
    const started = Date.now();
    const found = await readHighlights(bytes);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(found.items[0].quote).toMatch(/^Hello/);
  });

  it('walks a page tree that holds itself only once', async () => {
    const bytes = await makePdf(({ doc, page, annot }) => {
      const one = page();
      annot(one, { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: text('once') });
      const kids = doc.catalog.Pages().Kids();
      kids.push(doc.catalog.get(PDFName.of('Pages')));
      kids.push(one.ref);
    });
    expect((await readHighlights(bytes)).items.map((i) => i.comment)).toEqual(['once']);
  });

  it('falls back to the rectangle for too many QuadPoints, and skips quadrilaterals far off the page', async () => {
    const bytes = await makePdf(({ page, text: draw, span, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      const box = span(LINE, 'rule', 50, 300);
      annot(one, { Subtype: 'Highlight', Rect: box, QuadPoints: new Array(8 * (LIMITS.quads + 1)).fill(1) });
      annot(one, { Subtype: 'Highlight', Rect: [0, 0, 1, 1], QuadPoints: [0, 1e300, 1e300, 1e300, 0, -1e300, 1e300, -1e300] });
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => i.quote).sort()).toEqual(['', 'rule']);
  });

  it('keeps a CMap with huge ranges and floods of entries cheap', () => {
    const ranges = Array.from({ length: 20_000 }, (_, i) => `<${(i * 3).toString(16).padStart(4, '0')}> <${(i * 3 + 2).toString(16).padStart(4, '0')}> <0041>`).join('\n');
    const array = Array.from({ length: 100_000 }, () => '<0042>').join(' ');
    const source = `1 begincodespacerange <0000> <FFFF> endcodespacerange\n20000 beginbfrange\n${ranges}\nendbfrange\n1 beginbfrange <0000> <FFFF> [${array}] endbfrange\n1 beginbfrange <00000000> <FFFFFFFF> <0041> endbfrange`;
    const started = Date.now();
    const map = readCMap(ascii(source));
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(map.ranges.length).toBeLessThanOrEqual(10_000);
    expect(map.chars.size).toBeLessThanOrEqual(65_536);
    expect(map.spaces).toEqual([{ length: 2, low: 0, high: 0xffff }]);
  });

  it('reads a page of many characters through a CMap of many ranges in good time', async () => {
    const ranges = Array.from({ length: 9000 }, (_, i) => `<${(i * 4).toString(16).padStart(4, '0')}> <${(i * 4 + 3).toString(16).padStart(4, '0')}> <0041>`).join('\n');
    const cmap = ascii(`1 begincodespacerange <0000> <FFFF> endcodespacerange\n9000 beginbfrange\n${ranges}\nendbfrange`);
    const shown = Array.from({ length: 50_000 }, (_, i) => ((i * 7) % 36000).toString(16).padStart(4, '0')).join('');
    const bytes = await makePdf(({ context, rawPage, quads, annot }) => {
      const descendant = context.register(context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Any', DW: 1 }));
      const font = context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'Any', Encoding: 'Identity-H', DescendantFonts: [descendant], ToUnicode: context.register(context.stream(cmap)) }));
      const one = rawPage(ascii(`BT /F1 10 Tf 50 300 Td <${shown}> Tj ET`), { Font: { F1: font } });
      annot(one, { Subtype: 'Highlight', ...quads([45, 295, 60, 310]) });
    });
    const started = Date.now();
    const found = await readHighlights(bytes);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(found.items[0].quote.length).toBeGreaterThan(0);
  });

  it('stops reading content past its budget of tokens', () => {
    const many = ascii('1 '.repeat(5000));
    expect(() => readOperators(many, () => {}, { tokens: 1000 })).toThrow(/more in it than GRT reads/);
    const operators = [];
    readOperators(ascii('[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[ (x) ]]]] ]]]] Tj ) > } 1 2 re'), (op) => operators.push(op));
    expect(operators).toEqual(['Tj', 're']);
  });

  it('stops at the annotation limit and says it did', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      for (let p = 0; p < 3; p += 1) {
        const one = page();
        for (let i = 0; i < LIMITS.perPage; i += 1) annot(one, { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: PDFString.of(`n${i}`) });
      }
    });
    const found = await readHighlights(bytes);
    expect(found.items).toHaveLength(LIMITS.annotations);
    expect(found.cut).toBe(true);
  });

  it('cuts a comment of a megabyte, and takes out control characters and direction overrides', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      const one = page();
      annot(one, { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: PDFString.of('x'.repeat(1024 * 1024)) });
      annot(one, { Subtype: 'Text', Rect: [1, 1, 2, 2], Contents: text('a\u0000b\u202ec\u0007d\u200be') });
    });
    const found = await readHighlights(bytes);
    expect(found.items.map((i) => i.comment.length)).toContain(LIMITS.text);
    expect(found.items.map((i) => i.comment)).toContain('abcde');
  });

  it('reads past a name of megabytes', async () => {
    const bytes = await makePdf(({ page, annot }) => {
      annot(page(), { Subtype: 'A'.repeat(2 * 1024 * 1024), Rect: [1, 1, 2, 2], Contents: text('odd kind') });
    });
    expect((await readHighlights(bytes)).items.map((i) => i.comment)).toEqual(['odd kind']);
  });

  it('reads a file whose objects are packed in object streams', async () => {
    const bytes = await makePdf(({ page, text: draw, span, quads, annot }) => {
      const one = page();
      draw(one, LINE, 50, 300);
      annot(one, { Subtype: 'Highlight', ...quads(span(LINE, 'imperative', 50, 300)) });
    }, { objectStreams: true });
    expect(new TextDecoder('latin1').decode(bytes)).toContain('/ObjStm');
    expect((await readHighlights(bytes)).items[0].quote).toBe('imperative');
  });
});
