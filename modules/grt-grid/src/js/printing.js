/** Sheets on paper: which cells land on which page, drawn for the printer or as PDF. */

import { svgToPrimitives } from './core/svg-primitives.js';
import { drawingPrimitives } from './core/draw/print.js';
import { drawingHolder, TEXT_DRAWING_DEFAULTS } from './core/editor/drawings.js';
import { controlHtml } from './core/draw/controls.js';
import { drawingSvg } from './core/draw/render.js';
import { formatValue, formatColor, alignmentFor } from './format.js';
import { parseRef, parseRange, formatRange, a1 } from './references.js';
import { makePage, paperSize } from './core/print.js';
import { runningLine } from './core/formats/sheet-print.js';

const MM = 96 / 25.4;
const PX_TO_PT = 0.75;

const PAD_X = 5;
const PAD_Y = 2;
const FONT_PX = 13;
const LINE_PX = 20;
const GRID = '#b4b4b4';

/** A print area as typed, `A1:F40`, or null when it is blank or not a range. */
export function parseArea(text) {
  const cleaned = String(text ?? '').replace(/\$/g, '').trim();
  if (cleaned === '') return null;
  const range = parseRange(cleaned) ?? (parseRef(cleaned) ? parseRange(`${cleaned}:${cleaned}`) : null);
  if (!range) return null;
  return {
    top: Math.min(range.from.row, range.to.row),
    left: Math.min(range.from.col, range.to.col),
    bottom: Math.max(range.from.row, range.to.row),
    right: Math.max(range.from.col, range.to.col),
  };
}

export function formatArea(area) {
  if (!area) return '';
  return area.top === area.bottom && area.left === area.right
    ? a1(area.top, area.left)
    : formatRange({ from: { row: area.top, col: area.left }, to: { row: area.bottom, col: area.right } });
}

/** Rows to repeat as typed, `1` or `1:2`, or null. */
export function parseRows(text) {
  const match = /^\s*\$?(\d+)\s*(?::\s*\$?(\d+)\s*)?$/.exec(String(text ?? ''));
  if (!match) return null;
  const a = Number(match[1]) - 1;
  const b = Number(match[2] ?? match[1]) - 1;
  if (a < 0 || b < 0) return null;
  return { top: Math.min(a, b), bottom: Math.max(a, b) };
}

export function formatRows(rows) {
  if (!rows) return '';
  return rows.top === rows.bottom ? String(rows.top + 1) : `${rows.top + 1}:${rows.bottom + 1}`;
}

/**
 * What a sheet prints when nothing narrower is asked for: its cells, and as far as its drawings and charts reach, as Calc prints them.
 * @param {{x: number, y: number, width: number, height: number, sheetId: string}[]} objects in the sheet's pixels
 */
export function printedArea(sheet, objects = []) {
  if (sheet.print.area) return sheet.print.area;
  const used = sheet.usedBounds();
  const own = objects.filter((o) => o.sheetId === sheet.id);
  if (!own.length) return used;
  const indexAt = (axis, pixels) => {
    let at = 0;
    let index = 0;
    while (index < (axis === 'rows' ? 1048575 : 16383)) {
      const size = axis === 'rows' ? sheet.rowHeight(index) : sheet.columnWidth(index);
      if (at + size > pixels) return index;
      at += size;
      index += 1;
    }
    return index;
  };
  const bottom = indexAt('rows', Math.max(...own.map((o) => o.y + o.height)) - 1);
  const right = indexAt('cols', Math.max(...own.map((o) => o.x + o.width)) - 1);
  return { top: used?.top ?? 0, left: used?.left ?? 0, bottom: Math.max(used?.bottom ?? 0, bottom), right: Math.max(used?.right ?? 0, right) };
}

function range(from, to) {
  const out = [];
  for (let i = from; i <= to; i += 1) out.push(i);
  return out;
}

/** Runs of rows or columns that fit across or down a page, cut where a break is set. */
function bands(indices, size, room, breaks, reserve = () => 0) {
  const out = [];
  let current = [];
  let used = 0;
  for (const index of indices) {
    const needed = size(index);
    const forced = breaks.has(index) && current.length > 0;
    if (forced || (current.length > 0 && used + needed > room - reserve(current[0]))) {
      out.push(current);
      current = [];
      used = 0;
    }
    current.push(index);
    used += needed;
  }
  if (current.length > 0) out.push(current);
  return out;
}

/**
 * Where a sheet's cells fall on pages.
 * @param {import('./model.js').Sheet} sheet
 * @param {object} setup the sheet's print settings
 * @param {?{top: number, left: number, bottom: number, right: number}} area
 * @returns {{paper: {width: number, height: number}, scale: number,
 *   pages: {rows: number[], cols: number[], repeat: number[]}[]}}
 */
export function layoutSheet(sheet, setup, area) {
  const paper = paperSize(setup);
  const contentWidth = Math.max(10, paper.width - 2 * setup.margin) * MM;
  const contentHeight = Math.max(10, paper.height - 2 * setup.margin) * MM;
  if (!area) return { paper, scale: 1, pages: [] };

  const cols = range(area.left, area.right);
  const rows = range(area.top, area.bottom);
  const width = cols.reduce((sum, col) => sum + sheet.columnWidth(col), 0);
  const scale = setup.fitWidth ? Math.min(1, contentWidth / width) : 1;
  const room = { across: contentWidth / scale, down: contentHeight / scale };

  const repeat = setup.repeatRows;
  // Rows repeated at the top of a page are those above where its own rows begin.
  const repeatFor = (first) => (repeat ? range(repeat.top, Math.min(repeat.bottom, first - 1)) : []);
  const height = (list) => list.reduce((sum, row) => sum + sheet.rowHeight(row), 0);

  const across = bands(cols, (c) => sheet.columnWidth(c), room.across, new Set(setup.colBreaks));
  const down = bands(rows, (r) => sheet.rowHeight(r), room.down, new Set(setup.rowBreaks), (first) => height(repeatFor(first)));

  const pages = [];
  for (const columnBand of across) {
    for (const rowBand of down) pages.push({ rows: rowBand, cols: columnBand, repeat: repeatFor(rowBand[0]) });
  }
  return { paper, scale, pages };
}

/** The cells of one page, in pixels from its top left corner, before scaling. */
function pageCells(sheet, styles, page) {
  const rows = [...page.repeat, ...page.rows];
  const ys = [0];
  for (const row of rows) ys.push(ys[ys.length - 1] + sheet.rowHeight(row));
  const xs = [0];
  for (const col of page.cols) xs.push(xs[xs.length - 1] + sheet.columnWidth(col));

  const cells = [];
  rows.forEach((row, r) => {
    page.cols.forEach((col, c) => {
      const cell = sheet.cell(row, col);
      if (!cell) return;
      const style = cell.s ? styles[cell.s] ?? {} : {};
      const value = cell.v ?? null;
      const text = formatValue(value, style.format);
      if (text === '' && !style.bg) return;
      cells.push({
        x: xs[c], y: ys[r], w: xs[c + 1] - xs[c], h: ys[r + 1] - ys[r],
        text, align: style.align ?? alignmentFor(value),
        bold: !!style.bold, italic: !!style.italic, color: formatColor(value, style.format) ?? style.color ?? null, bg: style.bg ?? null,
      });
    });
  });
  return { xs, ys, cells };
}

/** Where a line of the sheet starts, in pixels from its corner. */
function lineStart(sheet, axis, index) {
  let at = 0;
  for (let i = 0; i < index; i += 1) at += axis === 'rows' ? sheet.rowHeight(i) : sheet.columnWidth(i);
  return at;
}

/**
 * The charts a page prints: those whose corner falls on it, placed in the page's pixels.
 * @param {{sheetId: string, x: number, y: number, width: number, height: number, svg: string}[]} charts
 */
function pageCharts(sheet, page, charts) {
  if (!charts?.length || page.cols.length === 0 || page.rows.length === 0) return [];
  const x0 = lineStart(sheet, 'cols', page.cols[0]);
  const x1 = lineStart(sheet, 'cols', page.cols[page.cols.length - 1] + 1);
  const y0 = lineStart(sheet, 'rows', page.rows[0]);
  const y1 = lineStart(sheet, 'rows', page.rows[page.rows.length - 1] + 1);
  const repeat = page.repeat.reduce((sum, row) => sum + sheet.rowHeight(row), 0);
  return charts.filter((c) => c.sheetId === sheet.id && c.x >= x0 && c.x < x1 && c.y >= y0 && c.y < y1)
    .map((c) => ({ ...c, x: c.x - x0, y: c.y - y0 + repeat, ...(c.object ? { object: moved(c.object, -x0, repeat - y0) } : {}) }));
}

/** A drawing moved onto a page, members of groups with it. */
function moved(o, dx, dy) {
  const out = { ...o, x: o.x + dx, y: o.y + dy };
  if (o.children) out.children = o.children.map((c) => moved(c, dx, dy));
  return out;
}

/** One printed page, drawn in the page's own DOM. */
function pageElement(sheet, styles, page, layout, setup, running, charts = []) {
  const { paper, scale } = layout;
  const element = makePage(paper.width, paper.height);
  const body = document.createElement('div');
  Object.assign(body.style, {
    position: 'absolute', top: `${setup.margin}mm`, left: `${setup.margin}mm`,
    width: `${paper.width - 2 * setup.margin}mm`, height: `${paper.height - 2 * setup.margin}mm`, overflow: 'hidden',
  });
  const canvas = document.createElement('div');
  canvas.className = 'print-sheet';
  Object.assign(canvas.style, { position: 'absolute', top: '0', left: '0', transformOrigin: '0 0' });
  if (scale !== 1) canvas.style.transform = `scale(${scale})`;

  const { xs, ys, cells } = pageCells(sheet, styles, page);
  const width = xs[xs.length - 1];
  const height = ys[ys.length - 1];
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  for (const cell of cells) {
    const div = document.createElement('div');
    div.className = 'print-cell';
    div.textContent = cell.text;
    Object.assign(div.style, {
      left: `${cell.x}px`, top: `${cell.y}px`, width: `${cell.w}px`, height: `${cell.h}px`, textAlign: cell.align,
    });
    if (cell.bold) div.style.fontWeight = '700';
    if (cell.italic) div.style.fontStyle = 'italic';
    if (cell.color) div.style.color = cell.color;
    if (cell.bg) div.style.background = cell.bg;
    canvas.append(div);
  }

  if (setup.gridlines) {
    for (const x of xs) canvas.append(rule({ left: `${x}px`, top: '0', width: '1px', height: `${height}px` }));
    for (const y of ys) canvas.append(rule({ left: '0', top: `${y}px`, width: `${width + 1}px`, height: '1px' }));
  }

  for (const chart of pageCharts(sheet, page, charts)) {
    if (chart.object) {
      // A drawing of the sheet: over the cells, or under them when it is in the background.
      const holder = drawingHolder(chart.object, { image: (o) => o.resource, control: (o) => controlHtml(o, o.printed ?? { design: true }) });
      holder.classList.add('sheet-drawing');
      Object.assign(holder.style, { left: `${chart.object.x}px`, top: `${chart.object.y}px` });
      if (chart.object.background) { holder.style.zIndex = '0'; canvas.prepend(holder); } else canvas.append(holder);
      continue;
    }
    const frame = document.createElement('div');
    frame.className = 'print-chart';
    Object.assign(frame.style, { position: 'absolute', left: `${chart.x}px`, top: `${chart.y}px`, width: `${chart.width}px`, height: `${chart.height}px` });
    frame.innerHTML = chart.svg;
    canvas.append(frame);
  }

  body.append(canvas);
  element.append(body);
  for (const [part, text] of Object.entries(running)) {
    if (!text) continue;
    const line = document.createElement('div');
    line.className = `print-${part}`;
    line.textContent = text;
    Object.assign(line.style, {
      position: 'absolute', left: `${setup.margin}mm`, right: `${setup.margin}mm`, textAlign: 'center',
      fontSize: '9pt', color: '#333', whiteSpace: 'pre', overflow: 'hidden',
      [part === 'header' ? 'top' : 'bottom']: `${setup.margin * 0.35}mm`,
    });
    element.append(line);
  }
  return element;
}

function rule(position) {
  const div = document.createElement('div');
  div.className = 'print-rule';
  Object.assign(div.style, position, { background: GRID });
  return div;
}

/**
 * Lays out the sheets asked for, page by page, numbered through.
 * @param {Array<{sheet: object, setup: object, area: ?object}>} jobs
 * @returns {{sheet: object, setup: object, layout: object, page: object}[]}
 */
export function planPages(jobs) {
  const out = [];
  for (const job of jobs) {
    const layout = layoutSheet(job.sheet, job.setup, job.area);
    const pages = layout.pages.length > 0 ? layout.pages : [{ rows: [], cols: [], repeat: [] }];
    for (const page of pages) out.push({ ...job, layout, page });
  }
  return out;
}

function runningText(plan, index, total) {
  if (!plan.setup.labels) return {};
  const values = { sheet: plan.sheet.name, page: index + 1, pages: total, file: plan.file ?? '', date: new Date().toISOString().slice(0, 10) };
  return { header: runningLine(plan.setup.header ?? '&A', values), footer: runningLine(plan.setup.footer ?? 'Page &P of &N', values) };
}

/** The planned pages as elements for the print preview. */
export function pageElements(planned, styles, charts = []) {
  return planned.map((plan, index) =>
    pageElement(plan.sheet, styles, plan.page, plan.layout, plan.setup, runningText(plan, index, planned.length), charts));
}

/** The planned pages as primitives for the PDF engine, each on its own sheet's paper. */
export function pdfPages(planned, styles, charts = []) {
  return planned.map((plan, index) => {
    const { paper, scale } = plan.layout;
    const width = paper.width * MM * PX_TO_PT;
    const height = paper.height * MM * PX_TO_PT;
    const margin = plan.setup.margin * MM * PX_TO_PT;
    const k = scale * PX_TO_PT;
    const at = (x, y) => [margin + x * k, margin + y * k];
    const primitives = [];
    const { xs, ys, cells } = pageCells(plan.sheet, styles, plan.page);
    const bottom = height - margin;
    const right = width - margin;
    const onPage = pageCharts(plan.sheet, plan.page, charts);
    const drawn = (o) => drawingPrimitives(o, { x: margin, y: margin, scale: k, defaults: TEXT_DRAWING_DEFAULTS });
    // Drawings in the background go first, under the cells.
    for (const item of onPage) if (item.object?.background) primitives.push(...drawn(item.object));

    for (const cell of cells) {
      const [x, y] = at(cell.x, cell.y);
      if (y >= bottom || x >= right) continue;
      const w = Math.min(cell.w * k, right - x);
      const h = Math.min(cell.h * k, bottom - y);
      if (cell.bg) primitives.push({ type: 'rect', x, y, w, h, fill: cell.bg });
      if (cell.text === '') continue;
      const size = FONT_PX * k;
      const tx = cell.align === 'right' ? x + w - PAD_X * k
        : cell.align === 'center' ? x + w / 2
          : x + PAD_X * k;
      primitives.push({
        type: 'text', x: tx, y: y + (PAD_Y + (LINE_PX - FONT_PX) / 2) * k, text: cell.text, size,
        align: cell.align === 'right' || cell.align === 'center' ? cell.align : 'left',
        bold: cell.bold, italic: cell.italic, fill: cell.color ?? '#111111',
        maxWidth: Math.max(0, w - 2 * PAD_X * k),
      });
    }

    if (plan.setup.gridlines && xs.length > 1 && ys.length > 1) {
      const [x0, y0] = at(0, 0);
      const x1 = Math.min(at(xs[xs.length - 1], 0)[0], right);
      const y1 = Math.min(at(0, ys[ys.length - 1])[1], bottom);
      for (const x of xs) {
        const [px] = at(x, 0);
        if (px <= right) primitives.push({ type: 'polyline', points: [[px, y0], [px, y1]], stroke: GRID, strokeWidth: 0.5 });
      }
      for (const y of ys) {
        const [, py] = at(0, y);
        if (py <= bottom) primitives.push({ type: 'polyline', points: [[x0, py], [x1, py]], stroke: GRID, strokeWidth: 0.5 });
      }
    }

    for (const chart of onPage) {
      const [cx, cy] = at(chart.x, chart.y);
      if (cx >= right || cy >= bottom) continue;
      if (chart.object) { if (!chart.object.background) primitives.push(...drawn(chart.object)); continue; }
      primitives.push(...svgToPrimitives(chart.svg, { x: cx, y: cy, scale: k }));
    }

    const running = runningText(plan, index, planned.length);
    if (running.header) {
      primitives.push({ type: 'text', x: width / 2, y: margin * 0.35, text: running.header, size: 9, align: 'center', fill: '#333333' });
    }
    if (running.footer) {
      primitives.push({ type: 'text', x: width / 2, y: height - margin * 0.35 - 9, text: running.footer, size: 9, align: 'center', fill: '#333333' });
    }
    return { width, height, primitives };
  });
}

const xml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Part of a sheet as an SVG picture, as it prints: the cells with their looks and borders, its charts and drawings, no grid.
 * @param {{top: number, left: number, bottom: number, right: number}} area
 * @returns {{svg: string, width: number, height: number, drawings: number}}
 */
export function areaSvg(sheet, styles, area, items = []) {
  const rows = range(area.top, area.bottom).filter((r) => sheet.rowHeight(r) > 0);
  const cols = range(area.left, area.right).filter((c) => sheet.columnWidth(c) > 0);
  const page = { rows, cols, repeat: [] };
  const { xs, ys, cells } = pageCells(sheet, styles, page);
  const width = Math.max(1, xs[xs.length - 1]);
  const height = Math.max(1, ys[ys.length - 1]);
  const parts = [`<rect width="${width}" height="${height}" fill="#ffffff"/>`];
  for (const cell of cells) if (cell.bg) parts.push(`<rect x="${cell.x}" y="${cell.y}" width="${cell.w}" height="${cell.h}" fill="${xml(cell.bg)}"/>`);
  rows.forEach((row, r) => cols.forEach((col, c) => {
    const borders = styles[sheet.cell(row, col)?.s]?.borders;
    if (!borders) return;
    const [x0, x1, y0, y1] = [xs[c], xs[c + 1], ys[r], ys[r + 1]];
    const sides = { top: [x0, y0, x1, y0], bottom: [x0, y1, x1, y1], left: [x0, y0, x0, y1], right: [x1, y0, x1, y1] };
    for (const [side, [a, b, cc, d]] of Object.entries(sides)) {
      const line = borders[side];
      if (line) parts.push(`<line x1="${a}" y1="${b}" x2="${cc}" y2="${d}" stroke="${xml(line.color ?? '#000000')}" stroke-width="${line.width ?? 1}"${line.style === 'dashed' ? ' stroke-dasharray="4 2"' : line.style === 'dotted' ? ' stroke-dasharray="1 2"' : ''}/>`);
    }
  }));
  // Text runs on into empty cells beside it, and stops at one that has something, as on screen.
  const written = cells.filter((cell) => cell.text !== '');
  const starts = new Set(written.map((cell) => `${cell.x},${cell.y}`));
  const ends = new Set(written.map((cell) => `${cell.x + cell.w},${cell.y}`));
  for (const cell of cells) {
    if (cell.text === '') continue;
    const anchor = cell.align === 'right' ? 'end' : cell.align === 'center' ? 'middle' : 'start';
    const x = anchor === 'end' ? cell.w - PAD_X : anchor === 'middle' ? cell.w / 2 : PAD_X;
    const look = `font-family="sans-serif" font-size="${FONT_PX}"${cell.bold ? ' font-weight="bold"' : ''}${cell.italic ? ' font-style="italic"' : ''} fill="${xml(cell.color ?? '#000000')}"`;
    const text = `<text x="${x}" y="${cell.h - PAD_Y - 3}" text-anchor="${anchor}" ${look}>${xml(cell.text.replace(/\n/g, ' '))}</text>`;
    const closed = anchor === 'middle' || (anchor === 'end' ? ends.has(`${cell.x},${cell.y}`) : starts.has(`${cell.x + cell.w},${cell.y}`));
    parts.push(closed
      ? `<svg x="${cell.x}" y="${cell.y}" width="${cell.w}" height="${cell.h}">${text}</svg>`
      : `<g transform="translate(${cell.x} ${cell.y})">${text}</g>`);
  }
  let drawings = 0;
  for (const item of pageCharts(sheet, page, items)) {
    if (item.svg) {
      parts.push(`<g transform="translate(${item.x} ${item.y})">${item.svg}</g>`);
      continue;
    }
    const o = item.object;
    if (!o) continue;
    drawings += 1;
    const turn = o.rotation ? ` rotate(${o.rotation} ${o.w / 2} ${o.h / 2})` : '';
    const words = String(o.text ?? '').split('\n').filter((line) => line.trim());
    const text = words.map((line, i) => `<text x="${o.w / 2}" y="${o.h / 2 + (i - (words.length - 1) / 2) * FONT_PX * 1.2 + FONT_PX / 3}" text-anchor="middle" font-family="sans-serif" font-size="${FONT_PX}">${xml(line)}</text>`).join('');
    parts.push(`<g transform="translate(${o.x} ${o.y})${turn}">${drawingSvg(o, { image: (x) => x.resource ?? null, defaults: TEXT_DRAWING_DEFAULTS, idPrefix: 'pic' })}${text}</g>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
  return { svg, width, height, drawings };
}
