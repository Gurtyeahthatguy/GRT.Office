// @vitest-environment jsdom

/** EPUB, XPS and CBZ opened to read: their archives under limits, their content cleaned before it is shown. */

import { describe, it, expect } from 'vitest';
import { makeZip, png, font, obfuscated, epub, xps } from './book-files.js';
import { readZip, resolveIn, MAX_ENTRIES } from '../src/js/books/zip.js';
import { cleanStylesheet, cleanDeclarations, cleanSelector } from '../src/js/books/clean-css.js';
import { cleanChapter } from '../src/js/books/clean-html.js';
import { readEpub, parseChapter } from '../src/js/books/epub.js';
import { readXps, pathData, colourOf, matrixOf } from '../src/js/books/xps.js';
import { readCbz } from '../src/js/books/cbz.js';
import { openBook, isBookPath } from '../src/js/books/open.js';
import { Pictures, pictureType, pictureRefusal, pictureDpi } from '../src/js/books/pictures.js';
import { fontLook, deobfuscate, familyValue } from '../src/js/books/font-look.js';

const encoder = new TextEncoder();
const urls = () => {
  const made = [];
  return { made, makeUrl: (blob) => { made.push(blob); return `blob:test/${made.length}`; }, dropUrl: () => {} };
};

describe('the archive', () => {
  it('reads stored and deflated entries, by any case of their name', async () => {
    const zip = readZip(makeZip([['a/One.txt', 'first'], ['b.bin', new Uint8Array([1, 2, 3]), { store: true }], ['dir/', '']]));
    expect(zip.names).toEqual(['a/One.txt', 'b.bin']);
    expect(await zip.text('a/one.TXT')).toBe('first');
    expect([...await zip.bytes('b.bin')]).toEqual([1, 2, 3]);
    expect(await zip.bytes('missing')).toBeNull();
    expect([...await zip.head('a/One.txt', 3)]).toEqual([...encoder.encode('fir')]);
  });

  it('refuses what is not an archive, and one with more entries than the limit', () => {
    expect(() => readZip(encoder.encode('just some words, not a zip at all'))).toThrow(/not a ZIP/);
    const bytes = makeZip([['a', 'x']]);
    new DataView(bytes.buffer).setUint16(bytes.length - 12, MAX_ENTRIES + 1, true);
    expect(() => readZip(bytes)).toThrow(/more than the 10000/);
  });

  it('refuses a bomb: an entry that grows a thousand times', () => {
    expect(() => readZip(makeZip([['zeros', new Uint8Array(2 * 1024 * 1024)]]))).toThrow(/grows more than 100 times/);
  });

  it('refuses entries laid over one another', () => {
    expect(() => readZip(makeZip([['a', 'aaaa'], ['b', 'bbbb', { offset: 0 }]]))).toThrow();
  });

  it('CANARY: an entry that says it is smaller than it unpacks is refused, not trusted', async () => {
    const zip = readZip(makeZip([['big', 'x'.repeat(5000), { size: 10 }]]));
    await expect(zip.bytes('big')).rejects.toThrow(/damaged, or larger/);
    const longer = readZip(makeZip([['short', 'abc', { size: 30 }]]));
    await expect(longer.bytes('short')).rejects.toThrow(/not the size/);
  });

  it('refuses an entry locked with a password', async () => {
    const zip = readZip(makeZip([['locked', 'secret', { flags: 1 }]]));
    await expect(zip.bytes('locked')).rejects.toThrow(/password/);
  });

  it('resolves addresses inside the archive and nothing outside it', () => {
    expect(resolveIn('OEBPS/text/one.xhtml', '../images/a%20b.png#x')).toEqual({ path: 'OEBPS/images/a b.png', fragment: 'x' });
    expect(resolveIn('OEBPS/text/one.xhtml', '#here')).toEqual({ path: 'OEBPS/text/one.xhtml', fragment: 'here' });
    expect(resolveIn('Documents/1/Pages/1.fpage', '/Resources/f.odttf').path).toBe('Resources/f.odttf');
    for (const outside of ['http://example.com/a.png', 'file:///etc/passwd', 'javascript:alert(1)', '//example.com/x', 'data:image/png;base64,AA', '../../../x']) {
      expect(resolveIn('OEBPS/one.xhtml', outside)).toBeNull();
    }
  });
});

describe('style sheets', () => {
  it('keep what draws and drop what fetches, binds code or leaves the box', () => {
    const css = cleanStylesheet(`@import "x.css"; @charset "utf-8";
      @font-face { font-family: F; src: url(f.ttf); }
      body { margin: 0; position: fixed; behavior: url(x.htc); -moz-binding: url(x.xml#b); }
      p { color: red; background: url(http://example.com/x.png); width: expression(alert(1)); content: "\\201C"; }
      svg|a { color: blue; }
      @media screen and (min-width: 30em) { html p { line-height: 1.4; } }
      @page { margin: 1cm; }`);
    expect(css).toContain('.book-body { margin: 0 }');
    expect(css).toContain('p { color: red }');
    expect(css).toContain('@media screen and (min-width: 30em) {');
    expect(css).toContain('.book-html p { line-height: 1.4 }');
    for (const gone of ['url', 'import', 'font-face', 'fixed', 'behavior', 'binding', 'expression', 'svg|a', '@page', '\\']) expect(css).not.toContain(gone);
  });

  it('rewrite html and body only where they are elements', () => {
    expect(cleanSelector('body.calibre > p')).toBe('.book-body.calibre > p');
    expect(cleanSelector(':root h1, p.body, #html')).toBe('.book-html h1, p.body, #html');
    expect(cleanSelector(':host p')).toBeNull();
    expect(cleanDeclarations('color: red; --x: 1; width: var(--x); font: 12px serif')).toBe('color: red; font: 12px serif');
  });

  it('leave a rule budget, so a sheet cannot grow without end', () => {
    const sheet = Array.from({ length: 50 }, (_, i) => `.c${i} { color: red; }`).join('\n');
    expect(cleanStylesheet(sheet, { rules: 10 }).split('\n')).toHaveLength(10);
  });
});

describe('chapters', () => {
  const links = { link: (href) => (href.startsWith('two') ? { chapter: 1, fragment: 'start' } : null), picture: (href) => (/^https?:/.test(href) ? null : `pics/${href}`) };
  const clean = (body) => cleanChapter(parseChapter(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`), document, links);

  it('are rebuilt without scripts, handlers, forms, frames or players', () => {
    const { root, left } = clean(`<p onclick="evil()" class="a b" id="p1">Hello <b>there</b></p>
      <script>evil()</script><iframe src="x"></iframe><object data="x"></object><embed src="x"/>
      <form><input value="q"/><button>Go</button><textarea>t</textarea><label>kept words</label></form>
      <video src="v.mp4" autoplay="autoplay">fallback</video><audio src="a.mp3"/>`);
    const html = root.outerHTML;
    expect(root.querySelector('#p1').textContent).toBe('Hello there');
    expect(root.querySelector('#p1').getAttribute('class')).toBe('a b');
    for (const gone of ['onclick', 'script', 'iframe', 'object', 'embed', 'input', 'button', 'textarea', 'form', 'video', 'audio', 'evil']) expect(html).not.toContain(gone);
    expect(root.textContent).toContain('kept words');
    expect(root.textContent).toContain('[A film, kept in the book and not played]');
    expect(root.textContent).toContain('[A sound, kept in the book and not played]');
    expect(left).toBeGreaterThan(5);
  });

  it('follow links inside the book and only show those that lead out', () => {
    const { root } = clean('<a href="two.xhtml#start">in</a><a href="javascript:alert(1)">js</a><a href="https://example.com/">out</a>');
    const [inside, script, outside] = root.querySelectorAll('a');
    expect(inside.dataset.chapter).toBe('1');
    expect(inside.dataset.fragment).toBe('start');
    for (const a of [inside, script, outside]) expect(a.hasAttribute('href')).toBe(false);
    expect(outside.getAttribute('title')).toBe('A link out of the book, not followed: https://example.com/');
    expect(script.className).toBe('book-outside');
  });

  it('take pictures only from inside the book, and clean the style of each element', () => {
    const { root } = clean('<img src="a.png" alt="A" width="20"/><img src="http://example.com/t.png" alt="Far"/><p style="color: blue; background-image: url(x.png); position: fixed">x</p>');
    const img = root.querySelector('img');
    expect(img.dataset.picture).toBe('pics/a.png');
    expect(img.hasAttribute('src')).toBe(false);
    expect(root.querySelectorAll('img')).toHaveLength(1);
    expect(root.textContent).toContain('[Picture: Far]');
    expect(root.querySelector('p').getAttribute('style')).toBe('color: blue');
  });

  it('keep plain drawings and formulas, without their scripts or links', () => {
    const { root } = clean(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
        <script>evil()</script><image xlink:href="cover.png" width="10" height="10"/><rect width="5" height="5" fill="url(#g)" onload="evil()"/>
        <foreignObject><p>inside</p></foreignObject><a xlink:href="http://example.com"><circle r="2"/></a></svg>
      <math xmlns="http://www.w3.org/1998/Math/MathML" href="http://example.com"><mi>x</mi><mo>+</mo><mn>1</mn></math>`);
    const svg = root.querySelector('svg');
    expect(svg.querySelector('image').getAttribute('data-picture')).toBe('pics/cover.png');
    expect(svg.querySelector('rect').hasAttribute('fill')).toBe(false);
    expect(svg.querySelector('circle')).not.toBeNull();
    expect(svg.outerHTML).not.toMatch(/script|onload|foreignObject|example\.com/);
    expect(root.querySelector('math').textContent).toBe('x+1');
    expect(root.querySelector('math').hasAttribute('href')).toBe(false);
  });

  it('keep only the words past a depth no book needs', () => {
    const deep = `${'<div>'.repeat(150)}deep words${'</div>'.repeat(150)}`;
    const { root } = clean(deep);
    expect(root.textContent).toContain('deep words');
    expect(root.querySelectorAll('div').length).toBeLessThan(110);
  });

  it('keep their words when empty elements and named spaces are in one chapter', () => {
    const page = (head, body) => parseChapter(`<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head>${head}</head><body>${body}</body></html>`).body.textContent;
    expect(page('<title/>', '<p>One&nbsp;line.</p>')).toContain('One\u00a0line.');
    expect(page('<title>x</title><script src="a.js"/>', '<p>One&nbsp;line <i/>and the rest.</p>')).toContain('and the rest.');
  });

  it('are read as HTML when they are not well-formed XML, and never expand entities', () => {
    const loose = parseChapter('<html><body><p>one&nbsp;two<br>three</body></html>');
    expect(loose.body.textContent).toContain('one\u00a0two');
    const laughs = `<?xml version="1.0"?><!DOCTYPE html [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>
      <html xmlns="http://www.w3.org/1999/xhtml"><body><p>&b;</p></body></html>`;
    const doc = parseChapter(laughs);
    expect(doc.body?.textContent ?? '').not.toContain('aaaaaaaaaaaaaaaaaaaa');
  });
});

describe('EPUB', () => {
  it('opens a book: its title, chapters in order and contents with their levels', async () => {
    const book = await openBook(epub());
    expect(book.kind).toBe('epub');
    expect(book.title).toBe('A Test Book');
    expect(book.language).toBe('en');
    expect(book.chapters.map((c) => c.path)).toEqual(['OEBPS/text/one.xhtml', 'OEBPS/text/two.xhtml']);
    expect(book.contents).toEqual([
      { title: 'The First Chapter', chapter: 0, fragment: '', level: 0 },
      { title: 'Its Middle', chapter: 0, fragment: 'middle', level: 1 },
      { title: 'The Second Chapter', chapter: 1, fragment: '', level: 0 },
    ]);
  });

  it('shows a chapter cleaned, with its own style sheet made safe', async () => {
    const book = await openBook(epub());
    const { root, css } = await book.chapter(0);
    expect(root.querySelector('h1').textContent).toBe('The First Chapter');
    expect(root.querySelector('.book-body').classList.contains('calibre')).toBe(true);
    expect(root.querySelector('img').dataset.picture).toBe('OEBPS/images/cover.png');
    expect(root.querySelector('a.book-link').dataset.chapter).toBe('1');
    expect(root.outerHTML).not.toMatch(/script|onclick|iframe|<form|<input|example\.com\/tracker/);
    expect(css).toContain('.book-body { margin: 0 5% }');
    expect(css).toContain('.calibre p { text-indent: 1em }');
    expect(css).not.toMatch(/url|import|font-face|fixed/);
  });

  it('reads the contents of an EPUB 2 book from its NCX', async () => {
    const opf = `<package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata/><manifest>
      <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="c" href="c.html" media-type="application/xhtml+xml"/>
      </manifest><spine toc="ncx"><itemref idref="c"/></spine></package>`;
    const ncx = `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="n"><navLabel><text>Only Chapter</text></navLabel><content src="c.html"/></navPoint></navMap></ncx>`;
    const book = await readEpub(readZip(makeZip([
      ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
      ['content.opf', opf], ['toc.ncx', ncx], ['c.html', '<html><body><p>x</p></body></html>'],
    ])));
    expect(book.contents).toEqual([{ title: 'Only Chapter', chapter: 0, fragment: '', level: 0 }]);
    expect(book.chapters[0].title).toBe('Only Chapter');
  });

  it('refuses a book locked with DRM, and one with no chapters', async () => {
    const encryption = '<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/text/one.xhtml"/></CipherData></EncryptedData></encryption>';
    await expect(openBook(epub({ encryption }))).rejects.toThrow(/DRM/);
    const empty = makeZip([
      ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'],
      ['c.opf', '<package><manifest/><spine/></package>'],
    ]);
    await expect(openBook(empty)).rejects.toThrow(/no chapters/);
  });

  it('opens a book whose fonts alone are scrambled', async () => {
    const encryption = '<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/fonts/a.otf"/></CipherData></EncryptedData></encryption>';
    expect((await openBook(epub({ encryption }))).count).toBe(2);
  });
});

describe('XPS', () => {
  it('opens the pages of XPS and of OpenXPS', async () => {
    for (const openXps of [false, true]) {
      const doc = await openBook(xps({ openXps }));
      expect(doc.kind).toBe('xps');
      expect(doc.pages).toEqual([
        { path: 'Documents/1/Pages/1.fpage', width: 816, height: 1056 },
        { path: 'Documents/1/Pages/2.fpage', width: 600, height: 400 },
      ]);
    }
  });

  it('draws a page as SVG: paths, resources, transforms, clips, text at its places and pictures from inside', async () => {
    const doc = await openBook(xps());
    const { made, ...urlMakers } = urls();
    const pictures = new Pictures(doc.zip, urlMakers);
    const { svg, width, height } = await doc.page(0, document, pictures);
    expect([width, height]).toEqual([816, 1056]);
    expect(svg.getAttribute('viewBox')).toBe('0 0 816 1056');
    const [first] = svg.querySelectorAll(':scope > path');
    expect(first.getAttribute('d')).toBe('M10 10 L110 10 L110 60 Z');
    expect(first.hasAttribute('fill-rule')).toBe(false);
    expect(first.getAttribute('fill')).toBe('#ff0000');
    expect(Number(first.getAttribute('fill-opacity'))).toBeCloseTo(0.502, 2);
    expect(first.getAttribute('stroke')).toBe('#0000ff');
    expect(first.getAttribute('stroke-dasharray')).toBe('4 2');
    const group = svg.querySelector('g');
    expect(group.getAttribute('transform')).toBe('matrix(1 0 0 1 50 100)');
    expect(group.getAttribute('clip-path')).toMatch(/^url\(#xps\d+-\d+\)$/);
    expect(group.getAttribute('opacity')).toBe('0.5');
    const text = svg.querySelector('text');
    expect(text.textContent).toBe('Hello');
    expect(text.getAttribute('x')).toBe('20 32 42 47 52');
    expect(text.getAttribute('font-family')).toBe('"Liberation Sans", sans-serif');
    expect(text.getAttribute('font-weight')).toBe('bold');
    const pattern = svg.querySelector('pattern');
    // A 192-pixel picture at 192 dpi is 96 units wide.
    expect(pattern.querySelector('image').getAttribute('width')).toBe('96');
    expect(pattern.querySelector('image').getAttribute('href')).toBe('blob:test/1');
    expect(made).toHaveLength(1);
    expect(svg.outerHTML).not.toContain('example.com');
  });

  it('reads sizes and colours from the second page and its scRGB fill', async () => {
    const doc = await openBook(xps());
    const { svg } = await doc.page(1, document, new Pictures(doc.zip, urls()));
    expect(svg.querySelector('path').getAttribute('fill')).toBe('#bcbcbc');
  });

  it('checks every token of a geometry and every colour and matrix', () => {
    expect(pathData('F0 M 0,0 C 1,2 3,4 5,6 z')).toEqual({ d: 'M0 0 C1 2 3 4 5 6 z', evenOdd: true });
    expect(pathData('F1 M0,0 L 10,10').evenOdd).toBe(false);
    expect(pathData('M 0,0 L 10,10 L 5 javascript:alert(1)').d).toBe('M0 0 L10 10');
    expect(pathData('<script>').d).toBe('');
    expect(colourOf('#FF102030')).toEqual({ rgb: '#102030', alpha: 1 });
    expect(colourOf('#102030')).toEqual({ rgb: '#102030', alpha: 1 });
    expect(colourOf('red; background: url(x)')).toBeNull();
    expect(matrixOf('1,0,0,1,5,6')).toBe('matrix(1 0 0 1 5 6)');
    expect(matrixOf('1,0,0,1,5')).toBeNull();
    expect(matrixOf('1,0,0,1,5,alert(1)')).toBeNull();
  });

  it('refuses a document with no sequence of pages', async () => {
    await expect(readXps(readZip(makeZip([['a.txt', 'x']])))).rejects.toThrow(/not an XPS/);
  });

  it('reads the name of a scrambled font without loading it', () => {
    const guid = '0B6C3A1E-9F7D-4E2A-8C11-2D3E4F5A6B7C';
    const plain = font('Some Serif', { weight: 400, italic: true });
    expect(fontLook(obfuscated(plain, guid)).family).toBe('');
    const look = fontLook(deobfuscate(obfuscated(plain, guid), `/Resources/${guid}.odttf`));
    expect(look).toEqual({ family: 'Some Serif', generic: 'serif', weight: 400, italic: true });
    expect(familyValue({ family: 'Bad"; } * { color: red', generic: 'serif' })).toBe('"Bad color red", serif');
    expect(fontLook(new Uint8Array(40))).toEqual({ family: '', generic: 'serif', weight: 400, italic: false });
  });
});

describe('CBZ', () => {
  it('opens the pictures in the order of their numbers, leaving out what is not a page', async () => {
    const comic = await openBook(makeZip([
      ['Comic/page10.png', png(800, 1200), { store: true }],
      ['Comic/page2.png', png(800, 1200), { store: true }],
      ['Comic/page1.png', png(1600, 1200)],
      ['__MACOSX/Comic/._page1.png', 'x'],
      ['Comic/.hidden.png', png(1, 1)],
      ['Comic/notes.txt', 'not a page'],
      ['ComicInfo.xml', '<ComicInfo><Series>The Series</Series><Number>3</Number><Title>A Title</Title></ComicInfo>'],
    ]));
    expect(comic.kind).toBe('cbz');
    expect(comic.pages.map((p) => p.path)).toEqual(['Comic/page1.png', 'Comic/page2.png', 'Comic/page10.png']);
    expect(comic.pages[0]).toMatchObject({ width: 1600, height: 1200 });
    expect(comic.title).toBe('The Series #3 A Title');
  });

  it('refuses a RAR or 7-Zip comic, and an archive with no pictures', async () => {
    await expect(openBook(encoder.encode('Rar!\u001a\u0007\u0000 more'))).rejects.toThrow(/RAR/);
    await expect(openBook(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))).rejects.toThrow(/7-Zip/);
    await expect(readCbz(readZip(makeZip([['a.txt', 'x']])))).rejects.toThrow(/no pictures/);
  });

  it('knows a book by its extension', () => {
    expect(['a.epub', 'B.XPS', 'c.oxps', 'd.cbz', 'e.cbr'].every(isBookPath)).toBe(true);
    expect(isBookPath('a.pdf')).toBe(false);
  });
});

describe('pictures', () => {
  it('are told by their bytes, not by their name', () => {
    expect(pictureType(png(10, 10))).toBe('image/png');
    expect(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(pictureType(encoder.encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml');
    expect(pictureType(encoder.encode('II*\u0000 a tiff picture here'))).toBeNull();
    expect(pictureType(encoder.encode('<html><script>evil()</script></html>'))).toBeNull();
  });

  it('are refused past the size a page can decode, and drawings that declare entities', () => {
    expect(pictureRefusal(png(20000, 20000))).toBe('a picture too large to show');
    expect(pictureRefusal(png(2000, 3000))).toBeNull();
    expect(pictureRefusal(encoder.encode('<svg><!ENTITY a "b"></svg>'))).toBe('a drawing that declares XML entities');
    expect(pictureRefusal(encoder.encode('II*\u0000 a tiff picture'))).toMatch(/format/);
  });

  it('say the density they were made at', () => {
    expect(pictureDpi(png(10, 10, { dpi: 300 })).x).toBeCloseTo(300, 0);
    expect(pictureDpi(png(10, 10))).toEqual({ x: 96, y: 96 });
  });

  it('are made into one address each, and every address is let go with the book', async () => {
    const zip = readZip(makeZip([['a.png', png(10, 20), { store: true }], ['big.png', png(30000, 30000), { store: true }]]));
    const dropped = [];
    const made = [];
    const pictures = new Pictures(zip, { makeUrl: (blob) => { made.push(blob.type); return `blob:x/${made.length}`; }, dropUrl: (url) => dropped.push(url) });
    const first = await pictures.picture('a.png');
    expect(first).toMatchObject({ url: 'blob:x/1', width: 10, height: 20, refused: null });
    expect(await pictures.picture('a.png')).toBe(first);
    expect((await pictures.picture('big.png')).refused).toBe('a picture too large to show');
    expect((await pictures.picture('none.png')).refused).toBe('a picture missing from the book');
    expect(made).toEqual(['image/png']);
    await pictures.close();
    expect(dropped).toEqual(['blob:x/1']);
  });

  it('are let go, those used longest ago first, past the budget of the book', async () => {
    const zip = readZip(makeZip(['a', 'b', 'c'].map((n) => [`${n}.png`, png(10, 10), { store: true }])));
    const dropped = [];
    let count = 0;
    const pictures = new Pictures(zip, { makeUrl: () => `blob:x/${(count += 1)}`, dropUrl: (url) => dropped.push(url), budget: png(10, 10).length * 2 });
    await pictures.picture('a.png');
    await pictures.picture('b.png');
    await pictures.picture('a.png');
    await pictures.picture('c.png');
    expect(dropped).toEqual(['blob:x/2']);
    expect((await pictures.picture('b.png')).url).toBe('blob:x/4');
    expect(dropped).toEqual(['blob:x/2', 'blob:x/1']);
  });
});
