/** What the View menus of the drawing programs share: the Color Bar, the rulers, a zoom's history and where a move snaps to. */

export const CM = 96 / 2.54;

/** The colours of the Color Bar: greys, then twelve hues in a light, a full and a dark shade. */
export const BAR_COLOURS = (() => {
  const greys = ['#000000', '#333333', '#666666', '#999999', '#cccccc', '#eeeeee', '#ffffff'];
  const hues = [0, 30, 50, 60, 90, 120, 160, 190, 210, 240, 270, 310];
  const hsl = (h, s, l) => {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0');
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  return [...greys, ...[0.8, 0.5, 0.3].flatMap((l) => hues.map((h) => hsl(h, 0.75, l)))];
})();

/**
 * The Color Bar: a click gives its colour to the area of what is chosen, a right click to its line, as LibreOffice's does.
 * @param {Document} doc
 * @param {(colour: string, line: boolean) => void} pick the colour, or 'none'
 */
export function colorBarElement(doc, pick) {
  const bar = doc.createElement('div');
  bar.className = 'color-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Color Bar');
  bar.innerHTML = `<button type="button" data-colour="none" title="None" aria-label="None" class="none"></button>${BAR_COLOURS.map((c) => `<button type="button" data-colour="${c}" title="${c}" aria-label="${c}" style="background:${c}"></button>`).join('')}`;
  const choose = (event, line) => {
    const colour = event.target.closest?.('[data-colour]')?.dataset.colour;
    if (!colour) return;
    event.preventDefault();
    pick(colour, line);
  };
  bar.addEventListener('click', (event) => choose(event, false));
  bar.addEventListener('contextmenu', (event) => choose(event, true));
  return bar;
}

/** A ruler's step in centimetres: the smallest of 1, 2, 5, 10 and 20 whose marks stand far enough apart. */
export const rulerStep = (pxPerCm) => [1, 2, 5, 10, 20].find((s) => s * pxPerCm >= 28) ?? 50;

/**
 * One ruler in centimetres from the page's corner, the page lighter, the chosen objects' extent shaded.
 * @param {HTMLCanvasElement} canvas
 * @param {{vertical: boolean, length: number, origin: number, size: number, perCm: number, chosen?: ?{from: number, span: number},
 *   colours?: {back?: string, page?: string, marks?: string}}} r lengths in screen pixels along the ruler
 */
export function drawRuler(canvas, r) {
  const thick = 18;
  const ratio = globalThis.devicePixelRatio || 1;
  canvas.width = Math.round((r.vertical ? thick : r.length) * ratio);
  canvas.height = Math.round((r.vertical ? r.length : thick) * ratio);
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return false;
  const colours = { back: '#f4f4f4', page: '#ffffff', marks: '#777777', ...r.colours };
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = colours.back;
  ctx.fillRect(0, 0, r.vertical ? thick : r.length, r.vertical ? r.length : thick);
  ctx.fillStyle = colours.page;
  if (r.vertical) ctx.fillRect(0, r.origin, thick, r.size); else ctx.fillRect(r.origin, 0, r.size, thick);
  if (r.chosen) {
    ctx.fillStyle = 'rgba(31, 111, 235, 0.25)';
    if (r.vertical) ctx.fillRect(0, r.chosen.from, thick, r.chosen.span); else ctx.fillRect(r.chosen.from, 0, r.chosen.span, thick);
  }
  ctx.strokeStyle = colours.marks;
  ctx.fillStyle = colours.marks;
  ctx.font = '9px system-ui, sans-serif';
  ctx.beginPath();
  const step = rulerStep(r.perCm);
  const first = Math.floor(-r.origin / r.perCm / step) * step;
  // Bounded, so a tiny zoom never draws a mark per pixel.
  for (let cm = first, n = 0; r.origin + cm * r.perCm < r.length && n < 2000; cm += step / 2, n += 1) {
    const at = Math.round(r.origin + cm * r.perCm) + 0.5;
    const major = Math.abs(cm / step - Math.round(cm / step)) < 1e-6;
    const tick = major ? 8 : 4;
    if (r.vertical) { ctx.moveTo(thick - tick, at); ctx.lineTo(thick, at); } else { ctx.moveTo(at, thick - tick); ctx.lineTo(at, thick); }
    if (major) {
      if (r.vertical) { ctx.save(); ctx.translate(8, at + 2); ctx.rotate(-Math.PI / 2); ctx.fillText(String(Math.round(cm)), 0, 0); ctx.restore(); } else ctx.fillText(String(Math.round(cm)), at + 2, 9);
    }
  }
  ctx.stroke();
  return true;
}

/** The views shown before and after, for Zoom Previous and Zoom Next. */
export function zoomHistory(limit = 50) {
  const back = [];
  const ahead = [];
  return {
    /** A new view is about to be shown; this one is kept to go back to. */
    push(state) { back.push(state); if (back.length > limit) back.shift(); ahead.length = 0; },
    previous(current) { const last = back.pop(); if (!last) return null; ahead.push(current); return last; },
    next(current) { const last = ahead.pop(); if (!last) return null; back.push(current); return last; },
    canPrevious: () => back.length > 0,
    canNext: () => ahead.length > 0,
    clear() { back.length = 0; ahead.length = 0; },
  };
}

/**
 * The lines and points a move may snap to, as View › Snap Guides asks for them.
 * @param {{guides?: boolean, borders?: boolean, points?: boolean, margins?: boolean}} want
 * @param {{lines?: {vertical: boolean, at: number}[], page?: ?{x?: number, y?: number, w: number, h: number}, boxes?: {x: number, y: number, w?: number, h?: number}[]}} from
 */
export function snapTargets(want, { lines = [], page = null, boxes = [] } = {}) {
  const xs = [];
  const ys = [];
  const points = [];
  if (want?.guides) for (const line of lines) (line.vertical ? xs : ys).push(line.at);
  if (want?.margins && page) { const x = page.x ?? 0; const y = page.y ?? 0; xs.push(x, x + page.w); ys.push(y, y + page.h); }
  const usable = boxes.filter((o) => Number.isFinite(o.x) && Number.isFinite(o.y));
  if (want?.borders) for (const o of usable) { xs.push(o.x, o.x + (o.w ?? 0)); ys.push(o.y, o.y + (o.h ?? 0)); }
  if (want?.points) {
    for (const o of usable) {
      const w = o.w ?? 0;
      const h = o.h ?? 0;
      points.push([o.x, o.y], [o.x + w, o.y], [o.x, o.y + h], [o.x + w, o.y + h], [o.x + w / 2, o.y + h / 2]);
    }
  }
  return { xs, ys, points };
}

/**
 * What to add to a move so the moved box lands on a line or a point within reach; a corner on a point snaps both ways.
 * @param {{x: number, y: number, r: number, b: number}} box the box where the move puts it
 * @param {{xs: number[], ys: number[], points: [number, number][]}} targets
 */
export function snapOffset(box, targets, reach = 8) {
  const nearest = (edges, lines) => {
    let best = null;
    for (const e of edges) for (const l of lines) if (Math.abs(l - e) <= reach && (best === null || Math.abs(l - e) < Math.abs(best))) best = l - e;
    return best;
  };
  let sx = nearest([box.x, box.r], targets.xs);
  let sy = nearest([box.y, box.b], targets.ys);
  for (const [cx, cy] of [[box.x, box.y], [box.r, box.y], [box.x, box.b], [box.r, box.b]]) {
    for (const [px, py] of targets.points) if (Math.abs(px - cx) <= reach && Math.abs(py - cy) <= reach) { sx = px - cx; sy = py - cy; }
  }
  return { dx: sx ?? 0, dy: sy ?? 0 };
}
