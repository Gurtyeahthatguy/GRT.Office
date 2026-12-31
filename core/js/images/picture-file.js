/** Picture files of every kind GRT opens, turned into what the window shows: the file itself, a PNG, or GRT's own SVG. */

import { decodeRaster, rasterKind } from './raster.js';
import { encodePng } from './encode.js';
import { readMetafile, metafileKind } from './metafile-read.js';
import { readEps, isEps, epsPlaceholder } from './eps.js';
import { readDxf, isDxf } from './dxf.js';
import { gunzip } from '../formats/codecs.js';
import { naturalSize } from '../images.js';

/** Shown by the window as they are. */
export const NATIVE_PICTURES = ['png', 'apng', 'jpg', 'jpeg', 'jfif', 'jif', 'gif', 'webp', 'svg'];
/** Read by GRT into pixels. */
export const RASTER_PICTURES = ['bmp', 'dib', 'tga', 'pcx', 'pbm', 'pgm', 'ppm', 'pnm', 'pam', 'xbm', 'xpm', 'psd', 'tif', 'tiff'];
/** Read by GRT into SVG. */
export const VECTOR_PICTURES = ['emf', 'emz', 'wmf', 'wmz', 'svgz', 'eps', 'dxf'];
/** Every picture file GRT opens. */
export const PICTURE_EXTENSIONS = [...NATIVE_PICTURES, ...RASTER_PICTURES, ...VECTOR_PICTURES];

/** Larger picture files are refused before they are read. */
export const MAX_PICTURE_FILE = 256 * 1024 * 1024;

const NATIVE_TYPES = { png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', jif: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

/** The kind a picture's own bytes say it is, whatever its name says. */
function nativeType(bytes) {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  const head = new TextDecoder('utf-8').decode(b.subarray(0, 1024)).replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')) || (head.startsWith('<!--') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/** The size an SVG says it is, in pixels. */
function svgSize(text) {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? '';
  const unit = (v) => {
    const n = parseFloat(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    const u = /[a-z%]+$/i.exec(v.trim())?.[0]?.toLowerCase();
    if (u === '%') return null;
    return n * ({ pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 }[u] ?? 1);
  };
  let width = unit(/\swidth\s*=\s*["']([^"']+)/.exec(tag)?.[1] ?? '');
  let height = unit(/\sheight\s*=\s*["']([^"']+)/.exec(tag)?.[1] ?? '');
  const box = (/\sviewBox\s*=\s*["']([^"']+)/.exec(tag)?.[1] ?? '').split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    if (!width && !height) [width, height] = [box[2], box[3]];
    else if (!height) height = (width * box[3]) / box[2];
    else if (!width) width = (height * box[2]) / box[3];
  }
  return { width: width ?? 300, height: height ?? 150 };
}

const encoder = new TextEncoder();

/**
 * A picture file read for showing.
 * @param {Uint8Array} bytes
 * @param {string} name the file's name, whose extension is used only when the bytes carry no mark
 * @returns {Promise<{bytes: Uint8Array, type: string, width: ?number, height: ?number, notes: string[], converted: boolean}>}
 *   width and height in pixels when GRT knows them; converted when the bytes are no longer the file's
 */
export async function readPicture(bytes, name = '') {
  if (bytes.length > MAX_PICTURE_FILE) throw new Error('This picture is too large to open');
  const extension = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  const native = nativeType(bytes);
  if (native === 'image/svg+xml' || (extension === 'svg' && !native)) {
    return { bytes, type: 'image/svg+xml', ...svgSize(new TextDecoder().decode(bytes.subarray(0, 64 * 1024))), notes: [], converted: false };
  }
  if (native) {
    // An animated PNG is a PNG to the window, which plays it.
    const size = native === 'image/webp' ? webpSize(bytes) : naturalSize(bytes);
    return { bytes, type: native, width: size?.w ?? null, height: size?.h ?? null, notes: [], converted: false };
  }
  // A gzipped file is a compressed SVG or metafile, whatever its name.
  if (bytes[0] === 0x1F && bytes[1] === 0x8B) {
    const inner = await gunzip(bytes, 128 * 1024 * 1024);
    if (metafileKind(inner)) return vector(await readMetafile(inner));
    if (nativeType(inner) === 'image/svg+xml') return { bytes: inner, type: 'image/svg+xml', ...svgSize(new TextDecoder().decode(inner.subarray(0, 64 * 1024))), notes: [], converted: true };
    throw new Error('This compressed file holds no picture GRT reads');
  }
  if (metafileKind(bytes)) return vector(await readMetafile(bytes));
  if (isEps(bytes)) {
    const eps = await readEps(bytes);
    const w = eps.box ? ((eps.box[2] - eps.box[0]) * 96) / 72 : null;
    const h = eps.box ? ((eps.box[3] - eps.box[1]) * 96) / 72 : null;
    if (eps.pixels) return { bytes: await encodePng(eps.pixels), type: 'image/png', width: w ?? eps.pixels.width, height: h ?? eps.pixels.height, notes: eps.notes, converted: true };
    if (eps.svg) return { bytes: encoder.encode(eps.svg), type: 'image/svg+xml', width: w, height: h, notes: eps.notes, converted: true };
    return { bytes: encoder.encode(epsPlaceholder(eps.box)), type: 'image/svg+xml', width: w ?? 100, height: h ?? 100, notes: eps.notes, converted: true };
  }
  if (isDxf(bytes) || extension === 'dxf') return vector(readDxf(bytes));
  if (rasterKind(bytes, extension)) {
    const pixels = await decodeRaster(bytes, extension);
    return { bytes: await encodePng(pixels), type: 'image/png', width: pixels.width, height: pixels.height, notes: pixels.notes ?? [], converted: true };
  }
  throw new Error('This picture is of a kind GRT does not read');
}

/** The size a WebP's first chunk gives, lossy, lossless or extended. */
function webpSize(b) {
  if (b.length < 30) return null;
  const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (chunk === 'VP8 ' && b[23] === 0x9D && b[24] === 0x01 && b[25] === 0x2A) return { w: (b[26] | (b[27] << 8)) & 0x3FFF, h: (b[28] | (b[29] << 8)) & 0x3FFF };
  if (chunk === 'VP8L' && b[20] === 0x2F) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { w: (bits & 0x3FFF) + 1, h: ((bits >>> 14) & 0x3FFF) + 1 };
  }
  if (chunk === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  return null;
}

/**
 * A picture as a drawing of one page holding it, as Graphs opens a picture file.
 * @param {{bytes: Uint8Array, type: string, width: ?number, height: ?number}} picture
 */
export function pictureDrawing(picture) {
  let text = '';
  for (let i = 0; i < picture.bytes.length; i += 0x8000) text += String.fromCharCode(...picture.bytes.subarray(i, i + 0x8000));
  // Kept within a large page, its proportions kept.
  let w = picture.width || 400;
  let h = picture.height || 300;
  const shrink = Math.min(1, 4000 / Math.max(w, h));
  w = Math.max(1, Math.round(w * shrink * 100) / 100);
  h = Math.max(1, Math.round(h * shrink * 100) / 100);
  const object = { id: 'o1', kind: 'image', resource: `data:${picture.type === 'image/apng' ? 'image/png' : picture.type};base64,${btoa(text)}`, x: 0, y: 0, w, h, rotation: 0, z: 1 };
  const page = { name: 'Page 1', nodes: [], edges: [], objects: [object], comments: [] };
  return { version: 1, type: 'graphs', nodes: [], edges: [], pages: [page], meta: { gridSize: 10, snapToGrid: true } };
}

function vector(drawing) {
  return { bytes: encoder.encode(drawing.svg), type: 'image/svg+xml', width: drawing.width, height: drawing.height, notes: drawing.notes ?? [], converted: true };
}

/** The extension that fits the bytes readPicture gave. */
export function extensionFor(type) {
  return { 'image/png': 'png', 'image/apng': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[type] ?? 'png';
}

/** Whether a name is of a picture file GRT opens. */
export const isPictureName = (name) => PICTURE_EXTENSIONS.includes((/\.([a-z0-9]+)$/i.exec(name ?? '')?.[1] ?? '').toLowerCase());

export { NATIVE_TYPES };
