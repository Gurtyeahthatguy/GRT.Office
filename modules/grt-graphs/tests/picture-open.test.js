// Every picture file GRT opens, turned into what the window shows.
import { describe, it, expect } from 'vitest';
import { readPicture, pictureDrawing, PICTURE_EXTENSIONS, isPictureName } from '../src/js/core/images/picture-file.js';
import { encodePng, encodeBmp, encodeGif, compress } from '../src/js/core/images/encode.js';
import { writeEmf, writeWmf } from '../src/js/core/images/metafile-write.js';
import { writeEps } from '../src/js/core/images/eps.js';
import { FIXTURES } from './picture-fixtures.js';

const fromBase64 = (text) => Uint8Array.from(Buffer.from(text, 'base64'));
const pixels = { width: 6, height: 4, data: new Uint8ClampedArray(6 * 4 * 4).fill(180) };
const page = { width: 120, height: 60, primitives: [{ type: 'rect', x: 10, y: 10, w: 50, h: 30, fill: '#3366cc' }, { type: 'text', text: 'Pic', x: 70, y: 20, size: 12 }] };

describe('opening picture files', () => {
  it('lists every format of point 47', () => {
    for (const ext of ['apng', 'bmp', 'gif', 'jpg', 'tif', 'tiff', 'webp', 'pbm', 'pgm', 'ppm', 'xbm', 'xpm', 'tga', 'pcx', 'psd', 'emf', 'emz', 'wmf', 'wmz', 'eps', 'svgz', 'dxf']) expect(PICTURE_EXTENSIONS, ext).toContain(ext);
    expect(isPictureName('/a/b/Plan.DXF')).toBe(true);
    expect(isPictureName('notes.txt')).toBe(false);
  });

  it('keeps what the window shows as it is, with its size', async () => {
    const png = await encodePng(pixels);
    expect(await readPicture(png, 'a.png')).toMatchObject({ type: 'image/png', width: 6, height: 4, converted: false });
    const gif = encodeGif(pixels);
    expect(await readPicture(gif, 'renamed.bmp')).toMatchObject({ type: 'image/gif', width: 6, height: 4 });
    const svg = new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10mm" viewBox="0 0 20 10"/>');
    const read = await readPicture(svg, 'x.svg');
    expect(read.type).toBe('image/svg+xml');
    expect(Math.round(read.width)).toBe(38);
    expect(Math.round(read.height)).toBe(19);
    // A lossless WebP header, 6 by 4.
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 30, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4C, 10, 0, 0, 0, 0x2F, 5, 0xC0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await readPicture(webp, 'w.webp')).toMatchObject({ type: 'image/webp', width: 6, height: 4 });
  });

  it('turns bitmaps the window cannot show into PNG', async () => {
    for (const [name, { base64 }] of Object.entries(FIXTURES)) {
      const read = await readPicture(fromBase64(base64), name);
      expect(read.type, name).toBe('image/png');
      expect([read.width, read.height], name).toEqual([6, 4]);
      expect(read.converted).toBe(true);
    }
    expect((await readPicture(encodeBmp(pixels), 'x.bmp')).type).toBe('image/png');
  });

  it('turns metafiles, compressed ones too, into GRT\'s SVG', async () => {
    const emf = (await writeEmf(page)).bytes;
    const wmf = (await writeWmf(page)).bytes;
    for (const [bytes, name] of [[emf, 'a.emf'], [wmf, 'a.wmf'], [await compress(emf, 'gzip'), 'a.emz'], [await compress(wmf, 'gzip'), 'a.wmz']]) {
      const read = await readPicture(bytes, name);
      expect(read.type, name).toBe('image/svg+xml');
      expect(new TextDecoder().decode(read.bytes), name).toContain('#3366cc');
      expect(Math.round(read.width), name).toBe(160);
    }
  });

  it('opens a compressed SVG as the SVG inside', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';
    const read = await readPicture(await compress(new TextEncoder().encode(svg), 'gzip'), 'x.svgz');
    expect(read).toMatchObject({ type: 'image/svg+xml', width: 40, height: 20, converted: true });
    expect(new TextDecoder().decode(read.bytes)).toBe(svg);
  });

  it('shows an EPS through its preview, else as a frame of its size', async () => {
    const withPreview = await readPicture((await writeEps(page, { preview: pixels })).bytes, 'a.eps');
    expect(withPreview).toMatchObject({ type: 'image/png', width: 160, height: 80 });
    expect(withPreview.notes[0]).toMatch(/runs no PostScript/);
    const bare = await readPicture((await writeEps(page)).bytes, 'a.eps');
    expect(bare.type).toBe('image/svg+xml');
    expect(new TextDecoder().decode(bare.bytes)).toContain('>EPS</text>');
  });

  it('draws a DXF', async () => {
    const dxf = new TextEncoder().encode('0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n62\n1\n10\n0\n20\n0\n11\n100\n21\n50\n0\nENDSEC\n0\nEOF\n');
    const read = await readPicture(dxf, 'plan.dxf');
    expect(read.type).toBe('image/svg+xml');
    expect(new TextDecoder().decode(read.bytes)).toContain('#ff0000');
  });

  it('refuses what is no picture', async () => {
    await expect(readPicture(new TextEncoder().encode('hello there'), 'x.txt')).rejects.toThrow(/does not read/);
    await expect(readPicture(await compress(new TextEncoder().encode('just text'), 'gzip'), 'x.svgz')).rejects.toThrow(/no picture/);
  });

  it('makes a drawing of one page that holds the picture', async () => {
    const read = await readPicture(await encodePng(pixels), 'a.png');
    const doc = pictureDrawing(read);
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0].objects[0]).toMatchObject({ kind: 'image', w: 6, h: 4 });
    expect(doc.pages[0].objects[0].resource.startsWith('data:image/png;base64,')).toBe(true);
    const huge = pictureDrawing({ bytes: new Uint8Array(1), type: 'image/png', width: 40000, height: 20000 });
    expect(huge.pages[0].objects[0]).toMatchObject({ w: 4000, h: 2000 });
  });
});
