/**
 * XPS and OpenXPS documents, read to be shown: each fixed page drawn as SVG built element by element.
 * Only the markup listed here is drawn; nothing a page names outside the package is fetched, and no font it
 * carries is handed to the platform: text is set in a font of this computer, at the places the page gives.
 */

import { parseXml } from '../core/xml.js';
import { resolveIn } from './zip.js';
import { fontLook, familyValue, deobfuscate, MAX_FONT } from './font-look.js';

const SVG = 'http://www.w3.org/2000/svg';

/** More pages than this, and the document is refused. */
export const MAX_PAGES = 10_000;
/** More elements than this on one page, and the rest is not drawn. */
export const MAX_ELEMENTS = 100_000;
const MAX_PART = 32 * 1024 * 1024;
const MAX_DOCUMENTS = 64;
const MAX_FONTS = 256;
const MAX_NUMBERS = 2_000_000;
/** A page larger than this, in 1/96 inch, is taken for a mistake: two hundred inches. */
const MAX_SIDE = 19200;

const all = (scope, local) => [...scope.getElementsByTagNameNS('*', local)];
const kids = (node) => [...(node?.children ?? [])];

/** A positive size in 1/96 inch, or the fallback. */
function side(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= MAX_SIDE ? n : fallback;
}

/**
 * Opens the document's sequence and the pages of each of its documents.
 * @param {import('./zip.js').Zip} zip
 */
export async function readXps(zip) {
  const rels = await zip.text('_rels/.rels', MAX_PART).catch(() => null);
  let start = null;
  if (rels) {
    const doc = parseXml(rels, 'the package relationships');
    const rel = all(doc, 'Relationship').find((r) => /\/fixedrepresentation$/i.test(r.getAttribute('Type') ?? ''));
    start = rel ? resolveIn('', rel.getAttribute('Target') ?? '')?.path : null;
  }
  start ??= zip.names.find((n) => /\.fdseq$/i.test(n)) ?? null;
  if (!start || !zip.has(start)) throw new Error('This is not an XPS document: it has no sequence of pages');
  const sequence = parseXml(await zip.text(start, MAX_PART), 'the sequence of documents');
  const documents = all(sequence, 'DocumentReference').map((d) => resolveIn(start, d.getAttribute('Source') ?? '')?.path).filter(Boolean);
  if (documents.length > MAX_DOCUMENTS) throw new Error('The file holds more documents than GRT Read opens');

  const pages = [];
  for (const path of documents) {
    if (!zip.has(path)) continue;
    const doc = parseXml(await zip.text(path, MAX_PART), 'a document of the sequence');
    for (const content of all(doc, 'PageContent')) {
      const page = resolveIn(path, content.getAttribute('Source') ?? '')?.path;
      if (!page || !zip.has(page)) continue;
      if (pages.length >= MAX_PAGES) throw new Error(`The document has more than ${MAX_PAGES} pages, more than GRT Read opens`);
      pages.push({ path: page, width: side(content.getAttribute('Width'), 816), height: side(content.getAttribute('Height'), 1056) });
    }
  }
  if (!pages.length) throw new Error('The document has no pages');
  return new XpsDocument(zip, pages);
}

// Geometry

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;
const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, S: 4, A: 7, Z: 0 };

/**
 * The abbreviated geometry of XPS as SVG path data, every token checked; what follows a malformed one is left out.
 * @returns {{d: string, evenOdd: boolean}}
 */
export function pathData(text) {
  const source = String(text ?? '');
  let evenOdd = true;
  const out = [];
  let at = 0;
  let command = null;
  let numbers = [];
  let count = 0;
  const flush = () => {
    if (!command) return true;
    const arity = ARITY[command.toUpperCase()];
    if (arity === 0) { out.push(command); return true; }
    if (!numbers.length || numbers.length % arity !== 0) return false;
    out.push(`${command}${numbers.join(' ')}`);
    return true;
  };
  while (at < source.length) {
    const c = source[at];
    if (/[\s,]/.test(c)) { at += 1; continue; }
    if (c === 'F' || c === 'f') {
      const rule = /^[Ff]\s*([01])/.exec(source.slice(at, at + 8));
      if (!rule || out.length || command) break;
      evenOdd = rule[1] === '0';
      at += rule[0].length;
      continue;
    }
    if (ARITY[c.toUpperCase()] !== undefined) {
      if (!flush()) { numbers = []; command = null; break; }
      command = c;
      numbers = [];
      at += 1;
      if (c === 'Z' || c === 'z') { flush(); command = null; }
      continue;
    }
    const number = NUMBER.exec(source.slice(at, at + 64));
    if (!number || !command) break;
    const value = Number(number[0]);
    if (!Number.isFinite(value)) break;
    numbers.push(+value.toFixed(4));
    count += 1;
    if (count > MAX_NUMBERS) break;
    at += number[0].length;
  }
  // An incomplete last segment is left out, the rest kept.
  if (command) flush();
  return { d: out.join(' '), evenOdd };
}

/** "x,y" pairs as numbers. */
function points(text, limit = MAX_NUMBERS) {
  const values = String(text ?? '').trim().split(/[\s,]+/).filter(Boolean).slice(0, limit).map(Number);
  return values.every(Number.isFinite) ? values : [];
}

/** A matrix "m11,m12,m21,m22,dx,dy" as an SVG transform, or null. */
export function matrixOf(text) {
  const values = points(text, 7);
  if (values.length !== 6) return null;
  return `matrix(${values.map((v) => +v.toFixed(6)).join(' ')})`;
}

// Colours

/** An XPS colour as a CSS colour and its alpha. */
export function colourOf(text) {
  const value = String(text ?? '').trim();
  let match = /^#([0-9a-f]{8})$/i.exec(value);
  if (match) return { rgb: `#${match[1].slice(2).toLowerCase()}`, alpha: parseInt(match[1].slice(0, 2), 16) / 255 };
  match = /^#([0-9a-f]{6})$/i.exec(value);
  if (match) return { rgb: `#${match[1].toLowerCase()}`, alpha: 1 };
  match = /^sc#\s*([\d.eE+-]+(\s*,\s*[\d.eE+-]+){2,3})$/i.exec(value);
  if (match) {
    const parts = match[1].split(',').map(Number);
    const [a, r, g, b] = parts.length === 4 ? parts : [1, ...parts];
    // scRGB is linear light; the screen wants it with sRGB's curve.
    const channel = (v) => {
      const x = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
      const s = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      return Math.round(s * 255).toString(16).padStart(2, '0');
    };
    return { rgb: `#${channel(r)}${channel(g)}${channel(b)}`, alpha: Math.min(1, Math.max(0, a)) };
  }
  // Colours in an ICC profile are drawn in grey: the profile is not read.
  if (/^ContextColor\s/i.test(value)) return { rgb: '#808080', alpha: 1 };
  return null;
}

const number = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export class XpsDocument {
  constructor(zip, pages) {
    this.kind = 'xps';
    this.zip = zip;
    this.pages = pages;
    this.title = '';
    this.fonts = new Map();
    this.dictionaries = new Map();
  }

  get count() {
    return this.pages.length;
  }

  /** How a font of the document looks, read once; the font is never loaded. */
  async font(path) {
    if (!this.fonts.has(path)) {
      if (this.fonts.size >= MAX_FONTS) return { family: '', generic: 'serif', weight: 400, italic: false };
      this.fonts.set(path, (async () => {
        let bytes = await this.zip.bytes(path, MAX_FONT).catch(() => null);
        if (bytes && /\.odttf$/i.test(path)) bytes = deobfuscate(bytes, path);
        return fontLook(bytes);
      })());
    }
    return this.fonts.get(path);
  }

  /** A dictionary of resources kept in its own part, read once. */
  async dictionary(path) {
    if (!this.dictionaries.has(path)) {
      this.dictionaries.set(path, this.zip.text(path, MAX_PART).then((text) => (text ? parseXml(text, 'a dictionary of resources') : null)).catch(() => null));
    }
    return this.dictionaries.get(path);
  }

  /**
   * One page drawn as SVG.
   * @param {import('./pictures.js').Pictures} pictures
   * @returns {Promise<{svg: SVGSVGElement, width: number, height: number, left: number}>}
   */
  async page(index, target, pictures) {
    const page = this.pages[index];
    if (!page) throw new Error(`There is no page ${index + 1}`);
    if (this.zip.size(page.path) > MAX_PART) throw new Error('This page is too large to draw');
    const doc = parseXml(await this.zip.text(page.path, MAX_PART), 'the page');
    const root = doc.documentElement;
    if (root?.localName !== 'FixedPage') throw new Error('This page is not a fixed page');
    const width = side(root.getAttribute('Width'), page.width);
    const height = side(root.getAttribute('Height'), page.height);

    // Fonts and pictures first, since drawing is done in one pass.
    const fonts = new Map();
    for (const glyphs of all(root, 'Glyphs').slice(0, MAX_FONTS)) {
      const path = resolveIn(page.path, (glyphs.getAttribute('FontUri') ?? '').split('#')[0])?.path;
      if (path && this.zip.has(path) && !fonts.has(path)) fonts.set(path, await this.font(path));
    }
    const remote = new Map();
    for (const dictionary of all(root, 'ResourceDictionary')) {
      const path = resolveIn(page.path, dictionary.getAttribute('Source') ?? '')?.path;
      if (path && !remote.has(path)) remote.set(path, await this.dictionary(path));
    }
    const images = new Map();
    const imagePaths = new Set();
    const imageOf = (node) => {
      const raw = (node.getAttribute('ImageSource') ?? '').replace(/^\{ColorConvertedBitmap\s+([^\s}]+).*\}$/i, '$1');
      return resolveIn(page.path, raw)?.path ?? null;
    };
    for (const brush of all(root, 'ImageBrush')) { const p = imageOf(brush); if (p) imagePaths.add(p); }
    for (const [, dictionary] of remote) for (const brush of dictionary ? all(dictionary, 'ImageBrush') : []) { const p = imageOf(brush); if (p) imagePaths.add(p); }
    for (const path of imagePaths) if (this.zip.has(path)) images.set(path, await pictures.picture(path));

    const drawn = drawPage(root, target, { page: page.path, index, fonts, remote, images, imageOf });
    drawn.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    return { svg: drawn.svg, width, height, left: drawn.left };
  }
}

let pageSerial = 0;

/** Draws a fixed page, synchronously, from what was read for it. */
function drawPage(root, target, context) {
  const serial = (pageSerial += 1);
  let ids = 0;
  let elements = 0;
  let left = 0;
  const svg = target.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'xps-page');
  const defs = target.createElementNS(SVG, 'defs');
  svg.append(defs);
  const id = () => `xps${serial}-${(ids += 1)}`;
  const make = (name) => target.createElementNS(SVG, name);

  /** The resources in reach of a node: its own dictionaries and its ancestors', nearest first. */
  const scopes = [];
  const dictionaryOf = (node) => {
    const holder = kids(node).find((k) => k.localName === `${node.localName}.Resources`);
    const dictionary = holder ? kids(holder).find((k) => k.localName === 'ResourceDictionary') : null;
    if (!dictionary) return null;
    const map = new Map();
    const source = resolveIn(context.page, dictionary.getAttribute('Source') ?? '')?.path;
    const remote = source ? context.remote.get(source)?.documentElement : null;
    for (const entry of [...kids(remote), ...kids(dictionary)]) {
      const key = [...entry.attributes].find((a) => a.localName === 'Key')?.value;
      if (key) map.set(key, entry);
    }
    return map;
  };
  const lookup = (value) => {
    const key = /^\{StaticResource\s+([^}\s]+)\s*\}$/.exec(String(value ?? '').trim())?.[1];
    if (!key) return null;
    for (let i = scopes.length - 1; i >= 0; i -= 1) if (scopes[i]?.has(key)) return scopes[i].get(key);
    return null;
  };

  /** A property given as an attribute or as a property element: the text, or the element. */
  const property = (node, name) => {
    const holder = kids(node).find((k) => k.localName === `${node.localName}.${name}`);
    if (holder) return { element: kids(holder)[0] ?? null, text: null };
    const text = node.getAttribute(name);
    if (text === null) return null;
    const resource = lookup(text);
    return resource ? { element: resource, text: null } : { element: null, text };
  };

  const transformOf = (node, name = 'RenderTransform') => {
    const found = property(node, name);
    if (!found) return null;
    if (found.text !== null) return matrixOf(found.text);
    return found.element?.localName === 'MatrixTransform' ? matrixOf(found.element.getAttribute('Matrix')) : null;
  };

  /** A geometry as path data: abbreviated text or PathGeometry markup. */
  const geometryOf = (found) => {
    if (!found) return null;
    if (found.text !== null) return { ...pathData(found.text), transform: null };
    const g = found.element;
    if (g?.localName !== 'PathGeometry') return null;
    const evenOdd = (g.getAttribute('FillRule') ?? 'EvenOdd') !== 'NonZero';
    const parts = [];
    const figures = g.getAttribute('Figures');
    if (figures) parts.push(pathData(figures).d);
    for (const figure of kids(g).filter((k) => k.localName === 'PathFigure')) {
      const startPoint = points(figure.getAttribute('StartPoint'), 2);
      if (startPoint.length !== 2) continue;
      let d = `M${startPoint.join(' ')}`;
      for (const segment of kids(figure)) {
        const name = segment.localName;
        const p = points(segment.getAttribute(name === 'ArcSegment' ? 'Point' : 'Points'));
        if (name === 'PolyLineSegment' && p.length >= 2) d += ` L${p.slice(0, p.length - (p.length % 2)).join(' ')}`;
        else if (name === 'PolyBezierSegment' && p.length >= 6) d += ` C${p.slice(0, p.length - (p.length % 6)).join(' ')}`;
        else if (name === 'PolyQuadraticBezierSegment' && p.length >= 4) d += ` Q${p.slice(0, p.length - (p.length % 4)).join(' ')}`;
        else if (name === 'ArcSegment' && p.length === 2) {
          const size = points(segment.getAttribute('Size'), 2);
          if (size.length !== 2) continue;
          const large = segment.getAttribute('IsLargeArc') === 'true' ? 1 : 0;
          const sweep = segment.getAttribute('SweepDirection') === 'Clockwise' ? 1 : 0;
          d += ` A${size.join(' ')} ${number(segment.getAttribute('RotationAngle'))} ${large} ${sweep} ${p.join(' ')}`;
        }
      }
      if (figure.getAttribute('IsClosed') === 'true') d += ' Z';
      parts.push(d);
    }
    const transform = transformOf(g, 'Transform');
    return { d: parts.join(' '), evenOdd, transform };
  };

  /** A clip, as a clipPath in the page's definitions. */
  const clipOf = (node) => {
    const geometry = geometryOf(property(node, 'Clip'));
    if (!geometry?.d) return null;
    const clip = make('clipPath');
    const clipId = id();
    clip.setAttribute('id', clipId);
    clip.setAttribute('clipPathUnits', 'userSpaceOnUse');
    const shape = make('path');
    shape.setAttribute('d', geometry.d);
    if (geometry.evenOdd) shape.setAttribute('clip-rule', 'evenodd');
    if (geometry.transform) shape.setAttribute('transform', geometry.transform);
    clip.append(shape);
    defs.append(clip);
    return `url(#${clipId})`;
  };

  /** A brush as an SVG paint and its opacity, or null for none. */
  const paintOf = (found) => {
    if (!found) return null;
    if (found.text !== null) {
      const colour = colourOf(found.text);
      return colour ? { paint: colour.rgb, opacity: colour.alpha } : null;
    }
    const brush = found.element;
    if (!brush) return null;
    const opacity = Math.min(1, Math.max(0, number(brush.getAttribute('Opacity'), 1)));
    const name = brush.localName;
    if (name === 'SolidColorBrush') {
      const colour = colourOf(brush.getAttribute('Color'));
      return colour ? { paint: colour.rgb, opacity: colour.alpha * opacity } : null;
    }
    if (name === 'LinearGradientBrush' || name === 'RadialGradientBrush') {
      const gradient = make(name === 'LinearGradientBrush' ? 'linearGradient' : 'radialGradient');
      const gradientId = id();
      gradient.setAttribute('id', gradientId);
      gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
      if (name === 'LinearGradientBrush') {
        const [x1, y1] = points(brush.getAttribute('StartPoint'), 2);
        const [x2, y2] = points(brush.getAttribute('EndPoint'), 2);
        if ([x1, y1, x2, y2].some((v) => v === undefined)) return null;
        Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => gradient.setAttribute(k, String(v)));
      } else {
        const [cx, cy] = points(brush.getAttribute('Center'), 2);
        const [fx, fy] = points(brush.getAttribute('GradientOrigin'), 2);
        const rx = number(brush.getAttribute('RadiusX'));
        const ry = number(brush.getAttribute('RadiusY'), rx);
        if ([cx, cy].some((v) => v === undefined) || rx <= 0) return null;
        Object.entries({ cx, cy, r: rx, fx: fx ?? cx, fy: fy ?? cy }).forEach(([k, v]) => gradient.setAttribute(k, String(v)));
        // An ellipse is a circle stretched about its centre.
        if (ry !== rx && ry > 0) gradient.setAttribute('gradientTransform', `translate(${cx} ${cy}) scale(1 ${ry / rx}) translate(${-cx} ${-cy})`);
      }
      const spread = { Reflect: 'reflect', Repeat: 'repeat' }[brush.getAttribute('SpreadMethod')];
      if (spread) gradient.setAttribute('spreadMethod', spread);
      const transform = transformOf(brush, 'Transform');
      if (transform) gradient.setAttribute('gradientTransform', `${transform} ${gradient.getAttribute('gradientTransform') ?? ''}`.trim());
      const holder = kids(brush).find((k) => k.localName === `${name}.GradientStops`);
      for (const stop of kids(holder).filter((k) => k.localName === 'GradientStop').slice(0, 256)) {
        const colour = colourOf(stop.getAttribute('Color'));
        if (!colour) continue;
        const s = make('stop');
        s.setAttribute('offset', String(Math.min(1, Math.max(0, number(stop.getAttribute('Offset'))))));
        s.setAttribute('stop-color', colour.rgb);
        if (colour.alpha < 1) s.setAttribute('stop-opacity', String(colour.alpha));
        gradient.append(s);
      }
      defs.append(gradient);
      return { paint: `url(#${gradientId})`, opacity };
    }
    if (name === 'ImageBrush') {
      const path = context.imageOf(brush);
      const picture = path ? context.images.get(path) : null;
      const viewbox = points(brush.getAttribute('Viewbox'), 5);
      const viewport = points(brush.getAttribute('Viewport'), 5);
      if (!picture?.url || viewbox.length !== 4 || viewport.length !== 4 || viewbox[2] <= 0 || viewbox[3] <= 0 || viewport[2] <= 0 || viewport[3] <= 0) {
        left += 1;
        return { paint: '#d0d0d0', opacity: 1 };
      }
      const pattern = make('pattern');
      const patternId = id();
      pattern.setAttribute('id', patternId);
      pattern.setAttribute('patternUnits', 'userSpaceOnUse');
      ['x', 'y', 'width', 'height'].forEach((k, i) => pattern.setAttribute(k, String(viewport[i])));
      const transform = transformOf(brush, 'Transform');
      if (transform) pattern.setAttribute('patternTransform', transform);
      const frame = make('svg');
      frame.setAttribute('width', String(viewport[2]));
      frame.setAttribute('height', String(viewport[3]));
      frame.setAttribute('viewBox', viewbox.join(' '));
      frame.setAttribute('preserveAspectRatio', 'none');
      const image = make('image');
      // The viewbox is in 1/96 inch of the picture, so its pixels count at the density it was made at.
      image.setAttribute('width', String((picture.width * 96) / picture.dpi.x));
      image.setAttribute('height', String((picture.height * 96) / picture.dpi.y));
      image.setAttribute('preserveAspectRatio', 'none');
      image.setAttribute('href', picture.url);
      frame.append(image);
      pattern.append(frame);
      defs.append(pattern);
      return { paint: `url(#${patternId})`, opacity };
    }
    // Visual brushes draw other markup as paint; they are left out.
    left += 1;
    return null;
  };

  /** Transform, clip and opacity, common to every element. */
  const common = (node, out) => {
    const transform = transformOf(node);
    if (transform) out.setAttribute('transform', transform);
    const clip = clipOf(node);
    if (clip) out.setAttribute('clip-path', clip);
    const opacity = node.getAttribute('Opacity');
    if (opacity !== null && Number.isFinite(Number(opacity))) out.setAttribute('opacity', String(Math.min(1, Math.max(0, Number(opacity)))));
  };

  const CAPS = { Flat: 'butt', Square: 'square', Round: 'round', Triangle: 'butt' };
  const JOINS = { Miter: 'miter', Bevel: 'bevel', Round: 'round' };

  const drawPath = (node) => {
    const geometry = geometryOf(property(node, 'Data'));
    if (!geometry?.d) return null;
    const out = make('path');
    out.setAttribute('d', geometry.d);
    if (geometry.evenOdd) out.setAttribute('fill-rule', 'evenodd');
    common(node, out);
    if (geometry.transform) {
      // The geometry's own transform comes inside the element's.
      const group = make('g');
      for (const name of ['transform', 'clip-path', 'opacity']) {
        if (out.hasAttribute(name)) { group.setAttribute(name, out.getAttribute(name)); out.removeAttribute(name); }
      }
      out.setAttribute('transform', geometry.transform);
      group.append(out);
      paint(node, out);
      return group;
    }
    paint(node, out);
    return out;
  };

  const paint = (node, out) => {
    const fill = paintOf(property(node, 'Fill'));
    if (fill) {
      out.setAttribute('fill', fill.paint);
      if (fill.opacity < 1) out.setAttribute('fill-opacity', String(fill.opacity));
    } else out.setAttribute('fill', 'none');
    const stroke = paintOf(property(node, 'Stroke'));
    if (stroke) {
      const thickness = Math.max(0, number(node.getAttribute('StrokeThickness'), 1));
      out.setAttribute('stroke', stroke.paint);
      out.setAttribute('stroke-width', String(thickness));
      if (stroke.opacity < 1) out.setAttribute('stroke-opacity', String(stroke.opacity));
      const dashes = points(node.getAttribute('StrokeDashArray'), 64);
      if (dashes.length && dashes.every((v) => v >= 0) && dashes.some((v) => v > 0)) out.setAttribute('stroke-dasharray', dashes.map((v) => v * thickness).join(' '));
      const cap = CAPS[node.getAttribute('StrokeStartLineCap')];
      if (cap) out.setAttribute('stroke-linecap', cap);
      const join = JOINS[node.getAttribute('StrokeLineJoin')];
      if (join) out.setAttribute('stroke-linejoin', join);
      const miter = number(node.getAttribute('StrokeMiterLimit'), 10);
      if (miter >= 1) out.setAttribute('stroke-miterlimit', String(miter));
    }
  };

  /** Glyphs as text, each character placed where the page's advances put it. */
  const drawGlyphs = (node) => {
    let text = node.getAttribute('UnicodeString') ?? '';
    if (text.startsWith('{}')) text = text.slice(2);
    if (!text) { left += 1; return null; }
    const size = number(node.getAttribute('FontRenderingEmSize'));
    if (size <= 0 || size > 10000) return null;
    const x = number(node.getAttribute('OriginX'));
    const y = number(node.getAttribute('OriginY'));
    const out = make('text');
    out.setAttribute('y', String(y));
    out.setAttribute('font-size', String(size));
    out.setAttribute('style', 'white-space: pre');
    const fontPath = resolveIn(context.page, (node.getAttribute('FontUri') ?? '').split('#')[0])?.path;
    const look = context.fonts.get(fontPath) ?? { family: '', generic: 'serif', weight: 400, italic: false };
    out.setAttribute('font-family', familyValue(look));
    const simulations = node.getAttribute('StyleSimulations') ?? '';
    if (look.weight >= 600 || /Bold/.test(simulations)) out.setAttribute('font-weight', 'bold');
    if (look.italic || /Italic/.test(simulations)) out.setAttribute('font-style', 'italic');
    const characters = Array.from(text.slice(0, 10000));
    const rtl = number(node.getAttribute('BidiLevel')) % 2 === 1;
    if (rtl) {
      out.setAttribute('x', String(x));
      out.setAttribute('direction', 'rtl');
      out.setAttribute('text-anchor', 'start');
    } else {
      // Advances are in hundredths of the em; without one, or with clusters, the font's own spacing takes over.
      const places = [];
      let pen = x;
      const indices = (node.getAttribute('Indices') ?? '').split(';');
      for (let i = 0; i < characters.length; i += 1) {
        const entry = indices[i];
        if (entry === undefined || entry.includes('(')) break;
        const [, advance, uOffset] = entry.split(',');
        places.push(+(pen + (number(uOffset) * size) / 100).toFixed(3));
        if (advance === undefined || advance === '') break;
        const step = Number(advance);
        if (!Number.isFinite(step)) break;
        pen += (step * size) / 100;
      }
      out.setAttribute('x', places.length ? places.join(' ') : String(x));
    }
    out.textContent = characters.join('');
    common(node, out);
    const fill = paintOf(property(node, 'Fill'));
    if (fill) {
      out.setAttribute('fill', fill.paint);
      if (fill.opacity < 1) out.setAttribute('fill-opacity', String(fill.opacity));
    } else out.setAttribute('fill', 'none');
    return out;
  };

  const draw = (node, parent) => {
    for (const child of kids(node)) {
      if (elements >= MAX_ELEMENTS) { left += 1; return; }
      elements += 1;
      const name = child.localName;
      if (name === 'Canvas') {
        const group = make('g');
        common(child, group);
        scopes.push(dictionaryOf(child));
        draw(child, group);
        scopes.pop();
        parent.append(group);
      } else if (name === 'Path') {
        const made = drawPath(child);
        if (made) parent.append(made);
      } else if (name === 'Glyphs') {
        const made = drawGlyphs(child);
        if (made) parent.append(made);
      } else if (name === 'AlternateContent') {
        // Markup compatibility: the fallback is the part written for every reader.
        const fallback = kids(child).find((k) => k.localName === 'Fallback');
        if (fallback) draw(fallback, parent);
      } else if (!name.includes('.')) left += 1;
    }
  };

  scopes.push(dictionaryOf(root));
  draw(root, svg);
  return { svg, left };
}
