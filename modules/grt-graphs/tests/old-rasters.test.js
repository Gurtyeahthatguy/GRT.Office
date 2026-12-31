/** Sun Raster and Kodak Photo CD pictures, built here byte by byte, opened as a drawing of one picture. */

import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readSunRaster, readPhotoCd, rgbToPng, pictureDrawing } from '../src/js/core/formats/old-rasters.js';
import { readOldDrawing, OLD_DRAWING_EXTENSIONS } from '../src/js/core/formats/old-drawings.js';

const be32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const raster = ({ width, height, depth, type = 1, map = [], data }) => Uint8Array.from([
  ...be32(0x59a66a95), ...be32(width), ...be32(height), ...be32(depth), ...be32(data.length), ...be32(type), ...be32(map.length ? 1 : 0), ...be32(map.length), ...map, ...data,
]);
const pixel = (image, x, y) => [...image.rgb.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3)];

describe('Sun Raster', () => {
  it('reads 24-bit pictures in either colour order, rows padded to two bytes', () => {
    const bgr = readSunRaster(raster({ width: 1, height: 2, depth: 24, data: [10, 20, 30, 0, 40, 50, 60, 0] }));
    expect([pixel(bgr, 0, 0), pixel(bgr, 0, 1)]).toEqual([[30, 20, 10], [60, 50, 40]]);
    const rgb = readSunRaster(raster({ width: 1, height: 1, depth: 32, type: 3, data: [0, 1, 2, 3] }));
    expect(pixel(rgb, 0, 0)).toEqual([1, 2, 3]);
  });

  it('reads colour-mapped, grey and one-bit pictures', () => {
    const mapped = readSunRaster(raster({ width: 2, height: 1, depth: 8, map: [255, 0, 0, 255, 0, 0], data: [0, 1] }));
    expect([pixel(mapped, 0, 0), pixel(mapped, 1, 0)]).toEqual([[255, 0, 0], [0, 255, 0]]);
    const grey = readSunRaster(raster({ width: 2, height: 1, depth: 8, data: [7, 200] }));
    expect(pixel(grey, 1, 0)).toEqual([200, 200, 200]);
    const mono = readSunRaster(raster({ width: 3, height: 1, depth: 1, data: [0b10100000, 0] }));
    expect([pixel(mono, 0, 0), pixel(mono, 1, 0), pixel(mono, 2, 0)]).toEqual([[0, 0, 0], [255, 255, 255], [0, 0, 0]]);
  });

  it('unpacks run-length packed pictures', () => {
    const packed = readSunRaster(raster({ width: 6, height: 1, depth: 8, type: 2, data: [0x80, 3, 9, 0x80, 0, 5] }));
    expect([...packed.rgb].filter((_, i) => i % 3 === 0)).toEqual([9, 9, 9, 9, 0x80, 5]);
  });

  it('refuses what it cannot read and what is cut short or too large', () => {
    expect(() => readSunRaster(new Uint8Array(40))).toThrow('not a Sun Raster');
    expect(() => readSunRaster(raster({ width: 4, height: 4, depth: 24, data: [1, 2, 3] }))).toThrow('cut short');
    expect(() => readSunRaster(raster({ width: 2, height: 2, depth: 8, type: 2, data: [0x80, 1] }))).toThrow('cut short');
    expect(() => readSunRaster(raster({ width: 100000, height: 100000, depth: 8, data: [] }))).toThrow('too large');
    expect(() => readSunRaster(raster({ width: 0, height: 4, depth: 8, data: [] }))).toThrow('no size');
    expect(() => readSunRaster(raster({ width: 1, height: 1, depth: 4, data: [0, 0] }))).toThrow('depth');
    expect(() => readSunRaster(raster({ width: 1, height: 1, depth: 8, type: 4, data: [0, 0] }))).toThrow('packed');
    expect(() => readSunRaster(raster({ width: 1, height: 1, depth: 8, map: [1, 2], data: [0, 0] }))).toThrow('colour map');
  });
});

describe('Kodak Photo CD', () => {
  const photoCd = (fill, turn = 0) => {
    const bytes = new Uint8Array(0x30000 + 768 * 512 * 1.5);
    bytes.set([...'PCD_IPI'].map((c) => c.charCodeAt(0)), 0x800);
    bytes[194635] = turn;
    for (let pair = 0; pair < 256; pair += 1) fill(bytes, 0x30000 + pair * 768 * 3, pair);
    return bytes;
  };
  // A grey picture whose top left pixel alone is light and red.
  const marked = (bytes, base, pair) => {
    bytes.fill(100, base, base + 1536);
    bytes.fill(156, base + 1536, base + 1920);
    bytes.fill(137, base + 1920, base + 2304);
    if (pair === 0) { bytes[base] = 200; bytes[base + 1920] = 237; }
  };

  it('reads the base image and turns the colour difference into red, green and blue', () => {
    const image = readPhotoCd(photoCd(marked));
    expect([image.width, image.height]).toEqual([768, 512]);
    expect(pixel(image, 10, 10)).toEqual([100, 100, 100]);
    expect(pixel(image, 0, 0)).toEqual([255, 132, 200]);
  });

  it('turns the picture as the disc says', () => {
    const image = readPhotoCd(photoCd(marked, 1));
    expect([image.width, image.height]).toEqual([512, 768]);
    expect(pixel(image, 0, 767)[0]).toBe(255);
    const upside = readPhotoCd(photoCd(marked, 2));
    expect(pixel(upside, 767, 511)[0]).toBe(255);
  });

  it('falls back to a smaller size in a short file, and refuses what is not Photo CD', () => {
    const short = photoCd(() => {}).subarray(0, 0xb800 + 384 * 256 * 1.5);
    expect(readPhotoCd(short).width).toBe(384);
    expect(() => readPhotoCd(new Uint8Array(0x3000))).toThrow('not a Kodak Photo CD');
    expect(() => readPhotoCd(photoCd(() => {}).subarray(0, 0x2100))).toThrow('cut short');
  });
});

describe('Old pictures opened in Graphs', () => {
  it('writes the pixels as a PNG', async () => {
    const png = await rgbToPng(Uint8Array.from([1, 2, 3, 4, 5, 6]), 1, 2);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const length = new DataView(png.buffer).getUint32(33, false);
    expect(String.fromCharCode(...png.subarray(37, 41))).toBe('IDAT');
    expect([...inflateSync(png.subarray(41, 41 + length))]).toEqual([0, 1, 2, 3, 0, 4, 5, 6]);
  });

  it('opens a Sun Raster and a Photo CD as a page holding the picture at its own size', async () => {
    expect(OLD_DRAWING_EXTENSIONS).toEqual(expect.arrayContaining(['ras', 'pcd']));
    const bytes = raster({ width: 2, height: 1, depth: 8, data: [0, 255] });
    const { document, losses } = await readOldDrawing('ras', { bytes: async () => bytes }, { readOdg: null });
    const [object] = document.pages[0].objects;
    expect(object).toMatchObject({ kind: 'image', x: 0, y: 0, w: 2, h: 1 });
    expect(object.resource.startsWith('data:image/png;base64,')).toBe(true);
    expect(losses.lines()).toEqual([]);
    const drawing = await pictureDrawing({ width: 1, height: 1, rgb: Uint8Array.of(0, 0, 0) });
    expect(drawing.type).toBe('graphs');
  });
});
