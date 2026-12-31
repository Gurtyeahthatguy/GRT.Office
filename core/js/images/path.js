/** SVG path data as absolute moves, lines and cubic curves, which every vector format can draw. */

/** More commands than this in one path, and the rest is left out. */
export const MAX_PATH_COMMANDS = 500_000;

/**
 * @typedef {{type: 'M', x: number, y: number} | {type: 'L', x: number, y: number}
 *   | {type: 'C', x1: number, y1: number, x2: number, y2: number, x: number, y: number} | {type: 'Z'}} Segment
 */

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function tokens(d) {
  const out = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  let m;
  while ((m = re.exec(d)) && out.length < MAX_PATH_COMMANDS * 8) out.push(m[1] ?? Number(m[2]));
  return out;
}

/** An elliptical arc as cubic curves, after the SVG specification's conversion from end points to centre. */
export function arcToCubics(x0, y0, rx, ry, angle, large, sweep, x, y) {
  if ((x0 === x && y0 === y)) return [];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry) return [{ type: 'L', x, y }];
  const phi = (angle * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = sign * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (x0 + x) / 2;
  const cy = sin * cx1 + cos * cy1 + (y0 + y) / 2;
  const angleOf = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta = angleOf(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angleOf((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  return ellipseCubics(cx, cy, rx, ry, phi, theta, delta);
}

/** Part of an ellipse from an angle through a sweep, as cubic curves of a quarter turn at most. */
export function ellipseCubics(cx, cy, rx, ry, phi, start, sweep) {
  const parts = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / parts;
  const t = (4 / 3) * Math.tan(step / 4);
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const at = (a) => {
    const ex = rx * Math.cos(a);
    const ey = ry * Math.sin(a);
    return [cx + cos * ex - sin * ey, cy + sin * ex + cos * ey];
  };
  const tangent = (a) => {
    const ex = -rx * Math.sin(a);
    const ey = ry * Math.cos(a);
    return [cos * ex - sin * ey, sin * ex + cos * ey];
  };
  const out = [];
  let a = start;
  for (let i = 0; i < parts; i += 1) {
    const b = a + step;
    const [ax, ay] = at(a);
    const [bx, by] = at(b);
    const [tax, tay] = tangent(a);
    const [tbx, tby] = tangent(b);
    out.push({ type: 'C', x1: ax + t * tax, y1: ay + t * tay, x2: bx - t * tbx, y2: by - t * tby, x: bx, y: by });
    a = b;
  }
  return out;
}

/**
 * SVG path data as absolute segments.
 * @param {string} d
 * @returns {Segment[]}
 */
export function pathSegments(d) {
  const list = tokens(String(d ?? ''));
  const out = [];
  let i = 0;
  let command = null;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let control = null;
  let quad = null;
  const number = () => {
    const v = list[i];
    if (typeof v !== 'number') return null;
    i += 1;
    return v;
  };
  while (i < list.length && out.length < MAX_PATH_COMMANDS) {
    if (typeof list[i] === 'string') { command = list[i]; i += 1; }
    if (!command) break;
    const upper = command.toUpperCase();
    const relative = command !== upper;
    if (upper === 'Z') {
      out.push({ type: 'Z' });
      x = startX;
      y = startY;
      control = null;
      quad = null;
      command = null;
      continue;
    }
    const args = [];
    for (let k = 0; k < ARGS[upper]; k += 1) {
      const v = number();
      if (v === null) { i = list.length; break; }
      args.push(v);
    }
    if (args.length < ARGS[upper]) break;
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    switch (upper) {
      case 'M':
        x = ox + args[0]; y = oy + args[1];
        startX = x; startY = y;
        out.push({ type: 'M', x, y });
        // Pairs after a move are lines.
        command = relative ? 'l' : 'L';
        control = null; quad = null;
        break;
      case 'L': x = ox + args[0]; y = oy + args[1]; out.push({ type: 'L', x, y }); control = null; quad = null; break;
      case 'H': x = ox + args[0]; out.push({ type: 'L', x, y }); control = null; quad = null; break;
      case 'V': y = oy + args[0]; out.push({ type: 'L', x, y }); control = null; quad = null; break;
      case 'C': {
        const s = { type: 'C', x1: ox + args[0], y1: oy + args[1], x2: ox + args[2], y2: oy + args[3], x: ox + args[4], y: oy + args[5] };
        out.push(s); control = [s.x2, s.y2]; quad = null; x = s.x; y = s.y;
        break;
      }
      case 'S': {
        const [rx, ry] = control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
        const s = { type: 'C', x1: rx, y1: ry, x2: ox + args[0], y2: oy + args[1], x: ox + args[2], y: oy + args[3] };
        out.push(s); control = [s.x2, s.y2]; quad = null; x = s.x; y = s.y;
        break;
      }
      case 'Q':
      case 'T': {
        const [qx, qy] = upper === 'Q' ? [ox + args[0], oy + args[1]] : quad ? [2 * x - quad[0], 2 * y - quad[1]] : [x, y];
        const ex = ox + args[upper === 'Q' ? 2 : 0];
        const ey = oy + args[upper === 'Q' ? 3 : 1];
        out.push({ type: 'C', x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y), x2: ex + (2 / 3) * (qx - ex), y2: ey + (2 / 3) * (qy - ey), x: ex, y: ey });
        quad = [qx, qy]; control = null; x = ex; y = ey;
        break;
      }
      case 'A': {
        const ex = ox + args[5];
        const ey = oy + args[6];
        out.push(...arcToCubics(x, y, args[0], args[1], args[2], args[3] ? 1 : 0, args[4] ? 1 : 0, ex, ey));
        x = ex; y = ey; control = null; quad = null;
        break;
      }
      default: i = list.length;
    }
  }
  return out;
}

/** The segments as path data again, numbers rounded to a hundredth. */
export function segmentsPath(segments) {
  const n = (v) => String(Math.round(v * 100) / 100);
  return segments.map((s) => (s.type === 'Z' ? 'Z' : s.type === 'C' ? `C${n(s.x1)} ${n(s.y1)} ${n(s.x2)} ${n(s.y2)} ${n(s.x)} ${n(s.y)}` : `${s.type}${n(s.x)} ${n(s.y)}`)).join('');
}

/** Each figure of the segments as a list of points, curves cut into lines short enough not to show. */
export function flatten(segments, tolerance = 0.25) {
  const figures = [];
  let current = null;
  let x = 0;
  let y = 0;
  for (const s of segments) {
    if (s.type === 'M') {
      current = { points: [[s.x, s.y]], closed: false };
      figures.push(current);
      x = s.x; y = s.y;
    } else if (s.type === 'Z') {
      if (current) {
        current.closed = true;
        const [fx, fy] = current.points[0];
        x = fx; y = fy;
        current = null;
      }
    } else {
      if (!current) { current = { points: [[x, y]], closed: false }; figures.push(current); }
      if (s.type === 'L') current.points.push([s.x, s.y]);
      else {
        // Enough pieces that each strays from the curve by less than the tolerance.
        const reach = Math.hypot(s.x1 - x, s.y1 - y) + Math.hypot(s.x2 - s.x1, s.y2 - s.y1) + Math.hypot(s.x - s.x2, s.y - s.y2);
        const pieces = Math.max(2, Math.min(64, Math.ceil(Math.sqrt(reach / tolerance))));
        for (let k = 1; k <= pieces; k += 1) {
          const t = k / pieces;
          const u = 1 - t;
          current.points.push([
            u * u * u * x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
            u * u * u * y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y,
          ]);
        }
      }
      x = s.x; y = s.y;
    }
  }
  return figures.filter((f) => f.points.length > 1);
}
