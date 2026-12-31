/** A page of drawing primitives written as EMF or WMF, with EMZ and WMZ their gzipped forms; no program name, author or date goes in. */

import { ByteWriter, compress } from './encode.js';
import { pathSegments, flatten, ellipseCubics } from './path.js';

/** @typedef {{width: number, height: number, primitives: object[], content?: {x: number, y: number, scale: number, width: number, height: number}}} Page in points, y downwards */

const hexColour = (value, fallback = null) => {
  if (!value || value === 'none') return fallback;
  const h = String(value).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return fallback;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
};
const colorref = ([r, g, b]) => (r | (g << 8) | (b << 16)) >>> 0;
const onWhite = (c, a) => Math.round((c * a + 255 * (255 - a)) / 255);

/** Where each primitive's paint and outline come from, as the PDF engine reads them. */
function paintOf(item) {
  switch (item.type) {
    case 'rect': case 'ellipse': case 'polygon':
      return { fill: hexColour(item.fill), stroke: (item.strokeWidth ?? 0) > 0 ? hexColour(item.stroke) : null, width: item.strokeWidth ?? 0 };
    case 'path':
      return { fill: hexColour(item.fill), stroke: item.stroke ? hexColour(item.stroke) : null, width: item.strokeWidth ?? 1 };
    case 'polyline':
      return { fill: null, stroke: hexColour(item.stroke, [51, 51, 51]), width: item.strokeWidth ?? 1 };
    default: return { fill: null, stroke: null, width: 0 };
  }
}

/** The figures of a primitive as segments in points. */
function segmentsOf(item) {
  switch (item.type) {
    case 'rect': return [{ type: 'M', x: item.x, y: item.y }, { type: 'L', x: item.x + item.w, y: item.y }, { type: 'L', x: item.x + item.w, y: item.y + item.h }, { type: 'L', x: item.x, y: item.y + item.h }, { type: 'Z' }];
    case 'ellipse': {
      const cubics = ellipseCubics(item.cx, item.cy, item.rx, item.ry, 0, 0, 2 * Math.PI);
      return [{ type: 'M', x: item.cx + item.rx, y: item.cy }, ...cubics, { type: 'Z' }];
    }
    case 'polygon': return (item.points?.length ?? 0) >= 3 ? [...item.points.map(([x, y], i) => ({ type: i ? 'L' : 'M', x, y })), { type: 'Z' }] : [];
    case 'polyline': return (item.points?.length ?? 0) >= 2 ? item.points.map(([x, y], i) => ({ type: i ? 'L' : 'M', x, y })) : [];
    case 'path': return item.d ? pathSegments(item.d) : [];
    default: return [];
  }
}

/** Where on the page a picture lands, and which part of it shows, as the PDF engine places it. */
function picturePlace(item, img) {
  if (item.stretch || item.crop) {
    const c = item.crop ?? { l: 0, t: 0, r: 0, b: 0 };
    const fullW = item.w / Math.max(1 - c.l - c.r, 0.05);
    const fullH = item.h / Math.max(1 - c.t - c.b, 0.05);
    return { x: item.x - c.l * fullW, y: item.y - c.t * fullH, w: fullW, h: fullH, clip: item.crop ? [item.x, item.y, item.w, item.h] : null };
  }
  const scale = Math.min(item.w / img.width, item.h / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  return { x: item.x + (item.w - w) / 2, y: item.y + (item.h - h) / 2, w, h, clip: null };
}

/** A bitmap as a DIB: 24 bits over white, or 32 bits with alpha premultiplied, bottom row first. */
function dib(img, alpha) {
  const bpp = alpha ? 32 : 24;
  const stride = Math.ceil((img.width * bpp) / 32) * 4;
  const header = new ByteWriter(40).u32(40).i32(img.width).i32(img.height).u16(1).u16(bpp).u32(0).u32(stride * img.height).i32(3780).i32(3780).u32(0).u32(0).done();
  const bits = new Uint8Array(stride * img.height);
  for (let y = 0; y < img.height; y += 1) {
    const row = (img.height - 1 - y) * stride;
    for (let x = 0; x < img.width; x += 1) {
      const o = (y * img.width + x) * 4;
      const a = img.data[o + 3];
      const at = row + x * (alpha ? 4 : 3);
      if (alpha) {
        bits[at] = Math.round((img.data[o + 2] * a) / 255);
        bits[at + 1] = Math.round((img.data[o + 1] * a) / 255);
        bits[at + 2] = Math.round((img.data[o] * a) / 255);
        bits[at + 3] = a;
      } else {
        bits[at] = onWhite(img.data[o + 2], a);
        bits[at + 1] = onWhite(img.data[o + 1], a);
        bits[at + 2] = onWhite(img.data[o], a);
      }
    }
  }
  return { header, bits };
}

/** A point of the page's drawing moved onto the page, when the drawing is fitted to it. */
function placer(page) {
  const c = page.content;
  if (!c) return { at: (x, y) => [x, y], scale: 1 };
  return { at: (x, y) => [c.x + c.scale * x, c.y + c.scale * y], scale: c.scale };
}

async function pictureOf(item, decode, losses) {
  if (!item.bytes?.length) return null;
  try {
    const img = await decode(item.bytes);
    if (img?.width > 0 && img.height > 0) return img;
  } catch { /* marked below */ }
  losses.add('Pictures that could not be read, drawn as a frame');
  return null;
}

// EMF

/** Records of an EMF, each with its type and size. */
class EmfRecords {
  constructor() { this.out = new ByteWriter(); this.count = 0; }

  record(type, write) {
    const start = this.out.length;
    this.out.u32(type).u32(0);
    write(this.out);
    while ((this.out.length - start) % 4) this.out.u8(0);
    this.out.put32(start + 4, this.out.length - start);
    this.count += 1;
  }
}

/**
 * A page as an EMF, in twips, mapped onto a 96 dpi device.
 * @param {Page} page
 * @param {{decode?: (bytes: Uint8Array) => Promise<{width: number, height: number, data: Uint8ClampedArray}>}} options decodes the pictures
 * @returns {Promise<{bytes: Uint8Array, losses: string[]}>}
 */
export async function writeEmf(page, { decode = null } = {}) {
  const losses = new Set();
  const twips = (v) => Math.round(v * 20);
  const W = Math.max(1, page.width);
  const H = Math.max(1, page.height);
  const px = [Math.max(1, Math.round((W * 96) / 72)), Math.max(1, Math.round((H * 96) / 72))];
  const rec = new EmfRecords();
  const out = rec.out;
  const header = (w) => {
    w.i32(0).i32(0).i32(px[0] - 1).i32(px[1] - 1);
    w.i32(0).i32(0).i32(Math.round((W * 2540) / 72)).i32(Math.round((H * 2540) / 72));
    w.u32(0x464D4520).u32(0x10000).u32(0).u32(0).u16(4).u16(0).u32(0).u32(0).u32(0);
    w.i32(1920).i32(1080).i32(508).i32(286);
    w.u32(0).u32(0).u32(0);
    w.i32(508000).i32(285750);
  };
  rec.record(1, header);
  rec.record(17, (w) => w.u32(8));
  rec.record(9, (w) => w.i32(twips(W)).i32(twips(H)));
  rec.record(10, (w) => w.i32(0).i32(0));
  rec.record(11, (w) => w.i32(px[0]).i32(px[1]));
  rec.record(12, (w) => w.i32(0).i32(0));
  rec.record(18, (w) => w.u32(1));
  rec.record(19, (w) => w.u32(2));
  const { at, scale } = placer(page);
  const point = (x, y) => at(x, y).map(twips);
  const bounds = (points) => {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const select = (paint) => {
    rec.record(38, (w) => w.u32(1).u32(paint.stroke ? 0 : 5).i32(paint.stroke ? Math.max(1, twips(paint.width * scale)) : 0).i32(0).u32(colorref(paint.stroke ?? [0, 0, 0])));
    rec.record(39, (w) => w.u32(2).u32(paint.fill ? 0 : 1).u32(colorref(paint.fill ?? [0, 0, 0])).u32(0));
    rec.record(37, (w) => w.u32(1));
    rec.record(37, (w) => w.u32(2));
  };
  const release = () => {
    rec.record(37, (w) => w.u32(0x80000007));
    rec.record(37, (w) => w.u32(0x80000000));
    rec.record(40, (w) => w.u32(1));
    rec.record(40, (w) => w.u32(2));
  };
  for (const item of page.primitives ?? []) {
    if (item.type === 'text') {
      writeEmfText(rec, item, point, scale, twips);
      continue;
    }
    if (item.type === 'image') {
      if (item.matrix) losses.add('Turned and mirrored pictures, drawn upright in the box they take');
      const img = decode ? await pictureOf(item, decode, losses) : null;
      if (!img) {
        if (!decode && item.bytes?.length) losses.add('Pictures, drawn as a frame');
        select({ fill: null, stroke: [191, 191, 191], width: 1 });
        const ps = [point(item.x, item.y), point(item.x + item.w, item.y), point(item.x + item.w, item.y + item.h), point(item.x, item.y + item.h)];
        rec.record(3, (w) => { for (const v of bounds(ps)) w.i32(v); w.u32(4); for (const [x, y] of ps) w.i32(x).i32(y); });
        release();
        continue;
      }
      const place = picturePlace(item, img);
      if (place.clip) {
        rec.record(33, () => {});
        const [cx, cy] = point(place.clip[0], place.clip[1]);
        const [dx, dy] = point(place.clip[0] + place.clip[2], place.clip[1] + place.clip[3]);
        rec.record(30, (w) => w.i32(cx).i32(cy).i32(dx).i32(dy));
      }
      const alpha = img.data.some((v, i) => i % 4 === 3 && v !== 255);
      const { header: bmi, bits } = dib(img, alpha);
      const [x0, y0] = point(place.x, place.y);
      const [x1, y1] = point(place.x + place.w, place.y + place.h);
      const box = [x0, y0, x1, y1];
      if (alpha) {
        // AlphaBlend with the picture's own alpha, premultiplied.
        rec.record(114, (w) => {
          for (const v of box) w.i32(v);
          w.i32(x0).i32(y0).i32(x1 - x0).i32(y1 - y0).u32(0x01FF0000).i32(0).i32(0);
          w.f32(1).f32(0).f32(0).f32(1).f32(0).f32(0).u32(0).u32(0);
          w.u32(108).u32(40).u32(148).u32(bits.length).i32(img.width).i32(img.height);
          w.bytes(bmi).bytes(bits);
        });
      } else {
        rec.record(81, (w) => {
          for (const v of box) w.i32(v);
          w.i32(x0).i32(y0).i32(0).i32(0).i32(img.width).i32(img.height);
          w.u32(80).u32(40).u32(120).u32(bits.length).u32(0).u32(0x00CC0020).i32(x1 - x0).i32(y1 - y0);
          w.bytes(bmi).bytes(bits);
        });
      }
      if (place.clip) rec.record(34, (w) => w.i32(-1));
      continue;
    }
    const segments = segmentsOf(item);
    if (!segments.length) continue;
    const paint = paintOf(item);
    if (!paint.fill && !paint.stroke) continue;
    select(paint);
    if (item.type === 'ellipse') {
      const [l, t] = point(item.cx - item.rx, item.cy - item.ry);
      const [r, b] = point(item.cx + item.rx, item.cy + item.ry);
      rec.record(42, (w) => w.i32(l).i32(t).i32(r).i32(b));
    } else if (item.type === 'rect' || item.type === 'polygon' || item.type === 'polyline') {
      const ps = segments.filter((s) => s.type !== 'Z').map((s) => point(s.x, s.y));
      rec.record(item.type === 'polyline' ? 4 : 3, (w) => { for (const v of bounds(ps)) w.i32(v); w.u32(ps.length); for (const [x, y] of ps) w.i32(x).i32(y); });
    } else {
      // A path bracket: moves, lines and curves, then filled, stroked or both.
      const all = [];
      rec.record(59, () => {});
      let pending = [];
      const flushBeziers = () => {
        if (!pending.length) return;
        const ps = pending;
        pending = [];
        rec.record(5, (w) => { for (const v of bounds(ps)) w.i32(v); w.u32(ps.length); for (const [x, y] of ps) w.i32(x).i32(y); });
      };
      for (const s of segments) {
        if (s.type === 'C') {
          const ps = [point(s.x1, s.y1), point(s.x2, s.y2), point(s.x, s.y)];
          pending.push(...ps);
          all.push(...ps);
          continue;
        }
        flushBeziers();
        if (s.type === 'Z') rec.record(61, () => {});
        else {
          const p = point(s.x, s.y);
          all.push(p);
          rec.record(s.type === 'M' ? 27 : 54, (w) => w.i32(p[0]).i32(p[1]));
        }
      }
      flushBeziers();
      rec.record(60, () => {});
      const b = all.length ? bounds(all) : [0, 0, 0, 0];
      rec.record(paint.fill && paint.stroke ? 63 : paint.fill ? 62 : 64, (w) => { for (const v of b) w.i32(v); });
    }
    release();
  }
  rec.record(14, (w) => w.u32(0).u32(16).u32(20));
  // The header holds the file's size, its record count and its handles.
  out.put32(48, out.length);
  out.put32(52, rec.count);
  return { bytes: out.done(), losses: [...losses] };
}

function writeEmfText(rec, item, point, scale, twips) {
  const text = String(item.text ?? '').replace(/[\r\n]+/g, ' ');
  if (!text) return;
  const size = (item.size ?? 12) * scale;
  const colour = hexColour(item.fill, [34, 34, 34]);
  rec.record(82, (w) => {
    w.u32(3).i32(-twips(size)).i32(0).i32(0).i32(0).i32(item.bold ? 700 : 400);
    w.u8(item.italic ? 1 : 0).u8(0).u8(0).u8(1).u8(0).u8(0).u8(0).u8(0);
    const face = 'Arial';
    for (let i = 0; i < 32; i += 1) w.u16(i < face.length ? face.charCodeAt(i) : 0);
  });
  rec.record(37, (w) => w.u32(3));
  rec.record(24, (w) => w.u32(colorref(colour)));
  const align = item.align === 'center' ? 6 : item.align === 'right' ? 2 : 0;
  rec.record(22, (w) => w.u32(24 | align));
  const [x, y] = point(item.x, item.y + (item.size ?? 12) * 0.8);
  let clip = null;
  if (item.maxWidth > 0) {
    const left = item.align === 'center' ? item.x - item.maxWidth / 2 : item.align === 'right' ? item.x - item.maxWidth : item.x;
    const [l, t] = point(left, item.y);
    const [r, b] = point(left + item.maxWidth, item.y + (item.size ?? 12) * 1.25);
    clip = [l, t, r, b];
  }
  const units = [...text].flatMap((c) => { const code = c.codePointAt(0); return code > 0xFFFF ? [0xD800 + ((code - 0x10000) >> 10), 0xDC00 + ((code - 0x10000) & 0x3FF)] : [code]; });
  rec.record(84, (w) => {
    const box = clip ?? [x, y - twips(size), x + twips(size) * text.length, y + twips(size) * 0.3];
    for (const v of box) w.i32(Math.round(v));
    w.u32(1).f32(0).f32(0);
    w.i32(x).i32(y).u32(units.length).u32(76).u32(clip ? 4 : 0);
    for (const v of clip ?? [0, 0, -1, -1]) w.i32(v);
    w.u32(0);
    for (const u of units) w.u16(u);
  });
  rec.record(37, (w) => w.u32(0x8000000D));
  rec.record(40, (w) => w.u32(3));
}

// WMF

/** Windows-1252, the code page a WMF's Western text is written in; other letters become a question mark. */
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function cp1252(text, losses) {
  const out = [];
  for (const c of text) {
    const code = c.codePointAt(0);
    if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) out.push(code);
    else if (CP1252[code]) out.push(CP1252[code]);
    else { out.push(0x3F); losses.add('Letters outside Western European, written as ? in WMF'); }
  }
  return Uint8Array.from(out);
}

/**
 * A page as a placeable WMF; curves are cut into lines, as WMF has none.
 * @param {Page} page
 * @param {{decode?: Function}} options
 * @returns {Promise<{bytes: Uint8Array, losses: string[]}>}
 */
export async function writeWmf(page, { decode = null } = {}) {
  const losses = new Set();
  const W = Math.max(1, page.width);
  const H = Math.max(1, page.height);
  // Units per inch small enough that the page fits in sixteen bits.
  const inch = Math.max(72, Math.floor(1440 * Math.min(1, 32000 / (Math.max(W, H) * 20))));
  const unit = inch / 72;
  const lu = (v) => Math.max(-32768, Math.min(32767, Math.round(v * unit)));
  const { at, scale } = placer(page);
  const point = (x, y) => at(x, y).map(lu);
  const out = new ByteWriter();
  // The placeable header: its key, box, units per inch and checksum.
  const head = new ByteWriter(22).u32(0x9AC6CDD7).u16(0).i16(0).i16(0).i16(lu(W)).i16(lu(H)).u16(inch).u32(0);
  const words = head.done();
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= words[i] | (words[i + 1] << 8);
  out.bytes(words).u16(sum);
  const metaAt = out.length;
  out.u16(1).u16(9).u16(0x0300).u32(0).u16(2).u32(0).u16(0);
  let largest = 0;
  const record = (fn, write) => {
    const start = out.length;
    out.u32(0).u16(fn);
    write(out);
    if ((out.length - start) % 2) out.u8(0);
    const size = (out.length - start) / 2;
    out.put32(start, size);
    largest = Math.max(largest, size);
  };
  record(0x0103, (w) => w.u16(8));
  record(0x020B, (w) => w.i16(0).i16(0));
  record(0x020C, (w) => w.i16(lu(H)).i16(lu(W)));
  record(0x0102, (w) => w.u16(1));
  record(0x0106, (w) => w.u16(2));
  const select = (paint) => {
    record(0x02FA, (w) => w.u16(paint.stroke ? 0 : 5).i16(paint.stroke ? Math.max(1, lu(paint.width * scale)) : 0).i16(0).u32(colorref(paint.stroke ?? [0, 0, 0])));
    record(0x02FC, (w) => w.u16(paint.fill ? 0 : 1).u32(colorref(paint.fill ?? [0, 0, 0])).u16(0));
    record(0x012D, (w) => w.u16(0));
    record(0x012D, (w) => w.u16(1));
  };
  const release = () => { record(0x01F0, (w) => w.u16(0)); record(0x01F0, (w) => w.u16(1)); };
  for (const item of page.primitives ?? []) {
    if (item.type === 'text') {
      const text = String(item.text ?? '').replace(/[\r\n]+/g, ' ');
      if (!text) continue;
      const size = (item.size ?? 12) * scale;
      record(0x02FB, (w) => {
        w.i16(-lu(size)).i16(0).i16(0).i16(0).i16(item.bold ? 700 : 400).u8(item.italic ? 1 : 0).u8(0).u8(0).u8(0).u8(0).u8(0).u8(0).u8(0);
        const face = 'Arial';
        for (let i = 0; i < 32; i += 1) w.u8(i < face.length ? face.charCodeAt(i) : 0);
      });
      record(0x012D, (w) => w.u16(0));
      record(0x0209, (w) => w.u32(colorref(hexColour(item.fill, [34, 34, 34]))));
      record(0x012E, (w) => w.u16(24 | (item.align === 'center' ? 6 : item.align === 'right' ? 2 : 0)));
      const [x, y] = point(item.x, item.y + (item.size ?? 12) * 0.8);
      const string = cp1252(text, losses);
      let clip = null;
      if (item.maxWidth > 0) {
        const left = item.align === 'center' ? item.x - item.maxWidth / 2 : item.align === 'right' ? item.x - item.maxWidth : item.x;
        clip = [...point(left, item.y), ...point(left + item.maxWidth, item.y + (item.size ?? 12) * 1.25)];
      }
      record(0x0A32, (w) => {
        w.i16(y).i16(x).i16(string.length).u16(clip ? 4 : 0);
        if (clip) for (const v of clip) w.i16(v);
        w.bytes(string);
        if (string.length % 2) w.u8(0);
      });
      record(0x01F0, (w) => w.u16(0));
      continue;
    }
    if (item.type === 'image') {
      if (item.matrix) losses.add('Turned and mirrored pictures, drawn upright in the box they take');
      const img = decode ? await pictureOf(item, decode, losses) : null;
      if (!img) {
        if (!decode && item.bytes?.length) losses.add('Pictures, drawn as a frame');
        select({ fill: null, stroke: [191, 191, 191], width: 1 });
        const [l, t] = point(item.x, item.y);
        const [r, b] = point(item.x + item.w, item.y + item.h);
        record(0x041B, (w) => w.i16(b).i16(r).i16(t).i16(l));
        release();
        continue;
      }
      if (img.data.some((v, i) => i % 4 === 3 && v !== 255)) losses.add('Transparency in pictures, laid on white in WMF');
      const place = picturePlace(item, img);
      if (place.clip) {
        record(0x001E, () => {});
        const [l, t] = point(place.clip[0], place.clip[1]);
        const [r, b] = point(place.clip[0] + place.clip[2], place.clip[1] + place.clip[3]);
        record(0x0416, (w) => w.i16(b).i16(r).i16(t).i16(l));
      }
      const { header, bits } = dib(img, false);
      const [x0, y0] = point(place.x, place.y);
      const [x1, y1] = point(place.x + place.w, place.y + place.h);
      record(0x0F43, (w) => {
        w.u32(0x00CC0020).u16(0).i16(img.height).i16(img.width).i16(0).i16(0).i16(y1 - y0).i16(x1 - x0).i16(y0).i16(x0);
        w.bytes(header).bytes(bits);
      });
      if (place.clip) record(0x0127, (w) => w.i16(-1));
      continue;
    }
    const segments = segmentsOf(item);
    if (!segments.length) continue;
    const paint = paintOf(item);
    if (!paint.fill && !paint.stroke) continue;
    // Pieces a few units long, so rounding to whole units does not show as a ripple.
    const figures = flatten(segments, 1.5 / unit).map((f) => ({ closed: f.closed, points: f.points.map(([x, y]) => point(x, y)) }));
    if (!figures.length) continue;
    const allClosed = figures.every((f) => f.closed);
    if (paint.fill) {
      // Filled figures as one polypolygon, so holes stay holes; the outline goes with it when every figure is closed.
      select({ ...paint, stroke: allClosed ? paint.stroke : null });
      record(0x0538, (w) => {
        w.u16(figures.length);
        for (const f of figures) w.u16(f.points.length);
        for (const f of figures) for (const [x, y] of f.points) w.i16(x).i16(y);
      });
      release();
    }
    if (paint.stroke && (!paint.fill || !allClosed)) {
      select({ ...paint, fill: null });
      for (const f of figures) {
        const ps = f.closed ? [...f.points, f.points[0]] : f.points;
        record(0x0325, (w) => { w.u16(ps.length); for (const [x, y] of ps) w.i16(x).i16(y); });
      }
      release();
    }
  }
  record(0x0000, () => {});
  out.put32(metaAt + 6, (out.length - metaAt) / 2);
  out.put32(metaAt + 12, largest);
  return { bytes: out.done(), losses: [...losses] };
}

/** The bytes gzipped, as EMZ and WMZ keep a metafile. */
export async function gzipped(bytes) {
  return compress(bytes, 'gzip');
}
