// Pictures read and written by GRT's own codecs: every kind against known pixels, hostile files refused cleanly.
import { describe, it, expect } from 'vitest';
import {
  decodeRaster, decodeBmp, decodeTga, decodeNetpbm, decodeXbm, decodeXpm, decodePsd, decodeTiff, rasterKind, MAX_DECODED_PIXELS,
} from '../src/js/core/images/raster.js';
import { encodePng, encodeApng, encodeBmp, encodeTiff, encodeGif, crc32, ByteWriter, compress } from '../src/js/core/images/encode.js';
import { FIXTURES } from './picture-fixtures.js';

const bytesOf = (base64) => Uint8Array.from(Buffer.from(base64, 'base64'));
const ascii = (text) => new TextEncoder().encode(text);

/** A picture whose pixels follow a pattern, with some transparency if asked. */
function pattern(width, height, { alpha = false, many = false } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const o = (y * width + x) * 4;
    data[o] = many ? (x * 255) / width : (x * 40) % 256;
    data[o + 1] = many ? (y * 255) / height : (y * 60) % 256;
    data[o + 2] = many ? ((x ^ y) * 3) & 255 : 100;
    data[o + 3] = alpha ? ((x + y) % 7 === 0 ? 0 : (x + y) % 3 === 0 ? 128 : 255) : 255;
  }
  return { width, height, data };
}

const same = (a, b) => {
  expect(a.length).toBe(b.length);
  let worst = 0;
  for (let i = 0; i < a.length; i += 1) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
};

// Readers for what the webview reads by itself, here only to check what the writers wrote.

async function inflate(data) {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}

async function readPng(bytes) {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  for (let at = 8; at < bytes.length;) {
    const length = v.getUint32(at);
    const body = bytes.subarray(at + 4, at + 8 + length);
    expect(crc32(body)).toBe(v.getUint32(at + 8 + length));
    chunks.push({ type: String.fromCharCode(...body.subarray(0, 4)), data: body.subarray(4) });
    at += 12 + length;
  }
  const head = new DataView(chunks[0].data.buffer, chunks[0].data.byteOffset);
  const width = head.getUint32(0);
  const height = head.getUint32(4);
  const colourType = chunks[0].data[9];
  const channels = colourType === 6 ? 4 : 3;
  const unfilter = (raw) => {
    const stride = width * channels;
    const out = new Uint8ClampedArray(width * height * 4);
    let previous = new Uint8Array(stride);
    for (let y = 0; y < height; y += 1) {
      const type = raw[y * (stride + 1)];
      const row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let i = 0; i < stride; i += 1) {
        const a = i >= channels ? row[i - channels] : 0;
        const b = previous[i];
        const c = i >= channels ? previous[i - channels] : 0;
        const p = a + b - c;
        const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
        row[i] = (row[i] + [0, a, b, (a + b) >> 1, paeth][type]) & 255;
      }
      for (let x = 0; x < width; x += 1) {
        for (let k = 0; k < channels; k += 1) out[(y * width + x) * 4 + k] = row[x * channels + k];
        if (channels === 3) out[(y * width + x) * 4 + 3] = 255;
      }
      previous = row;
    }
    return out;
  };
  const frames = [];
  let pending = null;
  for (const chunk of chunks) {
    if (chunk.type === 'fcTL') pending = { delay: new DataView(chunk.data.buffer, chunk.data.byteOffset).getUint16(20), sequence: new DataView(chunk.data.buffer, chunk.data.byteOffset).getUint32(0), parts: [] };
    if (chunk.type === 'IDAT' || chunk.type === 'fdAT') {
      if (!pending) pending = { parts: [] };
      if (!frames.includes(pending)) frames.push(pending);
      pending.parts.push(chunk.type === 'IDAT' ? chunk.data : chunk.data.subarray(4));
    }
  }
  for (const frame of frames) {
    const joined = new Uint8Array(frame.parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of frame.parts) { joined.set(p, o); o += p.length; }
    frame.data = unfilter(await inflate(joined));
  }
  return { width, height, colourType, chunks: chunks.map((c) => c.type), frames, chunkData: chunks };
}

function readGif(bytes) {
  expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe('GIF89a');
  const u16 = (at) => bytes[at] | (bytes[at + 1] << 8);
  const width = u16(6);
  const height = u16(8);
  const packed = bytes[10];
  let at = 13;
  const palette = [];
  if (packed & 0x80) {
    const n = 2 << (packed & 7);
    for (let i = 0; i < n; i += 1) palette.push([bytes[at + i * 3], bytes[at + i * 3 + 1], bytes[at + i * 3 + 2]]);
    at += n * 3;
  }
  const frames = [];
  let control = null;
  let loops = null;
  const blocks = () => {
    const parts = [];
    while (bytes[at]) { parts.push(bytes.subarray(at + 1, at + 1 + bytes[at])); at += bytes[at] + 1; }
    at += 1;
    return parts;
  };
  for (;;) {
    const kind = bytes[at++];
    if (kind === 0x3B) break;
    if (kind === 0x21) {
      const label = bytes[at++];
      const parts = blocks();
      if (label === 0xF9) control = { transparent: parts[0][0] & 1 ? parts[0][3] : -1, delay: parts[0][1] | (parts[0][2] << 8) };
      if (label === 0xFF && String.fromCharCode(...parts[0]) === 'NETSCAPE2.0') loops = parts[1][1] | (parts[1][2] << 8);
    } else if (kind === 0x2C) {
      at += 9;
      const minimum = bytes[at++];
      const parts = blocks();
      const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) { data.set(p, o); o += p.length; }
      // GIF's LZW, read least significant bit first.
      const clear = 1 << minimum;
      let size = minimum + 1;
      let table = [];
      const reset = () => { table = Array.from({ length: clear + 2 }, (_, i) => [i]); size = minimum + 1; };
      reset();
      const indices = [];
      let previous = null;
      let bit = 0;
      while (bit + size <= data.length * 8) {
        let code = 0;
        for (let i = 0; i < size; i += 1) code |= ((data[(bit + i) >> 3] >> ((bit + i) & 7)) & 1) << i;
        bit += size;
        if (code === clear) { reset(); previous = null; continue; }
        if (code === clear + 1) break;
        let entry;
        if (code < table.length) entry = table[code];
        else if (code === table.length && previous) entry = [...previous, previous[0]];
        else throw new Error(`bad code ${code} at ${table.length}`);
        indices.push(...entry);
        if (previous) {
          table.push([...previous, entry[0]]);
          if (table.length === 1 << size && size < 12) size += 1;
        }
        previous = entry;
      }
      frames.push({ indices, control });
      control = null;
    } else throw new Error(`unknown block ${kind}`);
  }
  return { width, height, palette, frames, loops };
}

describe('pictures read by GRT', () => {
  it('reads each kind as Pillow reads it', async () => {
    for (const [name, { base64, pixels }] of Object.entries(FIXTURES)) {
      const img = await decodeRaster(bytesOf(base64), name.split('.').pop());
      expect([img.width, img.height], name).toEqual([6, 4]);
      expect(same(img.data, pixels), name).toBeLessThanOrEqual(1);
    }
  });

  it('knows each kind by its first bytes, and TGA and PCX by their names', () => {
    expect(rasterKind(bytesOf(FIXTURES['lzw.tif'].base64))).toBe('tiff');
    expect(rasterKind(bytesOf(FIXTURES['pal8.bmp'].base64))).toBe('bmp');
    expect(rasterKind(bytesOf(FIXTURES['grey.pgm'].base64))).toBe('netpbm');
    expect(rasterKind(bytesOf(FIXTURES['rle.tga'].base64), 'tga')).toBe('tga');
    expect(rasterKind(bytesOf(FIXTURES['rgb.pcx'].base64), 'PCX')).toBe('pcx');
    expect(rasterKind(ascii('/* XPM */\nstatic char *x[] = {'))).toBe('xpm');
    expect(rasterKind(ascii('#define a_width 8\n#define a_height 1\n'))).toBe('xbm');
    expect(rasterKind(ascii('plain words'), 'txt')).toBe(null);
  });

  it('reads BMP packed in runs of eight and four bits, with jumps', () => {
    const dib = (bpp, compression, palette, pixels, width, height) => {
      const w = new ByteWriter();
      const offset = 14 + 40 + palette.length * 4;
      w.ascii('BM').u32(offset + pixels.length).u32(0).u32(offset);
      w.u32(40).i32(width).i32(height).u16(1).u16(bpp).u32(compression).u32(pixels.length).u32(0).u32(0).u32(palette.length).u32(0);
      for (const [r, g, b] of palette) w.u8(b).u8(g).u8(r).u8(0);
      w.bytes(pixels);
      return w.done();
    };
    const palette = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]];
    // Bottom row: 3 red, then 1 blue written as it is; top row: a jump of 2, then 2 green.
    const rle8 = dib(8, 1, palette, Uint8Array.of(3, 1, 0, 3, 3, 3, 3, 0, 0, 0, 0, 2, 2, 0, 2, 2, 0, 1), 4, 2);
    const img = decodeBmp(rle8);
    const at = (x, y) => [...img.data.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 3)];
    expect(at(0, 1)).toEqual([255, 0, 0]);
    expect(at(3, 1)).toEqual([0, 0, 255]);
    expect(at(2, 0)).toEqual([0, 255, 0]);
    expect(at(0, 0)).toEqual([0, 0, 0]);
    // Four bits: a run of 4 alternating red and green.
    const rle4 = decodeBmp(dib(4, 2, palette, Uint8Array.of(4, 0x12, 0, 1), 4, 1));
    expect([...rle4.data.subarray(0, 3)]).toEqual([255, 0, 0]);
    expect([...rle4.data.subarray(4, 7)]).toEqual([0, 255, 0]);
  });

  it('reads BMP of 16 bits with masks, of 32 bits with alpha, and stored top down', () => {
    const w = new ByteWriter();
    w.ascii('BM').u32(0).u32(0).u32(14 + 40 + 12);
    w.u32(40).i32(2).i32(-1).u16(1).u16(16).u32(3).u32(4).u32(0).u32(0).u32(0).u32(0);
    w.u32(0xF800).u32(0x07E0).u32(0x001F);
    w.u16(0xF800).u16(0x001F);
    const img = decodeBmp(w.done());
    expect([...img.data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    const alpha = new ByteWriter();
    alpha.ascii('BM').u32(0).u32(0).u32(54);
    alpha.u32(40).i32(1).i32(1).u16(1).u16(32).u32(0).u32(4).u32(0).u32(0).u32(0).u32(0);
    alpha.u8(30).u8(20).u8(10).u8(128);
    expect([...decodeBmp(alpha.done()).data]).toEqual([10, 20, 30, 128]);
  });

  it('reads every Netpbm kind, comments and sixteen bits included', () => {
    const p1 = decodeNetpbm(ascii('P1\n# a comment\n3 1\n101'));
    expect([...p1.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
    const p2 = decodeNetpbm(ascii('P2 2 1 10\n0 10'));
    expect([...p2.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    const p4 = decodeNetpbm(Uint8Array.of(...ascii('P4\n9 1\n'), 0b10000000, 0b10000000));
    expect(p4.data[0]).toBe(0);
    expect(p4.data[4]).toBe(255);
    expect(p4.data[8 * 4]).toBe(0);
    const p5 = decodeNetpbm(Uint8Array.of(...ascii('P5 1 1 65535\n'), 0x80, 0x00));
    expect(p5.data[0]).toBe(128);
    const p7 = decodeNetpbm(Uint8Array.of(...ascii('P7\nWIDTH 1\nHEIGHT 1\nDEPTH 2\nMAXVAL 255\nTUPLTYPE GRAYSCALE_ALPHA\nENDHDR\n'), 200, 50));
    expect([...p7.data]).toEqual([200, 200, 200, 50]);
  });

  it('reads XBM, X11 and X10, a set bit black', () => {
    const x11 = decodeXbm(ascii('#define t_width 9\n#define t_height 1\nstatic unsigned char t_bits[] = { 0x01, 0x01 };'));
    expect(x11.data[0]).toBe(0);
    expect(x11.data[4]).toBe(255);
    expect(x11.data[8 * 4]).toBe(0);
    const x10 = decodeXbm(ascii('#define t_width 17\n#define t_height 1\nstatic short t_bits[] = { 0x8001, 0x0001 };'));
    expect([x10.data[0], x10.data[15 * 4], x10.data[16 * 4], x10.data[4]]).toEqual([0, 0, 0, 255]);
  });

  it('reads XPM with names, long hex, None and two characters a pixel', () => {
    const xpm = `/* XPM */
static char *t[] = {
"3 1 3 2",
"  c None",
"r. c red m black",
"g. c #00000000FFFF",
"  r.g."
};`;
    const img = decodeXpm(ascii(xpm));
    expect([...img.data]).toEqual([0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 255, 255]);
    expect(decodeXpm(ascii('/* XPM */ "1 1 1 1", "a c light grey", "a"')).data[0]).toBe(211);
  });

  it('reads Photoshop pictures stored raw and in runs, in RGB with alpha, grey and CMYK', () => {
    const psd = (channels, mode, compression, planes, width = 2, height = 1) => {
      const w = new ByteWriter();
      w.ascii('8BPS').u16(1, false).bytes(new Uint8Array(6)).u16(channels, false).u32(height, false).u32(width, false).u16(8, false).u16(mode, false);
      w.u32(0, false).u32(0, false).u32(0, false).u16(compression, false);
      if (compression === 0) for (const p of planes) w.bytes(p);
      else {
        const packed = planes.map((p) => Uint8Array.of(257 - p.length, p[0]));
        for (const p of packed) w.u16(p.length, false);
        for (const p of packed) w.bytes(p);
      }
      return w.done();
    };
    const rgba = decodePsd(psd(4, 3, 0, [Uint8Array.of(10, 20), Uint8Array.of(30, 40), Uint8Array.of(50, 60), Uint8Array.of(255, 0)]));
    expect([...rgba.data]).toEqual([10, 30, 50, 255, 20, 40, 60, 0]);
    expect(rgba.notes).toContain('Photoshop layers, shown as the picture saved with them');
    const grey = decodePsd(psd(1, 1, 1, [Uint8Array.of(77, 77)]));
    expect([...grey.data]).toEqual([77, 77, 77, 255, 77, 77, 77, 255]);
    // No ink at all is white.
    const cmyk = decodePsd(psd(4, 4, 0, [Uint8Array.of(255, 0), Uint8Array.of(255, 255), Uint8Array.of(255, 255), Uint8Array.of(255, 255)]));
    expect([...cmyk.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...cmyk.data.subarray(4, 8)]).toEqual([0, 255, 255, 255]);
  });

  it('reads TIFF in tiles, in planes, big-endian and with premultiplied alpha', async () => {
    // Two by two, tiles of sixteen, one plane a sample, Motorola order.
    const tiff = (le, entries, data) => {
      const w = new ByteWriter();
      w.ascii(le ? 'II' : 'MM').u16(42, le).u32(8, le);
      const extraAt = 8 + 2 + entries.length * 12 + 4;
      let extra = extraAt;
      const later = [];
      w.u16(entries.length, le);
      for (const [tag, type, values] of entries) {
        w.u16(tag, le).u16(type, le).u32(values.length, le);
        const size = (type === 3 ? 2 : 4) * values.length;
        if (size <= 4) { const s = w.length; for (const v of values) { if (type === 3) w.u16(v, le); else w.u32(v, le); } while (w.length < s + 4) w.u8(0); }
        else { w.u32(extra, le); later.push([type, values]); extra += size; }
      }
      w.u32(0, le);
      for (const [type, values] of later) for (const v of values) { if (type === 3) w.u16(v, le); else w.u32(v, le); }
      const dataAt = w.length;
      w.bytes(data);
      return { bytes: w.done(), dataAt };
    };
    const tile = 16 * 16;
    const planes = [0, 1, 2, 3].map((s) => {
      const p = new Uint8Array(tile);
      p[0] = [200, 100, 50, 128][s];
      p[1] = [0, 0, 0, 255][s];
      return p;
    });
    const data = new Uint8Array(tile * 4);
    planes.forEach((p, i) => data.set(p, i * tile));
    const make = (le, dataAt) => [
      [256, 3, [2]], [257, 3, [1]], [258, 3, [8, 8, 8, 8]], [259, 3, [1]], [262, 3, [2]], [277, 3, [4]], [284, 3, [2]],
      [322, 3, [16]], [323, 3, [16]], [324, 4, [0, 1, 2, 3].map((i) => dataAt + i * tile)], [325, 4, [tile, tile, tile, tile]], [338, 3, [1]],
    ];
    const first = tiff(false, make(false, 0), data);
    const { bytes } = tiff(false, make(false, first.dataAt), data);
    const img = await decodeTiff(bytes);
    expect([img.width, img.height]).toEqual([2, 1]);
    // Premultiplied by half: 200 at alpha 128 is about 398, kept at 255.
    expect([...img.data.subarray(0, 4)]).toEqual([255, 199, 100, 128]);
    expect([...img.data.subarray(4, 8)]).toEqual([0, 0, 0, 255]);
  });

  it('says what it leaves out of a TIFF, and refuses TIFF packed as JPEG with a reason', async () => {
    const tif = bytesOf(FIXTURES['lzw.tif'].base64);
    const v = new DataView(tif.buffer);
    const ifd = v.getUint32(4, true);
    const count = v.getUint16(ifd, true);
    const twoPages = tif.slice();
    new DataView(twoPages.buffer).setUint32(ifd + 2 + count * 12, ifd, true);
    expect((await decodeTiff(twoPages)).notes).toContain('Pages of the TIFF after the first');
    const jpeg = tif.slice();
    for (let i = 0; i < count; i += 1) {
      const at = ifd + 2 + i * 12;
      if (new DataView(jpeg.buffer).getUint16(at, true) === 259) new DataView(jpeg.buffer).setUint16(at + 8, 7, true);
    }
    await expect(decodeTiff(jpeg)).rejects.toThrow(/JPEG/);
  });
});

describe('hostile pictures', () => {
  const kinds = Object.entries(FIXTURES).map(([name, { base64 }]) => [name, bytesOf(base64)]);

  it('refuses every cut of every file cleanly, or reads what is there', async () => {
    for (const [name, bytes] of kinds) {
      for (let cut = 0; cut < bytes.length; cut += Math.max(1, Math.floor(bytes.length / 40))) {
        try {
          const img = await decodeRaster(bytes.subarray(0, cut), name.split('.').pop());
          expect(img.data.length).toBe(img.width * img.height * 4);
        } catch (e) {
          expect(e.constructor, `${name} cut at ${cut}: ${e.message}`).toBe(Error);
        }
      }
    }
  });

  it('survives random damage with clean refusals only', async () => {
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed / 0x7FFFFFFF; };
    for (const [name, bytes] of kinds) {
      for (let round = 0; round < 150; round += 1) {
        const damaged = bytes.slice();
        const hits = 1 + Math.floor(random() * 6);
        for (let h = 0; h < hits; h += 1) damaged[Math.floor(random() * damaged.length)] = Math.floor(random() * 256);
        try {
          const img = await decodeRaster(damaged, name.split('.').pop());
          expect(img.data.length).toBe(img.width * img.height * 4);
        } catch (e) {
          expect(e.constructor, `${name} round ${round}: ${e.message}`).toBe(Error);
        }
      }
    }
  });

  it('refuses a picture that says it is huge before taking its memory', async () => {
    const w = new ByteWriter();
    w.ascii('BM').u32(0).u32(0).u32(54);
    w.u32(40).i32(100000).i32(100000).u16(1).u16(24).u32(0).u32(0).u32(0).u32(0).u32(0).u32(0);
    expect(() => decodeBmp(w.done())).toThrow(/too large/);
    expect(() => decodeNetpbm(ascii('P5 99999 99999 255\n'))).toThrow(/too large/);
    expect(() => decodeXpm(ascii('/* XPM */ "90000 90000 1 1", "a c red"'))).toThrow(/too large/);
    expect(100000 * 100000).toBeGreaterThan(MAX_DECODED_PIXELS);
  });

  it('refuses a TIFF strip that unpacks to far more than the picture needs', async () => {
    const bomb = await compress(new Uint8Array(50 * 1024 * 1024));
    const w = new ByteWriter();
    w.ascii('II').u16(42).u32(8);
    const entries = [[256, 3, 10], [257, 3, 10], [258, 3, 8], [259, 3, 8], [262, 3, 1], [273, 4, 8 + 2 + 7 * 12 + 4], [279, 4, bomb.length]];
    w.u16(entries.length);
    for (const [tag, type, value] of entries) { w.u16(tag).u16(type).u32(1); if (type === 3) w.u16(value).u16(0); else w.u32(value); }
    w.u32(0);
    w.bytes(bomb);
    await expect(decodeTiff(w.done())).rejects.toThrow(/damaged/);
  });

  it('refuses a TIFF whose tiles are far larger than the picture', async () => {
    const w = new ByteWriter();
    w.ascii('II').u16(42).u32(8);
    const entries = [[256, 3, 1], [257, 3, 1], [258, 3, 8], [259, 3, 1], [262, 3, 1], [322, 4, 60000], [323, 4, 60000], [324, 4, 0], [325, 4, 1]];
    w.u16(entries.length);
    for (const [tag, type, value] of entries) { w.u16(tag).u16(type).u32(1); if (type === 3) w.u16(value).u16(0); else w.u32(value); }
    w.u32(0);
    await expect(decodeTiff(w.done())).rejects.toThrow(/damaged/);
  });

  it('refuses a TGA cut short in its runs', () => {
    const head = new Uint8Array(18);
    head[2] = 10;
    head[12] = 4;
    head[14] = 4;
    head[16] = 24;
    expect(() => decodeTga(Uint8Array.of(...head, 0x83, 1, 2, 3))).toThrow(/damaged/);
  });
});

describe('pictures written by GRT', () => {
  it('writes PNG that reads back the same, without alpha when every pixel is opaque', async () => {
    for (const img of [pattern(37, 23, { alpha: true }), pattern(64, 40), pattern(301, 7, { many: true })]) {
      const png = await readPng(await encodePng(img, { dpi: 150 }));
      expect(png.width).toBe(img.width);
      expect(png.colourType).toBe(img.data.some((v, i) => i % 4 === 3 && v !== 255) ? 6 : 2);
      expect(png.chunks).toEqual(['IHDR', 'pHYs', 'IDAT', 'IEND']);
      expect(same(png.frames[0].data, img.data)).toBe(0);
    }
  });

  it('writes an animated PNG with each picture and its delay', async () => {
    const frames = [pattern(20, 10), pattern(20, 10, { many: true }), pattern(20, 10, { alpha: true })].map((f, i) => ({ ...f, delay: 100 * (i + 1) }));
    const png = await readPng(await encodeApng(frames, { loops: 3 }));
    expect(png.chunks.filter((c) => c === 'fcTL')).toHaveLength(3);
    const actl = png.chunkData.find((c) => c.type === 'acTL').data;
    expect([...actl]).toEqual([0, 0, 0, 3, 0, 0, 0, 3]);
    expect(png.frames.map((f) => f.delay)).toEqual([100, 200, 300]);
    png.frames.forEach((f, i) => expect(same(f.data, frames[i].data)).toBe(0));
    // Sequence numbers run on across controls and data.
    const sequences = png.chunkData.filter((c) => c.type === 'fcTL' || c.type === 'fdAT').map((c) => new DataView(c.data.buffer, c.data.byteOffset).getUint32(0));
    expect(sequences).toEqual([0, 1, 2, 3, 4]);
    await expect(encodeApng([pattern(2, 2), pattern(3, 2)])).rejects.toThrow(/same size/);
  });

  it('writes BMP with transparency laid on white', () => {
    const img = pattern(13, 5, { alpha: true });
    const back = decodeBmp(encodeBmp(img));
    for (let i = 0; i < img.data.length; i += 4) {
      const a = img.data[i + 3];
      for (let k = 0; k < 3; k += 1) expect(Math.abs(back.data[i + k] - (img.data[i + k] * a + 255 * (255 - a)) / 255)).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(back.data[i + 3]).toBe(255);
    }
  });

  it('writes TIFF that reads back the same, alpha kept', async () => {
    for (const img of [pattern(37, 23, { alpha: true }), pattern(400, 300, { many: true })]) {
      const back = await decodeTiff(await encodeTiff(img));
      expect(same(back.data, img.data)).toBe(0);
    }
  });

  it('writes GIF with the exact colours when there are few, transparency below half', () => {
    const img = pattern(10, 6, { alpha: true });
    const gif = readGif(encodeGif(img));
    const [frame] = gif.frames;
    expect(frame.control.transparent).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 60; i += 1) {
      const a = img.data[i * 4 + 3];
      if (a < 128) expect(frame.indices[i]).toBe(frame.control.transparent);
      else expect(gif.palette[frame.indices[i]]).toEqual([...img.data.subarray(i * 4, i * 4 + 3)]);
    }
  });

  it('writes GIF of many colours through a palette chosen for them, the code table renewed as it fills', () => {
    const img = pattern(300, 300, { many: true });
    const gif = readGif(encodeGif(img));
    const [frame] = gif.frames;
    expect(frame.indices).toHaveLength(300 * 300);
    expect(gif.palette.length).toBeLessThanOrEqual(256);
    let total = 0;
    for (let i = 0; i < 300 * 300; i += 1) {
      const c = gif.palette[frame.indices[i]];
      total += Math.abs(c[0] - img.data[i * 4]) + Math.abs(c[1] - img.data[i * 4 + 1]) + Math.abs(c[2] - img.data[i * 4 + 2]);
    }
    // Pillow's median cut leaves 9.39 on the same pixels.
    expect(total / (300 * 300 * 3)).toBeLessThan(9.39);
  });

  it('keeps the colours of a GIF whose white ground holds most of the pixels', () => {
    const img = pattern(200, 200, { many: true });
    for (let i = 0; i < 200 * 200; i += 1) if (i % 200 >= 40) img.data.set([255, 255, 255, 255], i * 4);
    const gif = readGif(encodeGif(img));
    const [frame] = gif.frames;
    expect(gif.palette[frame.indices[199]]).toEqual([255, 255, 255]);
    expect(new Set(frame.indices).size).toBeGreaterThan(200);
  });

  it('writes an animated GIF that loops, each picture with its delay', () => {
    const frames = [pattern(8, 8), pattern(8, 8, { many: true })].map((f, i) => ({ ...f, delay: 250 * (i + 1) }));
    const gif = readGif(encodeGif(frames, { loops: 0 }));
    expect(gif.loops).toBe(0);
    expect(gif.frames.map((f) => f.control.delay)).toEqual([25, 50]);
    expect(gif.frames.every((f) => f.indices.length === 64)).toBe(true);
  });

  it('refuses to write a picture without pixels', async () => {
    await expect(encodePng({ width: 0, height: 0, data: new Uint8ClampedArray(0) })).rejects.toThrow(/no pixels/);
    expect(() => encodeBmp({ width: 2, height: 2, data: new Uint8ClampedArray(4) })).toThrow(/no pixels/);
  });
});
