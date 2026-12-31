/** Tools › ImageMap: areas of a picture that each lead somewhere, kept in ODF's draw:image-map as LibreOffice keeps them. */

import { NS, kids, kid, attr, tag } from '../xml.js';

export const AREA_SHAPES = ['rect', 'circle', 'polygon'];
const LIMITS = { areas: 500, points: 500, text: 2000, href: 4000 };
const HUNDREDTHS = 2540 / 96;
const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
const text = (v, n = LIMITS.text) => String(v ?? '').slice(0, n);

/** One area as GRT keeps it, in pixels from the picture's top left corner, or null when it is no shape. */
function cleanArea(a) {
  if (!AREA_SHAPES.includes(a?.shape)) return null;
  const out = { shape: a.shape };
  if (a.shape === 'rect') {
    for (const k of ['x', 'y', 'w', 'h']) out[k] = num(a[k]);
    if (Object.values(out).some((v) => v === null) || out.w <= 0 || out.h <= 0) return null;
  } else if (a.shape === 'circle') {
    for (const k of ['cx', 'cy', 'r']) out[k] = num(a[k]);
    if (Object.values(out).some((v) => v === null) || out.r <= 0) return null;
  } else {
    out.points = (Array.isArray(a.points) ? a.points : []).slice(0, LIMITS.points).map((p) => ({ x: num(p?.x), y: num(p?.y) })).filter((p) => p.x !== null && p.y !== null);
    if (out.points.length < 3) return null;
  }
  out.href = text(a.href, LIMITS.href);
  for (const k of ['title', 'name', 'description', 'target']) if (a[k]) out[k] = text(a[k]);
  out.active = a.active !== false;
  return out;
}

export function cleanImageMap(list) {
  return (Array.isArray(list) ? list : []).slice(0, LIMITS.areas).map(cleanArea).filter(Boolean);
}

/** The area under a point of the picture, the last drawn first, as a browser's image map answers. */
export function areaAt(map, x, y) {
  for (const a of [...(map ?? [])].reverse()) {
    if (a.shape === 'rect' && x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) return a;
    if (a.shape === 'circle' && (x - a.cx) ** 2 + (y - a.cy) ** 2 <= a.r ** 2) return a;
    if (a.shape === 'polygon') {
      let inside = false;
      for (let i = 0, j = a.points.length - 1; i < a.points.length; j = i, i += 1) {
        const p = a.points[i]; const q = a.points[j];
        if ((p.y > y) !== (q.y > y) && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
      }
      if (inside) return a;
    }
  }
  return null;
}

/** The areas of a frame's image map, its lengths turned to pixels by `toPx`. */
export function readImageMap(frame, toPx) {
  const holder = kid(frame, NS.draw, 'image-map');
  if (!holder) return [];
  const px = (v) => toPx(v) ?? null;
  const out = [];
  for (const node of kids(holder, NS.draw)) {
    const common = {
      href: attr(node, NS.xlink, 'href') ?? '', name: attr(node, NS.office, 'name') ?? undefined, target: attr(node, NS.office, 'target-frame-name') ?? undefined,
      title: kid(node, NS.svg, 'title')?.textContent, description: kid(node, NS.svg, 'desc')?.textContent, active: attr(node, NS.draw, 'nohref') !== 'nohref',
    };
    if (node.localName === 'area-rectangle') out.push({ shape: 'rect', x: px(attr(node, NS.svg, 'x')), y: px(attr(node, NS.svg, 'y')), w: px(attr(node, NS.svg, 'width')), h: px(attr(node, NS.svg, 'height')), ...common });
    else if (node.localName === 'area-circle') out.push({ shape: 'circle', cx: px(attr(node, NS.svg, 'cx')), cy: px(attr(node, NS.svg, 'cy')), r: px(attr(node, NS.svg, 'r')), ...common });
    else if (node.localName === 'area-polygon') {
      // The points are in the view box, which spans the area's box.
      const x = px(attr(node, NS.svg, 'x')) ?? 0; const y = px(attr(node, NS.svg, 'y')) ?? 0;
      const w = px(attr(node, NS.svg, 'width')) ?? 0; const h = px(attr(node, NS.svg, 'height')) ?? 0;
      const vb = String(attr(node, NS.svg, 'viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
      if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) continue;
      const points = String(attr(node, NS.draw, 'points') ?? '').trim().split(/\s+/).slice(0, LIMITS.points).map((pair) => pair.split(',').map(Number))
        .filter((p) => p.length === 2 && p.every(Number.isFinite)).map(([a, b]) => ({ x: x + ((a - vb[0]) * w) / vb[2], y: y + ((b - vb[1]) * h) / vb[3] }));
      out.push({ shape: 'polygon', points, ...common });
    }
  }
  return cleanImageMap(out);
}

/** The draw:image-map of a picture's areas, its lengths written by `len`. */
export function writeImageMap(map, len) {
  const areas = cleanImageMap(map);
  if (!areas.length) return null;
  return tag('draw:image-map', {}, areas.map((a) => {
    const link = {
      'xlink:href': a.href, 'xlink:type': 'simple', 'office:target-frame-name': a.target ?? null, 'xlink:show': a.target ? (a.target === '_self' ? 'replace' : 'new') : null,
      'office:name': a.name ?? null, 'draw:nohref': a.active ? null : 'nohref',
    };
    const words = [a.title ? tag('svg:title', {}, a.title) : null, a.description ? tag('svg:desc', {}, a.description) : null];
    if (a.shape === 'rect') return tag('draw:area-rectangle', { ...link, 'svg:x': len(a.x), 'svg:y': len(a.y), 'svg:width': len(a.w), 'svg:height': len(a.h) }, words);
    if (a.shape === 'circle') return tag('draw:area-circle', { ...link, 'svg:cx': len(a.cx), 'svg:cy': len(a.cy), 'svg:r': len(a.r) }, words);
    const xs = a.points.map((p) => p.x); const ys = a.points.map((p) => p.y);
    const w = Math.max(Math.max(...xs) - Math.min(...xs), 1); const h = Math.max(Math.max(...ys) - Math.min(...ys), 1);
    // As LibreOffice writes it, the only way it reads it: the box at the corner, the points in hundredths of a millimetre from there.
    const points = a.points.map((p) => `${Math.round(p.x * HUNDREDTHS)},${Math.round(p.y * HUNDREDTHS)}`).join(' ');
    return tag('draw:area-polygon', { ...link, 'svg:x': len(0), 'svg:y': len(0), 'svg:width': len(w), 'svg:height': len(h), 'svg:viewBox': `0 0 ${Math.round(w * HUNDREDTHS)} ${Math.round(h * HUNDREDTHS)}`, 'draw:points': points }, words);
  }));
}
