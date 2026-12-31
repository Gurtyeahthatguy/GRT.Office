/** A page saved as a picture file of every kind GRT writes: bitmaps from its pixels, vectors from its primitives or its SVG. */

import { encodePng, encodeApng, encodeBmp, encodeTiff, encodeGif, compress } from './encode.js';
import { writeEmf, writeWmf, gzipped } from './metafile-write.js';
import { writeEps } from './eps.js';
import { encodeWebp } from '../draw/webp.js';
import { encodePixels } from '../draw/image-filters.js';

/** Every picture format a drawing or slide is saved as, by extension, with its name. */
export const PICTURE_EXPORTS = {
  png: 'PNG', apng: 'APNG', jpg: 'JPEG', gif: 'GIF', bmp: 'BMP', tiff: 'TIFF', webp: 'WebP',
  svg: 'SVG', svgz: 'SVGZ', emf: 'EMF', emz: 'EMZ', wmf: 'WMF', wmz: 'WMZ', eps: 'EPS',
};
/** The formats made from pixels, whose resolution matters. */
export const RASTER_EXPORTS = new Set(['png', 'apng', 'jpg', 'gif', 'bmp', 'tiff', 'webp']);

/**
 * A page as a picture file.
 * @param {string} format an extension of PICTURE_EXPORTS
 * @param {{svg?: () => Promise<string>|string, page?: () => Promise<object>|object, pixels?: (dpi: number) => Promise<{width: number, height: number, data: Uint8ClampedArray}>, decode?: (bytes: Uint8Array) => Promise<object>}} source
 *   svg for SVG and SVGZ, page of primitives in points for EMF, WMF and EPS, pixels for the bitmaps, decode for pictures on the page
 * @param {{dpi?: number, quality?: number}} options
 * @returns {Promise<{bytes: Uint8Array, losses: string[]}>}
 */
export async function exportPicture(format, source, { dpi = 96, quality = 0.9 } = {}) {
  const kind = format === 'jpeg' ? 'jpg' : format === 'tif' ? 'tiff' : format;
  if (!PICTURE_EXPORTS[kind]) throw new Error(`GRT does not save pictures as .${format}`);
  if (RASTER_EXPORTS.has(kind)) {
    const pixels = await source.pixels(dpi);
    switch (kind) {
      case 'png': return { bytes: await encodePng(pixels, { dpi }), losses: [] };
      case 'apng': return { bytes: await encodeApng([{ ...pixels, delay: 1000 }], { dpi }), losses: [] };
      case 'bmp': return { bytes: encodeBmp(pixels, { dpi }), losses: transparent(pixels) ? ['Transparency, laid on white in BMP'] : [] };
      case 'tiff': return { bytes: await encodeTiff(pixels, { dpi }), losses: [] };
      case 'gif': return { bytes: encodeGif(pixels), losses: colours(pixels) > 256 ? ['Colours past 256, the most a GIF holds, brought to the nearest'] : [] };
      case 'webp': return { bytes: encodeWebp(pixels), losses: [] };
      default: return { bytes: (await encodePixels(pixels, { format: 'jpeg', quality })).bytes, losses: transparent(pixels) ? ['Transparency, laid on white in JPEG'] : [] };
    }
  }
  if (kind === 'svg' || kind === 'svgz') {
    const bytes = new TextEncoder().encode(await source.svg());
    return { bytes: kind === 'svg' ? bytes : await compress(bytes, 'gzip'), losses: [] };
  }
  const page = await source.page();
  const decode = source.decode ?? null;
  if (kind === 'eps') {
    // A small preview, so programs that run no PostScript can still show the page.
    let preview = null;
    if (source.pixels) {
      const largest = Math.max(page.width, page.height, 1);
      try { preview = await source.pixels(Math.min(72, (1200 * 72) / largest)); } catch { preview = null; }
    }
    return writeEps(page, { decode, preview });
  }
  const written = kind === 'emf' || kind === 'emz' ? await writeEmf(page, { decode }) : await writeWmf(page, { decode });
  return { bytes: kind === 'emz' || kind === 'wmz' ? await gzipped(written.bytes) : written.bytes, losses: written.losses };
}

function transparent(pixels) {
  for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] !== 255) return true;
  return false;
}

/** How many colours, counted to just past 256. */
function colours(pixels) {
  const seen = new Set();
  for (let i = 0; i < pixels.data.length && seen.size <= 256; i += 4) seen.add((pixels.data[i] << 16) | (pixels.data[i + 1] << 8) | pixels.data[i + 2]);
  return seen.size;
}
