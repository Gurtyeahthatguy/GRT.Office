// Paths, Windows metafiles and EPS: GRT's own reading and writing, checked against LibreOffice where it is here.
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathSegments, flatten, segmentsPath } from '../src/js/core/images/path.js';
import { readMetafile, metafileKind } from '../src/js/core/images/metafile-read.js';
import { writeEmf, writeWmf, gzipped } from '../src/js/core/images/metafile-write.js';
import { writeEps, readEps, isEps, epsPlaceholder } from '../src/js/core/images/eps.js';
import { encodeBmp, encodeTiff, ByteWriter } from '../src/js/core/images/encode.js';
import { decodeBmp } from '../src/js/core/images/raster.js';
import { oracleAvailable, scratch, cleanup, convert, pdfPages } from '../../../scripts/oracle.mjs';

const picture = (() => {
  const img = { width: 16, height: 12, data: new Uint8ClampedArray(16 * 12 * 4) };
  for (let i = 0; i < 16 * 12; i += 1) { img.data[i * 4] = (i % 16) * 16; img.data[i * 4 + 1] = Math.floor(i / 16) * 20; img.data[i * 4 + 2] = 180; img.data[i * 4 + 3] = 255; }
  return img;
})();

const page = {
  width: 400,
  height: 260,
  primitives: [
    { type: 'rect', x: 20, y: 20, w: 100, h: 60, fill: '#3366cc', stroke: '#000000', strokeWidth: 2 },
    { type: 'ellipse', cx: 200, cy: 50, rx: 50, ry: 30, fill: '#ffcc00', stroke: '#cc0000', strokeWidth: 3 },
    { type: 'polygon', points: [[280, 20], [380, 30], [360, 80], [290, 75]], fill: '#33aa55' },
    { type: 'path', d: 'M30 140 C 80 100, 130 180, 180 140 S 250 120, 270 170 A 30 20 0 0 1 330 170', stroke: '#880088', strokeWidth: 3 },
    { type: 'path', d: 'M300 190 h60 v50 h-60 z M315 200 v30 h30 v-30 z', fill: '#ff8800' },
    { type: 'polyline', points: [[20, 230], [80, 200], [140, 230]], stroke: '#555555', strokeWidth: 1.5 },
    { type: 'text', text: 'Hello GRT àèé €', x: 20, y: 160, size: 18, fill: '#222222' },
    { type: 'text', text: 'Centred bold', x: 200, y: 200, size: 14, bold: true, align: 'center', fill: '#aa0000' },
    { type: 'text', text: 'Ελληνικά', x: 200, y: 225, size: 12, italic: true, fill: '#0000aa' },
    { type: 'image', bytes: encodeBmp(picture), x: 150, y: 90, w: 80, h: 40, stretch: true },
  ],
};
const decode = async (bytes) => decodeBmp(bytes);

describe('paths', () => {
  it('turns every command, relative ones too, into moves, lines and curves', () => {
    const s = pathSegments('m10 10 h20 v10 H5 V5 l5 5 z');
    expect(s.map((x) => x.type)).toEqual(['M', 'L', 'L', 'L', 'L', 'L', 'Z']);
    expect(s[1]).toEqual({ type: 'L', x: 30, y: 10 });
    expect(s[3]).toEqual({ type: 'L', x: 5, y: 20 });
    // Pairs after a move are lines, and a closed figure starts the next from its first point.
    const after = pathSegments('M0 0 10 0 10 10 z l5 5');
    expect(after.map((x) => x.type)).toEqual(['M', 'L', 'L', 'Z', 'L']);
    expect(after[4]).toEqual({ type: 'L', x: 5, y: 5 });
  });

  it('reflects the control point of S and T, and turns quadratics into cubics', () => {
    const [, c, sc] = pathSegments('M0 0 C 10 0 20 10 20 20 S 30 40 40 40');
    expect(c.type).toBe('C');
    expect([sc.x1, sc.y1]).toEqual([20, 30]);
    const [, q] = pathSegments('M0 0 Q 30 0 30 30');
    expect([q.x1, q.y1, q.x2, q.y2, q.x, q.y].map((v) => Math.round(v))).toEqual([20, 0, 30, 10, 30, 30]);
  });

  it('turns arcs into curves that end where the arc ends and stay on the ellipse', () => {
    const s = pathSegments('M10 50 A 40 40 0 0 1 90 50');
    const last = s.at(-1);
    expect([last.x, last.y].map((v) => Math.round(v * 1000) / 1000)).toEqual([90, 50]);
    for (const c of s.slice(1)) expect(Math.hypot(c.x - 50, c.y - 50)).toBeCloseTo(40, 6);
    // A radius too small grows to reach the end point.
    const grown = pathSegments('M0 0 A 1 1 0 0 0 100 0').at(-1);
    expect(Math.round(grown.x)).toBe(100);
  });

  it('cuts curves into lines close to them, and writes segments back as path data', () => {
    const figures = flatten(pathSegments('M0 0 C 0 100 100 100 100 0 Z'), 0.1);
    expect(figures).toHaveLength(1);
    expect(figures[0].closed).toBe(true);
    expect(figures[0].points.length).toBeGreaterThan(10);
    expect(segmentsPath(pathSegments('M1 2 L3 4 Z'))).toBe('M1 2L3 4Z');
  });

  it('stops at nonsense without throwing', () => {
    // Junk between numbers is passed over; a command without its numbers ends the path.
    expect(pathSegments('M 10 x 20 L')).toEqual([{ type: 'M', x: 10, y: 20 }]);
    expect(pathSegments('L 5 5 Q 1').length).toBeLessThanOrEqual(1);
    expect(pathSegments(null)).toEqual([]);
  });
});

describe('metafiles written and read by GRT', () => {
  it('writes an EMF that reads back with every shape, word and picture', async () => {
    const { bytes, losses } = await writeEmf(page, { decode });
    expect(losses).toEqual([]);
    expect(metafileKind(bytes)).toBe('emf');
    const drawing = await readMetafile(bytes);
    expect(drawing.notes).toEqual([]);
    expect(Math.round(drawing.width)).toBe(533);
    for (const colour of ['#3366cc', '#ffcc00', '#33aa55', '#ff8800', '#880088']) expect(drawing.svg).toContain(colour);
    expect(drawing.svg).toContain('>Hello GRT àèé €</text>');
    expect(drawing.svg).toContain('>Ελληνικά</text>');
    expect(drawing.svg).toContain('text-anchor="middle"');
    expect(drawing.svg).toMatch(/<image [^>]*href="data:image\/png;base64,/);
    // Nothing that names a program, a person or a date.
    expect(new TextDecoder('latin1').decode(bytes)).not.toMatch(/GRT|LibreOffice|20\d\d/);
  });

  it('writes a placeable WMF, curves as lines, Western text only', async () => {
    const { bytes, losses } = await writeWmf(page, { decode });
    expect(losses).toContain('Letters outside Western European, written as ? in WMF');
    expect(metafileKind(bytes)).toBe('wmf');
    const drawing = await readMetafile(bytes);
    expect(Math.round(drawing.width)).toBe(533);
    for (const colour of ['#3366cc', '#ffcc00', '#33aa55', '#ff8800']) expect(drawing.svg).toContain(colour);
    expect(drawing.svg).toContain('>Hello GRT àèé €</text>');
    expect(drawing.svg).toContain('>????????</text>');
    expect(drawing.svg).toMatch(/<image /);
    expect(drawing.svg).not.toMatch(/d="[^"]*C/);
  });

  it('gzips them as EMZ and WMZ and reads those too', async () => {
    const emz = await gzipped((await writeEmf(page, { decode })).bytes);
    expect(metafileKind(emz)).toBe('gzip');
    expect((await readMetafile(emz)).svg).toContain('#3366cc');
    const wmz = await gzipped((await writeWmf(page, { decode })).bytes);
    expect((await readMetafile(wmz)).svg).toContain('#3366cc');
  });

  it('draws a frame for a picture it cannot read, and says so', async () => {
    const { losses } = await writeEmf({ width: 100, height: 100, primitives: [{ type: 'image', bytes: Uint8Array.of(1, 2, 3), x: 0, y: 0, w: 50, h: 50 }] }, { decode });
    expect(losses).toContain('Pictures that could not be read, drawn as a frame');
  });

  it('keeps a picture with holes as a blended one in EMF', async () => {
    const clear = { width: 2, height: 1, data: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 255, 0) };
    const { bytes } = await writeEmf({ width: 20, height: 10, primitives: [{ type: 'image', bytes: encodeBmp(clear), x: 0, y: 0, w: 20, h: 10, stretch: true }] }, { decode: async () => clear });
    const types = [];
    for (let at = 0; at < bytes.length;) { const v = new DataView(bytes.buffer, at); types.push(v.getUint32(0, true)); at += v.getUint32(4, true); }
    expect(types).toContain(114);
    expect((await readMetafile(bytes)).svg).toMatch(/<image /);
  });
});

describe('hostile metafiles', () => {
  const made = Promise.all([writeEmf(page, { decode }), writeWmf(page, { decode })]).then((all) => all.map((x) => x.bytes));

  it('refuses or reads every cut of a metafile, without hanging', async () => {
    for (const bytes of await made) {
      for (let cut = 0; cut < bytes.length; cut += 97) {
        try {
          const drawing = await readMetafile(bytes.subarray(0, cut));
          expect(typeof drawing.svg).toBe('string');
        } catch (e) {
          expect(e.constructor, `cut at ${cut}: ${e.message}`).toBe(Error);
        }
      }
    }
  });

  it('survives random damage with clean refusals only', async () => {
    let seed = 11;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x7FFFFFFF; };
    for (const bytes of await made) {
      for (let round = 0; round < 120; round += 1) {
        const damaged = bytes.slice();
        for (let h = 0; h < 1 + Math.floor(random() * 8); h += 1) damaged[Math.floor(random() * damaged.length)] = Math.floor(random() * 256);
        try {
          const drawing = await readMetafile(damaged);
          expect(drawing.svg.startsWith('<svg')).toBe(true);
          expect(drawing.svg).not.toMatch(/<script|javascript:|href="(?!data:image\/png)/);
        } catch (e) {
          expect(e.constructor, `round ${round}: ${e.message}`).toBe(Error);
        }
      }
    }
  });

  it('writes text from the file as text, never as markup', async () => {
    const w = new ByteWriter();
    w.u32(0x9AC6CDD7).u16(0).i16(0).i16(0).i16(1440).i16(1440).u16(1440).u32(0).u16(0);
    w.u16(1).u16(9).u16(0x0300).u32(0).u16(0).u32(0).u16(0);
    const evil = new TextEncoder().encode('<script>alert(1)</script>&" ');
    w.u32(3 + 1 + evil.length / 2 + 2).u16(0x0521).u16(evil.length).bytes(evil).i16(100).i16(100);
    w.u32(3).u16(0);
    const drawing = await readMetafile(w.done());
    expect(drawing.svg).not.toContain('<script');
    expect(drawing.svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;');
  });

  it('refuses an EMZ that unpacks past the limit', async () => {
    const huge = await gzipped(new Uint8Array(200 * 1024 * 1024));
    await expect(readMetafile(huge)).rejects.toThrow(/more than/);
  });
});

describe('EPS', () => {
  it('writes PostScript with a box, Latin-1 text and pictures, and no program name or date', async () => {
    const { bytes, losses } = await writeEps(page, { decode });
    const text = new TextDecoder('latin1').decode(bytes);
    expect(isEps(bytes)).toBe(true);
    expect(text).toContain('%%BoundingBox: 0 0 400 260');
    expect(text).toContain('(Hello GRT \\340\\350\\351 ?)');
    expect(text).toContain('/FlateDecode filter >> image');
    expect(text).not.toMatch(/%%Creator|%%CreationDate|%%For|%%Title/);
    expect(losses).toContain('Letters outside Latin-1, written as ? in EPS');
  });

  it('reads an EPS through its TIFF preview, else shows a frame of its size', async () => {
    const preview = { width: 4, height: 3, data: new Uint8ClampedArray(48).fill(128) };
    const withPreview = await readEps((await writeEps(page, { decode, preview })).bytes);
    expect(withPreview.box).toEqual([0, 0, 400, 260]);
    expect(withPreview.pixels.width).toBe(4);
    const without = await readEps((await writeEps(page, { decode })).bytes);
    expect(without.pixels).toBeUndefined();
    expect(without.notes[0]).toMatch(/without a preview/);
    expect(epsPlaceholder(without.box)).toContain('viewBox="0 0 400 260"');
  });

  it('reads an EPSI preview, zero as white, top row first', async () => {
    const epsi = '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 8 2\n%%BeginPreview: 8 2 1 2\n% F0\n% 00\n%%EndPreview\nshowpage\n';
    const { pixels } = await readEps(new TextEncoder().encode(epsi));
    expect([pixels.data[0], pixels.data[4 * 4], pixels.data[8 * 4]]).toEqual([0, 255, 255]);
  });

  it('refuses a binary header that points outside the file', async () => {
    const bad = new Uint8Array(40);
    new DataView(bad.buffer).setUint32(0, 0xC6D3D0C5, true);
    new DataView(bad.buffer).setUint32(4, 30, true);
    new DataView(bad.buffer).setUint32(8, 9999, true);
    await expect(readEps(bad)).rejects.toThrow(/damaged/);
    void encodeTiff;
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and GRT\'s metafiles', () => {
  it('opens GRT\'s EMF with its words and GRT\'s WMF with its colours', async () => {
    const dir = scratch();
    try {
      const emf = join(dir, 'page.emf');
      writeFileSync(emf, (await writeEmf(page, { decode })).bytes);
      const text = pdfPages(convert(emf, 'pdf', join(dir, 'pdf')));
      if (text) {
        expect(text.join(' ')).toContain('Hello GRT àèé €');
        expect(text.join(' ')).toContain('Ελληνικά');
      }
      const wmf = join(dir, 'page.wmf');
      writeFileSync(wmf, (await writeWmf(page, { decode })).bytes);
      const svg = readFileSync(convert(wmf, 'svg', join(dir, 'svg')), 'utf8');
      for (const colour of ['rgb(51,102,204)', 'rgb(255,204,0)', 'rgb(51,170,85)', 'rgb(255,136,0)']) expect(svg).toContain(colour);
    } finally { cleanup(dir); }
  });

  it('reads the EMF and WMF LibreOffice writes', async () => {
    const dir = scratch();
    try {
      const source = join(dir, 'shapes.svg');
      writeFileSync(source, `<svg xmlns="http://www.w3.org/2000/svg" width="160mm" height="100mm" viewBox="0 0 160 100">
        <rect x="5" y="5" width="40" height="25" fill="#3366cc"/><ellipse cx="75" cy="18" rx="20" ry="12" fill="#ffcc00" stroke="#cc0000"/>
        <path d="M10 45 C 30 30, 50 70, 70 45" fill="none" stroke="#880088" stroke-width="1.5" stroke-dasharray="4 2"/>
        <text x="10" y="80" font-family="Liberation Sans" font-size="8" fill="#222222">Hello GRT</text></svg>`);
      const widths = [];
      for (const kind of ['emf', 'wmf']) {
        const drawing = await readMetafile(new Uint8Array(readFileSync(convert(source, kind, join(dir, kind)))));
        expect(drawing.notes, kind).toEqual([]);
        for (const colour of ['#3366cc', '#ffcc00', '#880088']) expect(drawing.svg, kind).toContain(colour);
        expect(drawing.svg, kind).toMatch(/>Hello GRT<\/text>|>Hello<\/text>/);
        widths.push(drawing.width);
      }
      // LibreOffice sizes both to what is drawn, at most the 160 mm page, and they agree.
      expect(widths[0]).toBeGreaterThan(300);
      expect(widths[0]).toBeLessThan(610);
      expect(Math.abs(widths[0] - widths[1]) / widths[0]).toBeLessThan(0.02);
    } finally { cleanup(dir); }
  });
});
