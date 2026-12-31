/** AutoCAD DXF, written as text or in binary, drawn as SVG: lines, arcs, curves, text, solids, hatches and blocks, each file read as hostile. */

import { ellipseCubics } from './path.js';

/** More group pairs than this, and the file is refused. */
export const MAX_PAIRS = 20_000_000;
/** More drawn elements than this, and the rest is left out. */
export const MAX_DXF_ELEMENTS = 400_000;
/** Blocks inside blocks deeper than this are left out. */
const MAX_DEPTH = 16;
/** Entities visited, blocks counted each time they are placed, past which the rest is left out. */
const MAX_WORK = 2_000_000;
/** Bigger files are refused. */
export const MAX_DXF_BYTES = 256 * 1024 * 1024;

const damaged = () => new Error('This DXF file is damaged or cut short');

const BINARY = 'AutoCAD Binary DXF\r\n\x1a\x00';

/** Whether the bytes are a DXF, by its binary mark or its first group. */
export function isDxf(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 64));
  if (head.startsWith(BINARY)) return true;
  return /^\s*(999\s*\r?\n[^\n]*\r?\n\s*)?0\s*\r?\n\s*SECTION\s*\r?\n/.test(head) || /^\s*0\s*\r?\n\s*SECTION/.test(head);
}

/** The kind of value each group code carries in a binary DXF. */
function valueKind(code) {
  if ((code >= 0 && code <= 9) || code === 100 || code === 102 || code === 105 || code === 999 || (code >= 300 && code <= 309) || (code >= 320 && code <= 369) || (code >= 390 && code <= 399) || (code >= 410 && code <= 419) || (code >= 430 && code <= 439) || (code >= 470 && code <= 481) || (code >= 1000 && code <= 1009 && code !== 1004)) return 'string';
  if ((code >= 10 && code <= 59) || (code >= 110 && code <= 149) || (code >= 210 && code <= 239) || (code >= 460 && code <= 469) || (code >= 1010 && code <= 1059)) return 'double';
  if ((code >= 60 && code <= 79) || (code >= 170 && code <= 179) || (code >= 270 && code <= 289) || (code >= 370 && code <= 389) || (code >= 400 && code <= 409) || (code >= 1060 && code <= 1070)) return 'int16';
  if ((code >= 90 && code <= 99) || (code >= 420 && code <= 429) || (code >= 440 && code <= 449) || (code >= 450 && code <= 459) || code === 1071) return 'int32';
  if (code >= 160 && code <= 169) return 'int64';
  if (code >= 290 && code <= 299) return 'bool';
  if ((code >= 310 && code <= 319) || code === 1004) return 'binary';
  return 'string';
}

/** The group pairs of a binary DXF. */
function binaryPairs(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pairs = [];
  let at = BINARY.length;
  const latin = new TextDecoder('latin1');
  // Release 12 files give each code in one byte, 255 announcing two.
  let wide = bytes.length > at + 1 && bytes[at + 1] === 0;
  if (wide && latin.decode(bytes.subarray(at + 2, at + 9)) !== 'SECTION') wide = false;
  while (at < bytes.length) {
    if (pairs.length > MAX_PAIRS) throw new Error('This DXF file is too large to open');
    let code;
    if (wide) { if (at + 2 > bytes.length) break; code = v.getUint16(at, true); at += 2; } else {
      code = bytes[at++];
      if (code === 255) { if (at + 2 > bytes.length) break; code = v.getUint16(at, true); at += 2; }
    }
    const kind = valueKind(code);
    let value;
    if (kind === 'string') {
      const end = bytes.indexOf(0, at);
      if (end < 0) break;
      value = latin.decode(bytes.subarray(at, end));
      at = end + 1;
    } else if (kind === 'double') { if (at + 8 > bytes.length) break; value = v.getFloat64(at, true); at += 8; }
    else if (kind === 'int16') { if (at + 2 > bytes.length) break; value = v.getInt16(at, true); at += 2; }
    else if (kind === 'int32') { if (at + 4 > bytes.length) break; value = v.getInt32(at, true); at += 4; }
    else if (kind === 'int64') { if (at + 8 > bytes.length) break; value = Number(v.getBigInt64(at, true)); at += 8; }
    else if (kind === 'bool') { if (at + 1 > bytes.length) break; value = bytes[at]; at += 1; }
    else { const length = bytes[at] ?? 0; at += 1 + length; value = ''; }
    pairs.push([code, value]);
    if (code === 0 && value === 'EOF') break;
  }
  return pairs;
}

/** The group pairs of a DXF written as text, decoded as UTF-8 when it is valid and as its code page otherwise. */
function textPairs(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200_000));
    const page = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d+)/.exec(head)?.[1];
    const name = { 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' }[page] ?? 'windows-1252';
    text = new TextDecoder(name).decode(bytes);
  }
  const lines = text.split(/\r?\n|\r/);
  if (lines.length / 2 > MAX_PAIRS) throw new Error('This DXF file is too large to open');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code) || lines[i].trim() === '') {
      if (!pairs.length) throw damaged();
      break;
    }
    const raw = lines[i + 1];
    const kind = valueKind(code);
    const value = kind === 'string' || kind === 'binary' ? raw.replace(/\s+$/, '') : Number(raw.trim());
    pairs.push([code, kind === 'string' || kind === 'binary' ? value : Number.isFinite(value) ? value : 0]);
    if (code === 0 && raw.trim() === 'EOF') break;
  }
  return pairs;
}

/** AutoCAD's colour index, the 256 colours drawings name by number. */
const ACI = (() => {
  const base = [[0, 0, 0], [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [0, 0, 0], [128, 128, 128], [192, 192, 192]];
  const table = [...base];
  // Indexes 10 to 249: 24 hues, each in five lightnesses, full and half saturated.
  for (let i = 10; i < 250; i += 1) {
    const hue = Math.floor((i - 10) / 10) * 15;
    const step = (i - 10) % 10;
    const value = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][step];
    const saturation = step % 2 ? 0.5 : 1;
    const c = value * saturation;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = value - c;
    const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    table.push([r, g, b].map((v) => Math.round((v + m) * 255)));
  }
  for (const g of [51, 91, 132, 173, 214, 255]) table.push([g, g, g]);
  return table;
})();

const hex = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const n = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Number.isFinite(r) ? String(r) : '0';
};
const escape = (text) => String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** DXF's own escapes in text: %%c and friends, and \U+ codes. */
function plainText(value) {
  return String(value)
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%').replace(/%%[uUoO]/g, '');
}

/** MTEXT's formatting codes taken out, its paragraph marks kept as line breaks. */
function mtextLines(value) {
  let text = plainText(value);
  text = text.replace(/\\P/g, '\n').replace(/\\~/g, '\u00A0')
    .replace(/\\[fFhHwWqQaAcCtTpP][^;]*;/g, '').replace(/\\[lLoOkKxX]/g, '')
    .replace(/\\S([^;]*);/g, (_, s) => s.replace(/[#^]/, '/'))
    .replace(/\\\\/g, '\\').replace(/\\\{/g, '\u0001').replace(/\\\}/g, '\u0002').replace(/[{}]/g, '')
    .replace(/\u0001/g, '{').replace(/\u0002/g, '}');
  return text.split('\n');
}

/** A point of a B-spline, by de Boor's algorithm, weights included. */
function splinePoint(t, degree, knots, points, weights) {
  let span = degree;
  while (span < points.length - 1 && t >= knots[span + 1]) span += 1;
  const d = [];
  for (let j = 0; j <= degree; j += 1) {
    const p = points[span - degree + j];
    const w = weights?.[span - degree + j] ?? 1;
    d.push([p[0] * w, p[1] * w, w]);
  }
  for (let r = 1; r <= degree; r += 1) {
    for (let j = degree; j >= r; j -= 1) {
      const i = span - degree + j;
      const denominator = knots[i + degree - r + 1] - knots[i];
      const alpha = denominator ? (t - knots[i]) / denominator : 0;
      d[j] = [0, 1, 2].map((k) => (1 - alpha) * d[j - 1][k] + alpha * d[j][k]);
    }
  }
  const [x, y, w] = d[degree];
  return [x / (w || 1), y / (w || 1)];
}

/** The entities of a section or block, each as its type and its pairs. */
function entities(pairs, from, to) {
  const out = [];
  let current = null;
  for (let i = from; i < to; i += 1) {
    const [code, value] = pairs[i];
    if (code === 0) {
      current = { type: String(value).trim(), pairs: [] };
      out.push(current);
    } else if (current) current.pairs.push([code, value]);
  }
  return out;
}

const first = (e, code, fallback = 0) => {
  for (const [c, v] of e.pairs) if (c === code) return v;
  return fallback;
};
const all = (e, code) => e.pairs.filter(([c]) => c === code).map(([, v]) => v);

/**
 * A DXF drawing as SVG.
 * @param {Uint8Array} bytes
 * @returns {{svg: string, width: number, height: number, notes: string[]}} width and height in pixels at 96 dpi
 */
export function readDxf(bytes) {
  if (bytes.length > MAX_DXF_BYTES) throw new Error('This DXF file is too large to open');
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, BINARY.length));
  const pairs = head === BINARY ? binaryPairs(bytes) : textPairs(bytes);
  const notes = [];
  const note = (text) => { if (!notes.includes(text)) notes.push(text); };
  // Sections by name.
  const sections = {};
  for (let i = 0; i < pairs.length; i += 1) {
    if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION' && pairs[i + 1]?.[0] === 2) {
      const name = String(pairs[i + 1][1]).trim();
      let end = i + 2;
      while (end < pairs.length && !(pairs[end][0] === 0 && pairs[end][1] === 'ENDSEC')) end += 1;
      sections[name] = [i + 2, end];
      i = end;
    }
  }
  if (!sections.ENTITIES && !sections.BLOCKS) throw new Error('This DXF file has no drawing in it');
  // Units for the drawing's size; most drawings without them are in millimetres.
  let units = 4;
  if (sections.HEADER) {
    const [a, b] = sections.HEADER;
    for (let i = a; i < b - 1; i += 1) if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS') units = Number(pairs[i + 1][1]) || 4;
  }
  const mmPerUnit = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 14: 100 }[units] ?? 1;
  // Layers, with their colours and whether they are shown.
  const layers = new Map();
  if (sections.TABLES) {
    for (const e of entities(pairs, ...sections.TABLES)) {
      if (e.type !== 'LAYER') continue;
      const colour = Number(first(e, 62, 7));
      const flags = Number(first(e, 70, 0));
      layers.set(String(first(e, 2, '0')), { colour: Math.abs(colour), shown: colour >= 0 && !(flags & 1), rgb: first(e, 420, null), weight: Number(first(e, 370, -3)), type: String(first(e, 6, '')).toUpperCase() });
    }
  }
  const blocks = new Map();
  if (sections.BLOCKS) {
    let current = null;
    for (const e of entities(pairs, ...sections.BLOCKS)) {
      if (e.type === 'BLOCK') { current = { name: String(first(e, 2, '')), base: [Number(first(e, 10)), Number(first(e, 20))], items: [] }; blocks.set(current.name, current); } else if (e.type === 'ENDBLK') current = null;
      else if (current) current.items.push(e);
    }
  }

  const parts = [];
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (x, y) => {
    // Points past a billion units are nonsense, and would make the drawing a speck.
    if (!(Math.abs(x) < 1e9) || !(Math.abs(y) < 1e9)) return;
    if (x < bounds[0]) bounds[0] = x;
    if (y < bounds[1]) bounds[1] = y;
    if (x > bounds[2]) bounds[2] = x;
    if (y > bounds[3]) bounds[3] = y;
  };
  let full = false;
  let work = 0;
  const emit = (element) => {
    if (parts.length >= MAX_DXF_ELEMENTS) { if (!full) note('Drawing past its first 400,000 shapes, left out'); full = true; return; }
    parts.push(element);
  };

  /** Colour and line of an entity, its layer's when it says BYLAYER, its block's when BYBLOCK. */
  const style = (e, inherited) => {
    const layerName = String(first(e, 8, '0'));
    const layer = layers.get(layerName) ?? { colour: 7, shown: true, rgb: null, weight: -3, type: '' };
    let colour = Number(first(e, 62, 256));
    const rgb = first(e, 420, null);
    let paint;
    if (rgb !== null && colour !== 256 && colour !== 0) paint = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
    else if (colour === 0) paint = inherited?.paint ?? [0, 0, 0];
    // Layer 0 inside a block takes the colour of the insert.
    else if (colour === 256 && layerName === '0' && inherited) paint = inherited.paint;
    else {
      if (colour === 256) {
        if (layer.rgb !== null) paint = [(layer.rgb >> 16) & 255, (layer.rgb >> 8) & 255, layer.rgb & 255];
        colour = layer.colour;
      }
      // White on a dark screen is black on paper.
      paint = paint ?? (colour === 7 || colour === 255 ? [0, 0, 0] : ACI[colour] ?? [0, 0, 0]);
    }
    let weight = Number(first(e, 370, -1));
    if (weight === -1) weight = layer.weight;
    if (weight === -2) weight = inherited?.weight ?? -3;
    let type = String(first(e, 6, 'BYLAYER')).toUpperCase();
    if (type === 'BYLAYER') type = layer.type;
    else if (type === 'BYBLOCK') type = inherited?.type ?? '';
    return { paint, weight, type, shown: layer.shown || (layerName === '0' && !!inherited), dash: /DASH|HIDDEN/.test(type) ? 'dash' : /DOT/.test(type) ? 'dot' : /CENT|PHANTOM/.test(type) ? 'centre' : null };
  };

  const stroke = (s, scale) => {
    const width = s.weight > 0 ? (s.weight / 100) / mmPerUnit : 0;
    const dash = s.dash === 'dash' ? `6 3` : s.dash === 'dot' ? '1 3' : s.dash === 'centre' ? '12 3 3 3' : null;
    const base = width > 0 ? ` stroke-width="${n(width * scale)}"` : ' stroke-width="1" vector-effect="non-scaling-stroke"';
    return ` stroke="${hex(s.paint)}"${base}${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"`;
  };

  /** Draws the entities, moved by a transform of a block's insertion. */
  const draw = (list, m, depth, inherited) => {
    const at = (x, y) => {
      const px = m[0] * x + m[2] * y + m[4];
      const py = m[1] * x + m[3] * y + m[5];
      grow(px, py);
      return `${n(px)} ${n(-py)}`;
    };
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    for (let k = 0; k < list.length && !full; k += 1) {
      const e = list[k];
      if ((work += 1) > MAX_WORK) { note('Drawing too complex, shown in part'); full = true; break; }
      const s = style(e, inherited);
      if (!s.shown) continue;
      const line = stroke(s, scale);
      switch (e.type) {
        case 'LINE':
          emit(`<path d="M${at(first(e, 10), first(e, 20))}L${at(first(e, 11), first(e, 21))}" fill="none"${line}/>`);
          break;
        case 'POINT':
          emit(`<path d="M${at(first(e, 10), first(e, 20))}h0" fill="none"${line} stroke-width="2"/>`);
          break;
        case 'CIRCLE':
        case 'ARC':
        case 'ELLIPSE': {
          const cx = Number(first(e, 10));
          const cy = Number(first(e, 20));
          let cubics;
          if (e.type === 'ELLIPSE') {
            const mx = Number(first(e, 11));
            const my = Number(first(e, 21));
            const ratio = Number(first(e, 40, 1));
            const a0 = Number(first(e, 41, 0));
            let a1 = Number(first(e, 42, 2 * Math.PI));
            if (a1 <= a0) a1 += 2 * Math.PI;
            cubics = ellipseCubics(cx, cy, Math.hypot(mx, my), Math.hypot(mx, my) * ratio, Math.atan2(my, mx), a0, a1 - a0);
          } else {
            const r = Number(first(e, 40));
            const a0 = e.type === 'ARC' ? (Number(first(e, 50)) * Math.PI) / 180 : 0;
            let a1 = e.type === 'ARC' ? (Number(first(e, 51)) * Math.PI) / 180 : 2 * Math.PI;
            if (a1 <= a0) a1 += 2 * Math.PI;
            cubics = ellipseCubics(cx, cy, r, r, 0, a0, a1 - a0);
          }
          if (!cubics.length) break;
          let d = `M${at(...startOf(cubics, cx, cy, e, first))}`;
          for (const c of cubics) d += `C${at(c.x1, c.y1)} ${at(c.x2, c.y2)} ${at(c.x, c.y)}`;
          emit(`<path d="${d}${e.type === 'CIRCLE' ? 'Z' : ''}" fill="none"${line}/>`);
          break;
        }
        case 'LWPOLYLINE':
        case 'POLYLINE': {
          let vertices;
          if (e.type === 'LWPOLYLINE') {
            vertices = [];
            let current = null;
            for (const [code, value] of e.pairs) {
              if (code === 10) { current = { x: Number(value), y: 0, bulge: 0 }; vertices.push(current); } else if (code === 20 && current) current.y = Number(value);
              else if (code === 42 && current) current.bulge = Number(value);
            }
          } else {
            vertices = [];
            while (list[k + 1]?.type === 'VERTEX') {
              k += 1;
              const v = list[k];
              if (Number(first(v, 70, 0)) & 16) continue;
              vertices.push({ x: Number(first(v, 10)), y: Number(first(v, 20)), bulge: Number(first(v, 42, 0)) });
            }
            if (list[k + 1]?.type === 'SEQEND') k += 1;
          }
          const closed = (Number(first(e, 70, 0)) & 1) === 1;
          if (vertices.length < 2) break;
          const d = polylinePath(vertices, closed, at);
          const width = Number(first(e, 43, 0));
          const wide = width > 0 ? ` stroke-width="${n(width * scale)}"` : '';
          emit(`<path d="${d}" fill="none"${wide ? line.replace(/ stroke-width="[^"]*"( vector-effect="[^"]*")?/, wide) : line}/>`);
          break;
        }
        case 'SPLINE': {
          const degree = Number(first(e, 71, 3));
          const knots = all(e, 40).map(Number);
          const xs = all(e, 10).map(Number);
          const ys = all(e, 20).map(Number);
          const weights = all(e, 41).map(Number);
          const points = xs.map((x, i) => [x, ys[i] ?? 0]);
          const fits = all(e, 11).map(Number).map((x, i) => [x, Number(all(e, 21)[i] ?? 0)]);
          let samples = [];
          if (points.length > degree && knots.length === points.length + degree + 1 && degree >= 1 && degree <= 10) {
            const lo = knots[degree];
            const hi = knots[points.length];
            const count = Math.min(2000, points.length * 12);
            for (let i = 0; i <= count; i += 1) samples.push(splinePoint(lo + ((hi - lo) * i) / count, degree, knots, points, weights.length === points.length ? weights : null));
          } else if (fits.length >= 2) samples = fits;
          else samples = points;
          if (samples.length < 2) break;
          emit(`<path d="M${samples.map(([x, y]) => at(x, y)).join('L')}${Number(first(e, 70, 0)) & 1 ? 'Z' : ''}" fill="none"${line}/>`);
          break;
        }
        case 'SOLID':
        case 'TRACE':
        case '3DFACE': {
          const corners = [[first(e, 10), first(e, 20)], [first(e, 11), first(e, 21)], [first(e, 12), first(e, 22)], [first(e, 13, first(e, 12)), first(e, 23, first(e, 22))]];
          // A solid's third and fourth corners are given crosswise.
          const order = e.type === '3DFACE' ? [0, 1, 2, 3] : [0, 1, 3, 2];
          const d = `M${order.map((i) => at(...corners[i])).join('L')}Z`;
          emit(e.type === '3DFACE' ? `<path d="${d}" fill="none"${line}/>` : `<path d="${d}" fill="${hex(s.paint)}" stroke="none"/>`);
          break;
        }
        case 'TEXT':
        case 'ATTRIB':
        case 'MTEXT': {
          const height = Math.abs(Number(first(e, 40, 2.5))) * scale;
          if (!height) break;
          const raw = e.type === 'MTEXT' ? [...all(e, 3), first(e, 1, '')].join('') : first(e, 1, '');
          if (e.type === 'ATTRIB' && Number(first(e, 70, 0)) & 1) break;
          const lines = e.type === 'MTEXT' ? mtextLines(raw) : [plainText(raw)];
          let x = Number(first(e, 10));
          let y = Number(first(e, 20));
          let anchor = 'start';
          let baseline = 0;
          let angle = Number(first(e, 50, 0));
          if (e.type === 'MTEXT') {
            const attach = Number(first(e, 71, 1));
            anchor = ['start', 'middle', 'end'][(attach - 1) % 3] ?? 'start';
            const row = Math.floor((attach - 1) / 3);
            // Top, middle or bottom of all the lines.
            baseline = row === 0 ? height : row === 1 ? height / 2 - ((lines.length - 1) * height * 1.6) / 2 : -(lines.length - 1) * height * 1.6;
            if (first(e, 11, null) !== null) angle = (Math.atan2(Number(first(e, 21)), Number(first(e, 11))) * 180) / Math.PI;
          } else {
            const h = Number(first(e, 72, 0));
            const v = Number(first(e, 73, 0));
            if ((h || v) && first(e, 11, null) !== null) { x = Number(first(e, 11)); y = Number(first(e, 21)); }
            anchor = h === 1 || h === 4 ? 'middle' : h === 2 ? 'end' : 'start';
            baseline = v === 3 ? height : v === 2 ? height / 2 : 0;
          }
          const [px, py] = at(x, y).split(' ').map(Number);
          const rotation = -(angle + (Math.atan2(m[1], m[0]) * 180) / Math.PI);
          const size = height / 0.72;
          const spans = lines.map((t, i) => `<tspan x="${n(px)}" dy="${i ? n(height * 1.6) : n(baseline)}">${escape(t)}</tspan>`).join('');
          emit(`<text x="${n(px)}" y="${n(py)}" font-family="sans-serif" font-size="${n(size)}" fill="${hex(s.paint)}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${rotation ? ` transform="rotate(${n(rotation)} ${n(px)} ${n(py)})"` : ''} xml:space="preserve">${spans}</text>`);
          grow(x + (height * raw.length * 0.6) / scale, y + height);
          break;
        }
        case 'INSERT':
        case 'DIMENSION': {
          const block = blocks.get(String(first(e, 2, '')));
          if (!block) break;
          if (depth >= MAX_DEPTH) { note('Blocks inside blocks past sixteen levels, left out'); break; }
          const sx = e.type === 'INSERT' ? Number(first(e, 41, 1)) : 1;
          const sy = e.type === 'INSERT' ? Number(first(e, 42, sx)) : 1;
          const rotation = e.type === 'INSERT' ? (Number(first(e, 50, 0)) * Math.PI) / 180 : 0;
          const columns = Math.max(1, Math.min(100, Number(first(e, 70, 1)) || 1));
          const rows = Math.max(1, Math.min(100, Number(first(e, 71, 1)) || 1));
          const dx = Number(first(e, 44, 0));
          const dy = Number(first(e, 45, 0));
          const ix = e.type === 'INSERT' ? Number(first(e, 10)) : 0;
          const iy = e.type === 'INSERT' ? Number(first(e, 20)) : 0;
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < columns; c += 1) {
              const cos = Math.cos(rotation);
              const sin = Math.sin(rotation);
              const ox = ix + cos * c * dx - sin * r * dy;
              const oy = iy + sin * c * dx + cos * r * dy;
              // Block coordinates from its base point, scaled, turned, then placed, then the parent's transform.
              const local = [cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0];
              local[4] = ox - (local[0] * block.base[0] + local[2] * block.base[1]);
              local[5] = oy - (local[1] * block.base[0] + local[3] * block.base[1]);
              const combined = [
                m[0] * local[0] + m[2] * local[1], m[1] * local[0] + m[3] * local[1],
                m[0] * local[2] + m[2] * local[3], m[1] * local[2] + m[3] * local[3],
                m[0] * local[4] + m[2] * local[5] + m[4], m[1] * local[4] + m[3] * local[5] + m[5],
              ];
              draw(block.items, combined, depth + 1, s);
            }
          }
          // The attributes that follow an insert are drawn where they are.
          while (list[k + 1]?.type === 'ATTRIB') { k += 1; draw([list[k]], m, depth, s); }
          if (list[k + 1]?.type === 'SEQEND') k += 1;
          break;
        }
        case 'HATCH': {
          const d = hatchPath(e, at);
          if (!d) break;
          const solid = Number(first(e, 70, 0)) === 1;
          emit(`<path d="${d}" fill="${hex(s.paint)}"${solid ? '' : ' fill-opacity="0.35"'} fill-rule="evenodd" stroke="none"/>`);
          if (!solid) note('Hatch patterns, shown as a light fill');
          break;
        }
        case 'LEADER': {
          const xs = all(e, 10).map(Number);
          const ys = all(e, 20).map(Number);
          if (xs.length >= 2) emit(`<path d="M${xs.map((x, i) => at(x, ys[i] ?? 0)).join('L')}" fill="none"${line}/>`);
          break;
        }
        case 'VIEWPORT': case 'ATTDEF': case 'SEQEND': case 'VERTEX': case 'ENDBLK': case 'BLOCK': break;
        case 'IMAGE': case 'OLE2FRAME': case 'WIPEOUT': note('Pictures and objects linked or embedded in the drawing, left out'); break;
        case '3DSOLID': case 'BODY': case 'REGION': case 'MESH': case 'SURFACE': note('Solids and surfaces kept in ACIS form, left out'); break;
        default: if (e.type) note(`${e.type.charAt(0)}${e.type.slice(1).toLowerCase()} objects, left out`);
      }
    }
  };
  if (sections.ENTITIES) draw(entities(pairs, ...sections.ENTITIES), [1, 0, 0, 1, 0, 0], 0, null);
  if (!parts.length) note('Nothing drawn in model space');
  let [x0, y0, x1, y1] = bounds;
  if (x0 > x1) [x0, y0, x1, y1] = [0, 0, 100, 100];
  const w = Math.max(x1 - x0, 1e-6);
  const h = Math.max(y1 - y0, 1e-6);
  const margin = Math.max(w, h) * 0.02;
  // The size on paper from the drawing's units, kept within a page or two.
  let width = ((w + 2 * margin) * mmPerUnit * 96) / 25.4;
  let height = ((h + 2 * margin) * mmPerUnit * 96) / 25.4;
  const fit = Math.min(4000 / Math.max(width, height), Math.max(1, 200 / Math.max(width, height)));
  width *= fit;
  height *= fit;
  if (!Number.isFinite(width) || !Number.isFinite(height)) [width, height] = [400, 400];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="${n(x0 - margin)} ${n(-y1 - margin)} ${n(w + 2 * margin)} ${n(h + 2 * margin)}">${parts.join('')}</svg>`;
  return { svg, width, height, notes };
}

/** Where a circle, arc or ellipse starts: the point before its first curve. */
function startOf(cubics, cx, cy, e, first) {
  if (e.type === 'CIRCLE') return [cubics.at(-1).x, cubics.at(-1).y];
  if (e.type === 'ARC') {
    const r = Number(first(e, 40));
    const a0 = (Number(first(e, 50)) * Math.PI) / 180;
    return [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
  }
  const mx = Number(first(e, 11));
  const my = Number(first(e, 21));
  const ratio = Number(first(e, 40, 1));
  const a0 = Number(first(e, 41, 0));
  const major = Math.hypot(mx, my);
  const phi = Math.atan2(my, mx);
  const ex = major * Math.cos(a0);
  const ey = major * ratio * Math.sin(a0);
  return [cx + ex * Math.cos(phi) - ey * Math.sin(phi), cy + ex * Math.sin(phi) + ey * Math.cos(phi)];
}

/** A polyline with bulges, each bulge an arc whose tangent of a quarter of its angle it gives. */
function polylinePath(vertices, closed, at) {
  let d = `M${at(vertices[0].x, vertices[0].y)}`;
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    if (!a.bulge) { d += `L${at(b.x, b.y)}`; continue; }
    const angle = 4 * Math.atan(a.bulge);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (!chord) continue;
    const radius = chord / (2 * Math.sin(Math.abs(angle) / 2));
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const offset = Math.sqrt(Math.max(0, radius * radius - (chord / 2) ** 2)) * Math.sign(a.bulge) * (Math.abs(angle) > Math.PI ? -1 : 1);
    const cx = mx - (offset * (b.y - a.y)) / chord;
    const cy = my + (offset * (b.x - a.x)) / chord;
    const start = Math.atan2(a.y - cy, a.x - cx);
    for (const c of ellipseCubics(cx, cy, radius, radius, 0, start, angle)) d += `C${at(c.x1, c.y1)} ${at(c.x2, c.y2)} ${at(c.x, c.y)}`;
  }
  return d + (closed ? 'Z' : '');
}

/** A hatch's boundaries: polylines and edges of lines and arcs. */
function hatchPath(e, at) {
  const p = e.pairs;
  let i = p.findIndex(([c]) => c === 91);
  if (i < 0) return '';
  const loops = Math.min(Number(p[i][1]), 10000);
  i += 1;
  let d = '';
  for (let loop = 0; loop < loops && i < p.length; loop += 1) {
    while (i < p.length && p[i][0] !== 92) i += 1;
    if (i >= p.length) break;
    const kind = Number(p[i][1]);
    i += 1;
    const take = (code) => { while (i < p.length && p[i][0] !== code) i += 1; const v = p[i]?.[1]; i += 1; return Number(v); };
    if (kind & 2) {
      const bulges = take(72);
      take(73);
      const count = Math.min(take(93), 100000);
      const vertices = [];
      for (let k = 0; k < count && i < p.length; k += 1) {
        const x = take(10);
        const y = take(20);
        let bulge = 0;
        if (bulges && p[i]?.[0] === 42) { bulge = Number(p[i][1]); i += 1; }
        vertices.push({ x, y, bulge });
      }
      if (vertices.length >= 2) d += polylinePath(vertices, true, at);
    } else {
      const edges = Math.min(take(93), 100000);
      let part = '';
      for (let k = 0; k < edges && i < p.length; k += 1) {
        const type = take(72);
        if (type === 1) {
          const [x0, y0, x1, y1] = [take(10), take(20), take(11), take(21)];
          part += `${part ? 'L' : 'M'}${at(x0, y0)}L${at(x1, y1)}`;
        } else if (type === 2) {
          const [cx, cy, r, a0, a1, ccw] = [take(10), take(20), take(40), take(50), take(51), take(73)];
          const s = (a0 * Math.PI) / 180;
          let sweep = ((a1 - a0) * Math.PI) / 180;
          if (sweep <= 0) sweep += 2 * Math.PI;
          const start = ccw ? s : -s;
          const turn = ccw ? sweep : -sweep;
          part += `${part ? 'L' : 'M'}${at(cx + r * Math.cos(start), cy + r * Math.sin(start))}`;
          for (const c of ellipseCubics(cx, cy, r, r, 0, start, turn)) part += `C${at(c.x1, c.y1)} ${at(c.x2, c.y2)} ${at(c.x, c.y)}`;
        } else {
          // Elliptic arcs and splines in a boundary are drawn as the straight line across them.
          const x = take(10);
          const y = take(20);
          part += `${part ? 'L' : 'M'}${at(x, y)}`;
        }
      }
      if (part) d += `${part}Z`;
    }
  }
  return d;
}
