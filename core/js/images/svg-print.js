/** Any SVG drawn as the PDF engine's primitives: shapes, paths, text and pictures, through their transforms, fitted to a box. */

import { pathSegments, ellipseCubics } from './path.js';

/** More elements than this, and the rest of the picture is left out. */
const MAX_NODES = 200_000;
/** More pictures nested in it than this, however deep, and the rest are left out. */
const MAX_PICTURES = 500;
/** A use that points at a use, this deep, stops. */
const MAX_USE_DEPTH = 8;

const NAMED = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff',
  magenta: '#ff00ff', fuchsia: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000', navy: '#000080', olive: '#808000',
  teal: '#008080', lime: '#00ff00', purple: '#800080', orange: '#ffa500', brown: '#a52a2a', pink: '#ffc0cb', gold: '#ffd700', darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkred: '#8b0000', darkgreen: '#006400', darkblue: '#00008b',
};

const INHERITED = ['fill', 'stroke', 'stroke-width', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'visibility', 'color', 'fill-opacity', 'stroke-opacity'];

const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/** A colour as #rrggbb, or null for none. */
function colourOf(value, state, lookup) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v || v === 'none' || v === 'transparent') return null;
  if (v === 'currentcolor') return colourOf(state.color ?? '#000000', state, lookup);
  if (v.startsWith('url(')) {
    const id = /url\(\s*['"]?#([^'")\s]+)/.exec(v)?.[1];
    return id ? lookup(id) : null;
  }
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return `#${m[1].split('').map((c) => c + c).join('')}`;
  m = /^#([0-9a-f]{6})/.exec(v);
  if (m) return `#${m[1]}`;
  m = /^rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)/.exec(v);
  if (m) return `#${[1, 3, 5].map((i) => hex2(m[i + 1] ? (Number(m[i]) * 255) / 100 : Number(m[i]))).join('')}`;
  return NAMED[v] ?? '#000000';
}

const number = (value, fallback = 0) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

/** A length in user units; percentages of the given size, and the usual units at 96 per inch. */
function length(value, fallback, percentOf = 100) {
  const text = String(value ?? '').trim();
  const n = parseFloat(text);
  if (!Number.isFinite(n)) return fallback;
  if (text.endsWith('%')) return (n * percentOf) / 100;
  const unit = /[a-z]+$/i.exec(text)?.[0]?.toLowerCase();
  return n * ({ px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, ex: 8 }[unit] ?? 1);
}

const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** A transform attribute as a matrix. */
export function parseTransform(text) {
  let m = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of String(text ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const a = (args.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    let t;
    if (name === 'matrix' && a.length === 6) t = a;
    else if (name === 'translate') t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0];
    else if (name === 'scale') t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
    else if (name === 'rotate') {
      const r = ((a[0] ?? 0) * Math.PI) / 180;
      const [cx, cy] = [a[1] ?? 0, a[2] ?? 0];
      t = multiply(multiply([1, 0, 0, 1, cx, cy], [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
    } else if (name === 'skewX') t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewY') t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    if (t) m = multiply(m, t);
  }
  return m.every(Number.isFinite) ? m : [1, 0, 0, 1, 0, 0];
}

/** The fit of a viewport onto a box, as preserveAspectRatio says. */
function viewBoxMatrix(viewBox, width, height, aspect) {
  const [vx, vy, vw, vh] = viewBox;
  if (!(vw > 0) || !(vh > 0)) return [1, 0, 0, 1, 0, 0];
  let sx = width / vw;
  let sy = height / vh;
  const value = String(aspect ?? 'xMidYMid meet').trim();
  if (value.startsWith('none')) return [sx, 0, 0, sy, -vx * sx, -vy * sy];
  const s = value.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
  sx = s;
  sy = s;
  const align = /x(Min|Mid|Max)Y(Min|Mid|Max)/.exec(value) ?? [null, 'Mid', 'Mid'];
  const tx = { Min: 0, Mid: 0.5, Max: 1 }[align[1]] * (width - vw * s);
  const ty = { Min: 0, Mid: 0.5, Max: 1 }[align[2]] * (height - vh * s);
  return [s, 0, 0, s, tx - vx * s, ty - vy * s];
}

/** The style attribute's declarations, with presentation attributes beneath them. */
function declared(node) {
  const out = {};
  for (const name of [...INHERITED, 'display', 'opacity']) {
    const v = node.getAttribute(name);
    if (v !== null) out[name] = v;
  }
  for (const part of String(node.getAttribute('style') ?? '').split(';')) {
    const at = part.indexOf(':');
    if (at > 0) out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  return out;
}

const fromBase64 = (text) => {
  const binary = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
};

/**
 * The primitives of an SVG fitted into a box on the page, stretched as a picture object is.
 * @param {string} svg
 * @param {{x: number, y: number, w?: number, h?: number, scale?: number, stretch?: boolean, within?: number[], depth?: number}} box in points; without w and h, the SVG's own size times scale
 * @returns {object[]} primitives for renderToPdf
 */
export function svgPrimitives(svg, box) {
  const doc = new DOMParser().parseFromString(String(svg), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return [];
  const ids = new Map();
  for (const node of root.querySelectorAll('[id]')) if (!ids.has(node.getAttribute('id'))) ids.set(node.getAttribute('id'), node);
  // A gradient or pattern paints as its first colour, as primitives have neither.
  const lookup = (id, depth = 0) => {
    const node = ids.get(id);
    if (!node || depth > 4) return null;
    if (/Gradient$/.test(node.localName)) {
      const stop = node.querySelector('stop');
      if (stop) return colourOf(declared(stop)['stop-color'] ?? stop.getAttribute('stop-color') ?? '#000000', {}, () => null);
      const href = node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      return href?.startsWith('#') ? lookup(href.slice(1), depth + 1) : null;
    }
    if (node.localName === 'pattern') {
      for (const child of node.querySelectorAll('*')) {
        const d = declared(child);
        for (const key of ['fill', 'stroke']) {
          const c = d[key] && !d[key].startsWith('url(') ? colourOf(d[key], {}, () => null) : null;
          if (c && c !== '#ffffff') return c;
        }
      }
    }
    return null;
  };
  const viewBox = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const hasViewBox = viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0;
  const ownW = length(root.getAttribute('width'), hasViewBox ? viewBox[2] : 300);
  const ownH = length(root.getAttribute('height'), hasViewBox ? viewBox[3] : 150);
  // Points from the SVG's pixels: three quarters, the way a page lays a 96 dpi picture.
  const scale = box.scale ?? 0.75;
  const w = box.w ?? ownW * scale;
  const h = box.h ?? ownH * scale;
  const fit = hasViewBox ? viewBoxMatrix(viewBox, w, h, box.stretch === false ? root.getAttribute('preserveAspectRatio') : 'none')
    : [w / (ownW || 1), 0, 0, h / (ownH || 1), 0, 0];
  const base = multiply(box.within ?? [1, 0, 0, 1, box.x ?? 0, box.y ?? 0], fit);
  const out = [];
  // One count for the picture and every picture nested in it.
  const budget = box.budget ?? { count: 0, pictures: 0 };

  const pathData = (segments, m) => {
    let d = '';
    for (const s of segments) {
      if (s.type === 'Z') { d += 'Z'; continue; }
      const [x, y] = apply(m, s.x, s.y);
      if (s.type === 'C') {
        const [x1, y1] = apply(m, s.x1, s.y1);
        const [x2, y2] = apply(m, s.x2, s.y2);
        d += `C${r(x1)} ${r(y1)} ${r(x2)} ${r(y2)} ${r(x)} ${r(y)}`;
      } else d += `${s.type}${r(x)} ${r(y)}`;
    }
    return d;
  };
  const r = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
  const shape = (segments, m, state) => {
    if (!segments.length || state.visibility === 'hidden') return;
    const fill = Number(state['fill-opacity']) === 0 ? null : colourOf(state.fill ?? '#000000', state, lookup);
    const stroke = Number(state['stroke-opacity']) === 0 ? null : colourOf(state.stroke ?? 'none', state, lookup);
    if (!fill && !stroke) return;
    const widthScale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const strokeWidth = length(state['stroke-width'], 1) * widthScale;
    // An open figure is not filled by the PDF engine's paths as SVG fills it, so its fill closes it.
    const d = pathData(segments, m);
    if (fill && stroke) {
      out.push({ type: 'path', d, fill });
      out.push({ type: 'path', d, stroke, strokeWidth });
    } else if (fill) out.push({ type: 'path', d, fill });
    else out.push({ type: 'path', d, stroke, strokeWidth });
  };

  /** The box a group is clipped to, when its clip path is one plain rectangle. */
  const clipRect = (node) => {
    const id = /url\(\s*['"]?#([^'")\s]+)/.exec(node?.getAttribute?.('clip-path') ?? '')?.[1];
    const rect = id ? ids.get(id)?.firstElementChild : null;
    if (rect?.localName !== 'rect') return null;
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => number(rect.getAttribute(k)));
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  };

  const walk = (node, m, inherited, useDepth) => {
    if (node.nodeType !== 1 || (budget.count += 1) > MAX_NODES) return;
    const own = declared(node);
    if (own.display === 'none') return;
    const state = { ...inherited };
    for (const key of INHERITED) if (own[key] !== undefined && own[key] !== 'inherit') state[key] = own[key];
    const transform = node.getAttribute('transform');
    let here = transform ? multiply(m, parseTransform(transform)) : m;
    const at = (name, fallback = 0) => number(node.getAttribute(name), fallback);
    switch (node.localName) {
      case 'svg': {
        if (node === root) break;
        const vb = (node.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
        const nw = length(node.getAttribute('width'), 100);
        const nh = length(node.getAttribute('height'), 100);
        here = multiply(here, [1, 0, 0, 1, at('x'), at('y')]);
        if (vb.length === 4 && vb.every(Number.isFinite)) here = multiply(here, viewBoxMatrix(vb, nw, nh, node.getAttribute('preserveAspectRatio')));
        break;
      }
      case 'g': case 'a': case 'switch': break;
      case 'use': {
        if (useDepth >= MAX_USE_DEPTH) return;
        const href = node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        const target = href?.startsWith('#') ? ids.get(href.slice(1)) : null;
        if (!target || target.contains(node)) return;
        walk(target, multiply(here, [1, 0, 0, 1, at('x'), at('y')]), state, useDepth + 1);
        return;
      }
      case 'rect': {
        const x = at('x');
        const y = at('y');
        const width = at('width');
        const height = at('height');
        if (!(width > 0) || !(height > 0)) return;
        let rx = node.getAttribute('rx') !== null ? at('rx') : at('ry');
        let ry = node.getAttribute('ry') !== null ? at('ry') : rx;
        rx = Math.min(Math.max(rx, 0), width / 2);
        ry = Math.min(Math.max(ry, 0), height / 2);
        const segments = rx > 0 && ry > 0 ? pathSegments(`M${x + rx} ${y}H${x + width - rx}A${rx} ${ry} 0 0 1 ${x + width} ${y + ry}V${y + height - ry}A${rx} ${ry} 0 0 1 ${x + width - rx} ${y + height}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + height - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`)
          : [{ type: 'M', x, y }, { type: 'L', x: x + width, y }, { type: 'L', x: x + width, y: y + height }, { type: 'L', x, y: y + height }, { type: 'Z' }];
        shape(segments, here, state);
        return;
      }
      case 'circle': case 'ellipse': {
        const cx = at('cx');
        const cy = at('cy');
        const rx = node.localName === 'circle' ? at('r') : at('rx');
        const ry = node.localName === 'circle' ? at('r') : at('ry', rx);
        if (!(rx > 0) || !(ry > 0)) return;
        shape([{ type: 'M', x: cx + rx, y: cy }, ...ellipseCubics(cx, cy, rx, ry, 0, 0, 2 * Math.PI), { type: 'Z' }], here, state);
        return;
      }
      case 'line':
        shape([{ type: 'M', x: at('x1'), y: at('y1') }, { type: 'L', x: at('x2'), y: at('y2') }], here, { ...state, fill: 'none' });
        return;
      case 'polyline': case 'polygon': {
        const values = (node.getAttribute('points') ?? '').match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
        const segments = [];
        for (let i = 0; i + 1 < values.length; i += 2) segments.push({ type: i ? 'L' : 'M', x: values[i], y: values[i + 1] });
        if (segments.length < 2) return;
        if (node.localName === 'polygon') segments.push({ type: 'Z' });
        shape(segments, here, state);
        return;
      }
      case 'path':
        shape(pathSegments(node.getAttribute('d') ?? ''), here, state);
        return;
      case 'text': {
        text(node, here, state);
        return;
      }
      case 'image': {
        const href = node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
        const m2 = /^data:image\/([\w+.-]+);base64,(.*)$/s.exec(href);
        if (!m2) return;
        const x = at('x');
        const y = at('y');
        const width = at('width');
        const height = at('height');
        if (!(width > 0) || !(height > 0)) return;
        let bytes;
        try { bytes = fromBase64(m2[2]); } catch { return; }
        const stretch = String(node.getAttribute('preserveAspectRatio') ?? '').startsWith('none');
        if (m2[1] === 'svg+xml') {
          if (useDepth < MAX_USE_DEPTH && (budget.pictures += 1) <= MAX_PICTURES) for (const p of svgPrimitives(new TextDecoder().decode(bytes), { x: 0, y: 0, w: width, h: height, stretch, within: multiply(here, [1, 0, 0, 1, x, y]), depth: useDepth + 1, budget })) out.push(p);
          return;
        }
        // A picture clipped to a box shows that part of itself, as a cropped one is drawn.
        const clip = clipRect(node.parentNode);
        const crop = clip ? {
          l: Math.min(Math.max((clip.x - x) / width, 0), 0.95), t: Math.min(Math.max((clip.y - y) / height, 0), 0.95),
          r: Math.min(Math.max((x + width - clip.x - clip.w) / width, 0), 0.95), b: Math.min(Math.max((y + height - clip.y - clip.h) / height, 0), 0.95),
        } : null;
        const cut = crop && Object.values(crop).some((v) => v > 1e-4);
        const shown = cut ? { x: x + crop.l * width, y: y + crop.t * height, w: width * (1 - crop.l - crop.r), h: height * (1 - crop.t - crop.b) } : { x, y, w: width, h: height };
        const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => apply(here, shown.x + u * shown.w, shown.y + v * shown.h));
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        const left = Math.min(...xs);
        const top = Math.min(...ys);
        const upright = Math.abs(here[1]) + Math.abs(here[2]) < 1e-6 && here[0] > 0 && here[3] > 0;
        out.push({
          type: 'image', bytes, x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top, stretch, ...(cut ? { crop } : {}),
          ...(upright ? {} : { matrix: multiply(here, [width, 0, 0, height, x, y]) }),
        });
        return;
      }
      default:
        // Definitions, clipping, masks, styles, scripts and foreign content draw nothing themselves.
        return;
    }
    for (const child of node.children) walk(child, here, state, useDepth);
  };

  /** A text element's runs, each at its own position, in the PDF engine's text. */
  const text = (node, m, state) => {
    let cx = 0;
    let cy = 0;
    const run = (element, inherited) => {
      const own = declared(element);
      const s = { ...inherited };
      for (const key of INHERITED) if (own[key] !== undefined && own[key] !== 'inherit') s[key] = own[key];
      if (own.display === 'none') return;
      const xs = (element.getAttribute('x') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      const ys = (element.getAttribute('y') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      if (Number.isFinite(xs[0])) cx = xs[0];
      if (Number.isFinite(ys[0])) cy = ys[0];
      cx += number(element.getAttribute('dx'));
      cy += number(element.getAttribute('dy'));
      for (const child of element.childNodes) {
        if (child.nodeType === 3) {
          const words = child.nodeValue.replace(/\s+/g, ' ');
          if (!words.trim() || s.visibility === 'hidden') continue;
          const fill = colourOf(s.fill ?? '#000000', s, lookup);
          if (!fill) continue;
          const sizeScale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
          const size = length(s['font-size'], 16) * sizeScale;
          const [px, py] = apply(m, cx, cy);
          const anchor = s['text-anchor'];
          out.push({
            type: 'text', text: words.trim(), x: px, y: py - size * 0.8, size,
            bold: /bold|[6-9]00/.test(String(s['font-weight'] ?? '')), italic: /italic|oblique/.test(String(s['font-style'] ?? '')),
            align: anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left', fill,
            ...(Math.abs(m[1]) > 1e-6 ? { turn: (Math.atan2(m[1], m[0]) * 180) / Math.PI, baseline: [px, py] } : {}),
          });
          // The next run starts about where this one ended.
          if (anchor !== 'middle' && anchor !== 'end') cx += words.length * length(s['font-size'], 16) * 0.5;
        } else if (child.nodeType === 1 && (child.localName === 'tspan' || child.localName === 'a')) run(child, s);
      }
    };
    run(node, state);
  };

  walk(root, base, {}, box.depth ?? 0);
  return out;
}
