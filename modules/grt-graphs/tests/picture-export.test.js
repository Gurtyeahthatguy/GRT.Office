// A page saved as every picture format GRT writes, each read back by GRT.
import { describe, it, expect } from 'vitest';
import { exportPicture, PICTURE_EXPORTS, RASTER_EXPORTS } from '../src/js/core/images/picture-export.js';
import { readPicture } from '../src/js/core/images/picture-file.js';
import { decodeTiff, decodeBmp } from '../src/js/core/images/raster.js';

const pixels = (dpi) => {
  const k = dpi / 96;
  const width = Math.round(40 * k);
  const height = Math.round(20 * k);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([i % width < width / 2 ? 51 : 255, 102, 204, 255], i * 4);
  return { width, height, data };
};
const page = { width: 30, height: 15, primitives: [{ type: 'rect', x: 2, y: 2, w: 20, h: 10, fill: '#3366cc' }, { type: 'text', text: 'Out', x: 4, y: 3, size: 6 }] };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="20" height="20" fill="#3366cc"/></svg>';
const source = { pixels: async (dpi) => pixels(dpi), page: () => page, svg: () => svg };

describe('saving pictures', () => {
  it('names every format of the Draw list', () => {
    for (const ext of ['apng', 'bmp', 'emf', 'emz', 'eps', 'gif', 'jpg', 'png', 'svg', 'svgz', 'tiff', 'webp', 'wmf', 'wmz']) expect(PICTURE_EXPORTS[ext], ext).toBeTruthy();
    expect(RASTER_EXPORTS.has('emf')).toBe(false);
  });

  it('writes the bitmaps at the resolution asked, and GRT reads each back', async () => {
    for (const format of ['png', 'apng', 'bmp', 'tiff', 'gif', 'webp']) {
      const { bytes } = await exportPicture(format, source, { dpi: 192 });
      const read = await readPicture(bytes, `x.${format}`);
      if (format !== 'webp') expect([read.width, read.height], format).toEqual([80, 40]);
      else expect(read.type).toBe('image/webp');
    }
    expect((await decodeTiff((await exportPicture('tif', source)).bytes)).width).toBe(40);
    expect((await decodeBmp((await exportPicture('bmp', source)).bytes)).data[0]).toBe(51);
  });

  it('writes metafiles and EPS from the page, compressed ones too', async () => {
    for (const format of ['emf', 'emz', 'wmf', 'wmz']) {
      const read = await readPicture((await exportPicture(format, source)).bytes, `x.${format}`);
      expect(read.type, format).toBe('image/svg+xml');
      expect(new TextDecoder().decode(read.bytes), format).toContain('#3366cc');
    }
    const eps = await exportPicture('eps', source);
    expect(new TextDecoder('latin1').decode(eps.bytes.subarray(30, 60))).toContain('%!PS-Adobe-3.0 EPSF-3.0');
    expect((await readPicture(eps.bytes, 'x.eps')).type).toBe('image/png');
  });

  it('writes SVG and SVGZ from the SVG', async () => {
    expect(new TextDecoder().decode((await exportPicture('svg', source)).bytes)).toBe(svg);
    const read = await readPicture((await exportPicture('svgz', source)).bytes, 'x.svgz');
    expect(new TextDecoder().decode(read.bytes)).toBe(svg);
  });

  it('says what a format cannot keep', async () => {
    const clear = { pixels: async () => ({ width: 1, height: 1, data: Uint8ClampedArray.of(0, 0, 0, 0) }) };
    expect((await exportPicture('bmp', clear)).losses).toEqual(['Transparency, laid on white in BMP']);
    await expect(exportPicture('xcf', source)).rejects.toThrow(/does not save/);
  });
});
