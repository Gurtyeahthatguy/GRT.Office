/** Insert › Sparkline: small charts drawn inside a cell from a row or column of values, kept in groups that share their look. */

export const SPARKLINE_TYPES = ['line', 'column', 'stacked'];
export const SPARKLINE_LIMITS = { groups: 1000, items: 20000, points: 10000 };
const AXES = ['individual', 'group', 'custom'];
const EMPTY = ['gap', 'zero', 'span'];
const FLAGS = ['markers', 'high', 'low', 'first', 'last', 'negative', 'xAxis', 'hidden', 'rightToLeft'];
export const SPARKLINE_COLORS = {
  series: '#376092', negative: '#d00000', axis: '#000000', markers: '#d00000', first: '#d00000', last: '#d00000', high: '#d00000', low: '#d00000',
};

const isArea = (a) => a && [a.top, a.left, a.bottom, a.right].every((n) => Number.isInteger(n) && n >= 0) && a.bottom >= a.top && a.right >= a.left;
const colour = (c, fallback) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c.toLowerCase() : fallback);

/** A group's look, with the defaults for what it lacks. */
export function cleanSparklineLook(group) {
  const out = {
    type: SPARKLINE_TYPES.includes(group?.type) ? group.type : 'line',
    lineWidth: Number.isFinite(group?.lineWidth) && group.lineWidth > 0 && group.lineWidth <= 20 ? group.lineWidth : 0.75,
    empty: EMPTY.includes(group?.empty) ? group.empty : 'gap',
    minAxis: AXES.includes(group?.minAxis) ? group.minAxis : 'individual',
    maxAxis: AXES.includes(group?.maxAxis) ? group.maxAxis : 'individual',
    colors: Object.fromEntries(Object.entries(SPARKLINE_COLORS).map(([k, v]) => [k, colour(group?.colors?.[k], v)])),
  };
  for (const flag of FLAGS) if (group?.[flag] === true) out[flag] = true;
  if (out.minAxis === 'custom') out.manualMin = Number.isFinite(group?.manualMin) ? group.manualMin : 0;
  if (out.maxAxis === 'custom') out.manualMax = Number.isFinite(group?.manualMax) ? group.manualMax : 0;
  return out;
}

/** A sheet's sparkline groups made safe: each with its look and its cells, each cell drawing one range of this sheet or a named one. */
export function cleanSparklines(list) {
  const out = [];
  let items = 0;
  const taken = new Set();
  for (const group of Array.isArray(list) ? list.slice(0, SPARKLINE_LIMITS.groups) : []) {
    const kept = [];
    for (const item of Array.isArray(group?.items) ? group.items : []) {
      if (items >= SPARKLINE_LIMITS.items || !Number.isInteger(item?.row) || !Number.isInteger(item?.col) || item.row < 0 || item.col < 0 || !isArea(item.area)) continue;
      const at = `${item.row},${item.col}`;
      if (taken.has(at)) continue;
      taken.add(at);
      items += 1;
      const sheet = typeof item.sheet === 'string' && item.sheet && item.sheet.length <= 255 ? item.sheet : null;
      kept.push({ row: item.row, col: item.col, area: { top: item.area.top, left: item.area.left, bottom: item.area.bottom, right: item.area.right }, ...(sheet ? { sheet } : {}) });
    }
    if (kept.length) out.push({ ...cleanSparklineLook(group), items: kept });
  }
  return out;
}

/** The numbers a sparkline draws, in order; an empty or text cell is null, zero or left out as the group says. */
export function sparklineValues(group, area, valueAt) {
  const values = [];
  const across = area.top === area.bottom;
  const count = across ? area.right - area.left + 1 : area.bottom - area.top + 1;
  for (let i = 0; i < Math.min(count, SPARKLINE_LIMITS.points); i += 1) {
    const v = across ? valueAt(area.top, area.left + i) : valueAt(area.top + i, area.left);
    if (typeof v === 'number' && Number.isFinite(v)) values.push(v);
    else if (typeof v === 'boolean') values.push(v ? 1 : 0);
    else if (group.empty === 'zero') values.push(0);
    else if (group.empty === 'gap') values.push(null);
  }
  return group.rightToLeft ? values.reverse() : values;
}

/** The lowest and highest value of the axis, by the group's choice: each sparkline's own, the group's together, or written in. */
export function sparklineScale(group, values, groupValues) {
  const own = values.filter((v) => v !== null);
  const all = (groupValues ?? [values]).flat().filter((v) => v !== null);
  const pick = (axis, manual, list, fn) => (axis === 'custom' ? manual : list.length ? fn(...list) : 0);
  let min = pick(group.minAxis, group.manualMin, group.minAxis === 'group' ? all : own, Math.min);
  let max = pick(group.maxAxis, group.manualMax, group.maxAxis === 'group' ? all : own, Math.max);
  if (group.type === 'column' && group.minAxis !== 'custom') min = Math.min(min, 0);
  if (group.type === 'column' && group.maxAxis !== 'custom') max = Math.max(max, 0);
  if (max === min) { max += 1; min -= group.type === 'line' ? 1 : 0; }
  return { min, max };
}

const n = (v) => Math.round(v * 100) / 100;

/** The sparkline as SVG, `width` by `height` pixels. */
export function sparklineSvg(group, values, { width, height, scale }) {
  const pad = 2;
  const w = Math.max(1, width - pad * 2);
  const h = Math.max(1, height - pad * 2);
  const { min, max } = scale ?? sparklineScale(group, values);
  const y = (v) => pad + h - ((Math.min(Math.max(v, min), max) - min) / (max - min)) * h;
  const c = group.colors;
  const present = values.map((v, i) => [v, i]).filter(([v]) => v !== null);
  const highest = present.length ? Math.max(...present.map(([v]) => v)) : null;
  const lowest = present.length ? Math.min(...present.map(([v]) => v)) : null;
  const firstAt = present[0]?.[1];
  const lastAt = present[present.length - 1]?.[1];
  // A point's colour: first, last, high, low, negative, then marker, as Calc picks them.
  const special = (v, i) => (group.first && i === firstAt ? c.first : group.last && i === lastAt ? c.last
    : group.high && v === highest ? c.high : group.low && v === lowest ? c.low : group.negative && v < 0 ? c.negative : null);
  const parts = [];
  const count = values.length;
  if (group.type === 'line') {
    const x = (i) => pad + (count > 1 ? (i / (count - 1)) * w : w / 2);
    let run = [];
    const flush = () => { if (run.length > 1) parts.push(`<polyline fill="none" stroke="${c.series}" stroke-width="${n(group.lineWidth * 4 / 3)}" stroke-linejoin="round" points="${run.join(' ')}"/>`); run = []; };
    values.forEach((v, i) => { if (v === null) flush(); else run.push(`${n(x(i))},${n(y(v))}`); });
    flush();
    const r = Math.max(1.5, group.lineWidth);
    for (const [v, i] of present) {
      const fill = special(v, i) ?? (group.markers ? c.markers : null);
      if (fill) parts.push(`<circle cx="${n(x(i))}" cy="${n(y(v))}" r="${n(r)}" fill="${fill}"/>`);
    }
    if (present.length === 1) parts.push(`<circle cx="${n(x(present[0][1]))}" cy="${n(y(present[0][0]))}" r="${n(r)}" fill="${c.series}"/>`);
  } else {
    const slot = w / Math.max(1, count);
    const bar = Math.max(1, slot * 0.8);
    for (const [v, i] of present) {
      const fill = special(v, i) ?? (v < 0 && group.negative ? c.negative : c.series);
      if (group.type === 'stacked') {
        if (v === 0) continue;
        const top = v > 0 ? pad : pad + h / 2;
        parts.push(`<rect x="${n(pad + i * slot + (slot - bar) / 2)}" y="${n(top)}" width="${n(bar)}" height="${n(h / 2)}" fill="${fill}"/>`);
      } else {
        const base = y(Math.min(Math.max(0, min), max));
        const top = Math.min(base, y(v));
        parts.push(`<rect x="${n(pad + i * slot + (slot - bar) / 2)}" y="${n(top)}" width="${n(bar)}" height="${n(Math.max(1, Math.abs(base - y(v))))}" fill="${fill}"/>`);
      }
    }
  }
  if (group.xAxis) {
    const at = group.type === 'stacked' ? pad + h / 2 : min <= 0 && max >= 0 ? y(0) : null;
    if (at !== null) parts.push(`<line x1="${pad}" x2="${n(pad + w)}" y1="${n(at)}" y2="${n(at)}" stroke="${c.axis}" stroke-width="1"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="sparkline" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${parts.join('')}</svg>`;
}

/** The cells of a sheet that hold a sparkline, by `row,col`, with their group. */
export function sparklineIndex(sheet) {
  const index = new Map();
  for (const group of sheet.sparklines ?? []) for (const item of group.items) index.set(`${item.row},${item.col}`, { group, item });
  return index;
}

/**
 * Splits a range of data among the cells that draw it: one row or column of data each, along the longer side of the target.
 * @returns {{area: object}[] | null} null when they do not match.
 */
export function splitSource(area, targets) {
  const rows = area.bottom - area.top + 1;
  const cols = area.right - area.left + 1;
  if (targets.length === 1) return rows === 1 || cols === 1 ? [{ area }] : null;
  if (rows === targets.length) return targets.map((_, i) => ({ area: { top: area.top + i, bottom: area.top + i, left: area.left, right: area.right } }));
  if (cols === targets.length) return targets.map((_, i) => ({ area: { top: area.top, bottom: area.bottom, left: area.left + i, right: area.left + i } }));
  return null;
}
