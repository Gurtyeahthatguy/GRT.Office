/**
 * Old raster pictures Graphs opens as a drawing of one picture, read only: Sun Raster (.ras) and Kodak Photo CD (.pcd).
 * Each is decoded here into pixels and kept in the drawing as a PNG.
 */

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_PIXELS = 25_000_000;

const be32 = (b, at) => b[at] * 2 ** 24 + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);

// ---- PNG, written plainly: one RGB image, its rows unfiltered. ----

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const word = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

function chunk(type, data) {
  const head = Uint8Array.from([...word(data.length), ...[...type].map((c) => c.charCodeAt(0))]);
  const body = new Uint8Array(4 + data.length);
  body.set(head.subarray(4));
  body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  out.set(head);
  out.set(data, 8);
  out.set(word(crc32(body)), 8 + data.length);
  return out;
}

/** zlib data through the platform, or in stored blocks where it has no compressor. */
async function zlib(bytes) {
  if (typeof CompressionStream === 'function') {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const blocks = Math.max(1, Math.ceil(bytes.length / 65535));
  const out = new Uint8Array(2 + bytes.length + blocks * 5 + 4);
  out.set([0x78, 0x01]);
  let at = 2;
  for (let i = 0; i < blocks; i += 1) {
    const part = bytes.subarray(i * 65535, (i + 1) * 65535);
    out.set([i === blocks - 1 ? 1 : 0, part.length & 0xff, part.length >> 8, ~part.length & 0xff, (~part.length >> 8) & 0xff], at);
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  let a = 1;
  let b = 0;
  for (const x of bytes) { a = (a + x) % 65521; b = (b + a) % 65521; }
  out.set(word(((b << 16) | a) >>> 0), at);
  return out;
}

/** Pixels of three bytes each as a PNG file. */
export async function rgbToPng(rgb, width, height) {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  const header = Uint8Array.from([...word(width), ...word(height), 8, 2, 0, 0, 0]);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ---- Sun Raster. ----

/** Whether the bytes are a Sun Raster picture. */
export const isSunRaster = (bytes) => bytes.length >= 32 && be32(bytes, 0) === 0x59a66a95;

/** A Sun Raster picture as pixels: one, eight, 24 or 32 bits deep, its colour map, plain or run-length packed. */
export function readSunRaster(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a picture GRT opens');
  if (!isSunRaster(bytes)) throw new Error('This is not a Sun Raster picture');
  const [width, height, depth, , type, mapType, mapLength] = [4, 8, 12, 16, 20, 24, 28].map((at) => be32(bytes, at));
  if (!width || !height || width > 65535 || height > 65535 || width * height > MAX_PIXELS) throw new Error('This picture is too large or has no size');
  if (![1, 8, 24, 32].includes(depth)) throw new Error('This Sun Raster picture has a depth GRT does not read');
  if (![0, 1, 2, 3].includes(type)) throw new Error('This Sun Raster picture is packed in a way GRT does not read');
  if (mapType > 1 || (mapType === 1 && (mapLength % 3 !== 0 || mapLength > 768))) throw new Error('This Sun Raster picture has a colour map GRT does not read');
  if (32 + mapLength > bytes.length) throw new Error('This picture is cut short');
  const colours = mapType === 1 ? mapLength / 3 : 0;
  const map = bytes.subarray(32, 32 + mapLength);
  const stride = Math.ceil((width * depth) / 16) * 2;
  const size = stride * height;
  let data = bytes.subarray(32 + mapLength);
  if (type === 2) {
    // Run-length packed: 0x80 then a count and a byte stands for that byte count + 1 times, 0x80 0 for 0x80 itself.
    const out = new Uint8Array(size);
    let o = 0;
    for (let i = 0; i < data.length && o < size; i += 1) {
      if (data[i] !== 0x80) { out[o++] = data[i]; continue; }
      if (i + 1 >= data.length) break;
      const count = data[i + 1];
      if (count === 0) { out[o++] = 0x80; i += 1; continue; }
      if (i + 2 >= data.length) break;
      out.fill(data[i + 2], o, Math.min(size, o + count + 1));
      o += count + 1;
      i += 2;
    }
    if (o < size) throw new Error('This picture is cut short');
    data = out;
  } else if (data.length < size) throw new Error('This picture is cut short');
  const rgb = new Uint8Array(width * height * 3);
  const rgbOrder = type === 3;
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 3;
      let r;
      let g;
      let b;
      if (depth === 1) {
        const bit = (data[row + (x >> 3)] >> (7 - (x & 7))) & 1;
        if (colours >= 2) { r = map[bit]; g = map[colours + bit]; b = map[2 * colours + bit]; } else r = g = b = bit ? 0 : 255;
      } else if (depth === 8) {
        const i = data[row + x];
        if (colours) { const k = Math.min(i, colours - 1); r = map[k]; g = map[colours + k]; b = map[2 * colours + k]; } else r = g = b = i;
      } else {
        const at = row + x * (depth / 8) + (depth === 32 ? 1 : 0);
        [r, g, b] = rgbOrder ? [data[at], data[at + 1], data[at + 2]] : [data[at + 2], data[at + 1], data[at]];
      }
      rgb[p] = r;
      rgb[p + 1] = g;
      rgb[p + 2] = b;
    }
  }
  return { width, height, rgb };
}

// ---- Kodak Photo CD. ----

// The three sizes every image pack holds, and where each begins.
const PCD_SIZES = [{ width: 768, height: 512, at: 0x30000 }, { width: 384, height: 256, at: 0xb800 }, { width: 192, height: 128, at: 0x2000 }];

/** Whether the bytes are a Photo CD image pack. */
export const isPhotoCd = (bytes) => bytes.length >= 0x2000 && String.fromCharCode(...bytes.subarray(0x800, 0x807)) === 'PCD_IPI';

/** A Photo CD image as pixels, at the largest of its three base sizes the file holds, turned as the disc says. */
export function readPhotoCd(bytes) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a picture GRT opens');
  if (!isPhotoCd(bytes)) throw new Error('This is not a Kodak Photo CD image');
  const size = PCD_SIZES.find((s) => s.at + s.width * s.height * 1.5 <= bytes.length);
  if (!size) throw new Error('This picture is cut short');
  const { width, height, at } = size;
  const turn = bytes.length > 194635 ? bytes[194635] & 3 : 0;
  const across = turn === 1 || turn === 3 ? height : width;
  const down = turn === 1 || turn === 3 ? width : height;
  const rgb = new Uint8Array(width * height * 3);
  const half = width / 2;
  const clip = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  // Two rows of light, then the half-width rows of blue and red difference shared by both.
  for (let pair = 0; pair < height / 2; pair += 1) {
    const base = at + pair * width * 3;
    const cb = base + 2 * width;
    const cr = cb + half;
    for (let line = 0; line < 2; line += 1) {
      const y = pair * 2 + line;
      for (let x = 0; x < width; x += 1) {
        const l = bytes[base + line * width + x];
        const c1 = bytes[cb + (x >> 1)] - 156;
        const c2 = bytes[cr + (x >> 1)] - 137;
        let row = y;
        let col = x;
        if (turn === 1) { row = width - 1 - x; col = y; } else if (turn === 2) { row = height - 1 - y; col = width - 1 - x; } else if (turn === 3) { row = x; col = height - 1 - y; }
        const p = (row * across + col) * 3;
        rgb[p] = clip(l + 1.3409 * c2);
        rgb[p + 1] = clip(l - 0.3167 * c1 - 0.6825 * c2);
        rgb[p + 2] = clip(l + 1.6327 * c1);
      }
    }
  }
  return { width: across, height: down, rgb };
}

/** A Graphs document of one page holding the picture at its own size. */
export async function pictureDrawing({ width, height, rgb }) {
  const png = await rgbToPng(rgb, width, height);
  let text = '';
  for (let i = 0; i < png.length; i += 0x8000) text += String.fromCharCode(...png.subarray(i, i + 0x8000));
  const object = { id: 'o1', kind: 'image', resource: `data:image/png;base64,${btoa(text)}`, x: 0, y: 0, w: width, h: height, rotation: 0, z: 1 };
  const page = { name: 'Page 1', nodes: [], edges: [], objects: [object], comments: [] };
  return { version: 1, type: 'graphs', nodes: [], edges: [], pages: [page], meta: { gridSize: 10, snapToGrid: true } };
}
