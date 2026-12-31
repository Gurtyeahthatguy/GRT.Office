/** Pictures inside a book: their kind read from their own bytes, their size checked before they are drawn. */

import { naturalSize, MAX_PIXELS } from '../core/images.js';

/** A picture larger than this, unpacked, is not drawn. */
export const MAX_PICTURE = 64 * 1024 * 1024;
/** The pictures of one book kept at once; past this, those used longest ago are let go and read again if wanted. */
export const PICTURE_BUDGET = 256 * 1024 * 1024;

/** The kind of picture the bytes are, whatever the book calls them; null for one the page may not draw. */
export function pictureType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const at = (i, ...values) => values.every((v, k) => bytes[i + k] === v);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x42, 0x4d)) return 'image/bmp';
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

/** The size in pixels a picture says it is, WebP included; null when it does not say. */
export function pictureSize(bytes) {
  const known = naturalSize(bytes);
  if (known) return known;
  if (!bytes || bytes.length < 30 || bytes[8] !== 0x57 || bytes[9] !== 0x45) return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  const b = (i) => bytes[i];
  if (chunk === 'VP8 ' && b(23) === 0x9d && b(24) === 0x01 && b(25) === 0x2a) {
    return { w: (b(26) | (b(27) << 8)) & 0x3fff, h: (b(28) | (b(29) << 8)) & 0x3fff };
  }
  if (chunk === 'VP8L' && b(20) === 0x2f) {
    return { w: 1 + (((b(22) & 0x3f) << 8) | b(21)), h: 1 + (((b(24) & 0x0f) << 10) | (b(23) << 2) | ((b(22) & 0xc0) >> 6)) };
  }
  if (chunk === 'VP8X') {
    return { w: 1 + (b(24) | (b(25) << 8) | (b(26) << 16)), h: 1 + (b(27) | (b(28) << 8) | (b(29) << 16)) };
  }
  return null;
}

/** Why a picture may not be drawn, or null when it may. */
export function pictureRefusal(bytes, type = pictureType(bytes)) {
  if (!type) return 'a picture in a format this program does not draw';
  if (bytes.length > MAX_PICTURE) return 'a picture too large to show';
  if (type === 'image/svg+xml') {
    // Entities are how a small drawing asks for gigabytes.
    if (new TextDecoder().decode(bytes).includes('<!ENTITY')) return 'a drawing that declares XML entities';
    return null;
  }
  const size = pictureSize(bytes);
  // A picture whose header gives no size cannot be judged, so it is not drawn.
  if (!size) return 'a picture whose size cannot be read';
  if (size && (size.w * size.h > MAX_PIXELS || size.w > 65535 || size.h > 65535)) return 'a picture too large to show';
  return null;
}

/** Dots per inch a JPEG or PNG says it was made at, or 96 when it does not say. */
export function pictureDpi(bytes) {
  if (!bytes || bytes.length < 24) return { x: 96, y: 96 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sane = (x, y) => (x >= 10 && x <= 10000 && y >= 10 && y <= 10000 ? { x, y } : { x: 96, y: 96 });
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // JFIF keeps its density in the first segment.
    if (bytes[2] === 0xff && bytes[3] === 0xe0 && bytes.length >= 18 && String.fromCharCode(...bytes.subarray(6, 10)) === 'JFIF') {
      const units = bytes[13];
      const x = view.getUint16(14);
      const y = view.getUint16(16);
      if (units === 1) return sane(x, y);
      if (units === 2) return sane(Math.round(x * 2.54), Math.round(y * 2.54));
    }
    return { x: 96, y: 96 };
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    // The pHYs chunk, before the picture data, in pixels per metre.
    let at = 8;
    for (let i = 0; i < 64 && at + 12 <= bytes.length; i += 1) {
      const length = view.getUint32(at);
      const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (kind === 'IDAT' || kind === 'IEND') break;
      if (kind === 'pHYs' && length >= 9 && at + 17 <= bytes.length && bytes[at + 16] === 1) {
        // Pixels per metre carry a rounding of their own: 300 dpi is 11811, which is 299.9994.
        return sane(Math.round(view.getUint32(at + 8) * 0.0254), Math.round(view.getUint32(at + 12) * 0.0254));
      }
      at += 12 + length;
    }
  }
  return { x: 96, y: 96 };
}

/**
 * Hands out one address per picture of an open book, and lets them all go when it closes.
 * @param {import('./zip.js').Zip} zip
 */
export class Pictures {
  constructor(zip, { makeUrl = (blob) => URL.createObjectURL(blob), dropUrl = (url) => URL.revokeObjectURL(url), budget = PICTURE_BUDGET } = {}) {
    this.zip = zip;
    this.makeUrl = makeUrl;
    this.dropUrl = dropUrl;
    this.budget = budget;
    // Oldest use first, so the ones to let go are at the front.
    this.made = new Map();
    this.kept = new Map();
    this.total = 0;
    this.refused = 0;
  }

  /**
   * The address of a picture, its size in pixels and its density, or why it is not drawn.
   * @returns {Promise<{url: ?string, width: number, height: number, dpi: {x: number, y: number}, refused: ?string}>}
   */
  picture(path) {
    let pending = this.made.get(path);
    if (pending) {
      this.made.delete(path);
      this.made.set(path, pending);
      return pending;
    }
    pending = this.make(path).then((made) => {
      if (made.url && this.made.get(path) === pending) {
        this.kept.set(path, { url: made.url, size: made.size });
        this.total += made.size;
        this.trim(path);
      }
      return made;
    });
    this.made.set(path, pending);
    return pending;
  }

  /** Lets go of the pictures used longest ago until the rest fit the budget; the one just made stays. */
  trim(keep) {
    for (const path of [...this.made.keys()]) {
      if (this.total <= this.budget) break;
      const kept = this.kept.get(path);
      if (path === keep || !kept) continue;
      this.dropUrl(kept.url);
      this.total -= kept.size;
      this.kept.delete(path);
      this.made.delete(path);
    }
  }

  async make(path) {
    const refusedAs = (refused) => {
      this.refused += 1;
      return { url: null, width: 0, height: 0, dpi: { x: 96, y: 96 }, refused };
    };
    const declared = this.zip.size(path);
    if (declared < 0) return refusedAs('a picture missing from the book');
    if (declared > MAX_PICTURE) return refusedAs('a picture too large to show');
    let bytes;
    try {
      bytes = await this.zip.bytes(path, MAX_PICTURE);
    } catch {
      return refusedAs('a damaged picture');
    }
    const type = pictureType(bytes);
    const refused = pictureRefusal(bytes, type);
    if (refused) return refusedAs(refused);
    const size = type === 'image/svg+xml' ? { w: 0, h: 0 } : pictureSize(bytes);
    let url;
    try {
      url = this.makeUrl(new Blob([bytes], { type }));
    } catch {
      return refusedAs('a picture that could not be shown');
    }
    return { url, width: size.w, height: size.h, dpi: pictureDpi(bytes), size: bytes.length, refused: null };
  }

  /** Lets every address go, so the pictures leave the memory with the book. */
  async close() {
    const pending = [...this.made.values()];
    const dropped = new Set([...this.kept.values()].map((k) => k.url));
    this.made.clear();
    this.kept.clear();
    this.total = 0;
    for (const url of dropped) this.dropUrl(url);
    // One still being made when the book closes is let go as soon as it is.
    for (const made of await Promise.all(pending.map((p) => p.catch(() => null)))) {
      if (made?.url && !dropped.has(made.url)) this.dropUrl(made.url);
    }
  }
}
