/**
 * Draw's Shape commands that make new outlines from old: Combine and Split, Merge, Subtract and Intersect,
 * Connect and Break, Cross-fading, and the deforming Transformations. Outlines are taken on the page, turns and flips applied.
 */

import { shapeToSubpaths, flattenSubpaths, toPage, cleanSubpaths, fitPathBox, makeGroup } from './objects.js';

/** How many straight pieces a curve becomes where an operation needs straight lines. */
const STEPS = 24;
/** The most straight pieces an operation works on, so a hostile drawing cannot stall it. */
export const SEGMENT_LIMIT = 4000;

/** An object's, or a node's, outline on the page as subpaths of nodes; null for what has none. */
export function outlineOnPage(o) {
  let subpaths = null;
  if (o.kind === 'shape' || (!o.kind && o.shape)) subpaths = shapeToSubpaths({ ...o, kind: 'shape' });
  else if (o.kind === 'path') subpaths = o.subpaths ?? [];
  else if (o.kind === 'line') {
    const [x1, y1, x2, y2] = o.direction === 'up' ? [0, o.h, o.w, 0] : [0, 0, o.w, o.h];
    subpaths = [{ closed: false, nodes: [{ x: x1, y: y1 }, { x: x2, y: y2 }] }];
  } else if (['image', 'text', 'table', 'media', 'control', 'chart', 'formula'].includes(o.kind)) {
    subpaths = [{ closed: true, nodes: [{ x: 0, y: 0 }, { x: o.w, y: 0 }, { x: o.w, y: o.h }, { x: 0, y: o.h }] }];
  }
  if (!subpaths?.length) return null;
  const map = (p) => toPage(o, p);
  return subpaths.map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => ({ ...map(n), ...(n.in ? { in: map(n.in) } : {}), ...(n.out ? { out: map(n.out) } : {}) })) }));
}

/** A path object for subpaths drawn on the page, its box fitted round them, with a look. */
export function pathOnPage(subpaths, look = {}) {
  const o = { kind: 'path', x: 0, y: 0, w: 1, h: 1, rotation: 0, subpaths: cleanSubpaths(subpaths), ...look };
  fitPathBox(o);
  return o;
}

/** The look an operation's result takes: the lowest object's line, area and shadow. */
export const lookOf = (o) => ({
  ...(o.line ? { line: { ...o.line } } : {}), ...(o.fillLook ? { fillLook: { ...o.fillLook } } : {}), ...(o.shadow ? { shadow: true } : {}),
  ...(o.redaction ? { redaction: true, name: 'FreeformRedactionShape' } : {}),
});

/** The look of the lowest, and a redaction still when any of them is one, or what it hides would be left in a redacted copy. */
const lookOfAll = (list) => ({ ...lookOf(list[0]), ...lookOf({ redaction: list.some((o) => o.redaction) }) });

/** Combine: the outlines of all, one path whose overlaps are holes; the look of the lowest. */
export function combine(list) {
  const outlines = list.map(outlineOnPage).filter(Boolean);
  if (outlines.length < 2) return null;
  return pathOnPage(outlines.flat(), lookOfAll(list));
}

/** Split: a combined path back into one path for each of its outlines. */
export function split(o) {
  const outline = outlineOnPage(o);
  if (!outline || outline.length < 2) return null;
  return outline.map((s) => pathOnPage([s], lookOf(o)));
}

/** Connect: the outlines one after the other, joined into one open line, in the order given. */
export function connect(list) {
  const nodes = [];
  for (const o of list) {
    for (const s of outlineOnPage(o) ?? []) {
      nodes.push(...s.nodes.map((n) => ({ ...n })));
      // A closed outline is gone round once, back to where it began.
      if (s.closed && s.nodes.length > 1) nodes.push({ x: s.nodes[0].x, y: s.nodes[0].y, ...(s.nodes[0].in ? { in: { ...s.nodes[0].in } } : {}) });
    }
  }
  if (nodes.length < 2 || list.length < 2) return null;
  const look = lookOfAll(list);
  return pathOnPage([{ closed: false, nodes }], { ...look, fillLook: { type: 'none' } });
}

/** Break: a line or a curve taken apart into its pieces, each one a line of its own. */
export function breakApart(o) {
  const outline = outlineOnPage(o);
  if (!outline) return null;
  const pieces = [];
  for (const s of outline) {
    const count = s.nodes.length;
    const steps = s.closed ? count : count - 1;
    for (let i = 0; i < steps && pieces.length < 1000; i += 1) {
      const a = s.nodes[i];
      const b = s.nodes[(i + 1) % count];
      pieces.push(pathOnPage([{ closed: false, nodes: [{ x: a.x, y: a.y, ...(a.out ? { out: a.out } : {}) }, { x: b.x, y: b.y, ...(b.in ? { in: b.in } : {}) }] }], { ...lookOf(o), fillLook: { type: 'none' } }));
    }
  }
  return pieces.length > 1 ? pieces : null;
}

// Merge, Subtract and Intersect: every edge of the outlines cut where it meets another, and kept where it parts inside from outside.

const rings = (o) => flattenSubpaths(outlineOnPage(o) ?? [], STEPS).filter((s) => s.nodes.length > 2).map((s) => s.nodes.map((n) => [n.x, n.y]));

/** Whether a point is inside rings, the even-odd way Draw fills a combined outline. */
function inside(list, x, y) {
  let odd = false;
  for (const ring of list) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
}

const KEY = 1e4;
const key = (p) => `${Math.round(p[0] * KEY)},${Math.round(p[1] * KEY)}`;

/**
 * The outline of what an operation keeps of the shapes: 'merge' all their area, 'subtract' the first's less the others',
 * 'intersect' only where all of them are. Null when nothing is left or the drawing is too detailed.
 * @returns {?{closed: boolean, nodes: {x: number, y: number}[]}[]} subpaths on the page
 */
export function booleanOutline(list, how) {
  const shapes = list.map(rings).filter((r) => r.length);
  if (shapes.length < 2) return null;
  const segments = [];
  shapes.forEach((shape) => { for (const ring of shape) ring.forEach((p, i) => segments.push([p, ring[(i + 1) % ring.length]])); });
  if (segments.length > SEGMENT_LIMIT) return null;
  // Where each edge is cut: at every crossing, and where another edge's end or a shared stretch touches it.
  const cuts = segments.map(() => [0, 1]);
  const tiny = 1e-9;
  for (let i = 0; i < segments.length; i += 1) {
    const [p, p2] = segments[i];
    const r = [p2[0] - p[0], p2[1] - p[1]];
    for (let j = i + 1; j < segments.length; j += 1) {
      const [q, q2] = segments[j];
      const s = [q2[0] - q[0], q2[1] - q[1]];
      if (Math.max(p[0], p2[0]) < Math.min(q[0], q2[0]) - 1e-6 || Math.max(q[0], q2[0]) < Math.min(p[0], p2[0]) - 1e-6
        || Math.max(p[1], p2[1]) < Math.min(q[1], q2[1]) - 1e-6 || Math.max(q[1], q2[1]) < Math.min(p[1], p2[1]) - 1e-6) continue;
      const d = r[0] * s[1] - r[1] * s[0];
      const qp = [q[0] - p[0], q[1] - p[1]];
      if (Math.abs(d) > tiny) {
        const t = (qp[0] * s[1] - qp[1] * s[0]) / d;
        const u = (qp[0] * r[1] - qp[1] * r[0]) / d;
        if (t > -1e-9 && t < 1 + 1e-9 && u > -1e-9 && u < 1 + 1e-9) { cuts[i].push(t); cuts[j].push(u); }
      } else if (Math.abs(qp[0] * r[1] - qp[1] * r[0]) < 1e-6 * Math.hypot(...r)) {
        // On one line: each is cut where the other ends.
        const along = (pt, a, v) => ((pt[0] - a[0]) * v[0] + (pt[1] - a[1]) * v[1]) / (v[0] * v[0] + v[1] * v[1] || 1);
        for (const e of [q, q2]) { const t = along(e, p, r); if (t > 0 && t < 1) cuts[i].push(t); }
        for (const e of [p, p2]) { const u = along(e, q, s); if (u > 0 && u < 1) cuts[j].push(u); }
      }
    }
  }
  const keep = (x, y) => {
    const hits = shapes.map((shape) => inside(shape, x, y));
    if (how === 'merge') return hits.some(Boolean);
    if (how === 'intersect') return hits.every(Boolean);
    return hits[0] && !hits.slice(1).some(Boolean);
  };
  // Each piece once, kept when it parts what is kept from what is not, turned so what is kept lies on its left.
  const pieces = new Map();
  segments.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i].map((t) => Math.min(1, Math.max(0, t))))].sort((m, n) => m - n);
    for (let k = 0; k + 1 < ts.length; k += 1) {
      const from = [a[0] + (b[0] - a[0]) * ts[k], a[1] + (b[1] - a[1]) * ts[k]];
      const to = [a[0] + (b[0] - a[0]) * ts[k + 1], a[1] + (b[1] - a[1]) * ts[k + 1]];
      const kf = key(from); const kt = key(to);
      if (kf === kt) continue;
      const id = kf < kt ? `${kf}|${kt}` : `${kt}|${kf}`;
      if (!pieces.has(id)) pieces.set(id, [from, to]);
    }
  });
  const edges = [];
  for (const [from, to] of pieces.values()) {
    const mx = (from[0] + to[0]) / 2; const my = (from[1] + to[1]) / 2;
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const nx = -(to[1] - from[1]) / len; const ny = (to[0] - from[0]) / len;
    const e = Math.min(1e-3, len / 4);
    const left = keep(mx + nx * e, my + ny * e);
    const right = keep(mx - nx * e, my - ny * e);
    if (left === right) continue;
    edges.push(left ? { a: from, b: to } : { a: to, b: from });
  }
  // The kept pieces chained end to start into closed outlines.
  const starts = new Map();
  for (const e of edges) { const k = key(e.a); if (!starts.has(k)) starts.set(k, []); starts.get(k).push(e); }
  const out = [];
  for (const first of edges) {
    if (first.used) continue;
    const ring = [];
    let e = first;
    for (let guard = 0; e && !e.used && guard < edges.length + 1; guard += 1) {
      e.used = true;
      ring.push(e.a);
      const heading = Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]);
      const next = (starts.get(key(e.b)) ?? []).filter((c) => !c.used);
      // Where several go on, the sharpest turn keeps each outline simple.
      next.sort((m, n) => turn(heading, m) - turn(heading, n));
      e = next[0];
    }
    if (ring.length > 2) out.push({ closed: true, nodes: simplify(ring).map(([x, y]) => ({ x, y })) });
  }
  return out.length ? out : null;
}

const turn = (heading, e) => {
  let a = Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]) - heading;
  while (a <= -Math.PI) a += 2 * Math.PI;
  while (a > Math.PI) a -= 2 * Math.PI;
  return -a;
};

/** Points on a straight run between two others left out. */
function simplify(ring) {
  const out = ring.filter((p, i) => {
    const a = ring[(i - 1 + ring.length) % ring.length];
    const b = ring[(i + 1) % ring.length];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-6 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  return out.length > 2 ? out : ring;
}

/** Merge, Subtract or Intersect as a path with the lowest object's look, or null when nothing is left. */
export function booleanOf(list, how) {
  const outline = booleanOutline(list, how);
  return outline ? pathOnPage(outline, how === 'subtract' ? lookOf(list[0]) : lookOfAll(list)) : null;
}

// Cross-fading

/** A closed outline as points spaced evenly along it, so two can be blended point by point. */
function resample(nodes, count) {
  const pts = nodes.map((n) => [n.x, n.y]);
  pts.push(pts[0]);
  const lengths = [0];
  for (let i = 1; i < pts.length; i += 1) lengths.push(lengths[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = lengths[lengths.length - 1] || 1;
  const out = [];
  let j = 1;
  for (let k = 0; k < count; k += 1) {
    const at = (k / count) * total;
    while (j < lengths.length - 1 && lengths[j] < at) j += 1;
    const span = lengths[j] - lengths[j - 1] || 1;
    const t = (at - lengths[j - 1]) / span;
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t]);
  }
  return out;
}

const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

const mix = (a, b, t) => {
  const p = (c) => [1, 3, 5].map((i) => parseInt(String(c).slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(a ?? '') || !/^#[0-9a-f]{6}$/i.test(b ?? '')) return a ?? b;
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

/**
 * Cross-fading: the steps between two shapes, their outlines and, when asked, their colours blended, grouped with the two.
 * @param {{increments?: number, attributes?: boolean, orientation?: boolean, makeId?: () => string}} how
 */
export function crossFade(a, b, how = {}) {
  const steps = Math.max(1, Math.min(256, Math.round(how.increments ?? 16)));
  const ringOf = (o) => flattenSubpaths(outlineOnPage(o) ?? [], STEPS).filter((s) => s.nodes.length > 2).sort((m, n) => Math.abs(area(n.nodes.map((q) => [q.x, q.y]))) - Math.abs(area(m.nodes.map((q) => [q.x, q.y]))))[0];
  const ra = ringOf(a); const rb = ringOf(b);
  if (!ra || !rb) return null;
  const count = 64;
  const pa = resample(ra.nodes, count);
  let pb = resample(rb.nodes, count);
  if (how.orientation !== false) {
    // Same orientation: both go round the same way, from the points nearest each other.
    if (Math.sign(area(pa)) !== Math.sign(area(pb))) pb = pb.reverse();
    let best = 0; let least = Infinity;
    for (let k = 0; k < count; k += 1) { const d = Math.hypot(pb[k][0] - pa[0][0], pb[k][1] - pa[0][1]); if (d < least) { least = d; best = k; } }
    pb = [...pb.slice(best), ...pb.slice(0, best)];
  }
  const blend = (t) => {
    const look = how.attributes === false ? lookOf(a) : {
      ...(a.line || b.line ? { line: { ...(a.line ?? b.line), color: mix(a.line?.color ?? '#3465a4', b.line?.color ?? '#3465a4', t), width: (a.line?.width ?? 1) + ((b.line?.width ?? 1) - (a.line?.width ?? 1)) * t } } : {}),
      fillLook: a.fillLook?.type === 'solid' && b.fillLook?.type === 'solid' ? { type: 'solid', color: mix(a.fillLook.color, b.fillLook.color, t) } : { ...(a.fillLook ?? b.fillLook ?? { type: 'solid', color: '#729fcf' }) },
    };
    return pathOnPage([{ closed: true, nodes: pa.map((p, k) => ({ x: p[0] + (pb[k][0] - p[0]) * t, y: p[1] + (pb[k][1] - p[1]) * t })) }], look);
  };
  const members = [pathOnPage(outlineOnPage(a), lookOf(a)), ...Array.from({ length: steps }, (_, k) => blend((k + 1) / (steps + 1))), pathOnPage(outlineOnPage(b), lookOf(b))];
  members.forEach((m, i) => { m.id = how.makeId?.() ?? `cf${i}`; m.z = i; });
  return makeGroup(members, how.makeId?.() ?? 'cross-fade');
}

// Transformations

/**
 * Shape › Transformations: slanted, set in perspective or bent as on a circle, as Draw's modes do; the outline on the page.
 * @param {{slant?: number, distort?: number, bend?: number}} how slant in degrees, distort and bend in percent
 */
export function transformed(o, how) {
  const outline = outlineOnPage(o);
  if (!outline) return null;
  // Straight sides are cut into pieces, so a bend or a perspective curves them.
  const flat = flattenSubpaths(outline, STEPS).map((s) => ({ closed: s.closed, nodes: s.nodes.flatMap((n, i) => {
    const next = s.nodes[(i + 1) % s.nodes.length];
    if (!s.closed && i === s.nodes.length - 1) return [n];
    return Array.from({ length: 8 }, (_, k) => ({ x: n.x + ((next.x - n.x) * k) / 8, y: n.y + ((next.y - n.y) * k) / 8 }));
  }) }));
  const xs = flat.flatMap((s) => s.nodes.map((n) => n.x)); const ys = flat.flatMap((s) => s.nodes.map((n) => n.y));
  const x0 = Math.min(...xs); const y0 = Math.min(...ys); const w = Math.max(...xs) - x0 || 1; const h = Math.max(...ys) - y0 || 1;
  const slant = Math.tan((Math.max(-80, Math.min(80, how.slant ?? 0)) * Math.PI) / 180);
  const distort = Math.max(-90, Math.min(90, how.distort ?? 0)) / 100;
  const bend = Math.max(-100, Math.min(100, how.bend ?? 0)) / 100;
  const move = ({ x, y }) => {
    const u = (x - x0) / w; const v = (y - y0) / h;
    let nx = x + (1 - v) * h * slant;
    // Distort narrows the top, as a page seen in perspective.
    nx = x0 + w / 2 + (nx - x0 - w / 2) * (1 - distort * (1 - v));
    // Set in Circle lifts the middle and leaves the ends, as an arch.
    const ny = y - bend * h * 0.5 * (1 - (2 * u - 1) ** 2);
    return { x: nx, y: ny };
  };
  return pathOnPage(flat.map((s) => ({ closed: s.closed, nodes: s.nodes.map(move) })), lookOf(o));
}
