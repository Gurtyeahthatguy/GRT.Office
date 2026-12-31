/** Pictures kept in OfficeArt records, as Word 97 and PowerPoint 97 store them: PNG, JPEG, bitmaps, and Windows metafiles unpacked. */

import { inflateSync } from './inflate.js';

/** A metafile larger than this, unpacked, is left out. */
const MAX_BLIP_METAFILE = 64 * 1024 * 1024;

/** Record type, the instance with one identifier and with two, and the extension the picture is kept under. */
const BLIPS = {
  0xF01A: { one: [0x3D4], two: [0x3D5], extension: 'emf', metafile: true },
  0xF01B: { one: [0x216], two: [0x217], extension: 'wmf', metafile: true },
  0xF01D: { one: [0x46A, 0x6E2], two: [0x46B, 0x6E3], extension: 'jpg' },
  0xF02A: { one: [0x46A, 0x6E2], two: [0x46B, 0x6E3], extension: 'jpg' },
  0xF01E: { one: [0x6E0], two: [0x6E1], extension: 'png' },
  0xF01F: { one: [0x7A8], two: [0x7A9], extension: 'bmp' },
};

/** Whether a record header of a picture starts here. */
export function isBlip(bytes, at) {
  if (at + 8 > bytes.length) return false;
  const blip = BLIPS[bytes[at + 2] | (bytes[at + 3] << 8)];
  const instance = (bytes[at] | (bytes[at + 1] << 8)) >> 4;
  return Boolean(blip && (blip.one.includes(instance) || blip.two.includes(instance)));
}

/**
 * The picture of an OfficeArt BLIP record.
 * @param {Uint8Array} bytes
 * @param {number} at where the record's header starts
 * @param {number} end where the bytes it may use end
 * @returns {?{bytes: Uint8Array, extension: string}}
 */
export function blipPicture(bytes, at, end = bytes.length) {
  if (!isBlip(bytes, at)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const instance = v.getUint16(at, true) >> 4;
  const blip = BLIPS[v.getUint16(at + 2, true)];
  const body = at + 8;
  const stop = Math.min(end, bytes.length, body + v.getUint32(at + 4, true));
  const start = body + 16 * (blip.two.includes(instance) ? 2 : 1);
  if (blip.metafile) {
    // A header of 34 bytes: the size unpacked, bounds, size in EMUs, the size packed, and whether it is packed.
    if (start + 34 > stop) return null;
    const size = v.getUint32(start, true);
    const saved = v.getUint32(start + 28, true);
    const packed = bytes[start + 32] === 0;
    const data = bytes.subarray(start + 34, Math.min(stop, start + 34 + saved));
    try {
      const metafile = packed ? inflateSync(data, Math.min(size || MAX_BLIP_METAFILE, MAX_BLIP_METAFILE), { zlib: true }) : data.slice();
      return metafile.length >= 16 ? { bytes: metafile, extension: blip.extension } : null;
    } catch { return null; }
  }
  // A tag byte, then the picture itself.
  const data = bytes.slice(start + 1, stop);
  if (data.length < 8) return null;
  if (blip.extension !== 'bmp') return { bytes: data, extension: blip.extension };
  // A bitmap is kept without its file header, which is put back so it can be shown.
  const dv = new DataView(data.buffer);
  const headerSize = dv.getUint32(0, true);
  const bitCount = dv.getUint16(14, true);
  const colours = headerSize >= 40 ? dv.getUint32(32, true) || (bitCount <= 8 ? 1 << bitCount : 0) : (bitCount <= 8 ? 1 << bitCount : 0);
  const masks = headerSize === 40 && dv.getUint32(16, true) === 3 ? 12 : 0;
  const file = new Uint8Array(14 + data.length);
  const fv = new DataView(file.buffer);
  file[0] = 0x42;
  file[1] = 0x4D;
  fv.setUint32(2, file.length, true);
  fv.setUint32(10, 14 + headerSize + masks + colours * (headerSize === 12 ? 3 : 4), true);
  file.set(data, 14);
  return { bytes: file, extension: 'bmp' };
}
