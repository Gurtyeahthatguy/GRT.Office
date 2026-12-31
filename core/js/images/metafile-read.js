/** Windows metafiles, WMF and EMF and their gzipped WMZ and EMZ, drawn as SVG by GRT's own reading of their GDI records, each file read as hostile. */

import { decodeDib, MAX_DECODED_PIXELS } from './raster.js';
import { encodePng } from './encode.js';
import { ellipseCubics } from './path.js';
import { gunzip } from '../formats/codecs.js';

/** More records than this, and the rest of the file is left out. */
export const MAX_RECORDS = 2_000_000;
/** More drawn elements than this, and the rest is left out. */
export const MAX_ELEMENTS = 400_000;
/** Unpacked larger than this, an EMZ or WMZ is refused. */
export const MAX_METAFILE = 128 * 1024 * 1024;

const damaged = (what) => new Error(`This ${what} file is damaged or cut short`);

/** @typedef {{svg: string, width: number, height: number, notes: string[]}} Drawing width and height in pixels at 96 dpi */

/** Which metafile the bytes are, if any. */
export function metafileKind(bytes) {
  if (bytes.length < 16) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x1F && bytes[1] === 0x8B) return 'gzip';
  if (v.getUint32(0, true) === 0x9AC6CDD7) return 'wmf';
  if (v.getUint32(0, true) === 1 && bytes.length >= 88 && v.getUint32(40, true) === 0x464D4520) return 'emf';
  const type = v.getUint16(0, true);
  const header = v.getUint16(2, true);
  if ((type === 1 || type === 2) && header === 9 && (v.getUint16(4, true) === 0x0300 || v.getUint16(4, true) === 0x0100)) return 'wmf';
  return null;
}

/**
 * A metafile drawn as SVG.
 * @param {Uint8Array} bytes WMF, EMF, or either gzipped
 * @returns {Promise<Drawing>}
 */
export async function readMetafile(bytes) {
  let kind = metafileKind(bytes);
  if (kind === 'gzip') {
    bytes = await gunzip(bytes, MAX_METAFILE).catch((e) => { throw e.message.includes('more than') ? e : damaged('compressed metafile'); });
    kind = metafileKind(bytes);
  }
  if (kind === 'wmf') return readWmf(bytes);
  if (kind === 'emf') return readEmf(bytes);
  throw new Error('This file is not a Windows metafile GRT reads');
}

// Shared drawing

const n = (v) => {
  const r = Math.round(v * 100) / 100;
  return Number.isFinite(r) ? String(r) : '0';
};
const escape = (text) => String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex = ([r, g, b]) => `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
const colorref = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];

/** Character sets of LOGFONT, and the decoder of each. */
const CHARSETS = { 0: 'windows-1252', 1: 'windows-1252', 77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250' };
const decoders = new Map();
function decodeText(bytes, charset) {
  const name = CHARSETS[charset] ?? 'windows-1252';
  if (!decoders.has(name)) decoders.set(name, new TextDecoder(name));
  return decoders.get(name).decode(bytes);
}

const PEN_DASHES = { 1: [18, 6], 2: [3, 3], 3: [9, 6, 3, 6], 4: [9, 3, 3, 3, 3, 3] };

const STOCK = {
  0x80000000: { kind: 'brush', style: 0, color: [255, 255, 255] },
  0x80000001: { kind: 'brush', style: 0, color: [192, 192, 192] },
  0x80000002: { kind: 'brush', style: 0, color: [128, 128, 128] },
  0x80000003: { kind: 'brush', style: 0, color: [64, 64, 64] },
  0x80000004: { kind: 'brush', style: 0, color: [0, 0, 0] },
  0x80000005: { kind: 'brush', style: 1, color: [0, 0, 0] },
  0x80000006: { kind: 'pen', style: 0, width: 0, color: [255, 255, 255] },
  0x80000007: { kind: 'pen', style: 0, width: 0, color: [0, 0, 0] },
  0x80000008: { kind: 'pen', style: 5, width: 0, color: [0, 0, 0] },
  0x80000012: { kind: 'brush', style: 0, color: [255, 255, 255] },
  0x80000013: { kind: 'pen', style: 0, width: 0, color: [0, 0, 0] },
};
const DEFAULT_FONT = { kind: 'font', height: -12, weight: 400, italic: false, underline: false, strike: false, charset: 0, escapement: 0, face: 'Arial' };
for (const id of [0x8000000A, 0x8000000B, 0x8000000C, 0x8000000D, 0x8000000E, 0x80000010, 0x80000011]) STOCK[id] = DEFAULT_FONT;

const freshState = () => ({
  mapMode: 1, winOrg: [0, 0], winExt: [1, 1], viewOrg: [0, 0], viewExt: [1, 1], xform: [1, 0, 0, 1, 0, 0],
  pen: STOCK[0x80000007], brush: STOCK[0x80000000], font: DEFAULT_FONT, textColor: [0, 0, 0], bkColor: [255, 255, 255],
  bkMode: 2, textAlign: 0, polyFill: 1, pos: [0, 0], clip: null, clockwise: false, rop2: 13, palette: null,
});

/** The pen, brush, font, mapping, clipping and drawing of a GDI device context, written out as SVG. */
class Painter {
  constructor({ pxPerMm, hairline, notes }) {
    this.dc = freshState();
    this.stack = [];
    this.parts = [];
    this.defs = [];
    this.ids = 0;
    this.elements = 0;
    this.pxPerMm = pxPerMm;
    this.hairline = hairline;
    this.notes = notes;
    this.path = null;
    this.run = null;
    this.bounds = [Infinity, Infinity, -Infinity, -Infinity];
    this.pixels = 0;
    this.patterns = new Map();
  }

  note(text) { if (!this.notes.includes(text)) this.notes.push(text); }

  save() {
    if (this.stack.length > 1000) return;
    this.stack.push({ ...this.dc, winOrg: [...this.dc.winOrg], winExt: [...this.dc.winExt], viewOrg: [...this.dc.viewOrg], viewExt: [...this.dc.viewExt], xform: [...this.dc.xform], pos: [...this.dc.pos] });
  }

  restore(relative) {
    this.flush();
    // Negative counts back from the latest saved, positive names one from the first.
    const index = relative < 0 ? this.stack.length + relative : relative - 1;
    if (index < 0 || index >= this.stack.length) return;
    this.dc = this.stack[index];
    this.stack.length = index;
  }

  /** Logical units to device units per axis, from the map mode. */
  scale() {
    const d = this.dc;
    const mm = this.pxPerMm;
    switch (d.mapMode) {
      case 2: return [0.1 * mm[0], -0.1 * mm[1]];
      case 3: return [0.01 * mm[0], -0.01 * mm[1]];
      case 4: return [0.254 * mm[0], -0.254 * mm[1]];
      case 5: return [0.0254 * mm[0], -0.0254 * mm[1]];
      case 6: return [(25.4 / 1440) * mm[0], -(25.4 / 1440) * mm[1]];
      case 7: {
        const sx = d.viewExt[0] / (d.winExt[0] || 1);
        const sy = d.viewExt[1] / (d.winExt[1] || 1);
        const s = Math.min(Math.abs(sx), Math.abs(sy));
        return [Math.sign(sx || 1) * s, Math.sign(sy || 1) * s];
      }
      case 8: return [d.viewExt[0] / (d.winExt[0] || 1), d.viewExt[1] / (d.winExt[1] || 1)];
      default: return [1, 1];
    }
  }

  device(x, y) {
    const d = this.dc;
    const [a, b, c, e, f, g] = d.xform;
    const wx = x * a + y * c + f;
    const wy = x * b + y * e + g;
    const [sx, sy] = this.scale();
    return [(wx - d.winOrg[0]) * sx + d.viewOrg[0], (wy - d.winOrg[1]) * sy + d.viewOrg[1]];
  }

  /** A length along x in logical units as device units. */
  length(v) {
    const [x0, y0] = this.device(0, 0);
    const [x1, y1] = this.device(v, 0);
    return Math.hypot(x1 - x0, y1 - y0);
  }

  lengthY(v) {
    const [x0, y0] = this.device(0, 0);
    const [x1, y1] = this.device(0, v);
    return Math.hypot(x1 - x0, y1 - y0);
  }

  grow(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = this.bounds;
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }

  colour(v) {
    // A palette index, when a palette is chosen.
    if ((v >>> 24) === 1 && this.dc.palette) return this.dc.palette[v & 0xFFFF] ?? [0, 0, 0];
    return colorref(v);
  }

  emit(element) {
    this.flush();
    this.push(element);
  }

  push(element) {
    if (this.elements >= MAX_ELEMENTS) { this.note('Drawing past its first 400,000 shapes, left out'); return; }
    this.elements += 1;
    const clip = this.dc.clip ? ` clip-path="url(#${this.dc.clip})"` : '';
    this.parts.push(clip ? element.replace(/^<(\w+)/, `<$1${clip}`) : element);
  }

  flush() {
    if (!this.run) return;
    const { d, attrs } = this.run;
    this.run = null;
    this.push(`<path d="${d.join('')}" fill="none"${attrs}/>`);
  }

  penAttrs() {
    const p = this.dc.pen;
    if (!p || p.style === 5 || p.kind !== 'pen') return ' stroke="none"';
    const width = p.width ? Math.max(this.length(p.width), this.hairline * 0.5) : this.hairline;
    let out = ` stroke="${hex(p.color)}" stroke-width="${n(width)}"`;
    const dashes = p.style === 7 && p.dashes?.length ? p.dashes.map((v) => this.length(v)) : PEN_DASHES[p.style]?.map((v) => v * Math.max(width, this.hairline) / 3);
    if (dashes) out += ` stroke-dasharray="${dashes.map(n).join(' ')}"`;
    const cap = (p.flags >> 8) & 15;
    const join = (p.flags >> 12) & 15;
    out += ` stroke-linecap="${cap === 1 ? 'square' : cap === 2 ? 'butt' : 'round'}" stroke-linejoin="${join === 1 ? 'bevel' : join === 2 ? 'miter' : 'round'}"`;
    return out;
  }

  brushAttrs() {
    const b = this.dc.brush;
    if (!b || b.kind !== 'brush' || b.style === 1) return ' fill="none"';
    const rule = this.dc.polyFill === 2 ? '' : ' fill-rule="evenodd"';
    if (b.style === 2) return ` fill="url(#${this.hatch(b)})"${rule}`;
    if ((b.style === 3 || b.style === 5) && b.image) return ` fill="url(#${this.imagePattern(b)})"${rule}`;
    return ` fill="${hex(b.color)}"${rule}`;
  }

  hatch(brush) {
    const key = `h${brush.hatch}-${hex(brush.color)}-${this.dc.bkMode === 2 ? hex(this.dc.bkColor) : ''}`;
    if (this.patterns.has(key)) return this.patterns.get(key);
    const id = `p${(this.ids += 1)}`;
    const s = this.hairline * 8;
    const lines = {
      0: `M0 ${n(s / 2)}H${n(s)}`, 1: `M${n(s / 2)} 0V${n(s)}`, 2: `M0 0L${n(s)} ${n(s)}`, 3: `M0 ${n(s)}L${n(s)} 0`,
      4: `M0 ${n(s / 2)}H${n(s)}M${n(s / 2)} 0V${n(s)}`, 5: `M0 0L${n(s)} ${n(s)}M0 ${n(s)}L${n(s)} 0`,
    }[brush.hatch] ?? `M0 ${n(s / 2)}H${n(s)}`;
    const back = this.dc.bkMode === 2 ? `<rect width="${n(s)}" height="${n(s)}" fill="${hex(this.dc.bkColor)}"/>` : '';
    this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${n(s)}" height="${n(s)}">${back}<path d="${lines}" stroke="${hex(brush.color)}" stroke-width="${n(this.hairline)}"/></pattern>`);
    this.patterns.set(key, id);
    return id;
  }

  imagePattern(brush) {
    if (brush.patternId) return brush.patternId;
    const id = `p${(this.ids += 1)}`;
    const w = brush.imageWidth * this.hairline;
    const h = brush.imageHeight * this.hairline;
    this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${n(w)}" height="${n(h)}"><image width="${n(w)}" height="${n(h)}" preserveAspectRatio="none" href="${brush.image}"/></pattern>`);
    brush.patternId = id;
    return id;
  }

  /** A figure in device units, drawn now or kept in the path being recorded. */
  figure(d, { fill = true, stroke = true } = {}) {
    if (!d) return;
    if (this.path) { this.path.push(d); return; }
    this.flush();
    this.emit(`<path d="${d}"${fill ? this.brushAttrs() : ' fill="none"'}${stroke ? this.penAttrs() : ' stroke="none"'}/>`);
  }

  /** Points in logical units as path data in device units. */
  pointsPath(points, closed) {
    if (points.length < 2) return '';
    const parts = [];
    for (const [i, [x, y]] of points.entries()) {
      const [px, py] = this.device(x, y);
      this.grow(px, py);
      parts.push(`${i ? 'L' : 'M'}${n(px)} ${n(py)}`);
    }
    return parts.join('') + (closed ? 'Z' : '');
  }

  /** Cubic curves from the current point, in logical units. */
  beziersPath(start, points) {
    const [sx, sy] = this.device(...start);
    this.grow(sx, sy);
    let d = `M${n(sx)} ${n(sy)}`;
    for (let i = 0; i + 2 < points.length; i += 3) {
      const ps = [points[i], points[i + 1], points[i + 2]].map(([x, y]) => this.device(x, y));
      for (const [x, y] of ps) this.grow(x, y);
      d += `C${ps.map(([x, y]) => `${n(x)} ${n(y)}`).join(' ')}`;
    }
    return d;
  }

  moveTo(x, y) {
    this.dc.pos = [x, y];
    if (this.path) {
      const [px, py] = this.device(x, y);
      this.path.push(`M${n(px)} ${n(py)}`);
    }
  }

  lineTo(x, y) {
    const [fx, fy] = this.device(...this.dc.pos);
    const [tx, ty] = this.device(x, y);
    this.dc.pos = [x, y];
    if (this.path) { this.path.push(this.pathStarted() ? `L${n(tx)} ${n(ty)}` : `M${n(fx)} ${n(fy)}L${n(tx)} ${n(ty)}`); return; }
    this.grow(fx, fy);
    this.grow(tx, ty);
    const attrs = this.penAttrs();
    if (attrs === ' stroke="none"') return;
    if (this.run && this.run.attrs === attrs && this.run.clip === this.dc.clip && this.run.end === `${n(fx)} ${n(fy)}`) {
      this.run.d.push(`L${n(tx)} ${n(ty)}`);
    } else {
      this.flush();
      this.run = { attrs, clip: this.dc.clip, d: [`M${n(fx)} ${n(fy)}L${n(tx)} ${n(ty)}`] };
    }
    this.run.end = `${n(tx)} ${n(ty)}`;
  }

  pathStarted() { return this.path && this.path.length > 0; }

  polylineTo(points) {
    if (this.path) {
      if (!this.pathStarted()) { const [px, py] = this.device(...this.dc.pos); this.path.push(`M${n(px)} ${n(py)}`); }
      for (const [x, y] of points) { const [px, py] = this.device(x, y); this.path.push(`L${n(px)} ${n(py)}`); }
      if (points.length) this.dc.pos = points[points.length - 1];
      return;
    }
    for (const [x, y] of points) this.lineTo(x, y);
  }

  bezierTo(points) {
    const d = this.beziersPath(this.dc.pos, points);
    const whole = points.length - (points.length % 3);
    if (whole) this.dc.pos = points[whole - 1];
    if (this.path) { this.path.push(this.pathStarted() ? d.replace(/^M[^C]*/, '') : d); return; }
    this.figure(d, { fill: false });
  }

  /** An ellipse inside a box, all of it, as curves in device units. */
  ellipsePath(left, top, right, bottom) {
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    return this.cubicsPath(ellipseCubics(cx, cy, Math.abs(right - left) / 2, Math.abs(bottom - top) / 2, 0, 0, 2 * Math.PI), true);
  }

  cubicsPath(cubics, closed, start = null) {
    if (!cubics.length) return '';
    const [sx, sy] = this.device(...(start ?? [cubics.at(-1).x, cubics.at(-1).y]));
    this.grow(sx, sy);
    let d = `M${n(sx)} ${n(sy)}`;
    for (const c of cubics) {
      const ps = [[c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]].map(([x, y]) => this.device(x, y));
      for (const [x, y] of ps) this.grow(x, y);
      d += `C${ps.map(([x, y]) => `${n(x)} ${n(y)}`).join(' ')}`;
    }
    return d + (closed ? 'Z' : '');
  }

  /** An arc of the ellipse in a box, from the radial through one point to the radial through another, the way GDI draws it. */
  arcCubics(left, top, right, bottom, xs, ys, xe, ye) {
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const rx = Math.abs(right - left) / 2;
    const ry = Math.abs(bottom - top) / 2;
    if (!rx || !ry) return { cubics: [], cx, cy, start: [cx, cy] };
    const angle = (x, y) => Math.atan2((y - cy) / ry, (x - cx) / rx);
    const a0 = angle(xs, ys);
    const a1 = angle(xe, ye);
    // Counterclockwise as seen when y grows downwards turns the angle down.
    const [, sy] = this.scale();
    const counter = !this.dc.clockwise !== (sy < 0);
    let sweep = a1 - a0;
    if (counter) { while (sweep >= 0) sweep -= 2 * Math.PI; } else { while (sweep <= 0) sweep += 2 * Math.PI; }
    const cubics = ellipseCubics(cx, cy, rx, ry, 0, a0, sweep);
    return { cubics, cx, cy, start: [cx + rx * Math.cos(a0), cy + ry * Math.sin(a0)] };
  }

  rectangle(left, top, right, bottom) {
    this.figure(this.pointsPath([[left, top], [right, top], [right, bottom], [left, bottom]], true));
  }

  roundRect(left, top, right, bottom, w, h) {
    const [l, r] = [Math.min(left, right), Math.max(left, right)];
    const [t, b] = [Math.min(top, bottom), Math.max(top, bottom)];
    const rx = Math.min(Math.abs(w) / 2, (r - l) / 2);
    const ry = Math.min(Math.abs(h) / 2, (b - t) / 2);
    if (!rx || !ry) { this.rectangle(l, t, r, b); return; }
    const corners = [[r - rx, t + ry, -Math.PI / 2], [r - rx, b - ry, 0], [l + rx, b - ry, Math.PI / 2], [l + rx, t + ry, Math.PI]];
    const sides = [[r - rx, t], [r, b - ry], [l + rx, b], [l, t + ry]];
    const [sx, sy] = this.device(l + rx, t);
    let d = `M${n(sx)} ${n(sy)}`;
    for (const [i, [cx, cy, from]] of corners.entries()) {
      const [lx, ly] = this.device(...sides[i]);
      this.grow(lx, ly);
      d += `L${n(lx)} ${n(ly)}`;
      for (const c of ellipseCubics(cx, cy, rx, ry, 0, from, Math.PI / 2)) {
        const ps = [[c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]].map(([x, y]) => this.device(x, y));
        for (const [x, y] of ps) this.grow(x, y);
        d += `C${ps.map(([x, y]) => `${n(x)} ${n(y)}`).join(' ')}`;
      }
    }
    this.figure(`${d}Z`);
  }

  arc(kind, box, xs, ys, xe, ye) {
    const [left, top, right, bottom] = box;
    const { cubics, cx, cy, start } = this.arcCubics(left, top, right, bottom, xs, ys, xe, ye);
    if (!cubics.length) return;
    if (kind === 'arc') { this.figure(this.cubicsPath(cubics, false, start), { fill: false }); return; }
    if (kind === 'arcto') {
      this.lineTo(...start);
      const d = this.cubicsPath(cubics, false, start);
      if (this.path) this.path.push(d.replace(/^M[^C]*/, ''));
      else this.figure(d, { fill: false });
      const last = cubics.at(-1);
      this.dc.pos = [last.x, last.y];
      return;
    }
    let d = this.cubicsPath(cubics, false, start);
    if (kind === 'pie') {
      const [px, py] = this.device(cx, cy);
      d += `L${n(px)} ${n(py)}`;
    }
    this.figure(`${d}Z`);
  }

  clipTo(d, mode = 1) {
    this.flush();
    const id = `c${(this.ids += 1)}`;
    const inner = mode === 1 && this.dc.clip ? ` clip-path="url(#${this.dc.clip})"` : '';
    this.defs.push(`<clipPath id="${id}"${inner}><path d="${d}"/></clipPath>`);
    this.dc.clip = id;
  }

  clipOut(d) {
    this.flush();
    const big = 1e7;
    const id = `c${(this.ids += 1)}`;
    const inner = this.dc.clip ? ` clip-path="url(#${this.dc.clip})"` : '';
    this.defs.push(`<clipPath id="${id}"${inner}><path clip-rule="evenodd" d="M${-big} ${-big}H${big}V${big}H${-big}Z${d}"/></clipPath>`);
    this.dc.clip = id;
  }

  deviceRectPath(rects) {
    return rects.map(([l, t, r, b]) => `M${n(l)} ${n(t)}H${n(r)}V${n(b)}H${n(l)}Z`).join('');
  }

  logicalRectPath(left, top, right, bottom) {
    const ps = [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => this.device(x, y));
    return `M${ps.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`;
  }

  /** Words written at a point, in the current font, colour and alignment. */
  text(x, y, string, { dx = null, options = 0, rect = null, updateCp = false } = {}) {
    if (!string) return;
    this.flush();
    const d = this.dc;
    const font = d.font ?? DEFAULT_FONT;
    const align = d.textAlign;
    const [rx, ry] = (align & 1) || updateCp ? this.device(...d.pos) : this.device(x, y);
    if (rect && (options & 2)) {
      // Opaque: the box is filled with the background colour first.
      this.emit(`<path d="${this.logicalRectPath(...rect)}" fill="${hex(d.bkColor)}" stroke="none"/>`);
    }
    let size = this.lengthY(Math.abs(font.height || 12));
    // A positive height is the cell's, which holds the em and its leading.
    if (font.height > 0) size /= 1.15;
    if (!size) return;
    const anchor = (align & 6) === 6 ? 'middle' : (align & 6) === 2 ? 'end' : 'start';
    const vertical = align & 24;
    const shift = vertical === 24 ? 0 : vertical === 8 ? -0.21 * size : 0.905 * size;
    const angle = -(font.escapement || 0) / 10;
    let positions = '';
    if (dx && dx.length >= string.length) {
      let at = rx;
      const xs = [];
      const chars = [...string];
      let unit = 0;
      for (let i = 0; i < chars.length; i += 1) {
        xs.push(n(at));
        unit += chars[i].length;
        at += this.length(dx[unit - 1] ?? 0);
      }
      if (anchor === 'start') positions = ` x="${xs.join(' ')}"`;
    }
    if (!positions) positions = ` x="${n(rx)}"`;
    const face = escape((font.face || 'Arial').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 64) || 'Arial');
    const decoration = [font.underline && 'underline', font.strike && 'line-through'].filter(Boolean).join(' ');
    const attrs = [
      `font-family="${face}, sans-serif"`, `font-size="${n(size)}"`, font.weight >= 600 ? 'font-weight="bold"' : '', font.italic ? 'font-style="italic"' : '',
      decoration ? `text-decoration="${decoration}"` : '', anchor !== 'start' ? `text-anchor="${anchor}"` : '', `fill="${hex(d.textColor)}"`,
      angle ? `transform="rotate(${n(angle)} ${n(rx)} ${n(ry)})"` : '', 'xml:space="preserve"',
    ].filter(Boolean).join(' ');
    this.grow(rx, ry);
    this.grow(rx + size * string.length * 0.5, ry + shift);
    let element = `<text${positions} y="${n(ry + shift)}" ${attrs}>${escape(string)}</text>`;
    if (rect && (options & 4)) {
      const id = `c${(this.ids += 1)}`;
      this.defs.push(`<clipPath id="${id}"><path d="${this.logicalRectPath(...rect)}"/></clipPath>`);
      element = `<g clip-path="url(#${id})">${element}</g>`;
    }
    this.emit(element);
  }

  /** A device-independent bitmap stretched onto a box in logical units, its raster operation followed where it makes sense. */
  async bitmap(bytes, at, pixelsAt, box, source, rop, { alpha = false, constant = 255, transparent = null } = {}) {
    this.flush();
    const [left, top, width, height] = box;
    if (!at) {
      // No bitmap: the box is filled as the operation says.
      if (rop === 0x00F00021) this.figure(this.logicalRectPath(left, top, left + width, top + height), { stroke: false });
      else if (rop === 0x00000042) this.emit(`<path d="${this.logicalRectPath(left, top, left + width, top + height)}" fill="#000000"/>`);
      else if (rop === 0x00FF0062) this.emit(`<path d="${this.logicalRectPath(left, top, left + width, top + height)}" fill="#ffffff"/>`);
      else if (rop !== 0x00AA0029) this.note('Areas inverted on the screen, left out');
      return;
    }
    let img;
    try { img = decodeDib(bytes, at, { pixelsAt, what: 'metafile picture' }); } catch { this.note('Pictures inside the metafile that are damaged, left out'); return; }
    if (this.pixels + img.width * img.height > MAX_DECODED_PIXELS * 2) { this.note('Pictures past the metafile\'s budget, left out'); return; }
    this.pixels += img.width * img.height;
    const [sx, sy, sw, sh] = source ?? [0, 0, img.width, img.height];
    const cx = Math.max(0, Math.min(img.width, Math.round(sx)));
    // Source rows count from the top of the picture as it is shown.
    const cy = Math.max(0, Math.min(img.height, Math.round(sy)));
    const cw = Math.max(1, Math.min(img.width - cx, Math.round(Math.abs(sw)) || img.width));
    const ch = Math.max(1, Math.min(img.height - cy, Math.round(Math.abs(sh)) || img.height));
    const part = { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) };
    for (let y = 0; y < ch; y += 1) part.data.set(img.data.subarray(((cy + y) * img.width + cx) * 4, ((cy + y) * img.width + cx + cw) * 4), y * cw * 4);
    const data = part.data;
    for (let i = 0; i < data.length; i += 4) {
      if (alpha) {
        const a = data[i + 3];
        if (a && a < 255) for (let k = 0; k < 3; k += 1) data[i + k] = Math.min(255, Math.round((data[i + k] * 255) / a));
      } else data[i + 3] = 255;
      // The two halves of the old way of drawing a picture with holes: a mask ANDed, then the picture ORed or XORed.
      if (rop === 0x008800C6 && data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) data[i + 3] = 0;
      if ((rop === 0x00EE0086 || rop === 0x00660046) && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) data[i + 3] = 0;
      if (transparent && data[i] === transparent[0] && data[i + 1] === transparent[1] && data[i + 2] === transparent[2]) data[i + 3] = 0;
    }
    const png = await encodePng(part);
    let text = '';
    for (let i = 0; i < png.length; i += 0x8000) text += String.fromCharCode(...png.subarray(i, i + 0x8000));
    const [x0, y0] = this.device(left, top);
    const [x1, y1] = this.device(left + width, top);
    const [x2, y2] = this.device(left, top + height);
    for (const [x, y] of [[x0, y0], [x1, y1], [x2, y2]]) this.grow(x, y);
    this.grow(x1 + x2 - x0, y1 + y2 - y0);
    // The unit square of the picture placed on the three corners.
    const matrix = [x1 - x0, y1 - y0, x2 - x0, y2 - y0, x0, y0].map(n).join(' ');
    const opacity = constant < 255 ? ` opacity="${n(constant / 255)}"` : '';
    this.emit(`<image width="1" height="1" preserveAspectRatio="none" transform="matrix(${matrix})"${opacity} href="data:image/png;base64,${btoa(text)}"/>`);
  }

  /** The SVG of everything drawn, on the box given in device units, shown at a size in pixels. */
  finish(box, size) {
    this.flush();
    let [x, y, w, h] = box ?? [];
    if (!(w > 0 && h > 0)) {
      const b = this.bounds;
      if (b[0] > b[2]) [x, y, w, h] = [0, 0, 100, 100];
      else [x, y, w, h] = [b[0], b[1], Math.max(b[2] - b[0], 1), Math.max(b[3] - b[1], 1)];
    }
    let [width, height] = size ?? [w, h];
    if (!(width > 0 && height > 0)) [width, height] = [w, h];
    // Very large or very small sizes, as some files claim, kept within reason for a page.
    const fit = Math.min(1, 4000 / Math.max(width, height));
    width *= fit;
    height *= fit;
    if (Math.max(width, height) < 16) { const grow = 16 / Math.max(width, height); width *= grow; height *= grow; }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="${n(x)} ${n(y)} ${n(w)} ${n(h)}">${this.defs.length ? `<defs>${this.defs.join('')}</defs>` : ''}${this.parts.join('')}</svg>`;
    return { svg, width, height, notes: this.notes };
  }
}

// WMF

function readRegion(r, at, end) {
  // A region object: a header, then scans of pairs of edges.
  const rects = [];
  const count = r.i16(at + 10);
  let p = at + 22;
  for (let s = 0; s < count && p + 6 <= end; s += 1) {
    const edges = r.u16(p);
    const top = r.i16(p + 2);
    const bottom = r.i16(p + 4);
    for (let k = 0; k + 1 < edges && p + 6 + (k + 2) * 2 <= end; k += 2) rects.push([r.i16(p + 6 + k * 2), top, r.i16(p + 8 + k * 2), bottom]);
    p += 6 + edges * 2 + 2;
  }
  return rects;
}

function wmfReader(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (at, size) => { if (at < 0 || at + size > bytes.length) throw damaged('WMF'); };
  return {
    u16: (at) => { need(at, 2); return v.getUint16(at, true); },
    i16: (at) => { need(at, 2); return v.getInt16(at, true); },
    u32: (at) => { need(at, 4); return v.getUint32(at, true); },
    i32: (at) => { need(at, 4); return v.getInt32(at, true); },
    f32: (at) => { need(at, 4); return v.getFloat32(at, true); },
    u8: (at) => { need(at, 1); return bytes[at]; },
    need,
  };
}

function logFont(r, at, wide) {
  const height = wide ? r.i32(at) : r.i16(at);
  const step = wide ? 4 : 2;
  const escapement = wide ? r.i32(at + 8) : r.i16(at + 4);
  const weight = wide ? r.i32(at + 16) : r.i16(at + 8);
  const flags = at + step * 5;
  const faceAt = flags + 8;
  let face = '';
  if (wide) {
    for (let i = 0; i < 32; i += 1) {
      if (faceAt + i * 2 + 2 > r.size) break;
      const c = r.u16(faceAt + i * 2);
      if (!c) break;
      face += String.fromCharCode(c);
    }
  } else {
    const chars = [];
    for (let i = 0; i < 32 && faceAt + i < r.size; i += 1) { const c = r.u8(faceAt + i); if (!c) break; chars.push(c); }
    face = decodeText(Uint8Array.from(chars), r.u8(flags + 3));
  }
  return {
    kind: 'font', height, escapement, weight, italic: !!r.u8(flags), underline: !!r.u8(flags + 1), strike: !!r.u8(flags + 2), charset: r.u8(flags + 3), face,
  };
}

/** A WMF drawn as SVG. */
export async function readWmf(bytes) {
  const r = wmfReader(bytes);
  r.size = bytes.length;
  const notes = [];
  let at = 0;
  let box = null;
  let inch = 0;
  if (r.u32(0) === 0x9AC6CDD7) {
    const left = r.i16(6);
    const top = r.i16(8);
    const right = r.i16(10);
    const bottom = r.i16(12);
    inch = r.u16(14) || 1440;
    box = [Math.min(left, right), Math.min(top, bottom), Math.abs(right - left), Math.abs(bottom - top)];
    at = 22;
  }
  const headerWords = r.u16(at + 2);
  if (headerWords !== 9) throw damaged('WMF');
  const objectCount = Math.min(r.u16(at + 10), 65535);
  at += 18;
  // The window maps onto the placeable box, which is also what is shown.
  const unitsPerPixel = inch ? inch / 96 : 1;
  const painter = new Painter({ pxPerMm: [1, 1], hairline: unitsPerPixel, notes });
  const d = painter.dc;
  d.mapMode = 8;
  let windowSet = false;
  if (box) { d.winOrg = [box[0], box[1]]; d.winExt = [box[2] || 1, box[3] || 1]; d.viewOrg = [box[0], box[1]]; d.viewExt = [box[2] || 1, box[3] || 1]; }
  const viewportFollows = () => {
    // With no viewport of its own the window lands on the placeable box, or stays as it is.
    if (box) { painter.dc.viewOrg = [box[0], box[1]]; painter.dc.viewExt = [box[2] || 1, box[3] || 1]; } else { painter.dc.viewOrg = [...painter.dc.winOrg]; painter.dc.viewExt = [...painter.dc.winExt]; }
  };
  let viewportSet = false;
  const objects = new Array(objectCount).fill(null);
  const place = (object) => {
    const free = objects.indexOf(null);
    if (free >= 0) objects[free] = object;
    else if (objects.length < 65535) objects.push(object);
  };
  let records = 0;
  while (at + 6 <= bytes.length) {
    records += 1;
    if (records > MAX_RECORDS) { notes.push('Records past the first two million, left out'); break; }
    const words = r.u32(at);
    const fn = r.u16(at + 4);
    if (fn === 0) break;
    if (words < 3 || at + words * 2 > bytes.length) { notes.push('The end of the file, cut short, left out'); break; }
    const p = at + 6;
    const end = at + words * 2;
    const s = (k) => r.i16(p + k * 2);
    const u = (k) => r.u16(p + k * 2);
    const c = painter.dc;
    try {
      switch (fn) {
        case 0x020B: c.winOrg = [s(1), s(0)]; windowSet = true; if (!viewportSet) viewportFollows(); break;
        case 0x020C: c.winExt = [s(1) || 1, s(0) || 1]; windowSet = true; if (!viewportSet) viewportFollows(); break;
        case 0x020F: c.winOrg = [c.winOrg[0] + s(1), c.winOrg[1] + s(0)]; break;
        case 0x0410: c.winExt = [(c.winExt[0] * s(3)) / (s(2) || 1), (c.winExt[1] * s(1)) / (s(0) || 1)]; break;
        case 0x020D: c.viewOrg = [s(1), s(0)]; viewportSet = true; break;
        case 0x020E: c.viewExt = [s(1) || 1, s(0) || 1]; viewportSet = true; break;
        case 0x0211: c.viewOrg = [c.viewOrg[0] + s(1), c.viewOrg[1] + s(0)]; break;
        case 0x0412: c.viewExt = [(c.viewExt[0] * s(3)) / (s(2) || 1), (c.viewExt[1] * s(1)) / (s(0) || 1)]; break;
        case 0x0103: {
          // Only the scaled modes can follow the placeable box; the fixed ones are kept as the file says.
          const mode = u(0);
          c.mapMode = box || mode === 7 || mode === 8 || mode === 1 ? (mode === 7 ? 7 : 8) : mode;
          break;
        }
        case 0x0201: c.bkColor = painter.colour(r.u32(p)); break;
        case 0x0102: c.bkMode = u(0); break;
        case 0x0104: c.rop2 = u(0); break;
        case 0x0106: c.polyFill = u(0); break;
        case 0x0209: c.textColor = painter.colour(r.u32(p)); break;
        case 0x012E: c.textAlign = u(0); break;
        case 0x0214: painter.moveTo(s(1), s(0)); break;
        case 0x0213: painter.lineTo(s(1), s(0)); break;
        case 0x0415: painter.clipOut(painter.logicalRectPath(s(3), s(2), s(1), s(0))); break;
        case 0x0416: painter.clipTo(painter.logicalRectPath(s(3), s(2), s(1), s(0))); break;
        case 0x0220: break;
        case 0x0418: painter.figure(painter.ellipsePath(s(3), s(2), s(1), s(0))); break;
        case 0x041B: painter.rectangle(s(3), s(2), s(1), s(0)); break;
        case 0x061C: painter.roundRect(s(5), s(4), s(3), s(2), s(1), s(0)); break;
        case 0x0817: painter.arc('arc', [s(7), s(6), s(5), s(4)], s(3), s(2), s(1), s(0)); break;
        case 0x0830: painter.arc('chord', [s(7), s(6), s(5), s(4)], s(3), s(2), s(1), s(0)); break;
        case 0x081A: painter.arc('pie', [s(7), s(6), s(5), s(4)], s(3), s(2), s(1), s(0)); break;
        case 0x041F: {
          const [x, y] = [s(3), s(2)];
          const [px, py] = painter.device(x, y);
          painter.emit(`<rect x="${n(px)}" y="${n(py)}" width="${n(unitsPerPixel)}" height="${n(unitsPerPixel)}" fill="${hex(painter.colour(r.u32(p)))}"/>`);
          break;
        }
        case 0x0324:
        case 0x0325: {
          const count = u(0);
          r.need(p + 2, count * 4);
          const points = Array.from({ length: count }, (_, i) => [s(1 + i * 2), s(2 + i * 2)]);
          if (fn === 0x0324) painter.figure(painter.pointsPath(points, true));
          else painter.figure(painter.pointsPath(points, false), { fill: false });
          break;
        }
        case 0x0538: {
          const polys = u(0);
          const counts = Array.from({ length: polys }, (_, i) => u(1 + i));
          let k = 1 + polys;
          r.need(p + k * 2, counts.reduce((a, b) => a + b, 0) * 4);
          const d = counts.map((count) => {
            const points = Array.from({ length: count }, (_, i) => [s(k + i * 2), s(k + 1 + i * 2)]);
            k += count * 2;
            return painter.pointsPath(points, true);
          }).join('');
          painter.figure(d);
          break;
        }
        case 0x0521: {
          const count = u(0);
          const string = bytes.subarray(p + 2, p + 2 + count);
          const after = p + 2 + count + (count % 2);
          painter.text(r.i16(after + 2), r.i16(after), decodeText(string, c.font?.charset ?? 0));
          break;
        }
        case 0x0A32: {
          const y = s(0);
          const x = s(1);
          const count = u(2);
          const options = u(3);
          let q = p + 8;
          let rect = null;
          if (options & 6) { rect = [r.i16(q), r.i16(q + 2), r.i16(q + 4), r.i16(q + 6)]; q += 8; }
          r.need(q, count);
          const string = decodeText(bytes.subarray(q, q + count), c.font?.charset ?? 0);
          q += count + (count % 2);
          const dx = q + count * 2 <= end ? Array.from({ length: count }, (_, i) => r.i16(q + i * 2)) : null;
          painter.text(x, y, string, { dx: c.font?.charset >= 128 && c.font?.charset <= 136 ? null : dx, options, rect });
          break;
        }
        case 0x001E: painter.save(); break;
        case 0x0127: painter.restore(s(0)); break;
        case 0x012D: {
          const object = objects[u(0)];
          if (!object) break;
          painter.flush();
          if (object.kind === 'pen') c.pen = object;
          else if (object.kind === 'brush') c.brush = object;
          else if (object.kind === 'font') c.font = object;
          else if (object.kind === 'palette') c.palette = object.colours;
          else if (object.kind === 'region') painter.clipTo(painter.deviceRectPath(object.rects.map(([l, t, rr, b]) => [...painter.device(l, t), ...painter.device(rr, b)])), 5);
          break;
        }
        case 0x012C: {
          const object = objects[u(0)];
          if (object?.kind === 'region') painter.clipTo(painter.deviceRectPath(object.rects.map(([l, t, rr, b]) => [...painter.device(l, t), ...painter.device(rr, b)])), 5);
          else c.clip = null;
          break;
        }
        case 0x01F0: if (u(0) < objects.length) objects[u(0)] = null; break;
        case 0x02FA: place({ kind: 'pen', style: u(0) & 15, flags: u(0), width: s(1), color: painter.colour(r.u32(p + 6)) }); break;
        case 0x02FC: place({ kind: 'brush', style: u(0), color: painter.colour(r.u32(p + 2)), hatch: u(3) }); break;
        case 0x02FB: place(logFont(r, p, false)); break;
        case 0x00F7: {
          const count = u(1);
          place({ kind: 'palette', colours: Array.from({ length: count }, (_, i) => [r.u8(p + 4 + i * 4), r.u8(p + 5 + i * 4), r.u8(p + 6 + i * 4)]) });
          break;
        }
        case 0x06FF: place({ kind: 'region', rects: readRegion(r, p, end) }); break;
        case 0x0142: {
          const brush = { kind: 'brush', style: 5, color: [0, 0, 0] };
          try {
            const img = decodeDib(bytes, p + 4, { what: 'metafile picture' });
            const png = await encodePng(img);
            let text = '';
            for (let i = 0; i < png.length; i += 0x8000) text += String.fromCharCode(...png.subarray(i, i + 0x8000));
            Object.assign(brush, { image: `data:image/png;base64,${btoa(text)}`, imageWidth: img.width, imageHeight: img.height });
          } catch { brush.style = 0; brush.color = [128, 128, 128]; notes.push('Patterns inside the metafile that are damaged, shown grey'); }
          place(brush);
          break;
        }
        case 0x01F9: place({ kind: 'brush', style: 0, color: [128, 128, 128] }); painter.note('Old device-dependent patterns, shown grey'); break;
        case 0x0234: { const object = objects[u(0)]; if (object?.kind === 'palette') c.palette = object.colours; break; }
        case 0x061D: {
          const rop = r.u32(p);
          await painter.bitmap(bytes, 0, null, [s(5), s(4), s(3), s(2)], null, rop);
          break;
        }
        case 0x0B41:
        case 0x0940: {
          const rop = r.u32(p);
          const stretch = fn === 0x0B41;
          // Without a bitmap the record holds a spare word and nothing after the box.
          const withDib = stretch ? words > 14 : words > 12;
          if (stretch) {
            const [sh, sw, sy, sx, dh, dw, dy, dx] = [s(2), s(3), s(4), s(5), s(6), s(7), s(8), s(9)];
            const dibAt = p + 20;
            if (!withDib) await painter.bitmap(bytes, 0, null, [s(9 + 1), s(8 + 1), s(7 + 1), s(6 + 1)], null, rop);
            else await painter.bitmap(bytes, dibAt, null, [dx, dy, dw, dh], [sx, sy, sw, sh], rop);
          } else {
            const [sy, sx, h, w, dy, dx] = [s(2), s(3), s(4), s(5), s(6), s(7)];
            if (!withDib) await painter.bitmap(bytes, 0, null, [s(8), s(7), s(6), s(5)], null, rop);
            else await painter.bitmap(bytes, p + 16, null, [dx, dy, w, h], [sx, sy, w, h], rop);
          }
          break;
        }
        case 0x0F43: {
          const rop = r.u32(p);
          const [sh, sw, sy, sx, dh, dw, dy, dx] = [s(3), s(4), s(5), s(6), s(7), s(8), s(9), s(10)];
          await painter.bitmap(bytes, p + 22, null, [dx, dy, dw, dh], fromBottom(r, p + 22, [sx, sy, sw, sh]), rop);
          break;
        }
        case 0x0D33: {
          const [scans, start, ys, xs, h, w, yd, xd] = [u(1), u(2), s(3), s(4), s(5), s(6), s(7), s(8)];
          void scans; void start;
          await painter.bitmap(bytes, p + 18, null, [xd, yd, w, h], fromBottom(r, p + 18, [xs, ys, w, h]), 0x00CC0020);
          break;
        }
        case 0x0922:
        case 0x0B23: painter.note('Old device-dependent pictures, left out'); break;
        case 0x0228:
        case 0x012B: {
          const region = objects[u(0)];
          const brush = fn === 0x0228 ? objects[u(1)] : c.brush;
          if (region?.kind === 'region') {
            const saved = c.brush;
            if (brush?.kind === 'brush') c.brush = brush;
            painter.figure(region.rects.map(([l, t, rr, b]) => painter.logicalRectPath(l, t, rr, b)).join(''), { stroke: false });
            c.brush = saved;
          }
          break;
        }
        case 0x0429: painter.note('Region outlines, left out'); break;
        case 0x012A: painter.note('Areas inverted on the screen, left out'); break;
        case 0x0419:
        case 0x0548: painter.note('Flood fills, left out'); break;
        case 0x0626: break;
        default: break;
      }
    } catch (e) {
      if (!/damaged/.test(e.message)) throw e;
      notes.push('Records cut short inside the file, left out');
    }
    at = end;
  }
  if (!box && windowSet) {
    const w = Math.abs(painter.dc.winExt[0]);
    const h = Math.abs(painter.dc.winExt[1]);
    // Without a placeable header the size is a guess: twips for large windows, pixels otherwise.
    const unit = Math.max(w, h) > 3000 ? 1440 / 96 : 1;
    const [x0, y0] = painter.device(painter.dc.winOrg[0], painter.dc.winOrg[1]);
    const [x1, y1] = painter.device(painter.dc.winOrg[0] + painter.dc.winExt[0], painter.dc.winOrg[1] + painter.dc.winExt[1]);
    return painter.finish([Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)], [w / unit, h / unit]);
  }
  if (!box) {
    const b = painter.bounds;
    const w = b[2] - b[0];
    const h = b[3] - b[1];
    return painter.finish(null, [w, h]);
  }
  return painter.finish(box, [box[2] / unitsPerPixel, box[3] / unitsPerPixel]);
}

/** A source box as counted from the bottom of a bottom-up bitmap, as the DIB records count it, turned to rows from the top. */
function fromBottom(r, header, [x, y, w, h]) {
  const size = r.u32(header);
  const height = size === 12 ? r.i16(header + 6) : r.i32(header + 8);
  return height > 0 ? [x, height - y - Math.abs(h), w, h] : [x, y, w, h];
}

// EMF

function regionRects(r, at) {
  const count = r.u32(at + 8);
  const rects = [];
  for (let i = 0; i < Math.min(count, 1_000_000); i += 1) {
    const q = at + 32 + i * 16;
    rects.push([r.i32(q), r.i32(q + 4), r.i32(q + 8), r.i32(q + 12)]);
  }
  return rects;
}

function multiply([a, b, c, d, e, f], [g, h, i, j, k, l]) {
  return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
}

/** An EMF drawn as SVG; EMF+ drawing is shown through the plain records such files also carry. */
export async function readEmf(bytes) {
  const r = wmfReader(bytes);
  r.size = bytes.length;
  const notes = [];
  if (r.u32(0) !== 1) throw damaged('EMF');
  const headerSize = r.u32(4);
  const bounds = [r.i32(8), r.i32(12), r.i32(16), r.i32(20)];
  const frame = [r.i32(24), r.i32(28), r.i32(32), r.i32(36)];
  const devicePx = [r.i32(72) || 1024, r.i32(76) || 768];
  let deviceMm = [r.i32(80) || 320, r.i32(84) || 240];
  if (headerSize >= 108) {
    const micro = [r.i32(100), r.i32(104)];
    if (micro[0] > 0 && micro[1] > 0) deviceMm = [micro[0] / 1000, micro[1] / 1000];
  }
  const pxPerMm = [devicePx[0] / deviceMm[0], devicePx[1] / deviceMm[1]];
  if (!(pxPerMm[0] > 0 && pxPerMm[1] > 0 && Number.isFinite(pxPerMm[0]) && Number.isFinite(pxPerMm[1]))) throw damaged('EMF');
  // One pixel on a 96 dpi screen, in the reference device's pixels.
  const hairline = Math.max(pxPerMm[0], pxPerMm[1]) * (25.4 / 96);
  const painter = new Painter({ pxPerMm, hairline, notes });
  const objects = new Map();
  let plus = false;
  let plusOnly = false;
  let at = 0;
  let records = 0;
  while (at + 8 <= bytes.length) {
    records += 1;
    if (records > MAX_RECORDS) { notes.push('Records past the first two million, left out'); break; }
    const type = r.u32(at);
    const size = r.u32(at + 4);
    if (size < 8 || size % 4 || at + size > bytes.length) { notes.push('The end of the file, cut short, left out'); break; }
    if (type === 14) break;
    const p = at + 8;
    const end = at + size;
    const c = painter.dc;
    const pt = (k) => [r.i32(p + k), r.i32(p + k + 4)];
    const points32 = (from, count) => { r.need(from, count * 8); return Array.from({ length: count }, (_, i) => [r.i32(from + i * 8), r.i32(from + i * 8 + 4)]); };
    const points16 = (from, count) => { r.need(from, count * 4); return Array.from({ length: count }, (_, i) => [r.i16(from + i * 4), r.i16(from + i * 4 + 2)]); };
    try {
      switch (type) {
        case 1: break;
        case 2: case 85: {
          const count = r.u32(p + 16);
          const pts = type === 2 ? points32(p + 20, count) : points16(p + 20, count);
          if (pts.length) painter.figure(painter.beziersPath(pts[0], pts.slice(1)), { fill: false });
          break;
        }
        case 3: case 86: {
          const count = r.u32(p + 16);
          painter.figure(painter.pointsPath(type === 3 ? points32(p + 20, count) : points16(p + 20, count), true));
          break;
        }
        case 4: case 87: {
          const count = r.u32(p + 16);
          painter.figure(painter.pointsPath(type === 4 ? points32(p + 20, count) : points16(p + 20, count), false), { fill: false });
          break;
        }
        case 5: case 88: {
          const count = r.u32(p + 16);
          painter.bezierTo(type === 5 ? points32(p + 20, count) : points16(p + 20, count));
          break;
        }
        case 6: case 89: {
          const count = r.u32(p + 16);
          painter.polylineTo(type === 6 ? points32(p + 20, count) : points16(p + 20, count));
          break;
        }
        case 7: case 8: case 90: case 91: {
          const polys = r.u32(p + 16);
          const total = r.u32(p + 20);
          if (polys > 1_000_000) throw damaged('EMF');
          const counts = Array.from({ length: polys }, (_, i) => r.u32(p + 24 + i * 4));
          const from = p + 24 + polys * 4;
          const wide = type === 7 || type === 8;
          const pts = wide ? points32(from, total) : points16(from, total);
          let k = 0;
          const closed = type === 8 || type === 91;
          const d = counts.map((count) => { const part = pts.slice(k, k + count); k += count; return painter.pointsPath(part, closed); }).join('');
          painter.figure(d, { fill: closed });
          break;
        }
        case 9: c.winExt = [r.i32(p) || 1, r.i32(p + 4) || 1]; break;
        case 10: c.winOrg = pt(0); break;
        case 11: c.viewExt = [r.i32(p) || 1, r.i32(p + 4) || 1]; break;
        case 12: c.viewOrg = pt(0); break;
        case 13: break;
        case 15: {
          const [x, y] = pt(0);
          const [px, py] = painter.device(x, y);
          painter.emit(`<rect x="${n(px)}" y="${n(py)}" width="${n(hairline)}" height="${n(hairline)}" fill="${hex(painter.colour(r.u32(p + 8)))}"/>`);
          break;
        }
        case 17: c.mapMode = r.u32(p); break;
        case 18: c.bkMode = r.u32(p); break;
        case 19: c.polyFill = r.u32(p); break;
        case 20: c.rop2 = r.u32(p); break;
        case 22: c.textAlign = r.u32(p); break;
        case 24: c.textColor = painter.colour(r.u32(p)); break;
        case 25: c.bkColor = painter.colour(r.u32(p)); break;
        case 27: painter.flush(); painter.moveTo(...pt(0)); break;
        case 29: painter.clipOut(painter.logicalRectPath(r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12))); break;
        case 30: painter.clipTo(painter.logicalRectPath(r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12))); break;
        case 31: c.viewExt = [(c.viewExt[0] * r.i32(p)) / (r.i32(p + 4) || 1), (c.viewExt[1] * r.i32(p + 8)) / (r.i32(p + 12) || 1)]; break;
        case 32: c.winExt = [(c.winExt[0] * r.i32(p)) / (r.i32(p + 4) || 1), (c.winExt[1] * r.i32(p + 8)) / (r.i32(p + 12) || 1)]; break;
        case 33: painter.save(); break;
        case 34: painter.restore(r.i32(p)); break;
        case 35: c.xform = [r.f32(p), r.f32(p + 4), r.f32(p + 8), r.f32(p + 12), r.f32(p + 16), r.f32(p + 20)]; break;
        case 36: {
          const m = [r.f32(p), r.f32(p + 4), r.f32(p + 8), r.f32(p + 12), r.f32(p + 16), r.f32(p + 20)];
          const mode = r.u32(p + 24);
          if (mode === 1) c.xform = [1, 0, 0, 1, 0, 0];
          else if (mode === 2) c.xform = multiply(m, c.xform);
          else if (mode === 3) c.xform = multiply(c.xform, m);
          else if (mode === 4) c.xform = m;
          if (!c.xform.every(Number.isFinite)) c.xform = [1, 0, 0, 1, 0, 0];
          break;
        }
        case 37: {
          const id = r.u32(p);
          const object = id & 0x80000000 ? STOCK[id] : objects.get(id);
          if (!object) break;
          painter.flush();
          if (object.kind === 'pen') c.pen = object;
          else if (object.kind === 'brush') c.brush = object;
          else if (object.kind === 'font') c.font = object;
          break;
        }
        case 38: objects.set(r.u32(p), { kind: 'pen', style: r.u32(p + 4) & 15, flags: r.u32(p + 4), width: r.i32(p + 8), color: painter.colour(r.u32(p + 16)) }); break;
        case 39: objects.set(r.u32(p), { kind: 'brush', style: r.u32(p + 4), color: painter.colour(r.u32(p + 8)), hatch: r.u32(p + 12) }); break;
        case 40: objects.delete(r.u32(p)); break;
        case 41: {
          const [cx, cy] = pt(0);
          const radius = r.u32(p + 8);
          const start = (r.f32(p + 12) * Math.PI) / 180;
          const sweep = (r.f32(p + 16) * Math.PI) / 180;
          // Angles count counterclockwise with y upwards.
          const cubics = ellipseCubics(cx, cy, radius, radius, 0, -start, -sweep);
          const first = [cx + radius * Math.cos(start), cy - radius * Math.sin(start)];
          painter.lineTo(...first);
          const d = painter.cubicsPath(cubics, false, first);
          if (painter.path) painter.path.push(d.replace(/^M[^C]*/, '')); else painter.figure(d, { fill: false });
          if (cubics.length) c.pos = [cubics.at(-1).x, cubics.at(-1).y];
          break;
        }
        case 42: painter.figure(painter.ellipsePath(r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12))); break;
        case 43: painter.rectangle(r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12)); break;
        case 44: painter.roundRect(r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12), r.i32(p + 16), r.i32(p + 20)); break;
        case 45: case 46: case 47: case 55: {
          const box = [r.i32(p), r.i32(p + 4), r.i32(p + 8), r.i32(p + 12)];
          painter.arc({ 45: 'arc', 46: 'chord', 47: 'pie', 55: 'arcto' }[type], box, ...pt(16), ...pt(24));
          break;
        }
        case 48: { const object = objects.get(r.u32(p)); if (object?.kind === 'palette') c.palette = object.colours; break; }
        case 49: {
          const count = r.u16(p + 6);
          objects.set(r.u32(p), { kind: 'palette', colours: Array.from({ length: Math.min(count, 65536) }, (_, i) => [r.u8(p + 8 + i * 4), r.u8(p + 9 + i * 4), r.u8(p + 10 + i * 4)]) });
          break;
        }
        case 54: painter.lineTo(...pt(0)); break;
        case 56: case 92: {
          const count = r.u32(p + 16);
          const wide = type === 56;
          const pts = wide ? points32(p + 20, count) : points16(p + 20, count);
          const kinds = bytes.subarray(p + 20 + count * (wide ? 8 : 4), p + 20 + count * (wide ? 8 : 4) + count);
          for (let i = 0; i < count; i += 1) {
            const kind = kinds[i] & ~1;
            if (kind === 6) painter.moveTo(...pts[i]);
            else if (kind === 2) painter.lineTo(...pts[i]);
            else if (kind === 4 && i + 2 < count) { painter.bezierTo(pts.slice(i, i + 3)); i += 2; }
            if (kinds[i] & 1 && painter.path) painter.path.push('Z');
          }
          break;
        }
        case 57: c.clockwise = r.u32(p) === 2; break;
        case 59: painter.flush(); painter.path = []; break;
        case 60: painter.finished = painter.path; painter.path = null; break;
        case 61: if (painter.path) painter.path.push('Z'); break;
        case 62: case 63: case 64: {
          const d = (painter.finished ?? painter.path ?? []).join('');
          painter.finished = null;
          painter.path = null;
          if (d) painter.figure(d, { fill: type !== 64, stroke: type !== 62 });
          break;
        }
        case 65: case 66: break;
        case 67: {
          const d = (painter.finished ?? []).join('');
          painter.finished = null;
          if (d) painter.clipTo(d, r.u32(p) === 5 ? 5 : 1);
          break;
        }
        case 68: painter.path = null; painter.finished = null; break;
        case 70: {
          const length = r.u32(p);
          if (length >= 4 && r.u32(p + 4) === 0x2B464D45) {
            plus = true;
            // The first EMF+ record says whether the plain records draw the same.
            if (length >= 16 && r.u16(p + 8) === 0x4001) plusOnly = !(r.u16(p + 10) & 1);
          }
          break;
        }
        case 71: case 74: {
          const length = r.u32(p + 16);
          const brush = type === 71 ? objects.get(r.u32(p + 20)) ?? STOCK[r.u32(p + 20)] : c.brush;
          const rects = regionRects(r, p + (type === 71 ? 24 : 20));
          void length;
          const saved = c.brush;
          if (brush?.kind === 'brush') c.brush = brush;
          painter.figure(rects.map(([l, t, rr, b]) => painter.logicalRectPath(l, t, rr, b)).join(''), { stroke: false });
          c.brush = saved;
          break;
        }
        case 72: painter.note('Region outlines, left out'); break;
        case 73: painter.note('Areas inverted on the screen, left out'); break;
        case 75: {
          const length = r.u32(p);
          const mode = r.u32(p + 4);
          if (!length) { painter.flush(); c.clip = null; break; }
          const rects = regionRects(r, p + 8);
          if (mode === 5) c.clip = null;
          if (mode === 1 || mode === 5) painter.clipTo(painter.deviceRectPath(rects), mode);
          else if (mode === 4) painter.clipOut(painter.deviceRectPath(rects));
          else painter.note('Clipping that joins regions, shown unclipped');
          break;
        }
        case 76: case 77: case 81: case 80: case 114: case 116: {
          // Each kind of picture record lays its numbers out its own way.
          let box;
          let source;
          let rop = 0x00CC0020;
          let bmi;
          let bits;
          let options = {};
          const box4 = (k) => [r.i32(p + k), r.i32(p + k + 4), r.i32(p + k + 8), r.i32(p + k + 12)];
          if (type === 76) {
            const [x, y, w, h] = box4(16);
            rop = r.u32(p + 32);
            source = [r.i32(p + 36), r.i32(p + 40), w, h];
            bmi = r.u32(p + 76);
            bits = r.u32(p + 84);
            box = [x, y, w, h];
            if (!r.u32(p + 80)) bmi = 0;
          } else if (type === 77) {
            const [x, y, w, h] = box4(16);
            rop = r.u32(p + 32);
            bmi = r.u32(p + 76);
            bits = r.u32(p + 84);
            source = [r.i32(p + 36), r.i32(p + 40), r.i32(p + 92), r.i32(p + 96)];
            box = [x, y, w, h];
            if (!r.u32(p + 80)) bmi = 0;
          } else if (type === 81) {
            box = [r.i32(p + 16), r.i32(p + 20), r.i32(p + 64), r.i32(p + 68)];
            source = [r.i32(p + 24), r.i32(p + 28), r.i32(p + 32), r.i32(p + 36)];
            bmi = r.u32(p + 40);
            bits = r.u32(p + 48);
            rop = r.u32(p + 60);
          } else if (type === 80) {
            const w = r.i32(p + 32);
            const h = r.i32(p + 36);
            box = [r.i32(p + 16), r.i32(p + 20), w, h];
            source = [r.i32(p + 24), r.i32(p + 28), w, h];
            bmi = r.u32(p + 40);
            bits = r.u32(p + 48);
          } else {
            box = box4(16);
            const blend = r.u32(p + 32);
            source = [r.i32(p + 36), r.i32(p + 40), r.i32(p + 92), r.i32(p + 96)];
            bmi = r.u32(p + 76);
            bits = r.u32(p + 84);
            if (type === 114) options = { alpha: ((blend >>> 24) & 1) === 1, constant: (blend >>> 16) & 255 };
            else options = { transparent: colorref(blend) };
          }
          if (bmi && source && (type === 81 || type === 80)) source = fromBottom(r, at + bmi, source);
          await painter.bitmap(bytes, bmi ? at + bmi : 0, bmi ? at + bits : null, box, source, rop, options);
          break;
        }
        case 78: case 79: painter.note('Pictures drawn through masks or onto slanted boxes, left out'); break;
        case 82: objects.set(r.u32(p), logFont(r, p + 4, true)); break;
        case 83: case 84: {
          const string = await emrText(r, bytes, at, p + 28, type === 84, c.font);
          if (string) painter.text(string.x, string.y, string.text, string);
          break;
        }
        case 96: case 97: {
          const count = r.u32(p + 28);
          for (let i = 0; i < Math.min(count, 10000); i += 1) {
            const string = await emrText(r, bytes, at, p + 32 + i * 40, type === 97, c.font);
            if (string) painter.text(string.x, string.y, string.text, string);
          }
          break;
        }
        case 108: {
          const x = r.i32(p);
          const y = r.i32(p + 4);
          const count = r.u32(p + 8);
          const options = r.u32(p + 12);
          let q = p + 28;
          if (!(options & 0x100)) q += 16;
          const narrow = options & 0x200;
          r.need(q, count * (narrow ? 1 : 2));
          const text = narrow ? decodeText(bytes.subarray(q, q + count), c.font?.charset ?? 0) : String.fromCharCode(...Array.from({ length: count }, (_, i) => r.u16(q + i * 2)));
          if (options & 0x10) painter.note('Text kept as glyph numbers, left out');
          else painter.text(x, y, text, { options });
          break;
        }
        case 93: case 94: {
          const id = r.u32(p);
          const bmi = r.u32(p + 8);
          const bits = r.u32(p + 16);
          const brush = { kind: 'brush', style: 5, color: [128, 128, 128] };
          try {
            const img = decodeDib(bytes, at + bmi, { pixelsAt: at + bits, what: 'metafile picture' });
            if (type === 93) {
              // A pattern of one bit draws its zeros in the text colour and its ones in the background colour.
              for (let i = 0; i < img.data.length; i += 4) {
                const on = img.data[i] > 127;
                const colourOf = on ? c.bkColor : c.textColor;
                img.data[i] = colourOf[0]; img.data[i + 1] = colourOf[1]; img.data[i + 2] = colourOf[2]; img.data[i + 3] = 255;
              }
            }
            const png = await encodePng(img);
            let text = '';
            for (let i = 0; i < png.length; i += 0x8000) text += String.fromCharCode(...png.subarray(i, i + 0x8000));
            Object.assign(brush, { image: `data:image/png;base64,${btoa(text)}`, imageWidth: img.width, imageHeight: img.height });
          } catch { brush.style = 0; notes.push('Patterns inside the metafile that are damaged, shown grey'); }
          objects.set(id, brush);
          break;
        }
        case 95: {
          const id = r.u32(p);
          const style = r.u32(p + 20);
          const width = r.u32(p + 24);
          const brushStyle = r.u32(p + 28);
          const count = r.u32(p + 40);
          const dashes = count && count < 64 ? Array.from({ length: count }, (_, i) => r.u32(p + 44 + i * 4)) : null;
          objects.set(id, { kind: 'pen', style: brushStyle === 1 ? 5 : style & 15, flags: style, width: (style & 0x10000) ? width : 0, color: painter.colour(r.u32(p + 32)), dashes });
          break;
        }
        case 118: {
          const vertices = r.u32(p + 16);
          const count = r.u32(p + 20);
          const mode = r.u32(p + 24);
          if (vertices > 100_000 || count > 100_000) throw damaged('EMF');
          const vs = Array.from({ length: vertices }, (_, i) => {
            const q = p + 28 + i * 16;
            return { x: r.i32(q), y: r.i32(q + 4), colour: [r.u16(q + 8) >> 8, r.u16(q + 10) >> 8, r.u16(q + 12) >> 8] };
          });
          const from = p + 28 + vertices * 16;
          for (let k = 0; k < count; k += 1) {
            if (mode === 2) {
              const [a, b, cc] = [0, 1, 2].map((i) => vs[r.u32(from + k * 12 + i * 4)]).filter(Boolean);
              if (!cc) continue;
              const mean = [0, 1, 2].map((i) => Math.round((a.colour[i] + b.colour[i] + cc.colour[i]) / 3));
              painter.emit(`<path d="${painter.pointsPath([[a.x, a.y], [b.x, b.y], [cc.x, cc.y]], true)}" fill="${hex(mean)}"/>`);
            } else {
              const a = vs[r.u32(from + k * 8)];
              const b = vs[r.u32(from + k * 8 + 4)];
              if (!a || !b) continue;
              const id = `g${(painter.ids += 1)}`;
              const [x0, y0] = painter.device(a.x, a.y);
              const [x1, y1] = painter.device(b.x, b.y);
              const across = mode === 0;
              painter.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(x0)}" y1="${n(y0)}" x2="${n(across ? x1 : x0)}" y2="${n(across ? y0 : y1)}"><stop offset="0" stop-color="${hex(a.colour)}"/><stop offset="1" stop-color="${hex(b.colour)}"/></linearGradient>`);
              painter.emit(`<path d="${painter.logicalRectPath(a.x, a.y, b.x, b.y)}" fill="url(#${id})"/>`);
            }
          }
          break;
        }
        case 53: painter.note('Flood fills, left out'); break;
        default: break;
      }
    } catch (e) {
      if (!/damaged/.test(e.message)) throw e;
      notes.push('Records cut short inside the file, left out');
    }
    at = end;
  }
  painter.flush();
  if (plus && (plusOnly || painter.elements === 0)) notes.push('Drawing kept only as EMF+, which GRT does not read yet');
  // The frame, in hundredths of a millimetre, is the picture's own size.
  let box = null;
  let size = null;
  const fw = frame[2] - frame[0];
  const fh = frame[3] - frame[1];
  if (fw > 0 && fh > 0) {
    box = [(frame[0] / 100) * pxPerMm[0], (frame[1] / 100) * pxPerMm[1], (fw / 100) * pxPerMm[0], (fh / 100) * pxPerMm[1]];
    size = [(fw / 100 / 25.4) * 96, (fh / 100 / 25.4) * 96];
  } else if (bounds[2] > bounds[0] && bounds[3] > bounds[1]) {
    box = [bounds[0], bounds[1], bounds[2] - bounds[0] + 1, bounds[3] - bounds[1] + 1];
    size = [box[2] / hairline, box[3] / hairline];
  }
  return painter.finish(box, size);
}

/** The words of an EMR_EXTTEXTOUT, with the place, options and spacing they carry. */
async function emrText(r, bytes, recordAt, at, wide, font) {
  const x = r.i32(at);
  const y = r.i32(at + 4);
  const count = r.u32(at + 8);
  const offString = r.u32(at + 12);
  const options = r.u32(at + 16);
  const rect = [r.i32(at + 20), r.i32(at + 24), r.i32(at + 28), r.i32(at + 32)];
  const offDx = r.u32(at + 36);
  if (count > 1_000_000) throw damaged('EMF');
  if (options & 0x10) return null;
  const from = recordAt + offString;
  r.need(from, count * (wide ? 2 : 1));
  const text = wide ? String.fromCharCode(...Array.from({ length: count }, (_, i) => r.u16(from + i * 2))) : decodeText(bytes.subarray(from, from + count), font?.charset ?? 0);
  let dx = null;
  if (offDx && recordAt + offDx + count * 4 <= bytes.length) {
    // With ETO_PDY each character has an x and a y advance.
    const pairs = options & 0x2000;
    dx = Array.from({ length: count }, (_, i) => r.i32(recordAt + offDx + i * (pairs ? 8 : 4)));
  }
  const hasRect = rect[2] > rect[0] && rect[3] > rect[1];
  return { x, y, text, dx, options, rect: hasRect ? rect : null };
}
