/** Pictures the webview cannot show by itself (BMP of every kind, TGA, PCX, Netpbm, XBM, XPM, Photoshop's PSD and TIFF) read into pixels, each file treated as hostile. */

import { gunzip } from '../formats/codecs.js';

/** More pixels than this and a picture is refused: its pixels alone would take hundreds of megabytes. */
export const MAX_DECODED_PIXELS = 40_000_000;

/** @typedef {{width: number, height: number, data: Uint8ClampedArray, notes?: string[]}} Pixels */

const damaged = (what) => new Error(`This ${what} file is damaged or cut short`);
const unsupported = (what) => new Error(`This kind of ${what} file is not one GRT reads`);

/** A canvas of pixels, refused when it is too large or has no size. */
function canvas(width, height, what) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw damaged(what);
  if (width * height > MAX_DECODED_PIXELS) throw new Error(`This ${what} picture is too large to open (${width} × ${height} pixels)`);
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Reads at a position, refusing to go past the end. */
function reader(bytes, what) {
  const v = view(bytes);
  const need = (at, n) => { if (at < 0 || at + n > bytes.length) throw damaged(what); };
  return {
    u8: (at) => { need(at, 1); return bytes[at]; },
    u16: (at, le = true) => { need(at, 2); return v.getUint16(at, le); },
    i16: (at, le = true) => { need(at, 2); return v.getInt16(at, le); },
    u32: (at, le = true) => { need(at, 4); return v.getUint32(at, le); },
    i32: (at, le = true) => { need(at, 4); return v.getInt32(at, le); },
    need,
  };
}

// BMP

/** A device-independent bitmap, from its header on, as BMP files and metafiles hold one. */
export function decodeDib(bytes, start = 0, { pixelsAt = null, what = 'BMP' } = {}) {
  const r = reader(bytes, what);
  const headerSize = r.u32(start);
  let width;
  let height;
  let bpp;
  let compression = 0;
  let used = 0;
  let masks = null;
  let paletteEntry = 4;
  if (headerSize === 12) {
    width = r.u16(start + 4);
    height = r.i16(start + 6);
    bpp = r.u16(start + 10);
    paletteEntry = 3;
  } else if (headerSize >= 40 && headerSize <= 124) {
    width = r.i32(start + 4);
    height = r.i32(start + 8);
    bpp = r.u16(start + 14);
    compression = r.u32(start + 16);
    used = r.u32(start + 32);
    if (compression === 3 || compression === 6) {
      // The masks follow a short header, or are part of a long one.
      const at = start + 40;
      masks = [r.u32(at), r.u32(at + 4), r.u32(at + 8), compression === 6 || headerSize >= 56 ? r.u32(at + 12) : 0];
    }
  } else throw unsupported(what);
  const topDown = height < 0;
  height = Math.abs(height);
  if (width < 0 || ![1, 2, 4, 8, 16, 24, 32].includes(bpp)) throw unsupported(what);
  const out = canvas(width, height, what);
  const masksSize = (compression === 3 && headerSize === 40) ? 12 : compression === 6 && headerSize === 40 ? 16 : 0;
  const paletteAt = start + headerSize + masksSize;
  const colours = bpp <= 8 ? Math.min(used || 2 ** bpp, 256) : 0;
  const palette = [];
  for (let i = 0; i < colours; i += 1) {
    const at = paletteAt + i * paletteEntry;
    palette.push([r.u8(at + 2), r.u8(at + 1), r.u8(at)]);
  }
  const data = pixelsAt ?? paletteAt + colours * paletteEntry;
  const put = (x, y, rgb, a = 255) => {
    if (x >= width || y >= height) return;
    const row = topDown ? y : height - 1 - y;
    const o = (row * width + x) * 4;
    out.data[o] = rgb[0]; out.data[o + 1] = rgb[1]; out.data[o + 2] = rgb[2]; out.data[o + 3] = a;
  };
  const colour = (i) => palette[i] ?? [0, 0, 0];

  if (compression === 1 || compression === 2) {
    // Run-length encoded, eight or four bits a pixel.
    const four = compression === 2;
    let at = data;
    let x = 0;
    let y = 0;
    for (let n = 0; n < width * height * 2 + height * 4 + 16 && y < height; n += 1) {
      if (at + 1 >= bytes.length) break;
      const count = bytes[at];
      const value = bytes[at + 1];
      at += 2;
      if (count > 0) {
        for (let i = 0; i < count; i += 1) put(x++, y, colour(four ? (i % 2 ? value & 15 : value >> 4) : value));
      } else if (value === 0) { x = 0; y += 1; }
      else if (value === 1) break;
      else if (value === 2) { x += r.u8(at); y += r.u8(at + 1); at += 2; }
      else {
        for (let i = 0; i < value; i += 1) {
          const b = r.u8(at + (four ? i >> 1 : i));
          put(x++, y, colour(four ? (i % 2 ? b & 15 : b >> 4) : b));
        }
        const length = four ? (value + 1) >> 1 : value;
        at += length + (length % 2);
      }
    }
    return out;
  }
  if (compression !== 0 && compression !== 3 && compression !== 6) throw unsupported(what);

  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  r.need(data, stride * (height - 1) + Math.ceil((width * bpp) / 8));
  const v = view(bytes);
  const field = (value, mask) => {
    if (!mask) return null;
    const shift = 31 - Math.clz32(mask & -mask);
    const bits = 32 - Math.clz32(mask >>> shift);
    const raw = (value & mask) >>> shift;
    return bits >= 8 ? raw >>> (bits - 8) : Math.round((raw * 255) / ((1 << bits) - 1));
  };
  if (bpp === 16 && !masks) masks = [0x7C00, 0x03E0, 0x001F, 0];
  let sawAlpha = false;
  for (let y = 0; y < height; y += 1) {
    const rowAt = data + y * stride;
    for (let x = 0; x < width; x += 1) {
      if (bpp <= 8) {
        const bit = x * bpp;
        const b = bytes[rowAt + (bit >> 3)];
        const index = (b >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        put(x, y, colour(index));
      } else if (bpp === 24) {
        const o = rowAt + x * 3;
        put(x, y, [bytes[o + 2], bytes[o + 1], bytes[o]]);
      } else {
        const value = bpp === 16 ? v.getUint16(rowAt + x * 2, true) : v.getUint32(rowAt + x * 4, true);
        if (masks) {
          const a = field(value, masks[3]);
          if (a) sawAlpha = true;
          put(x, y, [field(value, masks[0]) ?? 0, field(value, masks[1]) ?? 0, field(value, masks[2]) ?? 0], a ?? 255);
        } else {
          const a = value >>> 24;
          if (a) sawAlpha = true;
          put(x, y, [(value >> 16) & 255, (value >> 8) & 255, value & 255], a);
        }
      }
    }
  }
  // Thirty-two bits with no alpha anywhere means the fourth byte was padding.
  if (bpp === 32 && !sawAlpha) for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  return out;
}

export function decodeBmp(bytes) {
  const r = reader(bytes, 'BMP');
  if (r.u8(0) !== 0x42 || r.u8(1) !== 0x4D) throw unsupported('BMP');
  const offset = r.u32(10);
  return decodeDib(bytes, 14, { pixelsAt: offset >= 26 && offset < bytes.length ? offset : null });
}

// TGA

export function decodeTga(bytes) {
  const r = reader(bytes, 'TGA');
  const idLength = r.u8(0);
  const mapType = r.u8(1);
  const type = r.u8(2);
  const mapFirst = r.u16(3);
  const mapLength = r.u16(5);
  const mapDepth = r.u8(7);
  const width = r.u16(12);
  const height = r.u16(14);
  const depth = r.u8(16);
  const descriptor = r.u8(17);
  if (![1, 2, 3, 9, 10, 11].includes(type) || mapType > 1) throw unsupported('TGA');
  const indexed = type === 1 || type === 9;
  const grey = type === 3 || type === 11;
  if ((indexed && depth !== 8 && depth !== 16) || (grey && depth !== 8 && depth !== 16) || (!indexed && !grey && ![15, 16, 24, 32].includes(depth))) throw unsupported('TGA');
  const out = canvas(width, height, 'TGA');
  const alphaBits = descriptor & 15;
  const colourOf = (at, bits, keepAlpha) => {
    if (bits === 24) return [r.u8(at + 2), r.u8(at + 1), r.u8(at), 255];
    if (bits === 32) return [r.u8(at + 2), r.u8(at + 1), r.u8(at), keepAlpha ? r.u8(at + 3) : 255];
    const v = r.u16(at);
    const five = (n) => ((n << 3) | (n >> 2));
    return [five((v >> 10) & 31), five((v >> 5) & 31), five(v & 31), bits === 16 && keepAlpha && alphaBits ? (v & 0x8000 ? 255 : 0) : 255];
  };
  let at = 18 + idLength;
  const palette = [];
  if (mapType === 1) {
    const size = Math.ceil(mapDepth / 8);
    for (let i = 0; i < mapLength; i += 1) palette.push(colourOf(at + i * size, mapDepth, true));
    at += mapLength * size;
  }
  const size = Math.ceil(depth / 8);
  const pixel = (p) => {
    if (indexed) return palette[(size === 2 ? r.u16(p) : r.u8(p)) - mapFirst] ?? [0, 0, 0, 255];
    if (grey) { const g = r.u8(p); return [g, g, g, size === 2 ? r.u8(p + 1) : 255]; }
    return colourOf(p, depth, alphaBits > 0);
  };
  const total = width * height;
  const topDown = (descriptor & 0x20) !== 0;
  const rightToLeft = (descriptor & 0x10) !== 0;
  const place = (i, c) => {
    const y = Math.floor(i / width);
    const x = i % width;
    const o = (((topDown ? y : height - 1 - y) * width) + (rightToLeft ? width - 1 - x : x)) * 4;
    out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = c[3];
  };
  if (type < 9) {
    r.need(at, total * size);
    for (let i = 0; i < total; i += 1) place(i, pixel(at + i * size));
  } else {
    let i = 0;
    while (i < total) {
      const head = r.u8(at++);
      const count = (head & 127) + 1;
      if (head & 128) {
        const c = pixel(at);
        at += size;
        for (let k = 0; k < count && i < total; k += 1) place(i++, c);
      } else {
        for (let k = 0; k < count && i < total; k += 1) { place(i++, pixel(at)); at += size; }
      }
    }
  }
  return out;
}

// PCX

export function decodePcx(bytes) {
  const r = reader(bytes, 'PCX');
  if (r.u8(0) !== 0x0A) throw unsupported('PCX');
  const encoding = r.u8(2);
  const bits = r.u8(3);
  const width = r.u16(8) - r.u16(4) + 1;
  const height = r.u16(10) - r.u16(6) + 1;
  const planes = r.u8(65);
  const perLine = r.u16(66);
  const kinds = { '1x1': 1, '1x4': 1, '8x1': 1, '8x3': 1, '8x4': 1, '4x1': 1, '2x1': 1 };
  if (!kinds[`${bits}x${planes}`] || perLine * 8 < width * bits) throw unsupported('PCX');
  const out = canvas(width, height, 'PCX');
  const line = new Uint8Array(perLine * planes);
  let at = 128;
  const header = (i) => [r.u8(16 + i * 3), r.u8(17 + i * 3), r.u8(18 + i * 3)];
  let palette = null;
  if (bits === 8 && planes === 1) {
    // The 256 colours follow a marker at the end of the file.
    const end = bytes.length - 769;
    if (end < 128 || bytes[end] !== 0x0C) throw damaged('PCX');
    palette = Array.from({ length: 256 }, (_, i) => [bytes[end + 1 + i * 3], bytes[end + 2 + i * 3], bytes[end + 3 + i * 3]]);
  }
  for (let y = 0; y < height; y += 1) {
    let filled = 0;
    while (filled < line.length) {
      const b = r.u8(at++);
      if (encoding === 1 && b >= 0xC0) {
        const value = r.u8(at++);
        for (let k = 0; k < (b & 63) && filled < line.length; k += 1) line[filled++] = value;
      } else line[filled++] = b;
    }
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      let c;
      if (bits === 8 && planes >= 3) {
        c = [line[x], line[perLine + x], line[perLine * 2 + x]];
        out.data[o + 3] = planes === 4 ? line[perLine * 3 + x] : 255;
      } else {
        let index = 0;
        if (planes === 1) {
          const bit = x * bits;
          index = (line[bit >> 3] >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
        } else for (let p = 0; p < planes; p += 1) index |= ((line[p * perLine + (x >> 3)] >> (7 - (x & 7))) & 1) << p;
        c = palette ? palette[index] : bits === 1 && planes === 1 ? (index ? [255, 255, 255] : [0, 0, 0]) : header(index & 15);
        out.data[o + 3] = 255;
      }
      out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2];
    }
  }
  return out;
}

// Netpbm

export function decodeNetpbm(bytes) {
  const r = reader(bytes, 'Netpbm');
  if (r.u8(0) !== 0x50) throw unsupported('Netpbm');
  const kind = String.fromCharCode(r.u8(1));
  if (!'1234567'.includes(kind)) throw unsupported('Netpbm');
  let at = 2;
  const space = (b) => b === 32 || (b >= 9 && b <= 13);
  // A header token, comments skipped.
  const token = () => {
    for (;;) {
      if (at >= bytes.length) throw damaged('Netpbm');
      if (bytes[at] === 0x23) while (at < bytes.length && bytes[at] !== 10) at += 1;
      else if (space(bytes[at])) at += 1;
      else break;
    }
    const from = at;
    while (at < bytes.length && !space(bytes[at]) && bytes[at] !== 0x23) at += 1;
    if (at - from > 32) throw damaged('Netpbm');
    return String.fromCharCode(...bytes.subarray(from, at));
  };
  const int = () => { const t = token(); if (!/^\d{1,9}$/.test(t)) throw damaged('Netpbm'); return Number(t); };
  let width;
  let height;
  let depth;
  let max = 1;
  if (kind === '7') {
    const fields = {};
    for (let n = 0; n < 20; n += 1) {
      const key = token();
      if (key === 'ENDHDR') break;
      fields[key] = token();
    }
    width = Number(fields.WIDTH); height = Number(fields.HEIGHT); depth = Number(fields.DEPTH); max = Number(fields.MAXVAL);
    if (!(depth >= 1 && depth <= 4) || !(max >= 1 && max <= 65535)) throw unsupported('Netpbm');
  } else {
    width = int();
    height = int();
    if (kind !== '1' && kind !== '4') max = int();
    if (max < 1 || max > 65535) throw damaged('Netpbm');
    depth = kind === '3' || kind === '6' ? 3 : 1;
  }
  const out = canvas(width, height, 'Netpbm');
  const total = width * height;
  const scale = (v) => Math.round((Math.min(v, max) * 255) / max);
  const set = (i, c) => { const o = i * 4; out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = c[3] ?? 255; };
  const ascii = kind === '1' || kind === '2' || kind === '3';
  if (ascii) {
    for (let i = 0; i < total; i += 1) {
      if (kind === '1') {
        // A plain bitmap may run its digits together.
        while (at < bytes.length && bytes[at] !== 0x30 && bytes[at] !== 0x31) { if (bytes[at] === 0x23) while (at < bytes.length && bytes[at] !== 10) at += 1; else at += 1; }
        if (at >= bytes.length) throw damaged('Netpbm');
        const g = bytes[at++] === 0x31 ? 0 : 255;
        set(i, [g, g, g]);
      } else if (kind === '2') { const g = scale(int()); set(i, [g, g, g]); }
      else set(i, [scale(int()), scale(int()), scale(int())]);
    }
    return out;
  }
  at += 1;
  if (kind === '4') {
    const stride = Math.ceil(width / 8);
    r.need(at, stride * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const g = (bytes[at + y * stride + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255;
      set(y * width + x, [g, g, g]);
    }
    return out;
  }
  const wide = max > 255 ? 2 : 1;
  r.need(at, total * depth * wide);
  const v = view(bytes);
  const sample = (i) => scale(wide === 2 ? v.getUint16(at + i * 2) : bytes[at + i]);
  for (let i = 0; i < total; i += 1) {
    const s = i * depth;
    if (depth <= 2) { const g = sample(s); set(i, [g, g, g, depth === 2 ? sample(s + 1) : 255]); }
    else set(i, [sample(s), sample(s + 1), sample(s + 2), depth === 4 ? sample(s + 3) : 255]);
  }
  return out;
}

// XBM and XPM

const textOf = (bytes, limit = 64 * 1024 * 1024) => {
  if (bytes.length > limit) throw new Error('This picture file is too large to open');
  return new TextDecoder('latin1').decode(bytes);
};

export function decodeXbm(bytes) {
  const text = textOf(bytes);
  const width = Number(/#define\s+\S*?width\s+(\d+)/.exec(text)?.[1]);
  const height = Number(/#define\s+\S*?height\s+(\d+)/.exec(text)?.[1]);
  const open = text.indexOf('{');
  if (!width || !height || open < 0) throw unsupported('XBM');
  const out = canvas(width, height, 'XBM');
  // X10 bitmaps hold sixteen bits a word, X11 ones eight.
  const word = /\bshort\b/.test(text.slice(0, open)) ? 16 : 8;
  const stride = Math.ceil(width / word);
  const values = new Uint16Array(stride * height);
  const re = /0x([0-9a-f]{1,4})|(\d+)/gi;
  re.lastIndex = open + 1;
  for (let i = 0; i < values.length; i += 1) {
    const m = re.exec(text);
    if (!m) throw damaged('XBM');
    values[i] = m[1] ? parseInt(m[1], 16) : Number(m[2]);
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const g = (values[y * stride + Math.floor(x / word)] >> (x % word)) & 1 ? 0 : 255;
    const o = (y * width + x) * 4;
    out.data[o] = g; out.data[o + 1] = g; out.data[o + 2] = g; out.data[o + 3] = 255;
  }
  return out;
}

/** The X11 colour names an XPM is most likely to use. */
const X11 = {
  black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], yellow: [255, 255, 0],
  cyan: [0, 255, 255], magenta: [255, 0, 255], gray: [190, 190, 190], grey: [190, 190, 190], orange: [255, 165, 0],
  brown: [165, 42, 42], pink: [255, 192, 203], purple: [160, 32, 240], navy: [0, 0, 128], maroon: [176, 48, 96],
  darkgray: [169, 169, 169], darkgrey: [169, 169, 169], lightgray: [211, 211, 211], lightgrey: [211, 211, 211],
  darkred: [139, 0, 0], darkgreen: [0, 100, 0], darkblue: [0, 0, 139], gold: [255, 215, 0], silver: [192, 192, 192],
  violet: [238, 130, 238], beige: [245, 245, 220], tan: [210, 180, 140], khaki: [240, 230, 140], salmon: [250, 128, 114],
};

function xpmColour(spec) {
  const s = spec.trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'none' || s === 'transparent') return null;
  const hex = /^#([0-9a-f]+)$/.exec(s);
  if (hex) {
    const h = hex[1];
    const n = h.length / 3;
    if (![1, 2, 3, 4].includes(n)) return [0, 0, 0];
    return [0, 1, 2].map((i) => Math.round((parseInt(h.slice(i * n, i * n + n), 16) * 255) / (16 ** n - 1)));
  }
  const grey = /^gr[ae]y(\d{1,3})$/.exec(s);
  if (grey) { const g = Math.round((Math.min(100, Number(grey[1])) * 255) / 100); return [g, g, g]; }
  return X11[s] ?? [0, 0, 0];
}

export function decodeXpm(bytes) {
  const text = textOf(bytes);
  // The strings of the C array, in order.
  const strings = [];
  const re = /"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(text))) strings.push(m[1].replace(/\\(.)/g, '$1'));
  const head = (strings[0] ?? '').trim().split(/\s+/).map(Number);
  const [width, height, count, cpp] = head;
  if (!(count >= 1 && count <= 65536) || !(cpp >= 1 && cpp <= 4)) throw unsupported('XPM');
  const out = canvas(width, height, 'XPM');
  if (strings.length < 1 + count + height) throw damaged('XPM');
  const colours = new Map();
  for (let i = 1; i <= count; i += 1) {
    const line = strings[i];
    const key = line.slice(0, cpp);
    const rest = ` ${line.slice(cpp)} `;
    // The colour for colour screens, else the greys, else any.
    const visual = /\sc\s+(.+?)(?=\s(?:m|g4|g|s)\s|\s*$)/.exec(rest) ?? /\sg\s+(.+?)(?=\s(?:m|g4|c|s)\s|\s*$)/.exec(rest) ?? /\sm\s+(.+?)(?=\s(?:c|g4|g|s)\s|\s*$)/.exec(rest);
    colours.set(key, visual ? xpmColour(visual[1]) : [0, 0, 0]);
  }
  for (let y = 0; y < height; y += 1) {
    const row = strings[1 + count + y];
    for (let x = 0; x < width; x += 1) {
      const c = colours.get(row.slice(x * cpp, x * cpp + cpp));
      const o = (y * width + x) * 4;
      if (c) { out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = 255; }
    }
  }
  return out;
}

// PSD

/** PackBits, as TIFF and Photoshop pack rows. */
function unpackBits(bytes, at, end, out, what) {
  let i = 0;
  while (i < out.length && at < end) {
    const n = bytes[at++];
    if (n < 128) {
      const count = n + 1;
      if (at + count > end) throw damaged(what);
      out.set(bytes.subarray(at, at + Math.min(count, out.length - i)), i);
      i += count;
      at += count;
    } else if (n > 128) {
      const count = 257 - n;
      if (at >= end) throw damaged(what);
      out.fill(bytes[at++], i, Math.min(out.length, i + count));
      i += count;
    } else at += 0;
  }
  return at;
}

export function decodePsd(bytes) {
  const r = reader(bytes, 'Photoshop');
  if (r.u32(0, false) !== 0x38425053) throw unsupported('Photoshop');
  if (r.u16(4, false) !== 1) throw unsupported('Photoshop');
  const channels = r.u16(12, false);
  const height = r.u32(14, false);
  const width = r.u32(18, false);
  const depth = r.u16(22, false);
  const mode = r.u16(24, false);
  if (channels < 1 || channels > 56 || ![1, 8, 16].includes(depth) || ![0, 1, 2, 3, 4, 8, 9].includes(mode)) throw unsupported('Photoshop');
  const out = canvas(width, height, 'Photoshop');
  let at = 26;
  const modeData = r.u32(at, false);
  const paletteAt = at + 4;
  at += 4 + modeData;
  at += 4 + r.u32(at, false);
  at += 4 + r.u32(at, false);
  const compression = r.u16(at, false);
  at += 2;
  const needed = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 8: 1, 9: 3 }[mode];
  const used = Math.min(channels, needed + 1);
  if (channels < needed) throw damaged('Photoshop');
  const rowBytes = Math.ceil((width * depth) / 8);
  const planes = [];
  if (compression === 0) {
    r.need(at, rowBytes * height * used);
    for (let c = 0; c < used; c += 1) planes.push(bytes.subarray(at + c * rowBytes * height, at + (c + 1) * rowBytes * height));
  } else if (compression === 1) {
    const table = at;
    at += channels * height * 2;
    for (let c = 0; c < used; c += 1) {
      const plane = new Uint8Array(rowBytes * height);
      for (let y = 0; y < height; y += 1) {
        const length = r.u16(table + (c * height + y) * 2, false);
        r.need(at, length);
        unpackBits(bytes, at, at + length, plane.subarray(y * rowBytes, (y + 1) * rowBytes), 'Photoshop');
        at += length;
      }
      planes.push(plane);
    }
  } else throw unsupported('Photoshop');
  const sample = (c, i) => {
    if (depth === 8) return planes[c][i];
    if (depth === 16) return planes[c][i * 2];
    const y = Math.floor(i / width);
    const x = i % width;
    return (planes[c][y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255;
  };
  const lab = (l, a, b) => {
    // CIE Lab to sRGB, through XYZ under D65.
    const L = (l * 100) / 255;
    const fy = (L + 16) / 116;
    const fx = fy + (a - 128) / 500;
    const fz = fy - (b - 128) / 200;
    const inv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
    const X = 0.95047 * inv(fx);
    const Y = inv(fy);
    const Z = 1.08883 * inv(fz);
    const g = (v) => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
    return [g(3.2406 * X - 1.5372 * Y - 0.4986 * Z), g(-0.9689 * X + 1.8758 * Y + 0.0415 * Z), g(0.0557 * X - 0.204 * Y + 1.057 * Z)];
  };
  for (let i = 0; i < width * height; i += 1) {
    let c;
    if (mode === 3) c = [sample(0, i), sample(1, i), sample(2, i)];
    else if (mode === 4) {
      // Photoshop keeps inks reversed: 255 is none.
      const k = sample(3, i) / 255;
      c = [sample(0, i) * k, sample(1, i) * k, sample(2, i) * k].map(Math.round);
    } else if (mode === 2) { const p = sample(0, i); c = [r.u8(paletteAt + p), r.u8(paletteAt + 256 + p), r.u8(paletteAt + 512 + p)]; }
    else if (mode === 9) c = lab(sample(0, i), sample(1, i), sample(2, i));
    else { const g = sample(0, i); c = [g, g, g]; }
    const o = i * 4;
    out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2];
    out.data[o + 3] = used > needed && mode !== 2 ? sample(needed, i) : 255;
  }
  out.notes = ['Photoshop layers, shown as the picture saved with them'];
  return out;
}

// TIFF


/** TIFF's LZW: codes from nine to twelve bits, most significant bit first, a code early. */
function unLzw(bytes, expected, what) {
  const out = new Uint8Array(expected);
  let o = 0;
  let bitAt = 0;
  const total = bytes.length * 8;
  let width = 9;
  let table = [];
  const reset = () => { table = Array.from({ length: 258 }, (_, i) => (i < 256 ? Uint8Array.of(i) : null)); width = 9; };
  const read = () => {
    if (bitAt + width > total) return 257;
    let code = 0;
    for (let i = 0; i < width; i += 1) {
      code = (code << 1) | ((bytes[(bitAt + i) >> 3] >> (7 - ((bitAt + i) & 7))) & 1);
    }
    bitAt += width;
    return code;
  };
  const emit = (s) => { const n = Math.min(s.length, expected - o); out.set(s.subarray(0, n), o); o += n; };
  reset();
  let previous = null;
  while (o < expected) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { reset(); previous = null; continue; }
    let entry;
    if (code < table.length && table[code]) entry = table[code];
    else if (previous && code === table.length) { entry = new Uint8Array(previous.length + 1); entry.set(previous); entry[previous.length] = previous[0]; }
    else throw damaged(what);
    emit(entry);
    if (previous && table.length < 4096) {
      const next = new Uint8Array(previous.length + 1);
      next.set(previous);
      next[previous.length] = entry[0];
      table.push(next);
    }
    previous = entry;
    if (table.length + 1 >= 1 << width && width < 12) width += 1;
  }
  return out;
}

/** The tags read; the others, which may be large, are passed over. */
const USED_TAGS = new Set([256, 257, 258, 259, 262, 266, 273, 277, 278, 279, 284, 317, 320, 322, 323, 324, 325, 338, 339]);

export async function decodeTiff(bytes) {
  const what = 'TIFF';
  const r = reader(bytes, what);
  const le = r.u16(0) === 0x4949;
  if (!le && r.u16(0) !== 0x4D4D) throw unsupported(what);
  if (r.u16(2, le) !== 42) throw unsupported(what);
  const ifd = r.u32(4, le);
  const count = r.u16(ifd, le);
  if (count > 1000) throw damaged(what);
  const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const tags = new Map();
  let budget = 1 << 21;
  for (let i = 0; i < count; i += 1) {
    const at = ifd + 2 + i * 12;
    const tag = r.u16(at, le);
    if (!USED_TAGS.has(tag)) continue;
    const type = r.u16(at + 2, le);
    const n = r.u32(at + 4, le);
    const size = (SIZES[type] ?? 1) * n;
    budget -= n;
    if (n > 1 << 20 || budget < 0) throw damaged(what);
    const where = size <= 4 ? at + 8 : r.u32(at + 8, le);
    const values = [];
    for (let k = 0; k < n; k += 1) {
      if (type === 3) values.push(r.u16(where + k * 2, le));
      else if (type === 4) values.push(r.u32(where + k * 4, le));
      else if (type === 1 || type === 7 || type === 6) values.push(r.u8(where + k));
      else if (type === 5) values.push(r.u32(where + k * 8, le) / (r.u32(where + k * 8 + 4, le) || 1));
      else break;
    }
    tags.set(tag, values);
  }
  const one = (tag, fallback) => tags.get(tag)?.[0] ?? fallback;
  const width = one(256);
  const height = one(257);
  const samples = one(277, 1);
  const bits = tags.get(258) ?? [1];
  const depth = bits[0];
  const compression = one(259, 1);
  const photometric = one(262, samples >= 3 ? 2 : 1);
  const planar = one(284, 1);
  const predictor = one(317, 1);
  const extra = tags.get(338) ?? [];
  const fillOrder = one(266, 1);
  if (bits.some((b) => b !== depth) || ![1, 2, 4, 8, 16].includes(depth) || one(339, 1) !== 1) throw unsupported(what);
  if (![1, 5, 8, 32946, 32773].includes(compression)) throw new Error(compression === 7 || compression === 6 ? 'TIFF pictures packed as JPEG are not ones GRT reads yet' : `This TIFF is packed in a way GRT does not read (${compression})`);
  if (![0, 1, 2, 3, 5].includes(photometric) || (photometric === 5 && samples < 4) || (photometric === 3 && depth > 8) || samples < 1 || samples > 8) throw unsupported(what);
  const out = canvas(width, height, what);
  const tiled = tags.has(322);
  const tileW = tiled ? one(322) : width;
  const tileH = tiled ? one(323) : Math.min(one(278, height), height);
  const offsets = tags.get(tiled ? 324 : 273) ?? [];
  const counts = tags.get(tiled ? 325 : 279) ?? [];
  if (!tileW || !tileH || !offsets.length) throw damaged(what);
  const perPixel = planar === 1 ? samples : 1;
  const rowBytes = Math.ceil((tileW * depth * perPixel) / 8);
  const across = Math.ceil(width / tileW);
  const down = Math.ceil(height / tileH);
  const planesCount = planar === 2 ? samples : 1;
  if (offsets.length < across * down * planesCount) throw damaged(what);
  // A tile far larger than the picture would take memory for nothing.
  if (tileW * tileH > Math.max(1 << 24, width * height * 4) || width * height * samples > 4 * MAX_DECODED_PIXELS) throw damaged(what);
  const map = tags.get(320);
  // Every sample of the picture, eight bits each, chunky.
  const full = new Uint8Array(width * height * samples);
  const reverse = (b) => { let v = 0; for (let i = 0; i < 8; i += 1) v |= ((b >> i) & 1) << (7 - i); return v; };
  for (let p = 0; p < planesCount; p += 1) {
    for (let ty = 0; ty < down; ty += 1) {
      for (let tx = 0; tx < across; tx += 1) {
        const index = p * across * down + ty * across + tx;
        const offset = offsets[index];
        const length = counts[index] ?? bytes.length - offset;
        r.need(offset, Math.min(length, bytes.length - offset));
        let chunk = bytes.subarray(offset, offset + length);
        if (fillOrder === 2) chunk = chunk.map(reverse);
        const expected = rowBytes * tileH;
        let raw;
        if (compression === 1) raw = predictor === 2 ? chunk.slice() : chunk;
        else if (compression === 32773) { raw = new Uint8Array(expected); unpackBits(chunk, 0, chunk.length, raw, what); }
        else if (compression === 5) raw = unLzw(chunk, expected, what);
        else {
          raw = await gunzip(chunk, expected * 2 + 1024, 'deflate').catch(() => { throw damaged(what); });
        }
        if (predictor === 2 && depth === 8) {
          for (let y = 0; y < tileH; y += 1) for (let x = perPixel; x < rowBytes; x += 1) raw[y * rowBytes + x] = (raw[y * rowBytes + x] + raw[y * rowBytes + x - perPixel]) & 255;
        } else if (predictor === 2 && depth === 16) {
          const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
          for (let y = 0; y < tileH; y += 1) for (let x = perPixel; x < tileW * perPixel; x += 1) {
            const at = y * rowBytes + x * 2;
            if (at + 2 > raw.length) break;
            dv.setUint16(at, (dv.getUint16(at, le) + dv.getUint16(at - perPixel * 2, le)) & 0xFFFF, le);
          }
        } else if (predictor !== 1) throw unsupported(what);
        for (let y = 0; y < tileH; y += 1) {
          const gy = ty * tileH + y;
          if (gy >= height) break;
          for (let x = 0; x < tileW; x += 1) {
            const gx = tx * tileW + x;
            if (gx >= width) break;
            for (let s = 0; s < perPixel; s += 1) {
              const k = x * perPixel + s;
              let value;
              if (depth === 8) value = raw[y * rowBytes + k];
              else if (depth === 16) value = raw[y * rowBytes + k * 2 + (le ? 1 : 0)];
              else {
                const bit = k * depth;
                const v = (raw[y * rowBytes + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
                value = photometric === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1));
              }
              full[(gy * width + gx) * samples + (planar === 2 ? p : s)] = value ?? 0;
            }
          }
        }
      }
    }
  }
  const alphaAt = photometric === 2 ? 3 : photometric === 5 ? 4 : 1;
  const hasAlpha = extra.length > 0 && samples > alphaAt;
  const premultiplied = extra[0] === 1;
  for (let i = 0; i < width * height; i += 1) {
    const s = i * samples;
    let c;
    if (photometric === 2) c = [full[s], full[s + 1], full[s + 2]];
    else if (photometric === 5) { const k = 255 - full[s + 3]; c = [(255 - full[s]) * k, (255 - full[s + 1]) * k, (255 - full[s + 2]) * k].map((v) => Math.round(v / 255)); }
    else if (photometric === 3) {
      const n = 1 << depth;
      const v = full[s];
      c = map ? [map[v] >> 8, map[n + v] >> 8, map[2 * n + v] >> 8] : [v, v, v];
    } else { const g = photometric === 0 ? 255 - full[s] : full[s]; c = [g, g, g]; }
    const a = hasAlpha ? full[s + alphaAt] : 255;
    const o = i * 4;
    const un = premultiplied && a > 0 && a < 255 ? (v) => Math.min(255, Math.round((v * 255) / a)) : (v) => v;
    out.data[o] = un(c[0]); out.data[o + 1] = un(c[1]); out.data[o + 2] = un(c[2]); out.data[o + 3] = a;
  }
  // Pages after the first are said, not shown.
  const next = r.u32(ifd + 2 + count * 12, le);
  if (next) out.notes = ['Pages of the TIFF after the first'];
  return out;
}

// Which reader

/** The kind of picture the bytes are, from their first bytes, else from the file's extension. */
export function rasterKind(bytes, extension = '') {
  const b = bytes;
  const ext = extension.toLowerCase().replace(/^\./, '');
  if (b[0] === 0x42 && b[1] === 0x4D) return 'bmp';
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4D && b[1] === 0x4D && b[3] === 42)) return 'tiff';
  if (b[0] === 0x38 && b[1] === 0x42 && b[2] === 0x50 && b[3] === 0x53) return 'psd';
  if (b[0] === 0x50 && b[1] >= 0x31 && b[1] <= 0x37 && (b[2] === 10 || b[2] === 13 || b[2] === 32 || b[2] === 9 || b[2] === 0x23)) return 'netpbm';
  if (b[0] === 0x0A && b[2] <= 1 && ext === 'pcx') return 'pcx';
  const head = new TextDecoder('latin1').decode(b.subarray(0, 256));
  if (/\/\*\s*XPM\s*\*\//.test(head)) return 'xpm';
  if (/#define\s+\S*width/.test(head)) return 'xbm';
  if (ext === 'tga' || ext === 'icb' || ext === 'vda' || ext === 'vst') return 'tga';
  if (ext === 'pcx') return 'pcx';
  return null;
}

/**
 * A picture of one of these kinds, read into pixels.
 * @param {Uint8Array} bytes
 * @param {string} extension used only for TGA and PCX, which carry no mark of their own
 * @returns {Promise<Pixels>}
 */
export async function decodeRaster(bytes, extension = '') {
  const kind = rasterKind(bytes, extension);
  switch (kind) {
    case 'bmp': return decodeBmp(bytes);
    case 'tiff': return decodeTiff(bytes);
    case 'psd': return decodePsd(bytes);
    case 'netpbm': return decodeNetpbm(bytes);
    case 'pcx': return decodePcx(bytes);
    case 'xpm': return decodeXpm(bytes);
    case 'xbm': return decodeXbm(bytes);
    case 'tga': return decodeTga(bytes);
    default: throw new Error('This picture is of a kind GRT does not read');
  }
}
