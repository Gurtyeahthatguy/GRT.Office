/** Books made for the tests: ZIP archives written here, and the smallest pictures and fonts the readers accept. */

import { deflateRawSync } from 'node:zlib';

const encoder = new TextEncoder();
const bytesOf = (data) => (typeof data === 'string' ? encoder.encode(data) : data);

/**
 * A ZIP of the entries given, deflated unless an entry asks to be stored.
 * @param {[string, string|Uint8Array, {store?: boolean, size?: number, flags?: number}?][]} entries
 */
export function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data, options = {}] of entries) {
    const raw = bytesOf(data);
    const packed = options.store ? raw : new Uint8Array(deflateRawSync(raw));
    const nameBytes = encoder.encode(name);
    const size = options.size ?? raw.length;
    const local = new Uint8Array(30 + nameBytes.length + packed.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, options.flags ?? 0x0800, true);
    lv.setUint16(8, options.store ? 0 : 8, true);
    lv.setUint32(18, packed.length, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(packed, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, options.flags ?? 0x0800, true);
    cv.setUint16(10, options.store ? 0 : 8, true);
    cv.setUint32(20, packed.length, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, options.offset ?? offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The head of a PNG of the size given, as much as a header reader looks at. */
export function png(width, height, { dpi = null } = {}) {
  const chunks = [];
  const chunk = (kind, body) => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    out.set(encoder.encode(kind), 4);
    out.set(body, 8);
    chunks.push(out);
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  chunk('IHDR', header);
  if (dpi) {
    const phys = new Uint8Array(9);
    const ppm = Math.round(dpi / 0.0254);
    new DataView(phys.buffer).setUint32(0, ppm);
    new DataView(phys.buffer).setUint32(4, ppm);
    phys[8] = 1;
    chunk('pHYs', phys);
  }
  chunk('IDAT', new Uint8Array(4));
  chunk('IEND', new Uint8Array(0));
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const total = 8 + chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  out.set(signature, 0);
  let at = 8;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** A font with only a name table and an OS/2 table, enough to say what it is called and what kind it is. */
export function font(family, { weight = 400, familyClass = 0, italic = false } = {}) {
  const name = new Uint8Array(6 + 12 + family.length * 2);
  const nv = new DataView(name.buffer);
  nv.setUint16(2, 1);
  nv.setUint16(4, 18);
  nv.setUint16(6, 3);
  nv.setUint16(8, 1);
  nv.setUint16(10, 0x409);
  nv.setUint16(12, 1);
  nv.setUint16(14, family.length * 2);
  nv.setUint16(16, 0);
  for (let i = 0; i < family.length; i += 1) nv.setUint16(18 + i * 2, family.charCodeAt(i));
  const os2 = new Uint8Array(96);
  const ov = new DataView(os2.buffer);
  ov.setUint16(4, weight);
  ov.setUint8(30, familyClass);
  ov.setUint16(62, italic ? 1 : 0);
  const tables = [['OS/2', os2], ['name', name]];
  const head = 12 + tables.length * 16;
  const out = new Uint8Array(head + os2.length + name.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  let at = head;
  tables.forEach(([tag, body], i) => {
    out.set(encoder.encode(tag), 12 + i * 16);
    view.setUint32(12 + i * 16 + 8, at);
    view.setUint32(12 + i * 16 + 12, body.length);
    out.set(body, at);
    at += body.length;
  });
  return out;
}

/** A font scrambled as XPS writers keep it, under a part name that carries the key. */
export function obfuscated(bytes, guid) {
  const hex = guid.replace(/-/g, '');
  const key = [];
  for (let i = 0; i < 16; i += 1) key.push(parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  const out = bytes.slice();
  for (let i = 0; i < 16; i += 1) {
    out[i] ^= key[15 - i];
    out[i + 16] ^= key[15 - i];
  }
  return out;
}

const CONTAINER = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

/** An EPUB 3 book with two chapters, a style sheet, a picture and its navigation. */
export function epub({ chapterOne = null, extra = [], encryption = null } = {}) {
  const opf = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>A Test Book</dc:title><dc:language>en</dc:language><dc:creator>Someone</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="one" href="text/one.xhtml" media-type="application/xhtml+xml"/>
    <item id="two" href="text/two.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style/book.css" media-type="text/css"/>
    <item id="pic" href="images/cover.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="one"/><itemref idref="two"/></spine>
</package>`;
  const nav = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
  <nav epub:type="toc"><ol>
    <li><a href="text/one.xhtml">The First Chapter</a>
      <ol><li><a href="text/one.xhtml#middle">Its Middle</a></li></ol></li>
    <li><a href="text/two.xhtml">The Second Chapter</a></li>
  </ol></nav></body></html>`;
  const one = chapterOne ?? `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title>
  <link rel="stylesheet" href="../style/book.css"/>
  <script>window.ran = true;</script>
</head><body class="calibre">
  <h1>The First Chapter</h1>
  <p onclick="window.ran = true" style="color: red; background: url(http://example.com/x.png)">Words of the first chapter.</p>
  <p><img src="../images/cover.png" alt="The cover"/><img src="http://example.com/tracker.png" alt="Far"/></p>
  <p id="middle"><a href="two.xhtml#start">To the second</a> and <a href="https://example.com/">outside</a>.</p>
  <form action="http://example.com/"><input name="q"/><button>Send</button></form>
  <iframe src="http://example.com/"></iframe>
  <video src="film.mp4" autoplay="autoplay"></video>
</body></html>`;
  const two = `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="start">The Second Chapter</h1><p>Words of the second.</p></body></html>`;
  const css = `@import url("http://example.com/evil.css");
@font-face { font-family: X; src: url(fonts/x.ttf); }
body { margin: 0 5%; position: fixed; }
h1 { color: #333; background-image: url(../images/cover.png); }
.calibre p { text-indent: 1em; }
@media screen { p { line-height: 1.4; } }`;
  const entries = [
    ['mimetype', 'application/epub+zip', { store: true }],
    ['META-INF/container.xml', CONTAINER],
    ['OEBPS/content.opf', opf],
    ['OEBPS/nav.xhtml', nav],
    ['OEBPS/text/one.xhtml', one],
    ['OEBPS/text/two.xhtml', two],
    ['OEBPS/style/book.css', css],
    ['OEBPS/images/cover.png', png(600, 800), { store: true }],
    ...extra,
  ];
  if (encryption) entries.push(['META-INF/encryption.xml', encryption]);
  return makeZip(entries);
}

/** An XPS document of two pages, the first with a drawing, text in an embedded font, a clip and a picture. */
export function xps({ openXps = false, page = null } = {}) {
  const ns = openXps ? 'http://schemas.openxps.org/oxps/v1.0' : 'http://schemas.microsoft.com/xps/2005/06';
  const guid = '0B6C3A1E-9F7D-4E2A-8C11-2D3E4F5A6B7C';
  const rels = `<?xml version="1.0"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="R0" Type="${ns}/fixedrepresentation" Target="/FixedDocumentSequence.fdseq"/>
</Relationships>`;
  const fdseq = `<FixedDocumentSequence xmlns="${ns}"><DocumentReference Source="/Documents/1/FixedDocument.fdoc"/></FixedDocumentSequence>`;
  const fdoc = `<FixedDocument xmlns="${ns}">
  <PageContent Source="Pages/1.fpage" Width="816" Height="1056"/>
  <PageContent Source="Pages/2.fpage" Width="600" Height="400"/>
</FixedDocument>`;
  const one = page ?? `<FixedPage xmlns="${ns}" xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key" Width="816" Height="1056" xml:lang="en-US">
  <FixedPage.Resources><ResourceDictionary>
    <SolidColorBrush x:Key="b0" Color="#FF0000FF"/>
  </ResourceDictionary></FixedPage.Resources>
  <Path Data="F1 M 10,10 L 110,10 L 110,60 Z" Fill="#80FF0000" Stroke="{StaticResource b0}" StrokeThickness="2" StrokeDashArray="2 1"/>
  <Canvas RenderTransform="1,0,0,1,50,100" Clip="M 0,0 L 300,0 L 300,300 L 0,300 Z" Opacity="0.5">
    <Glyphs OriginX="20" OriginY="40" FontRenderingEmSize="20" FontUri="../../../Resources/${guid}.odttf"
      UnicodeString="Hello" Indices=",60;,50;,25;,25;,55" Fill="#FF000000"/>
    <Path Data="M 0,0 L 200,0 L 200,100 L 0,100 Z">
      <Path.Fill><ImageBrush ImageSource="/Resources/pic.png" Viewbox="0,0,96,48" Viewport="0,0,200,100" ViewboxUnits="Absolute" ViewportUnits="Absolute"/></Path.Fill>
    </Path>
    <Path Data="M 0,0 L 10,10 Z">
      <Path.Fill><ImageBrush ImageSource="http://example.com/far.png" Viewbox="0,0,10,10" Viewport="0,0,10,10"/></Path.Fill>
    </Path>
  </Canvas>
</FixedPage>`;
  const two = `<FixedPage xmlns="${ns}" Width="600" Height="400"><Path Data="M 0 0 H 100 V 100 H 0 Z" Fill="sc#1,0.5,0.5,0.5"/></FixedPage>`;
  return makeZip([
    ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['_rels/.rels', rels],
    ['FixedDocumentSequence.fdseq', fdseq],
    ['Documents/1/FixedDocument.fdoc', fdoc],
    ['Documents/1/Pages/1.fpage', one],
    ['Documents/1/Pages/2.fpage', two],
    [`Resources/${guid}.odttf`, obfuscated(font('Liberation Sans', { weight: 700, familyClass: 8 }), guid)],
    ['Resources/pic.png', png(192, 96, { dpi: 192 }), { store: true }],
  ]);
}
