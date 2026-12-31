// @vitest-environment jsdom

/** What leaves the program. */

import { describe, it, expect } from 'vitest';
import { PDFDocument } from '../src/vendor/pdf-lib.esm.js';
import { SlidesModel } from '../src/js/model.js';
import { toHtml, slideToSvg, slideToPrintPage, wrapText, runMarkup } from '../src/js/export.js';
import { renderToPdf } from '../src/js/core/pdf.js';
import { auditBytes } from '../src/js/core/metadata.js';

/** The smallest PNG. */
const onePixelPng = () => new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54,
  0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01,
  0x0d, 0x0a, 0x2d, 0xb4,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function sampleDeck() {
  const model = new SlidesModel();
  const first = model.slides[0];
  model.addElement(first.id, {
    kind: 'text', x: 160, y: 200, w: 1600, h: 300, style: 'title',
    content: [{ text: 'A talk about ' }, { text: 'something', bold: true }],
  });
  const second = model.addSlide();
  model.addElement(second.id, {
    kind: 'text', x: 160, y: 200, w: 1600, h: 400, style: 'body',
    content: [{ text: 'The second slide' }],
  });
  model.addElement(second.id, { kind: 'shape', x: 100, y: 700, w: 300, h: 200 });
  return model;
}

describe('The exported HTML leaves no fingerprint', () => {
  it('names no software and carries no comment', () => {
    const html = toHtml(sampleDeck());

    for (const term of ['GRT', 'Slides', 'generator', 'Generator', 'PowerPoint']) {
      expect(html).not.toContain(term);
    }
    expect(html).not.toContain('<!--');
    expect(html).not.toContain('name="generator"');
  });

  it('carries no date, in any form', () => {
    const html = toHtml(sampleDeck());

    for (const year of ['2024', '2025', '2026', '2027', '1970']) {
      expect(html).not.toContain(year);
    }
  });

  it('does not put the file name in the title by default', () => {
    // A file name often carries more than its author intends.
    const model = sampleDeck();
    model.path = '/home/someone/Q3 layoffs draft.grt';

    expect(toHtml(model)).toContain('<title>Presentation</title>');
  });

  it('is the same bytes every time', () => {
    const model = sampleDeck();
    expect(toHtml(model)).toBe(toHtml(model));
  });
});

describe('The exported HTML is a working presentation', () => {
  it('contains one section per slide', () => {
    const html = toHtml(sampleDeck());
    // Matched on the opening tag rather than an exact class attribute.
    expect((html.match(/<section class="slide /g) ?? []).length).toBe(2);
  });

  it('brings its own keyboard navigation', () => {
    const html = toHtml(sampleDeck());

    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'Home', 'End']) {
      expect(html).toContain(key);
    }
  });

  it('supports the black and white screen keys presenters expect', () => {
    // Standard practice for moving attention between slides.
    // off the screen.
    const html = toHtml(sampleDeck());
    expect(html).toContain("k==='b'");
    expect(html).toContain("k==='w'");
  });

  it('needs no network resource of any kind', () => {
    const html = toHtml(sampleDeck());

    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('<link');
    expect(html).not.toMatch(/<script[^>]+src=/);
  });

  it('inlines images as data URLs', () => {
    const model = sampleDeck();
    model.addElement(model.slides[0].id, {
      kind: 'image', resource: 'resources/img-001.png', x: 0, y: 0, w: 100, h: 100,
    });

    const html = toHtml(model, new Map([['resources/img-001.png', 'data:image/png;base64,AAAA']]));

    expect(html).toContain('data:image/png;base64,AAAA');
  });

  it('marks a missing image instead of dropping it silently', () => {
    const model = sampleDeck();
    model.addElement(model.slides[0].id, {
      kind: 'image', resource: 'resources/gone.png', x: 0, y: 0, w: 100, h: 100,
    });

    expect(toHtml(model)).toContain('class="el missing"');
  });

  it('escapes text that would otherwise break the page', () => {
    const model = new SlidesModel();
    model.addElement(model.slides[0].id, {
      kind: 'text', content: [{ text: '</script><script>alert(1)</script>' }],
    });

    const html = toHtml(model);
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('Runs keep their formatting', () => {
  it('bold, italic and underline each get their own tag', () => {
    expect(runMarkup({ text: 'x', bold: true })).toContain('<strong>');
    expect(runMarkup({ text: 'x', italic: true })).toContain('<em>');
    expect(runMarkup({ text: 'x', underline: true })).toContain('<u>');
  });

  it('escapes before wrapping, not after', () => {
    expect(runMarkup({ text: '<b>', bold: true })).toBe('<strong>&lt;b&gt;</strong>');
  });
});

describe('SVG export', () => {
  it('produces one document per slide with the background painted', () => {
    const model = sampleDeck();
    const svg = slideToSvg(model, model.slides[0].id);

    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('#ffffff');
  });

  it('carries no software name', () => {
    const model = sampleDeck();
    expect(slideToSvg(model, model.slides[0].id)).not.toContain('GRT');
  });
});

describe('PDF export', () => {
  it('produces a readable page per slide with metadata cleared', async () => {
    const model = sampleDeck();
    const bytes = await renderToPdf(slideToPrintPage(model, model.slides[0].id), { audit: false });

    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getAuthor()).toBe('');
    expect(doc.getCreationDate()?.getUTCFullYear()).toBe(1970);
  });

  it('leaves no generator fingerprint in the bytes', async () => {
    const model = sampleDeck();
    const bytes = await renderToPdf(slideToPrintPage(model, model.slides[0].id), { audit: false });

    expect(auditBytes(bytes)).toEqual([]);
  });

  it('uses the slide size as the page size', async () => {
    const model = sampleDeck();
    const page = slideToPrintPage(model, model.slides[0].id);

    expect(page.width).toBe(model.canvas.w);
    expect(page.height).toBe(model.canvas.h);
  });
});

describe('Text wrapping', () => {
  it('breaks a long line rather than letting it run off the slide', () => {
    expect(wrapText('one two three four five six seven eight nine', 300, 32).length)
      .toBeGreaterThan(1);
  });

  it('keeps explicit line breaks', () => {
    expect(wrapText('first\nsecond', 2000, 32)).toEqual(['first', 'second']);
  });
});

describe('Images reach the PDF', () => {
  /** The smallest valid PNG: one transparent pixel. */
  function deckWithImage() {
    const model = new SlidesModel();
    model.addElement(model.slides[0].id, {
      kind: 'image', resource: 'resources/a.png', x: 100, y: 100, w: 400, h: 300,
    });
    return model;
  }

  it('an image becomes an image primitive, not an empty frame', () => {
    // Both this module and GRT Paper drew an outline and nothing else,
    // because the shared engine had no image primitive at all.
    const model = deckWithImage();
    const page = slideToPrintPage(model, model.slides[0].id,
      new Map([['resources/a.png', onePixelPng()]]));

    expect(page.primitives.some((p) => p.type === 'image')).toBe(true);
  });

  it('and the engine embeds it', async () => {
    const model = deckWithImage();
    const page = slideToPrintPage(model, model.slides[0].id,
      new Map([['resources/a.png', onePixelPng()]]));
    const pdf = await renderToPdf(page, { audit: false });

    expect(new TextDecoder('latin1').decode(pdf)).toContain('/Image');
    expect(auditBytes(pdf)).toEqual([]);
  });

  it('a missing picture stays an outline, so the gap is visible', () => {
    const model = deckWithImage();
    const page = slideToPrintPage(model, model.slides[0].id, new Map());

    expect(page.primitives.some((p) => p.type === 'image')).toBe(false);
    expect(page.primitives.some((p) => p.type === 'rect' && p.stroke)).toBe(true);
  });
});

describe('An element on the page', () => {
  it('keeps its whole style, font names with quotes in them included', async () => {
    const { elementMarkup } = await import('../src/js/export.js');
    const model = new SlidesModel();
    const element = model.addElement(model.slides[0].id, { kind: 'text', content: [{ text: 'Centred' }] });
    model.setElementText(model.slides[0].id, [element.id], { valign: 'middle' });
    const holder = document.createElement('div');
    holder.innerHTML = elementMarkup(element, model);
    const node = holder.firstElementChild;
    expect(node.style.fontFamily).toContain('Segoe UI');
    expect(node.style.display).toBe('flex');
    expect(node.style.justifyContent).toBe('center');
  });

  it('draws a freeform shape from its outline, and turns it in the PDF as on screen', async () => {
    const { elementMarkup } = await import('../src/js/export.js');
    const { pagePaths } = await import('../src/js/core/draw/render.js');
    const model = new SlidesModel();
    // An outline of the older kind, in a 0 to 100 box, becomes a path of its own nodes.
    const element = model.addElement(model.slides[0].id, { kind: 'shape', shape: 'path', path: 'M 0 0 L 100 0 L 0 100 Z', x: 100, y: 100, w: 200, h: 100 });
    expect(element.kind).toBe('path');
    const holder = document.createElement('div');
    holder.innerHTML = elementMarkup(element, model);
    expect(holder.querySelector('path').getAttribute('d')).toBe('M0 0L200 0L0 100L0 0Z');
    expect(pagePaths(element)[0].d).toBe('M100 100L300 100L100 200L100 100Z');
    element.rotation = 90;
    expect(pagePaths(element)[0].d).toBe('M250 50L250 250L150 50L250 50Z');
  });
});

describe('Charts and formulas leave the program too', () => {
  const deck = () => {
    const model = new SlidesModel();
    const id = model.slides[0].id;
    model.addElement(id, { kind: 'chart', x: 100, y: 100, w: 800, h: 500, type: 'column', title: 'Harvest', data: { categories: ['Spring', 'Autumn'], series: [{ name: 'Apples', values: [3, 7] }] } });
    model.addElement(id, { kind: 'formula', x: 1000, y: 100, w: 400, h: 200, tex: 'e=mc^2' });
    return { model, id };
  };

  it('in a slide exported as a picture', () => {
    const { model, id } = deck();
    const root = new DOMParser().parseFromString(slideToSvg(model, id), 'image/svg+xml');
    expect(root.querySelector('parsererror')).toBeNull();
    for (const word of ['Harvest', 'Autumn', 'Apples', 'e=mc^2']) expect(root.documentElement.textContent).toContain(word);
  });

  it('in the PDF, inside their boxes', () => {
    const { model, id } = deck();
    const { primitives } = slideToPrintPage(model, id);
    const words = primitives.filter((p) => p.type === 'text');
    for (const word of ['Harvest', 'Autumn', 'Apples', 'e=mc^2']) expect(words.some((p) => p.text.includes(word)), word).toBe(true);
    const title = words.find((p) => p.text.includes('Harvest'));
    expect(title.x).toBeGreaterThan(100);
    expect(title.x).toBeLessThan(900);
    expect(title.y).toBeGreaterThan(90);
    expect(title.y).toBeLessThan(600);
  });
});

describe('What a slide looks like is what leaves it', () => {
  const page = (elements, bytes = new Map(), images = new Map()) => {
    const model = new SlidesModel({ slides: [{ elements }] });
    const id = model.slides[0].id;
    return { print: slideToPrintPage(model, id, bytes, images).primitives, svg: new DOMParser().parseFromString(slideToSvg(model, id, images), 'image/svg+xml') };
  };

  it('bullets, numbers and indents of a list', () => {
    const { print, svg } = page([{ kind: 'text', x: 100, y: 100, w: 900, h: 400, size: 40, content: [{ text: 'One\nTwo\nThree' }], paras: [{ level: 0, list: 'bullet' }, { level: 1, list: 'bullet' }, { level: 0, list: 'number' }] }]);
    expect(print.filter((p) => p.type === 'text').map((p) => [p.text, p.x])).toEqual([['•', 100], ['One', 128], ['–', 136], ['Two', 164], ['1.', 100], ['Three', 128]]);
    expect([...svg.querySelectorAll('text')].map((t) => t.textContent)).toEqual(['•', 'One', '–', 'Two', '1.', 'Three']);
  });

  it('the turn of a text box, a table, a line and a picture', async () => {
    const png = onePixelPng();
    const at = { x: 100, y: 100, w: 400, h: 200, rotation: 90 };
    const { print, svg } = page([
      { kind: 'text', ...at, size: 40, content: [{ text: 'Turned' }] }, { kind: 'table', ...at, rows: 1, cols: 1, cells: [['Cell']] },
      { kind: 'line', ...at, thickness: 4 }, { kind: 'image', ...at, resource: 'resources/a.png' },
    ], new Map([['resources/a.png', png]]), new Map([['resources/a.png', 'data:image/png;base64,AA==']]));
    const words = print.filter((p) => p.type === 'text');
    expect(words.map((p) => [p.text, Math.round(p.turn)])).toEqual([['Turned', 90], ['Cell', 90]]);
    // A box from 100 to 500 across, turned about its middle, begins at its top right.
    expect(words[0].baseline.map(Math.round)).toEqual([360, 0]);
    const picture = print.find((p) => p.type === 'image');
    expect(picture.matrix).toBeTruthy();
    expect(picture.bytes).toEqual(png);
    expect([picture.w, picture.h].map(Math.round)).toEqual([200, 400]);
    expect(svg.querySelectorAll('g[transform^="rotate(90 300 200)"]')).toHaveLength(4);
  });

  it('the head of an arrow, the lines of a long cell, and a picture stretched over its box', () => {
    const { print, svg } = page([
      { kind: 'line', x: 0, y: 0, w: 100, h: 0, thickness: 4, arrow: true, fill: '#112233' },
      { kind: 'table', x: 0, y: 200, w: 200, h: 300, size: 20, rows: 1, cols: 1, cells: [['A cell with more words in it than one line of it holds']] },
      { kind: 'image', x: 0, y: 600, w: 300, h: 100, fit: 'fill', resource: 'resources/a.png' },
    ], new Map([['resources/a.png', onePixelPng()]]), new Map([['resources/a.png', 'data:image/png;base64,AA==']]));
    expect(print.find((p) => p.type === 'polygon')).toMatchObject({ fill: '#112233' });
    expect(svg.querySelector('polygon')).toBeTruthy();
    expect(print.filter((p) => p.type === 'text').length).toBeGreaterThan(2);
    expect(print.find((p) => p.type === 'image').stretch).toBe(true);
    expect(svg.querySelector('image').getAttribute('preserveAspectRatio')).toBe('none');
  });
});

describe('A file made to run something', () => {
  it('stays text in the page, in the exported HTML and in the picture', async () => {
    const { elementMarkup } = await import('../src/js/export.js');
    const bad = '1"><img src=x onerror=alert(1)>';
    const model = new SlidesModel({
      styles: { body: { font: bad, size: bad, color: bad, align: bad, bold: true }, title: null },
      theme: { accent: bad },
      fonts: [{ id: 'custom-1', name: '</style><script>alert(1)</script>', resource: 'resources/f.ttf' }, null, { id: 7 }],
      slides: [{ elements: [
        { kind: 'text', x: 0, y: 0, w: 100, h: 50, size: bad, align: bad, valign: bad, font: bad, lineHeight: bad, spaceBefore: bad, spaceAfter: bad, indent: bad, content: [{ text: 'words' }], paras: [{ level: 1, list: 'bullet' }] },
        { kind: 'text', x: 0, y: 0, w: 100, h: 50, content: [{ text: 'styled' }] },
        { kind: 'line', x: 0, y: 0, w: 100, h: 50, thickness: bad },
        { kind: 'path', x: 0, y: 0, w: 100, h: 50, stroke: bad, strokeWidth: bad, fill: bad, subpaths: [{ closed: false, nodes: [{ x: 0, y: 0 }, { x: 9, y: 9 }] }] },
        { kind: 'table', x: 0, y: 0, w: 100, h: 50, size: bad, align: bad, cells: [['x']] },
        { kind: 'image', x: 0, y: 0, w: 100, h: 50, resource: bad, fit: bad },
      ] }],
    });
    const images = new Map([['resources/f.ttf', 'data:font/ttf;base64,AA==']]);
    const slide = model.slides[0];
    const pages = [slide.elements.map((e) => elementMarkup(e, model, images)).join(''), toHtml(model, images), slideToSvg(model, slide.id, images)]
      .map((html) => new DOMParser().parseFromString(html, 'text/html'));
    for (const page of pages) expect(page.querySelector('img[onerror]')).toBeNull();
    expect(pages[1].querySelectorAll('script')).toHaveLength(1);
    // What the file says rightly stays.
    const kept = new SlidesModel({ styles: { body: { font: 'serif', size: 40, color: '#abcdef', align: 'right', bold: true, italic: false } }, fonts: [{ id: 'custom-1', name: 'Alte Haas', resource: 'resources/f.ttf' }], slides: [{ elements: [{ kind: 'text', size: 12.5, align: 'center', valign: 'middle', font: 'custom-1', lineHeight: 1.5, spaceBefore: 4, spaceAfter: 6, indent: 20 }] }] });
    expect(kept.styles.body).toEqual({ font: 'serif', size: 40, color: '#abcdef', align: 'right', bold: true, italic: false });
    expect(kept.fonts).toEqual([{ id: 'custom-1', name: 'Alte Haas', resource: 'resources/f.ttf' }]);
    expect(kept.slides[0].elements[0]).toMatchObject({ size: 12.5, align: 'center', valign: 'middle', font: 'custom-1', lineHeight: 1.5, spaceBefore: 4, spaceAfter: 6, indent: 20 });
  });
});
