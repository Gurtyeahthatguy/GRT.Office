/** Encapsulated PostScript: read through the preview it carries, since GRT runs no PostScript, and written from a page of primitives. */

import { decodeTiff } from './raster.js';
import { readWmf } from './metafile-read.js';
import { compress, encodeTiff } from './encode.js';
import { pathSegments, ellipseCubics } from './path.js';

const damaged = () => new Error('This EPS file is damaged or cut short');

/** Whether the bytes are EPS, plain or with a binary header. */
export function isEps(bytes) {
  if (bytes.length >= 30 && bytes[0] === 0xC5 && bytes[1] === 0xD0 && bytes[2] === 0xD3 && bytes[3] === 0xC6) return true;
  return new TextDecoder('latin1').decode(bytes.subarray(0, 40)).startsWith('%!PS-Adobe');
}

/** The box a PostScript text gives, in points, from its comments; at the end if it says so. */
function boundingBox(text) {
  const find = (name) => {
    const all = [...text.matchAll(new RegExp(`^%%${name}:[ \\t]*([^\\r\\n]*)`, 'gm'))].map((m) => m[1].trim()).filter((v) => v !== '(atend)');
    const value = all[0];
    if (!value) return null;
    const numbers = value.split(/\s+/).map(Number);
    return numbers.length === 4 && numbers.every(Number.isFinite) && numbers[2] > numbers[0] && numbers[3] > numbers[1] ? numbers : null;
  };
  return find('HiResBoundingBox') ?? find('BoundingBox');
}

/** The EPSI preview of hexadecimal lines in comments, as pixels; a zero is white. */
function epsiPreview(text) {
  const head = /^%%BeginPreview:[ \t]*(\d+)[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+)/m.exec(text);
  if (!head) return null;
  const [width, height, depth] = [Number(head[1]), Number(head[2]), Number(head[3])];
  if (!width || !height || ![1, 2, 4, 8].includes(depth) || width * height > 16_000_000) return null;
  const end = text.indexOf('%%EndPreview', head.index);
  const body = text.slice(head.index + head[0].length, end < 0 ? text.length : end);
  const hex = body.replace(/^%/gm, '').replace(/[^0-9a-fA-F]/g, '');
  const stride = Math.ceil((width * depth) / 8);
  if (hex.length < stride * height * 2) return null;
  const data = new Uint8ClampedArray(width * height * 4);
  const max = (1 << depth) - 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const bit = x * depth;
      const byte = parseInt(hex.substr((y * stride + (bit >> 3)) * 2, 2), 16);
      const v = (byte >> (8 - depth - (bit & 7))) & max;
      const g = Math.round(255 - (v * 255) / max);
      const o = (y * width + x) * 4;
      data[o] = g; data[o + 1] = g; data[o + 2] = g; data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * An EPS file read for showing: its box in points, and the preview it carries as pixels or SVG.
 * @returns {Promise<{box: ?number[], pixels?: object, svg?: string, notes: string[]}>}
 */
export async function readEps(bytes) {
  const notes = ['PostScript, shown through the preview the file carries; GRT runs no PostScript'];
  let text;
  let tiff = null;
  let wmf = null;
  if (bytes[0] === 0xC5 && bytes[1] === 0xD0) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const part = (at) => {
      const start = v.getUint32(at, true);
      const length = v.getUint32(at + 4, true);
      if (!length) return null;
      if (start + length > bytes.length || start < 30) throw damaged();
      return bytes.subarray(start, start + length);
    };
    const ps = part(4);
    if (!ps) throw damaged();
    text = new TextDecoder('latin1').decode(ps.subarray(0, Math.min(ps.length, 64 * 1024 * 1024)));
    wmf = part(12);
    tiff = part(20);
  } else text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024 * 1024)));
  const box = boundingBox(text);
  if (tiff) {
    try { return { box, pixels: await decodeTiff(tiff), notes }; } catch { notes.push('The TIFF preview inside the file, damaged'); }
  }
  if (wmf) {
    try { const drawing = await readWmf(wmf); return { box, svg: drawing.svg, notes: [...notes, ...drawing.notes] }; } catch { notes.push('The WMF preview inside the file, damaged'); }
  }
  const pixels = epsiPreview(text);
  if (pixels) return { box, pixels, notes };
  return { box, notes: ['PostScript without a preview, shown as a frame of its size; GRT runs no PostScript'] };
}

/** A frame the size of the box, for an EPS that carries no preview. */
export function epsPlaceholder(box) {
  const w = box ? box[2] - box[0] : 100;
  const h = box ? box[3] - box[1] : 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect x="0.5" y="0.5" width="${Math.max(w - 1, 1)}" height="${Math.max(h - 1, 1)}" fill="#f4f4f4" stroke="#999999"/><path d="M0 0L${w} ${h}M${w} 0L0 ${h}" stroke="#cccccc"/><text x="${w / 2}" y="${h / 2}" font-family="sans-serif" font-size="${Math.max(6, Math.min(w, h) / 8)}" text-anchor="middle" dominant-baseline="middle" fill="#555555">EPS</text></svg>`;
}

// Writing

/** Bytes as ASCII85, in lines PostScript reads, ending with its mark. */
function ascii85(bytes) {
  let out = '';
  let line = 0;
  const put = (s) => {
    out += s;
    line += s.length;
    if (line >= 75) { out += '\n'; line = 0; }
  };
  for (let i = 0; i < bytes.length; i += 4) {
    const chunk = [bytes[i], bytes[i + 1] ?? 0, bytes[i + 2] ?? 0, bytes[i + 3] ?? 0];
    let value = ((chunk[0] << 24) | (chunk[1] << 16) | (chunk[2] << 8) | chunk[3]) >>> 0;
    const count = Math.min(4, bytes.length - i);
    if (value === 0 && count === 4) { put('z'); continue; }
    const digits = [];
    for (let k = 0; k < 5; k += 1) { digits.unshift(String.fromCharCode(33 + (value % 85))); value = Math.floor(value / 85); }
    put(digits.slice(0, count + 1).join(''));
  }
  return `${out}~>`;
}

const number = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Number.isFinite(r) ? String(r) : '0';
};
const rgb = (value, fallback) => {
  const h = String(value ?? '').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  if (!value || value === 'none' || !/^[0-9a-f]{6}$/i.test(full)) return fallback;
  return [0, 2, 4].map((i) => number(parseInt(full.slice(i, i + 2), 16) / 255)).join(' ');
};

/** A string for PostScript in Latin-1, other letters as a question mark. */
function psString(text, losses) {
  let out = '(';
  for (const c of text) {
    const code = c.codePointAt(0);
    if (code === 0x28 || code === 0x29 || code === 0x5C) out += `\\${c}`;
    else if (code >= 0x20 && code < 0x7F) out += c;
    else if (code >= 0xA0 && code <= 0xFF) out += `\\${code.toString(8).padStart(3, '0')}`;
    else { out += '?'; losses.add('Letters outside Latin-1, written as ? in EPS'); }
  }
  return `${out})`;
}

function segmentsPs(segments) {
  return segments.map((s) => (s.type === 'Z' ? 'closepath' : s.type === 'C'
    ? `${number(s.x1)} ${number(s.y1)} ${number(s.x2)} ${number(s.y2)} ${number(s.x)} ${number(s.y)} curveto`
    : `${number(s.x)} ${number(s.y)} ${s.type === 'M' ? 'moveto' : 'lineto'}`)).join('\n');
}

/**
 * A page as EPS, with a TIFF preview when its pixels are given, so programs that run no PostScript can still show it.
 * @param {{width: number, height: number, primitives: object[], content?: object}} page in points, y downwards
 * @param {{decode?: Function, preview?: {width: number, height: number, data: Uint8ClampedArray}}} options
 * @returns {Promise<{bytes: Uint8Array, losses: string[]}>}
 */
export async function writeEps(page, { decode = null, preview = null } = {}) {
  const losses = new Set();
  const W = Math.max(1, page.width);
  const H = Math.max(1, page.height);
  const lines = [
    '%!PS-Adobe-3.0 EPSF-3.0', `%%BoundingBox: 0 0 ${Math.ceil(W)} ${Math.ceil(H)}`, `%%HiResBoundingBox: 0 0 ${number(W)} ${number(H)}`,
    '%%LanguageLevel: 3', '%%Pages: 1', '%%DocumentData: Clean7Bit', '%%EndComments', '%%BeginProlog',
    '/grtdict 20 dict def grtdict begin',
    '/latin { findfont dup length dict begin { 1 index /FID ne { def } { pop pop } ifelse } forall /Encoding ISOLatin1Encoding def currentdict end definefont pop } bind def',
    '/Helvetica-L /Helvetica latin /Helvetica-Bold-L /Helvetica-Bold latin /Helvetica-Oblique-L /Helvetica-Oblique latin /Helvetica-BoldOblique-L /Helvetica-BoldOblique latin',
    'end', '%%EndProlog', '%%Page: 1 1', 'grtdict begin', 'gsave', `0 ${number(H)} translate 1 -1 scale`,
  ];
  const c = page.content;
  if (c) lines.push(`${number(c.x)} ${number(c.y)} translate ${number(c.scale)} dup scale`);
  for (const item of page.primitives ?? []) {
    if (item.type === 'text') {
      const text = String(item.text ?? '').replace(/[\r\n]+/g, ' ');
      if (!text) continue;
      const size = item.size ?? 12;
      const font = `/Helvetica${item.bold && item.italic ? '-BoldOblique' : item.bold ? '-Bold' : item.italic ? '-Oblique' : ''}-L`;
      const string = psString(text, losses);
      const move = item.align === 'center' ? 'dup stringwidth pop 2 div neg 0 rmoveto ' : item.align === 'right' ? 'dup stringwidth pop neg 0 rmoveto ' : '';
      lines.push('gsave');
      if (item.maxWidth > 0) {
        const left = item.align === 'center' ? item.x - item.maxWidth / 2 : item.align === 'right' ? item.x - item.maxWidth : item.x;
        lines.push(`${number(left)} ${number(item.y)} ${number(item.maxWidth)} ${number(size * 1.25)} rectclip`);
      }
      lines.push(`${rgb(item.fill, '0.133 0.133 0.133')} setrgbcolor ${font} findfont ${number(size)} scalefont setfont`);
      const at = item.turn ? `${number(item.baseline[0])} ${number(item.baseline[1])} translate ${number(item.turn)} rotate` : `${number(item.x)} ${number(item.y + size * 0.8)} translate`;
      lines.push(`${at} 1 -1 scale 0 0 moveto ${string} ${move}show grestore`);
      continue;
    }
    if (item.type === 'image') {
      let img = null;
      if (decode && item.bytes?.length) { try { img = await decode(item.bytes); } catch { img = null; } }
      if (!img?.width) {
        if (item.bytes?.length) losses.add('Pictures that could not be read, drawn as a frame');
        lines.push(`gsave 0.75 0.75 0.75 setrgbcolor 1 setlinewidth ${number(item.x)} ${number(item.y)} ${number(item.w)} ${number(item.h)} rectstroke grestore`);
        continue;
      }
      let place;
      if (item.matrix) {
        const cr = item.crop ?? { l: 0, t: 0, r: 0, b: 0 };
        place = { within: `[${item.matrix.map(number).join(' ')}] concat ${number(cr.l)} ${number(cr.t)} ${number(1 - cr.l - cr.r)} ${number(1 - cr.t - cr.b)} rectclip` };
      } else if (item.stretch || item.crop) {
        const cr = item.crop ?? { l: 0, t: 0, r: 0, b: 0 };
        const fullW = item.w / Math.max(1 - cr.l - cr.r, 0.05);
        const fullH = item.h / Math.max(1 - cr.t - cr.b, 0.05);
        place = { x: item.x - cr.l * fullW, y: item.y - cr.t * fullH, w: fullW, h: fullH, clip: !!item.crop };
      } else {
        const s = Math.min(item.w / img.width, item.h / img.height);
        place = { x: item.x + (item.w - img.width * s) / 2, y: item.y + (item.h - img.height * s) / 2, w: img.width * s, h: img.height * s, clip: false };
      }
      const raw = new Uint8Array(img.width * img.height * 3);
      let clear = false;
      for (let i = 0; i < img.width * img.height; i += 1) {
        const a = img.data[i * 4 + 3];
        if (a !== 255) clear = true;
        for (let k = 0; k < 3; k += 1) raw[i * 3 + k] = Math.round((img.data[i * 4 + k] * a + 255 * (255 - a)) / 255);
      }
      if (clear) losses.add('Transparency in pictures, laid on white in EPS');
      lines.push('gsave');
      if (place.clip) lines.push(`${number(item.x)} ${number(item.y)} ${number(item.w)} ${number(item.h)} rectclip`);
      lines.push(`${place.within ?? `${number(place.x)} ${number(place.y)} translate ${number(place.w)} ${number(place.h)} scale`} /DeviceRGB setcolorspace`);
      lines.push(`<< /ImageType 1 /Width ${img.width} /Height ${img.height} /BitsPerComponent 8 /Decode [0 1 0 1 0 1] /ImageMatrix [${img.width} 0 0 ${img.height} 0 0] /DataSource currentfile /ASCII85Decode filter /FlateDecode filter >> image`);
      lines.push(ascii85(await compress(raw)));
      lines.push('grestore');
      continue;
    }
    let segments = [];
    let fill = null;
    let stroke = null;
    let width = 0;
    switch (item.type) {
      case 'rect': segments = [{ type: 'M', x: item.x, y: item.y }, { type: 'L', x: item.x + item.w, y: item.y }, { type: 'L', x: item.x + item.w, y: item.y + item.h }, { type: 'L', x: item.x, y: item.y + item.h }, { type: 'Z' }]; break;
      case 'ellipse': segments = [{ type: 'M', x: item.cx + item.rx, y: item.cy }, ...ellipseCubics(item.cx, item.cy, item.rx, item.ry, 0, 0, 2 * Math.PI), { type: 'Z' }]; break;
      case 'polygon': if ((item.points?.length ?? 0) >= 3) segments = [...item.points.map(([x, y], i) => ({ type: i ? 'L' : 'M', x, y })), { type: 'Z' }]; break;
      case 'polyline': if ((item.points?.length ?? 0) >= 2) segments = item.points.map(([x, y], i) => ({ type: i ? 'L' : 'M', x, y })); break;
      case 'path': segments = item.d ? pathSegments(item.d) : []; break;
      default: break;
    }
    if (!segments.length) continue;
    if (item.type === 'polyline') { stroke = rgb(item.stroke, '0.2 0.2 0.2'); width = item.strokeWidth ?? 1; } else if (item.type === 'path') {
      fill = rgb(item.fill, null); stroke = item.stroke ? rgb(item.stroke, null) : null; width = item.strokeWidth ?? 1;
    } else {
      fill = rgb(item.fill, null); stroke = (item.strokeWidth ?? 0) > 0 ? rgb(item.stroke, null) : null; width = item.strokeWidth ?? 0;
    }
    if (!fill && !stroke) continue;
    lines.push('newpath', segmentsPs(segments));
    if (fill) lines.push(`${stroke ? 'gsave ' : ''}${fill} setrgbcolor fill${stroke ? ' grestore' : ''}`);
    if (stroke) lines.push(`${stroke} setrgbcolor ${number(width)} setlinewidth 1 setlinejoin 1 setlinecap stroke`);
  }
  lines.push('grestore', 'end', 'showpage', '%%EOF', '');
  const ps = new TextEncoder().encode(lines.join('\n'));
  if (!preview) return { bytes: ps, losses: [...losses] };
  // The binary header DOS EPS files start with, pointing at the PostScript and a TIFF preview.
  const tiff = await encodeTiff(preview);
  const out = new Uint8Array(30 + ps.length + tiff.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0xC6D3D0C5, true);
  v.setUint32(4, 30, true);
  v.setUint32(8, ps.length, true);
  v.setUint32(20, 30 + ps.length, true);
  v.setUint32(24, tiff.length, true);
  v.setUint16(28, 0xFFFF, true);
  out.set(ps, 30);
  out.set(tiff, 30 + ps.length);
  return { bytes: out, losses: [...losses] };
}
