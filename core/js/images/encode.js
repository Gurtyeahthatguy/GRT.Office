/** Pixels written as picture files the webview cannot make by itself: PNG with its animation, BMP, TIFF and GIF. */

import { MAX_DECODED_PIXELS } from './raster.js';

/** @typedef {{width: number, height: number, data: Uint8ClampedArray|Uint8Array}} Pixels */

/** Bytes written one value after another, growing as they go. */
export class ByteWriter {
  constructor(size = 4096) {
    this.buffer = new Uint8Array(size);
    this.length = 0;
  }

  room(n) {
    if (this.length + n <= this.buffer.length) return;
    const bigger = new Uint8Array(Math.max(this.buffer.length * 2, this.length + n));
    bigger.set(this.buffer.subarray(0, this.length));
    this.buffer = bigger;
  }

  u8(v) { this.room(1); this.buffer[this.length] = v & 255; this.length += 1; return this; }

  u16(v, le = true) {
    this.room(2);
    const b = this.buffer;
    const at = this.length;
    if (le) { b[at] = v & 255; b[at + 1] = (v >>> 8) & 255; } else { b[at] = (v >>> 8) & 255; b[at + 1] = v & 255; }
    this.length += 2;
    return this;
  }

  i16(v, le = true) { return this.u16(v & 0xFFFF, le); }

  u32(v, le = true) {
    this.room(4);
    const b = this.buffer;
    const at = this.length;
    const x = v >>> 0;
    if (le) { b[at] = x & 255; b[at + 1] = (x >>> 8) & 255; b[at + 2] = (x >>> 16) & 255; b[at + 3] = x >>> 24; }
    else { b[at] = x >>> 24; b[at + 1] = (x >>> 16) & 255; b[at + 2] = (x >>> 8) & 255; b[at + 3] = x & 255; }
    this.length += 4;
    return this;
  }

  i32(v, le = true) { return this.u32(v | 0, le); }

  f32(v, le = true) { this.room(4); new DataView(this.buffer.buffer).setFloat32(this.length, v, le); this.length += 4; return this; }

  bytes(data) { this.room(data.length); this.buffer.set(data, this.length); this.length += data.length; return this; }

  ascii(text) { for (let i = 0; i < text.length; i += 1) this.u8(text.charCodeAt(i)); return this; }

  /** Writes a 32-bit value over one written before. */
  put32(at, v, le = true) {
    const x = v >>> 0;
    const b = this.buffer;
    if (le) { b[at] = x & 255; b[at + 1] = (x >>> 8) & 255; b[at + 2] = (x >>> 16) & 255; b[at + 3] = x >>> 24; }
    else { b[at] = x >>> 24; b[at + 1] = (x >>> 16) & 255; b[at + 2] = (x >>> 8) & 255; b[at + 3] = x & 255; }
  }

  done() { return this.buffer.slice(0, this.length); }
}

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 that PNG and zip use. */
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i += 1) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** Bytes compressed by the platform, as zlib's deflate or as gzip. */
export async function compress(bytes, format = 'deflate') {
  // A plain stream, not a Blob's, as some test windows give a Blob without one.
  const source = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const reader = source.pipeThrough(new CompressionStream(format)).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function checked(img) {
  if (!img || !Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 1 || img.height < 1) throw new Error('The picture has no pixels to write');
  if (img.width * img.height > MAX_DECODED_PIXELS) throw new Error('The picture is too large to write');
  if (!img.data || img.data.length < img.width * img.height * 4) throw new Error('The picture has no pixels to write');
  return img;
}

const opaque = (img) => { for (let i = 3; i < img.width * img.height * 4; i += 4) if (img.data[i] !== 255) return false; return true; };

/** A colour laid on white, as formats without transparency show it. */
const onWhite = (c, a) => Math.round((c * a + 255 * (255 - a)) / 255);

/** Pixels per metre at a resolution in dots per inch. */
const perMetre = (dpi) => Math.round(dpi / 0.0254);

// PNG

function chunk(out, type, data) {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i += 1) body[i] = type.charCodeAt(i);
  body.set(data, 4);
  out.u32(data.length, false).bytes(body).u32(crc32(body), false);
}

const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Rows of pixels, each filtered the way that leaves it smallest, as PNG encoders usually guess it. */
function filteredRows(img, channels) {
  const stride = img.width * channels;
  const out = new Uint8Array((stride + 1) * img.height);
  let previous = new Uint8Array(stride);
  let row = new Uint8Array(stride);
  const trial = new Uint8Array(stride);
  const best = new Uint8Array(stride);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const from = (y * img.width + x) * 4;
      const to = x * channels;
      for (let k = 0; k < channels; k += 1) row[to + k] = img.data[from + k];
    }
    let bestCost = Infinity;
    let bestType = 0;
    for (let type = 0; type < 5; type += 1) {
      let cost = 0;
      for (let i = 0; i < stride; i += 1) {
        const a = i >= channels ? row[i - channels] : 0;
        const b = previous[i];
        const c = i >= channels ? previous[i - channels] : 0;
        const p = type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const v = (row[i] - p) & 255;
        trial[i] = v;
        cost += v < 128 ? v : 256 - v;
        if (cost >= bestCost) break;
      }
      if (cost < bestCost) { bestCost = cost; bestType = type; best.set(trial); }
    }
    out[y * (stride + 1)] = bestType;
    out.set(best, y * (stride + 1) + 1);
    [previous, row] = [row, previous];
  }
  return out;
}

function pngStart(out, width, height, colourType, dpi) {
  out.bytes([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const head = new ByteWriter(13).u32(width, false).u32(height, false).u8(8).u8(colourType).u8(0).u8(0).u8(0);
  chunk(out, 'IHDR', head.done());
  if (dpi) chunk(out, 'pHYs', new ByteWriter(9).u32(perMetre(dpi), false).u32(perMetre(dpi), false).u8(1).done());
}

/** Pixels as a PNG, without transparency when every pixel is opaque. */
export async function encodePng(img, { dpi = 0 } = {}) {
  checked(img);
  const solid = opaque(img);
  const out = new ByteWriter();
  pngStart(out, img.width, img.height, solid ? 2 : 6, dpi);
  chunk(out, 'IDAT', await compress(filteredRows(img, solid ? 3 : 4)));
  chunk(out, 'IEND', new Uint8Array(0));
  return out.done();
}

/**
 * Pictures of one size as an animated PNG, each shown for its delay.
 * @param {Array<Pixels & {delay?: number}>} frames delays in milliseconds
 * @param {{loops?: number, dpi?: number}} options loops 0 plays for ever
 */
export async function encodeApng(frames, { loops = 0, dpi = 0 } = {}) {
  if (!frames.length) throw new Error('The animation has no pictures');
  const { width, height } = checked(frames[0]);
  for (const frame of frames) if (checked(frame).width !== width || frame.height !== height) throw new Error('The pictures of an animation must be the same size');
  const solid = frames.every(opaque);
  const out = new ByteWriter();
  pngStart(out, width, height, solid ? 2 : 6, dpi);
  chunk(out, 'acTL', new ByteWriter(8).u32(frames.length, false).u32(loops, false).done());
  let sequence = 0;
  for (const [index, frame] of frames.entries()) {
    const delay = Math.max(0, Math.min(65535, Math.round(frame.delay ?? 1000)));
    const control = new ByteWriter(26).u32(sequence, false).u32(width, false).u32(height, false).u32(0, false).u32(0, false)
      .u16(delay, false).u16(1000, false).u8(0).u8(0);
    chunk(out, 'fcTL', control.done());
    sequence += 1;
    const data = await compress(filteredRows(frame, solid ? 3 : 4));
    if (index === 0) chunk(out, 'IDAT', data);
    else {
      const body = new Uint8Array(4 + data.length);
      new DataView(body.buffer).setUint32(0, sequence);
      body.set(data, 4);
      chunk(out, 'fdAT', body);
      sequence += 1;
    }
  }
  chunk(out, 'IEND', new Uint8Array(0));
  return out.done();
}

// BMP

/** Pixels as a 24-bit BMP, transparency laid on white. */
export function encodeBmp(img, { dpi = 96 } = {}) {
  checked(img);
  const stride = Math.ceil((img.width * 3) / 4) * 4;
  const size = stride * img.height;
  const out = new ByteWriter(54 + size);
  out.ascii('BM').u32(54 + size).u32(0).u32(54);
  out.u32(40).i32(img.width).i32(img.height).u16(1).u16(24).u32(0).u32(size).i32(perMetre(dpi)).i32(perMetre(dpi)).u32(0).u32(0);
  const row = new Uint8Array(stride);
  for (let y = img.height - 1; y >= 0; y -= 1) {
    for (let x = 0; x < img.width; x += 1) {
      const o = (y * img.width + x) * 4;
      const a = img.data[o + 3];
      row[x * 3] = onWhite(img.data[o + 2], a);
      row[x * 3 + 1] = onWhite(img.data[o + 1], a);
      row[x * 3 + 2] = onWhite(img.data[o], a);
    }
    out.bytes(row);
  }
  return out.done();
}

// TIFF

/** Pixels as a TIFF compressed with Deflate, with its transparency kept. */
export async function encodeTiff(img, { dpi = 96 } = {}) {
  checked(img);
  const samples = opaque(img) ? 3 : 4;
  const rowBytes = img.width * samples;
  const rowsPerStrip = Math.max(1, Math.min(img.height, Math.floor(65536 / rowBytes)));
  const strips = [];
  for (let top = 0; top < img.height; top += rowsPerStrip) {
    const rows = Math.min(rowsPerStrip, img.height - top);
    const raw = new Uint8Array(rows * rowBytes);
    for (let y = 0; y < rows; y += 1) {
      for (let x = img.width - 1; x >= 0; x -= 1) {
        const from = ((top + y) * img.width + x) * 4;
        for (let k = 0; k < samples; k += 1) {
          // Horizontal differences, which leave flat colour as zeros for Deflate.
          const here = img.data[from + k];
          raw[y * rowBytes + x * samples + k] = x ? (here - img.data[from - 4 + k]) & 255 : here;
        }
      }
    }
    strips.push(await compress(raw));
  }
  const out = new ByteWriter();
  out.ascii('II').u16(42).u32(0);
  const offsets = [];
  for (const strip of strips) { offsets.push(out.length); out.bytes(strip); if (out.length % 2) out.u8(0); }
  const SHORT = 3;
  const LONG = 4;
  const RATIONAL = 5;
  const entries = [
    [256, LONG, [img.width]], [257, LONG, [img.height]], [258, SHORT, Array(samples).fill(8)], [259, SHORT, [8]], [262, SHORT, [2]],
    [273, LONG, offsets], [277, SHORT, [samples]], [278, LONG, [rowsPerStrip]], [279, LONG, strips.map((s) => s.length)],
    [282, RATIONAL, [dpi, 1]], [283, RATIONAL, [dpi, 1]], [284, SHORT, [1]], [296, SHORT, [2]], [317, SHORT, [2]],
  ];
  if (samples === 4) entries.push([338, SHORT, [2]]);
  const ifd = out.length;
  out.put32(4, ifd);
  const valueSize = (type, values) => (type === SHORT ? 2 : 4) * values.length;
  let extra = ifd + 2 + entries.length * 12 + 4;
  const later = [];
  out.u16(entries.length);
  for (const [tag, type, values] of entries) {
    const count = type === RATIONAL ? values.length / 2 : values.length;
    out.u16(tag).u16(type).u32(count);
    const size = valueSize(type, values);
    if (size <= 4) {
      const start = out.length;
      for (const v of values) { if (type === SHORT) out.u16(v); else out.u32(v); }
      while (out.length < start + 4) out.u8(0);
    } else {
      out.u32(extra);
      later.push([type, values]);
      extra += size + (size % 2);
    }
  }
  out.u32(0);
  for (const [type, values] of later) {
    for (const v of values) { if (type === SHORT) out.u16(v); else out.u32(v); }
    if (out.length % 2) out.u8(0);
  }
  return out.done();
}

// GIF

/** At most this many colours chosen for the pictures, by median cut when they have more. */
function gifPalette(frames, max) {
  const exact = new Map();
  let many = false;
  for (const img of frames) {
    for (let i = 0; i < img.width * img.height * 4 && !many; i += 4) {
      if (img.data[i + 3] < 128) continue;
      const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
      if (!exact.has(key)) { exact.set(key, exact.size); if (exact.size > max) many = true; }
    }
  }
  if (!many) {
    const colours = [...exact.keys()].map((key) => [key >> 16, (key >> 8) & 255, key & 255]);
    return { colours, index: (r, g, b) => exact.get((r << 16) | (g << 8) | b) };
  }
  // Five bits a channel, with true sums for each bin's average.
  const count = new Float64Array(32768);
  const sums = new Float64Array(32768 * 3);
  for (const img of frames) {
    for (let i = 0; i < img.width * img.height * 4; i += 4) {
      if (img.data[i + 3] < 128) continue;
      const bin = ((img.data[i] >> 3) << 10) | ((img.data[i + 1] >> 3) << 5) | (img.data[i + 2] >> 3);
      count[bin] += 1;
      sums[bin * 3] += img.data[i]; sums[bin * 3 + 1] += img.data[i + 1]; sums[bin * 3 + 2] += img.data[i + 2];
    }
  }
  const bins = [];
  for (let bin = 0; bin < 32768; bin += 1) if (count[bin]) bins.push(bin);
  const part = (bin, channel) => (bin >> (10 - channel * 5)) & 31;
  const describe = (list) => {
    let population = 0;
    const low = [31, 31, 31];
    const high = [0, 0, 0];
    for (const bin of list) {
      population += count[bin];
      for (let c = 0; c < 3; c += 1) { const v = part(bin, c); if (v < low[c]) low[c] = v; if (v > high[c]) high[c] = v; }
    }
    const ranges = high.map((h, c) => h - low[c]);
    const channel = ranges.indexOf(Math.max(...ranges));
    return { list, population, channel, range: ranges[channel] };
  };
  const boxes = [describe(bins)];
  while (boxes.length < max) {
    let pick = -1;
    let score = 0;
    for (const [i, box] of boxes.entries()) {
      const s = box.range * box.population;
      if (box.list.length > 1 && s > score) { score = s; pick = i; }
    }
    if (pick < 0) break;
    const box = boxes[pick];
    box.list.sort((a, b) => part(a, box.channel) - part(b, box.channel));
    let seen = 0;
    let cut = 1;
    // The last bin always stays for the second half, even when it holds most of the pixels, as a white ground does.
    for (; cut < box.list.length - 1; cut += 1) {
      seen += count[box.list[cut - 1]];
      if (seen >= box.population / 2) break;
    }
    boxes.splice(pick, 1, describe(box.list.slice(0, cut)), describe(box.list.slice(cut)));
  }
  const colours = boxes.map((box) => {
    const total = [0, 0, 0];
    for (const bin of box.list) for (let c = 0; c < 3; c += 1) total[c] += sums[bin * 3 + c];
    return total.map((t) => Math.round(t / box.population));
  });
  const cache = new Int16Array(262144).fill(-1);
  const index = (r, g, b) => {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    if (cache[key] >= 0) return cache[key];
    let best = 0;
    let distance = Infinity;
    for (const [i, c] of colours.entries()) {
      const d = (c[0] - r) ** 2 * 2 + (c[1] - g) ** 2 * 4 + (c[2] - b) ** 2 * 3;
      if (d < distance) { distance = d; best = i; }
    }
    cache[key] = best;
    return best;
  };
  return { colours, index };
}

/** GIF's LZW, codes growing from the smallest size to twelve bits, packed least significant bit first into blocks. */
function gifLzw(indices, minimum, out) {
  const clear = 1 << minimum;
  const end = clear + 1;
  const codes = new Int16Array(4096 * 256);
  const stamps = new Uint32Array(4096 * 256);
  let generation = 1;
  let size = minimum + 1;
  let next = end + 1;
  const block = new Uint8Array(255);
  let filled = 0;
  let bits = 0;
  let held = 0;
  const flush = () => { if (filled) { out.u8(filled).bytes(block.subarray(0, filled)); filled = 0; } };
  const write = (code) => {
    held |= code << bits;
    bits += size;
    while (bits >= 8) {
      block[filled] = held & 255;
      filled += 1;
      if (filled === 255) flush();
      held >>>= 8;
      bits -= 8;
    }
  };
  out.u8(minimum);
  write(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (stamps[key] === generation) { prefix = codes[key]; continue; }
    write(prefix);
    if (next < 4096) {
      stamps[key] = generation;
      codes[key] = next;
      next += 1;
      if (next > 1 << size && size < 12) size += 1;
    } else {
      write(clear);
      generation += 1;
      size = minimum + 1;
      next = end + 1;
    }
    prefix = k;
  }
  write(prefix);
  write(end);
  if (bits > 0) { block[filled] = held & 255; filled += 1; }
  flush();
  out.u8(0);
}

/**
 * Pictures as a GIF of at most 256 colours, transparency kept where it is more than half; several pictures make an animation.
 * @param {Pixels | Array<Pixels & {delay?: number}>} pictures delays in milliseconds
 * @param {{loops?: number}} options loops 0 plays for ever
 */
export function encodeGif(pictures, { loops = 0 } = {}) {
  const frames = Array.isArray(pictures) ? pictures : [pictures];
  if (!frames.length) throw new Error('The animation has no pictures');
  const { width, height } = checked(frames[0]);
  if (width > 65535 || height > 65535) throw new Error('The picture is too large for a GIF');
  for (const frame of frames) if (checked(frame).width !== width || frame.height !== height) throw new Error('The pictures of an animation must be the same size');
  const clear = frames.some((img) => { for (let i = 3; i < img.width * img.height * 4; i += 4) if (img.data[i] < 128) return true; return false; });
  const { colours, index } = gifPalette(frames, clear ? 255 : 256);
  const transparent = clear ? colours.length : -1;
  const entries = colours.length + (clear ? 1 : 0);
  const depth = Math.max(1, Math.ceil(Math.log2(Math.max(2, entries))));
  const out = new ByteWriter();
  out.ascii('GIF89a').u16(width).u16(height).u8(0x80 | 0x70 | (depth - 1)).u8(0).u8(0);
  for (let i = 0; i < 1 << depth; i += 1) { const c = colours[i] ?? [0, 0, 0]; out.u8(c[0]).u8(c[1]).u8(c[2]); }
  const animated = frames.length > 1;
  if (animated) out.u8(0x21).u8(0xFF).u8(11).ascii('NETSCAPE2.0').u8(3).u8(1).u16(Math.min(65535, loops)).u8(0);
  for (const frame of frames) {
    if (animated || clear) {
      const delay = Math.max(0, Math.min(65535, Math.round((frame.delay ?? 1000) / 10)));
      out.u8(0x21).u8(0xF9).u8(4).u8((clear ? 2 << 2 : animated ? 1 << 2 : 0) | (clear ? 1 : 0)).u16(animated ? delay : 0).u8(clear ? transparent : 0).u8(0);
    }
    out.u8(0x2C).u16(0).u16(0).u16(width).u16(height).u8(0);
    const indices = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      const o = i * 4;
      indices[i] = frame.data[o + 3] < 128 ? transparent : index(frame.data[o], frame.data[o + 1], frame.data[o + 2]);
    }
    gifLzw(indices, Math.max(2, depth), out);
  }
  out.u8(0x3B);
  return out.done();
}
