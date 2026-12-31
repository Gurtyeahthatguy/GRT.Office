/** Tools › Line Numbering: numbers in the margin beside the lines of the text, every so many lines, as Writer prints them. */

const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

/** The document's line numbering made safe, or null when lines are not numbered. */
export function cleanLineNumbering(o) {
  if (!o || typeof o !== 'object' || o.on === false) return null;
  return {
    every: Math.round(clamp(o.every, 1, 100, 5)),
    // Millimetres between the numbers and the text.
    distance: Math.round(clamp(o.distance, 0, 50, 5) * 100) / 100,
    position: ['left', 'right', 'inner', 'outer'].includes(o.position) ? o.position : 'left',
    countBlank: o.countBlank !== false,
    restart: o.restart === true,
    ...(typeof o.separator === 'string' && o.separator && Number(o.separatorEvery) > 0 ? { separator: o.separator.slice(0, 10), separatorEvery: Math.round(clamp(o.separatorEvery, 1, 100, 3)) } : {}),
  };
}

/**
 * The lines of a laid-out text, from the top of `root`, in order: each paragraph's lines found from where its words fall.
 * Tables, pictures, charts and drawings are not counted, as Writer does not number them.
 * @returns {{top: number, height: number, blank: boolean}[]}
 */
export function textLines(root) {
  const origin = root.getBoundingClientRect();
  // CSS zoom and transforms scale what the page reports; the lines are kept in the text's own pixels.
  const scale = root.offsetWidth ? origin.width / root.offsetWidth || 1 : 1;
  const out = [];
  const blocks = root.querySelectorAll('p[data-block], h1[data-block], h2[data-block], h3[data-block], h4[data-block], h5[data-block], h6[data-block], pre[data-block], blockquote[data-block], li[data-block]');
  for (const el of blocks) {
    if (el.closest('table, .text-drawing, .draw-anchor, .print-footnotes, .notes')) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((r) => r.height > 0 && !(r.width === 0 && r.height > 200));
    if (!rects.length || !el.textContent.replace(/\uFFFC/g, '').trim()) {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || r.height;
      if (r.height > 0) out.push({ top: (r.top - origin.top) / scale, height: Math.min(r.height, lh) / scale, blank: true });
      continue;
    }
    // Rects of one line overlap in height; a new line starts below the middle of the last.
    const lines = [];
    for (const r of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
      const last = lines[lines.length - 1];
      if (last && r.top < last.top + last.height / 2) { last.height = Math.max(last.height, r.bottom - last.top); continue; }
      lines.push({ top: r.top, height: r.height });
    }
    for (const line of lines) out.push({ top: (line.top - origin.top) / scale, height: line.height / scale, blank: false });
  }
  return out.sort((a, b) => a.top - b.top);
}

/**
 * The numbers to show: every n-th counted line, its number or the separator, counted afresh on each page when asked.
 * @param {{top: number, height: number, blank: boolean}[]} lines
 * @param {Object} config cleaned line numbering
 * @param {(top: number) => number} pageOf the page a line at that height is on
 */
export function lineLabels(lines, config, pageOf = () => 0) {
  const out = [];
  let count = 0;
  let page = null;
  for (const line of lines) {
    if (line.blank && !config.countBlank) continue;
    const here = pageOf(line.top);
    if (config.restart && here !== page) count = 0;
    page = here;
    count += 1;
    if (count % config.every === 0) out.push({ ...line, label: String(count), page: here });
    else if (config.separator && count % config.separatorEvery === 0) out.push({ ...line, label: config.separator, page: here });
  }
  return out;
}

/** One number as an element beside its line, on the side the numbering asks for; inner and outer go by the page's number. */
export function labelElement(label, config, pageNumber = 1, doc = document) {
  const span = doc.createElement('span');
  span.className = 'line-number';
  span.textContent = label.label;
  const side = config.position === 'inner' ? (pageNumber % 2 ? 'left' : 'right') : config.position === 'outer' ? (pageNumber % 2 ? 'right' : 'left') : config.position;
  Object.assign(span.style, {
    position: 'absolute', top: `${label.top}px`, height: `${label.height}px`, lineHeight: `${label.height}px`,
    [side === 'left' ? 'right' : 'left']: `calc(100% + ${config.distance}mm)`, whiteSpace: 'nowrap', fontSize: '0.8em', color: '#555', pointerEvents: 'none',
  });
  return span;
}
