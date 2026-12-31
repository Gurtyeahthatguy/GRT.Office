/** Drawing only what can be seen. */

import { formatValue, formatColor, alignmentFor } from './format.js';
import { columnName } from './references.js';
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from './model.js';
import { chartSvg } from './core/charts.js';
import { chartSpec } from './charts.js';
import { layoutSheet, printedArea } from './printing.js';
import { sparklineIndex, sparklineValues, sparklineScale, sparklineSvg } from './sparklines.js';
import { overlap } from './scenarios.js';
import { slicerItems, timelinePeriods, LEVELS } from './slicers.js';

/** How many extra rows and columns to draw beyond the viewport. */
const OVERSCAN = 6;

/**
 * How far the grid extends past the data, so there is always somewhere to go.
 */
const SPARE_ROWS = 200;
const SPARE_COLS = 20;

const SVG = 'http://www.w3.org/2000/svg';

export class GridView {
  /**
   * @param {HTMLElement} container the scrolling element
   * @param {import('./controller.js').SheetController} sheet
   */
  constructor(container, sheet) {
    this.container = container;
    this.sheet = sheet;

    this.body = container.querySelector('.grid-body');
    this.columnHeader = container.querySelector('.grid-column-header');
    this.rowHeader = container.querySelector('.grid-row-header');

    /**
     * The headers occupy the first grid row and column, so the cells start
     * this far into the scrolled content.
     */
    this.headOffset = { top: 0, left: 0 };

    /** Reused cell elements, keyed by their pool index. */
    this.pool = [];
    this.columnPool = [];
    this.rowPool = [];

    this.offsets = { rows: [0], cols: [0] };
    this.rebuildOffsets();
    this.watchSize();
  }

  /** Redraws when the viewport changes. */
  watchSize() {
    const view = this.container.ownerDocument.defaultView;
    if (!view) return;

    if (typeof view.ResizeObserver === 'function') {
      this.observer = new view.ResizeObserver(() => this.draw());
      this.observer.observe(this.container);
      return;
    }

    this.onResize = () => this.draw();
    view.addEventListener('resize', this.onResize);
  }

  /** Takes this view off the page, before another view replaces it. */
  dispose() {
    this.observer?.disconnect();
    if (this.onResize) this.container.ownerDocument.defaultView?.removeEventListener('resize', this.onResize);
    for (const node of [...this.pool, ...this.columnPool, ...this.rowPool, ...(this.chartNodes?.values() ?? []), ...(this.slicerNodes?.values() ?? []), ...(this.noteNodes ?? [])]) node.remove();
    this.noteNodes = [];
    this.chartNodes = new Map();
    this.slicerNodes = new Map();
    this.pool = [];
    this.columnPool = [];
    this.rowPool = [];
  }

  // Geometry

  get rowCount() {
    const bounds = this.sheet.sheet.usedBounds();
    return Math.max((bounds?.bottom ?? 0) + SPARE_ROWS, SPARE_ROWS);
  }

  get colCount() {
    const bounds = this.sheet.sheet.usedBounds();
    return Math.max((bounds?.right ?? 0) + SPARE_COLS, SPARE_COLS);
  }

  /** How many rows and columns the offsets cover, without scanning the cells again. */
  get drawnRows() { return this.offsets.rows.length - 1; }

  get drawnCols() { return this.offsets.cols.length - 1; }

  /** Cumulative pixel offsets for every row and column. */
  rebuildOffsets() {
    const sheet = this.sheet.sheet;

    // The counts scan every cell, so the bounds are taken once, for both, and not on every turn of the loops.
    const bounds = sheet.usedBounds();
    const rowCount = Math.max((bounds?.bottom ?? 0) + SPARE_ROWS, SPARE_ROWS);
    const rows = new Array(rowCount + 1);
    rows[0] = 0;
    for (let i = 0; i < rowCount; i += 1) rows[i + 1] = rows[i] + sheet.rowHeight(i);

    const colCount = Math.max((bounds?.right ?? 0) + SPARE_COLS, SPARE_COLS);
    const cols = new Array(colCount + 1);
    cols[0] = 0;
    for (let i = 0; i < colCount; i += 1) cols[i + 1] = cols[i] + sheet.columnWidth(i);

    this.offsets = { rows, cols };

    // The body's own size is what gives the scroll bars their length.
    const totalHeight = rows[rows.length - 1];
    const totalWidth = cols[cols.length - 1];

    const { x, y } = this.shift;
    this.body.style.width = `${totalWidth + x}px`;
    this.body.style.height = `${totalHeight + y}px`;
    this.columnHeader.style.width = `${totalWidth + x}px`;
    this.rowHeader.style.height = `${totalHeight + y}px`;

    this.measureHeads();
  }

  /** How far into the scrolled content the cells begin. */
  measureHeads() {
    const styles = this.container.ownerDocument.defaultView?.getComputedStyle?.(this.container);
    const read = (name, fallback) => {
      const value = Number.parseFloat(styles?.getPropertyValue(name) ?? '');
      return Number.isFinite(value) ? value : fallback;
    };
    this.headOffset = { top: read('--head-h', 24), left: read('--head-w', 52) };
  }

  /** The index whose band contains a pixel offset. */
  indexAt(axis, pixels) {
    const offsets = this.offsets[axis];
    let low = 0;
    let high = offsets.length - 1;

    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (offsets[middle] <= pixels) low = middle;
      else high = middle - 1;
    }

    return Math.min(low, offsets.length - 2);
  }

  /** Sheet › Right-To-Left: the whole grid is mirrored, so each cell, header and box is mirrored back to read. */
  get flip() {
    return this.sheet.sheet.rightToLeft ? ' scaleX(-1)' : '';
  }

  /** Which rows and columns are worth drawing. */
  visibleRange() {
    const { scrollTop, scrollLeft, clientHeight, clientWidth } = this.container;

    const top = scrollTop - this.headOffset.top;
    const left = scrollLeft - this.headOffset.left;

    const firstRow = Math.max(0, this.indexAt('rows', top) - OVERSCAN);
    const lastRow = Math.min(this.drawnRows - 1,
      this.indexAt('rows', top + clientHeight) + OVERSCAN);

    const firstCol = Math.max(0, this.indexAt('cols', left) - OVERSCAN);
    const lastCol = Math.min(this.drawnCols - 1,
      this.indexAt('cols', left + clientWidth) + OVERSCAN);

    return { firstRow, lastRow, firstCol, lastCol };
  }

  // Drawing

  draw() {
    const range = this.visibleRange();
    this.drawCells(range);
    this.drawHeaders(range);
    this.drawCharts();
    this.drawSlicers();
    this.drawNotes(range);
    this.drawTraces();
    this.drawPageBreaks();
    this.drawScenarios();
    this.drawSplitBars();
    this.container.classList.toggle('rtl', Boolean(this.sheet.sheet.rightToLeft));
    this.container.classList.toggle('split', Boolean(this.split));
  }

  /** Insert › Sparkline: one cell's small chart, the group's common scale worked out once a drawing. */
  sparkline({ group, item }, width, height, scales) {
    const model = this.sheet.model;
    const valuesOf = (one) => {
      const source = one.sheet ? model?.sheets?.find((s) => s.name === one.sheet) : this.sheet.sheet;
      return source ? sparklineValues(group, one.area, (r, c) => source.valueAt(r, c)) : [];
    };
    const values = valuesOf(item);
    let scale = null;
    if (group.minAxis === 'group' || group.maxAxis === 'group') {
      if (!scales.has(group)) scales.set(group, group.items.map(valuesOf));
      scale = sparklineScale(group, values, scales.get(group));
    }
    return sparklineSvg(group, values, { width: Math.max(4, width - 1), height: Math.max(4, height - 1), scale: scale ?? undefined });
  }

  /** Tools › Automatic Spell Checking: the words of a cell's text the dictionary does not know, underlined. */
  markSpelling(node, text) {
    if (node.textContent !== text) return;
    const ranges = this.spelling.ranges(text);
    if (ranges === undefined) { this.spelling.want(text); return; }
    if (!ranges.length) return;
    node.textContent = '';
    let at = 0;
    for (const { from, to } of ranges) {
      if (from < at) continue;
      node.append(text.slice(at, from));
      const span = node.ownerDocument.createElement('span');
      span.className = 'misspelt';
      span.textContent = text.slice(from, to);
      node.append(span);
      at = to;
    }
    node.append(text.slice(at));
  }

  /** View › Page Break: each printed page outlined over the cells with its number, the rest of the sheet greyed. */
  /** Tools › Scenarios: a border round each set of scenario cells, with a button naming the one shown. */
  drawScenarios() {
    let layer = this.body.querySelector(':scope > .scenario-layer');
    const list = this.sheet.sheet.scenarios ?? [];
    if (!list.length) { layer?.remove(); return; }
    if (!layer) {
      layer = this.body.ownerDocument.createElement('div');
      layer.className = 'scenario-layer';
      this.body.append(layer);
    }
    // Scenarios on the same cells take turns: one box for them, at the shown one's place.
    const groups = [];
    for (const scenario of list) {
      const group = groups.find((g) => g.some((other) => overlap(other, scenario)));
      if (group) group.push(scenario); else groups.push([scenario]);
    }
    const x = (col) => this.offsetAt('cols', col);
    const y = (row) => this.offsetAt('rows', row);
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = groups.map((group) => {
      const shown = group.find((g) => g.active) ?? group[0];
      const boxes = shown.border ? shown.areas.map((a) => `<div class="scenario-box" style="left:${x(a.left)}px;top:${y(a.top)}px;width:${x(a.right + 1) - x(a.left)}px;height:${y(a.bottom + 1) - y(a.top)}px;border-color:${shown.color}"></div>`).join('') : '';
      const a = shown.areas[0];
      return `${boxes}<button type="button" class="scenario-button" data-scenario="${esc(shown.name)}" style="left:${x(a.left)}px;top:${Math.max(0, y(a.top) - 18)}px;background:${shown.color}" title="${esc(shown.comment || shown.name)}">${esc(shown.name)} ▾</button>`;
    }).join('');
    if (layer.dataset.drawn !== html) {
      layer.innerHTML = html;
      layer.dataset.drawn = html;
    }
  }

  drawPageBreaks() {
    let layer = this.body.querySelector(':scope > .page-break-layer');
    if (!this.sheet.view.pageBreaks) {
      layer?.remove();
      return;
    }
    const sheet = this.sheet.sheet;
    const area = printedArea(sheet);
    const pages = area ? layoutSheet(sheet, sheet.print, area).pages : [];
    if (!layer) {
      layer = this.body.ownerDocument.createElementNS(SVG, 'svg');
      layer.setAttribute('class', 'page-break-layer');
      layer.setAttribute('aria-hidden', 'true');
      this.body.append(layer);
    }
    const x = (col) => this.offsetAt('cols', col);
    const y = (row) => this.offsetAt('rows', row);
    const width = x(Math.max(this.drawnCols, (area?.right ?? 0) + 1));
    const height = y(Math.max(this.drawnRows, (area?.bottom ?? 0) + 1));
    layer.setAttribute('width', String(width));
    layer.setAttribute('height', String(height));
    const parts = [];
    if (area) {
      // The grey outside the printed area, as four bands round it.
      const [l, t, r, b] = [x(area.left), y(area.top), x(area.right + 1), y(area.bottom + 1)];
      parts.push(`<path class="page-outside" d="M0,0H${width}V${height}H0Z M${l},${t}V${b}H${r}V${t}Z" fill-rule="evenodd"/>`);
    }
    pages.forEach((page, i) => {
      const [l, t] = [x(page.cols[0]), y(page.rows[0])];
      const [r, b] = [x(page.cols[page.cols.length - 1] + 1), y(page.rows[page.rows.length - 1] + 1)];
      parts.push(`<rect class="page-edge" x="${l}" y="${t}" width="${r - l}" height="${b - t}"/>`);
      const size = Math.max(12, Math.min(72, (r - l) / 6));
      parts.push(`<text class="page-number" x="${(l + r) / 2}" y="${(t + b) / 2}" font-size="${size}" text-anchor="middle" dominant-baseline="middle">Page ${i + 1}</text>`);
    });
    const html = parts.join('');
    if (layer.dataset.drawn !== html) {
      layer.innerHTML = html;
      layer.dataset.drawn = html;
    }
  }

  /** The Detective's arrows and circles, in one drawing over the cells that never takes a click. */
  drawTraces() {
    const d = this.sheet.detective?.get(this.sheet.sheetId);
    const doc = this.body.ownerDocument;
    let layer = this.body.querySelector(':scope > .detective-layer');
    if (!d || (!d.arrows.length && !d.invalid.length)) {
      layer?.remove();
      return;
    }
    if (!layer) {
      layer = doc.createElementNS(SVG, 'svg');
      layer.setAttribute('class', 'detective-layer');
      layer.setAttribute('aria-hidden', 'true');
      this.body.append(layer);
    }
    const x = (col) => this.offsetAt('cols', col);
    const y = (row) => this.offsetAt('rows', row);
    const centre = ({ row, col }) => [x(col) + (x(col + 1) - x(col)) / 2, y(row) + (y(row + 1) - y(row)) / 2];
    const lastCol = Math.max(...d.arrows.flatMap((a) => [a.from?.col ?? 0, a.to?.col ?? 0, a.area?.right ?? 0]), ...d.invalid.map((c) => c.col), 0) + 2;
    const lastRow = Math.max(...d.arrows.flatMap((a) => [a.from?.row ?? 0, a.to?.row ?? 0, a.area?.bottom ?? 0]), ...d.invalid.map((c) => c.row), 0) + 2;
    layer.setAttribute('width', String(x(lastCol)));
    layer.setAttribute('height', String(y(lastRow)));
    const parts = ['<defs>', ...['precedent', 'dependent', 'error', 'external'].map((kind) => `<marker id="detective-${kind}" class="detective-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z"/></marker>`), '</defs>'];
    for (const arrow of d.arrows) {
      const kind = arrow.kind;
      if (arrow.area) {
        const { top, left, bottom, right } = arrow.area;
        parts.push(`<rect class="detective-${kind} detective-area" x="${x(left)}" y="${y(top)}" width="${x(right + 1) - x(left)}" height="${y(bottom + 1) - y(top)}"/>`);
      }
      const end = arrow.to ? centre(arrow.to) : null;
      const start = arrow.from ? centre(arrow.from) : null;
      // An arrow to or from another sheet starts or ends at a small sheet drawn up and to the left.
      const [x1, y1] = start ?? [end[0] - 60, end[1] - 30];
      const [x2, y2] = end ?? [start[0] + 60, start[1] - 30];
      if (!start || !end) parts.push(`<rect class="detective-sheet" x="${(start ? x2 : x1) - 6}" y="${(start ? y2 : y1) - 5}" width="12" height="10"/>`);
      parts.push(`<line class="detective-${kind}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#detective-${kind})"/>`);
      if (start) parts.push(`<circle class="detective-${kind} detective-dot" cx="${x1}" cy="${y1}" r="3"/>`);
    }
    for (const c of d.invalid) {
      parts.push(`<ellipse class="detective-invalid" cx="${centre(c)[0]}" cy="${centre(c)[1]}" rx="${(x(c.col + 1) - x(c.col)) / 2 + 3}" ry="${(y(c.row + 1) - y(c.row)) / 2 + 3}"/>`);
    }
    const html = parts.join('');
    if (layer.dataset.drawn !== html) {
      layer.innerHTML = html;
      layer.dataset.drawn = html;
    }
  }

  /** Where a line starts in the main pane, past the end of the offsets counted at the default size. */
  offsetAt(axis, index) {
    const list = this.offsets[axis];
    const shift = axis === 'rows' ? this.shift.y : this.shift.x;
    if (index < list.length) return list[index] + shift;
    return list[list.length - 1] + shift + (index - list.length + 1) * (axis === 'rows' ? DEFAULT_ROW_HEIGHT : DEFAULT_COLUMN_WIDTH);
  }

  /** View › Split Window: the sheet's split, or null; frozen panes are drawn only when there is none. */
  get split() {
    return this.sheet.sheet.split ?? null;
  }

  /** How far the main pane's cells sit along, past the top and left panes of a split. */
  get shift() {
    const split = this.split;
    return { x: split?.x ?? 0, y: split?.y ?? 0 };
  }

  /** The first and last line a pane of a split shows, from its first line until its size is filled. */
  bandLines(axis, first, size) {
    const list = this.offsets[axis];
    const from = Math.min(first, list.length - 2);
    let last = from;
    while (last + 1 < list.length - 1 && list[last + 1] - list[from] < size) last += 1;
    return [from, last];
  }

  /**
   * The panes of a split window: the lines each shows, where it puts them and the box it is cut to.
   * The main pane scrolls with the window; the top one has its own rows, the left one its own columns.
   */
  panes(range) {
    const split = this.split;
    const { scrollTop, scrollLeft } = this.container;
    const { rows, cols } = this.offsets;
    const main = { name: '', rows: [range.firstRow, range.lastRow], cols: [range.firstCol, range.lastCol], x: (c) => cols[c] + split.x, y: (r) => rows[r] + split.y, box: null };
    const out = [main];
    const top = split.y ? this.bandLines('rows', split.top, split.y) : null;
    const left = split.x ? this.bandLines('cols', split.left, split.x) : null;
    const yBand = (r) => scrollTop + rows[r] - rows[top[0]];
    const xBand = (c) => scrollLeft + cols[c] - cols[left[0]];
    if (top) out.push({ name: 'top', rows: top, cols: main.cols, x: main.x, y: yBand, box: { bottom: scrollTop + split.y } });
    if (left) out.push({ name: 'left', rows: main.rows, cols: left, x: xBand, y: main.y, box: { right: scrollLeft + split.x } });
    if (top && left) out.push({ name: 'corner', rows: top, cols: left, x: xBand, y: yBand, box: { bottom: scrollTop + split.y, right: scrollLeft + split.x } });
    return out;
  }

  /** A pane's cut of a box, as a clip path, '' when nothing is cut and null when nothing shows. */
  clipFor(box, x, y, width, height) {
    if (!box) return '';
    const bottom = box.bottom === undefined ? 0 : Math.max(0, y + height - box.bottom);
    let right = box.right === undefined ? 0 : Math.max(0, x + width - box.right);
    let left = 0;
    if (bottom >= height || right >= width) return null;
    if (!bottom && !right) return '';
    // A mirrored sheet mirrors each cell back, so its right is on the left.
    if (this.sheet.sheet.rightToLeft) [left, right] = [right, left];
    return `inset(0 ${right}px ${bottom}px ${left}px)`;
  }

  /** Turns a split's top or left pane by whole lines, as the wheel does over it; false when the pane does not scroll that way. */
  scrollPane(pane, rows, cols) {
    const split = this.split;
    if (!split || !pane) return false;
    let moved = false;
    if (rows && (pane === 'top' || pane === 'corner')) {
      split.top = Math.max(0, Math.min(this.drawnRows - 1, split.top + rows));
      moved = true;
    }
    if (cols && (pane === 'left' || pane === 'corner')) {
      split.left = Math.max(0, Math.min(this.drawnCols - 1, split.left + cols));
      moved = true;
    }
    if (moved) this.draw();
    return moved;
  }

  /**
   * View › Split Window: where to split, above and left of the active cell as the window shows it now,
   * in the middle when that is its top left corner, and where the frozen panes end when there are some.
   */
  splitHere() {
    const { rows, cols } = this.offsets;
    const frozen = this.sheet.sheet.frozen;
    if (frozen.rows || frozen.cols) return { x: cols[frozen.cols] ?? 0, y: rows[frozen.rows] ?? 0, top: 0, left: 0 };
    const { scrollTop, scrollLeft, clientHeight, clientWidth } = this.container;
    const firstRow = this.indexAt('rows', scrollTop);
    const firstCol = this.indexAt('cols', scrollLeft);
    const { row, col } = this.sheet.active;
    let y = Math.max(0, (rows[row] ?? 0) - rows[firstRow]);
    let x = Math.max(0, (cols[col] ?? 0) - cols[firstCol]);
    if (!y && !x) {
      y = rows[this.indexAt('rows', scrollTop + (clientHeight - this.headOffset.top) / 2)] - rows[firstRow];
      x = cols[this.indexAt('cols', scrollLeft + (clientWidth - this.headOffset.left) / 2)] - cols[firstCol];
    }
    return { x, y, top: firstRow, left: firstCol };
  }

  /** The lines between the panes of a split, which can be dragged and, double-clicked, taken away. */
  drawSplitBars() {
    const split = this.split;
    for (const [kind, size] of [['across', split?.y], ['down', split?.x]]) {
      let bar = this.body.querySelector(`:scope > .split-bar.split-${kind}`);
      if (!size) { bar?.remove(); continue; }
      // Read only with a split: reading them lays the page out, which the first draw of a window pays dearly.
      const { scrollTop, scrollLeft, clientHeight, clientWidth } = this.container;
      if (!bar) {
        bar = this.body.ownerDocument.createElement('div');
        bar.className = `split-bar split-${kind}`;
        bar.dataset.split = kind;
        bar.setAttribute('role', 'separator');
        bar.setAttribute('aria-orientation', kind === 'across' ? 'horizontal' : 'vertical');
        bar.title = 'Drag to move the split, double-click to remove it';
        this.body.append(bar);
      }
      if (kind === 'across') {
        bar.style.transform = `translate(${scrollLeft}px, ${scrollTop + size - 2}px)`;
        bar.style.width = `${clientWidth}px`;
      } else {
        bar.style.transform = `translate(${scrollLeft + size - 2}px, ${scrollTop}px)`;
        bar.style.height = `${clientHeight}px`;
      }
    }
  }

  /** The cell a point of the sheet falls in, and how far into it. */
  anchorAt(x, y) {
    x -= this.shift.x;
    y -= this.shift.y;
    const find = (axis, at) => {
      const list = this.offsets[axis];
      let low = 0;
      let high = list.length - 2;
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (list[mid] <= at) low = mid; else high = mid - 1;
      }
      return Math.max(0, low);
    };
    const row = find('rows', Math.max(0, y));
    const col = find('cols', Math.max(0, x));
    return { row, col, dx: Math.round(Math.max(0, x) - this.offsets.cols[col]), dy: Math.round(Math.max(0, y) - this.offsets.rows[row]) };
  }

  /** A chart's box in the sheet's pixels. */
  chartBox(chart) {
    const anchor = chart.anchor ?? { row: 0, col: 0 };
    return {
      x: this.offsetAt('cols', anchor.col) + (anchor.dx ?? 0), y: this.offsetAt('rows', anchor.row) + (anchor.dy ?? 0),
      width: Math.max(80, chart.width ?? 480), height: Math.max(60, chart.height ?? 300),
    };
  }

  /** Where a slicer's box goes in the sheet. */
  slicerBox(slicer) {
    const { anchor } = slicer;
    return { x: this.offsetAt('cols', anchor.col) + (anchor.dx ?? 0), y: this.offsetAt('rows', anchor.row) + (anchor.dy ?? 0), width: slicer.width, height: slicer.height };
  }

  /**
   * The slicers and timelines of the sheet in view: a title, a button to clear the filter,
   * and a button for each item or period, pressed when the filter keeps it.
   */
  drawSlicers() {
    const doc = this.body.ownerDocument;
    const sheet = this.sheet.sheet;
    this.slicerNodes ??= new Map();
    const shown = new Set();
    const make = (tag, className, text = '') => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    for (const slicer of sheet.slicers ?? []) {
      shown.add(slicer.id);
      let node = this.slicerNodes.get(slicer.id);
      if (!node) {
        node = make('div', 'slicer-frame');
        node.dataset.slicer = slicer.id;
        node.setAttribute('role', 'group');
        this.body.append(node);
        this.slicerNodes.set(slicer.id, node);
      }
      const box = this.slicerBox(slicer);
      node.style.transform = `translate(${box.x}px, ${box.y}px)${this.flip}`;
      node.style.width = `${box.width}px`;
      node.style.height = `${box.height}px`;
      node.classList.toggle('chosen', this.sheet.chosenSlicer === slicer.id);
      node.classList.toggle('timeline', slicer.kind === 'timeline');
      const stamp = `${this.sheet.stamp ?? 0}|${JSON.stringify(slicer)}|${JSON.stringify(sheet.filter)}`;
      if (node.dataset.stamp === stamp) continue;
      node.dataset.stamp = stamp;
      const head = make('div', 'slicer-head');
      const title = make('span', 'slicer-title', slicer.field);
      const clear = make('button', 'slicer-clear', '×');
      clear.type = 'button';
      clear.title = 'Clear Filter';
      clear.setAttribute('aria-label', `Clear the filter of ${slicer.field}`);
      head.append(title);
      const body = make('div', slicer.kind === 'timeline' ? 'timeline-periods' : 'slicer-items');
      node.setAttribute('aria-label', `${slicer.kind === 'timeline' ? 'Timeline' : 'Slicer'}: ${slicer.field}`);
      if (slicer.kind === 'timeline') {
        const level = make('select', 'timeline-level');
        level.setAttribute('aria-label', 'Show periods as');
        for (const [value, label] of Object.entries(LEVELS)) {
          const option = make('option', '', label);
          option.value = value;
          option.selected = value === slicer.level;
          level.append(option);
        }
        const { error, periods, span, label } = timelinePeriods(this.sheet, sheet, slicer);
        head.append(level, clear);
        clear.disabled = !span;
        const what = make('div', 'timeline-span', error ?? label);
        for (const period of periods) {
          const button = make('button', 'timeline-period', period.label);
          button.type = 'button';
          button.dataset.start = String(period.start);
          button.dataset.end = String(period.end);
          button.setAttribute('aria-pressed', String(Boolean(span) && period.chosen));
          body.append(button);
        }
        node.replaceChildren(head, what, body, make('span', 'slicer-handle'));
      } else {
        const { error, items, filtered } = slicerItems(this.sheet, sheet, slicer);
        head.append(clear);
        clear.disabled = !filtered;
        if (error) body.append(make('p', 'slicer-error', error));
        for (const item of items) {
          const button = make('button', `slicer-item${item.empty ? ' empty' : ''}`, item.label);
          button.type = 'button';
          button.dataset.key = item.key;
          button.setAttribute('aria-pressed', String(filtered && item.chosen));
          if (!filtered) button.classList.add('all');
          body.append(button);
        }
        node.replaceChildren(head, body, make('span', 'slicer-handle'));
      }
    }
    for (const [id, node] of this.slicerNodes) {
      if (shown.has(id)) continue;
      node.remove();
      this.slicerNodes.delete(id);
    }
  }

  /** The charts of the sheet in view, drawn again only when their data, size or the theme changed. */
  drawCharts() {
    const model = this.sheet.model;
    const doc = this.body.ownerDocument;
    this.chartNodes ??= new Map();
    const shown = new Set();
    const style = doc.defaultView?.getComputedStyle?.(this.container);
    const ink = style?.getPropertyValue('--text').trim() || '#333333';
    const paper = style?.getPropertyValue('--bg-raised').trim() || '#ffffff';
    const rule = style?.getPropertyValue('--rule').trim() || '#d9d9d9';
    for (const chart of model.charts ?? []) {
      if ((chart.sheet ?? model.sheets[0]?.id) !== this.sheet.sheetId) continue;
      shown.add(chart.id);
      let node = this.chartNodes.get(chart.id);
      if (!node) {
        node = doc.createElement('div');
        node.className = 'chart-frame';
        node.dataset.chart = chart.id;
        const handle = doc.createElement('span');
        handle.className = 'chart-handle';
        node.append(doc.createElement('div'), handle);
        this.body.append(node);
        this.chartNodes.set(chart.id, node);
      }
      const box = this.chartBox(chart);
      node.style.transform = `translate(${box.x}px, ${box.y}px)${this.flip}`;
      node.style.width = `${box.width}px`;
      node.style.height = `${box.height}px`;
      node.classList.toggle('chosen', this.sheet.chosenChart === chart.id);
      const stamp = `${this.sheet.stamp ?? 0}|${box.width}x${box.height}|${ink}|${paper}|${JSON.stringify(chart)}`;
      if (node.dataset.stamp !== stamp) {
        const spec = chartSpec(chart, this.sheet.engine, model);
        node.firstChild.innerHTML = chartSvg(spec, { width: box.width, height: box.height, text: ink, background: paper, grid: rule });
        node.setAttribute('aria-label', spec.title || `${spec.type} chart`);
        node.dataset.stamp = stamp;
      }
    }
    for (const [id, node] of this.chartNodes) {
      if (shown.has(id)) continue;
      node.remove();
      this.chartNodes.delete(id);
    }
  }

  drawCells({ firstRow, lastRow, firstCol, lastCol }) {
    const sheet = this.sheet.sheet;
    this.container.classList.toggle('no-gridlines', this.sheet.view?.gridlines === false);
    const styles = this.sheet.model.styles;
    const selection = this.sheet.selection;
    const { active } = this.sheet;
    const { scrollTop, scrollLeft } = this.container;
    const split = this.split;
    const frozenRows = split ? 0 : Math.min(sheet.frozen.rows, this.drawnRows);
    const frozenCols = split ? 0 : Math.min(sheet.frozen.cols, this.drawnCols);

    const rowBreaks = new Set(sheet.print.rowBreaks);
    const colBreaks = new Set(sheet.print.colBreaks);
    const places = [];
    if (split) {
      // Each pane of a split draws its own cells, so a cell two panes show is drawn twice.
      for (const pane of this.panes({ firstRow, lastRow, firstCol, lastCol })) {
        const [r0, r1] = pane.rows;
        const [c0, c1] = pane.cols;
        for (let row = r0; row <= r1; row += 1) for (let col = c0; col <= c1; col += 1) places.push([row, col, pane]);
        for (const m of sheet.merges) {
          if (m.bottom < r0 || m.top > r1 || m.right < c0 || m.left > c1) continue;
          if (m.top < r0 || m.left < c0) places.push([m.top, m.left, pane]);
        }
      }
    } else {
      const rows = lines(frozenRows, firstRow, lastRow);
      const cols = lines(frozenCols, firstCol, lastCol);
      for (const row of rows) for (const col of cols) places.push([row, col, null]);
      // A merged block whose top-left cell is out of view is still drawn where it shows.
      for (const m of sheet.merges) {
        if (m.bottom < firstRow || m.top > lastRow || m.right < firstCol || m.left > lastCol) continue;
        if (!rows.includes(m.top) || !cols.includes(m.left)) places.push([m.top, m.left, null]);
      }
    }
    let index = 0;
    const sparks = sheet.sparklines?.length ? sparklineIndex(sheet) : null;
    const scales = new Map();

    // Edit › Track Changes › Show: the cells with a change waiting, by place.
    const tracking = this.sheet.model.changes;
    const changed = tracking?.show && tracking.items.length
      ? new Map(tracking.items.filter((c) => c.type === 'content' && c.sheet === this.sheet.sheetId).map((c) => [`${c.row},${c.col}`, c])) : null;
    const flip = this.flip;
    for (const [row, col, pane] of places) {
      const node = this.cellNode(index);
      index += 1;

      const merge = sheet.merges.length > 0 ? sheet.mergeAt(row, col) : null;
      const covered = merge && (merge.top !== row || merge.left !== col);
      const width = merge && !covered ? this.offsets.cols[merge.right + 1] - this.offsets.cols[merge.left] : sheet.columnWidth(col);
      const height = merge && !covered ? this.offsets.rows[merge.bottom + 1] - this.offsets.rows[merge.top] : sheet.rowHeight(row);
      if (covered || width <= 0 || height <= 0) {
        node.hidden = true;
        continue;
      }

      const cell = sheet.cell(row, col);
      const style = { ...(cell?.s ? styles[cell.s] ?? {} : {}), ...this.conditionalStyle(row, col) };
      // The value, spilled ones included, which the cell itself does not hold.
      const value = sheet.valueAt(row, col);

      node.dataset.row = String(row);
      node.dataset.col = String(col);

      // Placed with a transform rather than top and left; frozen rows and columns ride along with the scroll.
      const x = pane ? pane.x(col) : this.offsets.cols[col] + (col < frozenCols ? scrollLeft : 0);
      const y = pane ? pane.y(row) : this.offsets.rows[row] + (row < frozenRows ? scrollTop : 0);
      const clip = pane ? this.clipFor(pane.box, x, y, width, height) : '';
      if (clip === null) {
        node.hidden = true;
        continue;
      }
      node.style.transform = `translate(${x}px, ${y}px)${flip}`;
      node.style.width = `${width}px`;
      node.style.height = `${height}px`;
      node.style.clipPath = clip;
      if (pane?.name) node.dataset.pane = pane.name; else delete node.dataset.pane;
      node.classList.toggle('frozen', pane ? Boolean(pane.name) : row < frozenRows || col < frozenCols);
      node.classList.toggle('frozen-corner', pane ? pane.name === 'corner' : row < frozenRows && col < frozenCols);
      node.classList.toggle('merged', Boolean(merge));

      const view = this.sheet.view ?? {};
      const asFormula = view.formulas && cell?.f;
      node.textContent = asFormula ? cell.f : formatValue(value, style.format);
      if (this.spelling && !asFormula && typeof value === 'string') this.markSpelling(node, value);
      applyLook(node, style, value);
      const tint = asFormula ? null : formatColor(value, style.format);
      if (tint) node.style.color = tint;
      const spark = sparks?.get(`${row},${col}`);
      if (spark) node.insertAdjacentHTML('afterbegin', this.sparkline(spark, width, height, scales));
      if (style.hyphenate) node.lang = this.sheet.model?.language ?? this.spelling?.language?.() ?? ''; else node.removeAttribute('lang');
      if (asFormula) node.style.textAlign = 'left';
      // Value highlighting: numbers, text and formulas told apart by colour, over the cell's own.
      const kind = !view.values || value === null || value === undefined || value === '' ? null
        : cell?.f ? 'formula' : typeof value === 'number' ? 'number' : 'text';
      for (const each of ['formula', 'number', 'text']) node.classList.toggle(`value-${each}`, kind === each);
      node.classList.toggle('crosshair', Boolean(view.crosshair) && (row === active.row || col === active.col));
      const filter = sheet.filter;
      if (filter && row === filter.area.top && col >= filter.area.left && col <= filter.area.right) {
        node.append(cornerButton(node, 'filter-button', col, Boolean(filter.columns[String(col - filter.area.left)])));
      } else if (row === active.row && col === active.col && this.sheet.validationAt?.(row, col)?.type === 'list'
        && this.sheet.validationAt(row, col).dropdown !== false) {
        node.append(cornerButton(node, 'list-button', col, false));
      }

      const selected = row >= selection.top && row <= selection.bottom
        && col >= selection.left && col <= selection.right && (!this.sheet.only || this.sheet.keeps(row, col));
      node.classList.toggle('selected', selected && !(row === active.row && col === active.col));
      node.classList.toggle('active', row === active.row && col === active.col);
      node.classList.toggle('break-above', rowBreaks.has(row));
      node.classList.toggle('break-left', colBreaks.has(col));
      node.classList.toggle('frozen-edge-bottom', frozenRows > 0 && row === frozenRows - 1);
      node.classList.toggle('frozen-edge-right', frozenCols > 0 && col === frozenCols - 1);
      const noted = typeof cell?.n === 'string' && cell.n !== '';
      node.classList.toggle('has-note', noted);
      node.classList.toggle('has-link', typeof cell?.l === 'string' && cell.l !== '');
      node.classList.toggle('redacted', Boolean(cell?.rd));
      const change = changed?.get(`${row},${col}`);
      node.classList.toggle('changed', Boolean(change));
      if (change) node.title = change.comment ? `Changed: ${change.comment}` : 'Changed';
      else if (node.title.startsWith('Changed')) node.title = '';
      // A data bar is drawn as a background too; the comment's corner goes over it.
      if (noted && node.style.backgroundImage) node.style.backgroundImage = `linear-gradient(225deg, #d93025 5px, transparent 5px), ${node.style.backgroundImage}`;
      node.hidden = false;
    }

    // Anything left over from a larger viewport is hidden rather than
    // removed, so it is there to be reused on the next pass.
    for (let i = index; i < this.pool.length; i += 1) this.pool[i].hidden = true;
  }

  /**
   * Comment boxes beside their cells: all when View, Comments is on, those marked to be shown,
   * and the one under the pointer.
   */
  drawNotes({ firstRow, lastRow, firstCol, lastCol }) {
    const doc = this.body.ownerDocument;
    const sheet = this.sheet.sheet;
    const all = Boolean(this.sheet.view?.comments);
    const hover = this.hoverNote;
    const wanted = [];
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let col = firstCol; col <= lastCol; col += 1) {
        const cell = sheet.cell(row, col);
        if (typeof cell?.n !== 'string' || cell.n === '') continue;
        if (all || cell.ns || (hover && hover.row === row && hover.col === col)) wanted.push({ row, col, text: cell.n });
      }
    }
    if (hover && !wanted.some((w) => w.row === hover.row && w.col === hover.col)) {
      const text = sheet.cell(hover.row, hover.col)?.n;
      if (typeof text === 'string' && text !== '') wanted.push({ ...hover, text });
    }
    this.noteNodes ??= [];
    while (this.noteNodes.length < wanted.length) {
      const node = doc.createElement('div');
      node.className = 'note-box';
      node.setAttribute('role', 'note');
      this.body.append(node);
      this.noteNodes.push(node);
    }
    this.noteNodes.forEach((node, i) => {
      const note = wanted[i];
      node.hidden = !note;
      if (!note) return;
      node.textContent = note.text;
      node.style.transform = `translate(${this.offsetAt('cols', note.col + 1) + 6}px, ${this.offsetAt('rows', note.row)}px)${this.flip}`;
    });
  }

  /** The look conditional formatting gives a cell, or nothing. */
  conditionalStyle(row, col) {
    return this.sheet.conditionalStyleAt?.(row, col) ?? {};
  }

  drawHeaders({ firstRow, lastRow, firstCol, lastCol }) {
    const sheet = this.sheet.sheet;
    const selection = this.sheet.selection;

    const { scrollTop, scrollLeft } = this.container;
    const split = this.split;
    const panes = split ? this.panes({ firstRow, lastRow, firstCol, lastCol }) : null;
    // Each header line: its index, where it goes, the cut of a split's pane and whether it stays put.
    const heads = (axis, first, last) => {
      if (!panes) {
        const frozen = Math.min(sheet.frozen[axis], axis === 'rows' ? this.drawnRows : this.drawnCols);
        const scroll = axis === 'rows' ? scrollTop : scrollLeft;
        return lines(frozen, first, last).map((i) => [i, this.offsets[axis][i] + (i < sheet.frozen[axis] ? scroll : 0), '', i < sheet.frozen[axis]]);
      }
      const out = [];
      const names = axis === 'rows' ? ['', 'top'] : ['', 'left'];
      for (const pane of panes.filter((p) => names.includes(p.name))) {
        const [from, to] = axis === 'rows' ? pane.rows : pane.cols;
        for (let i = from; i <= to; i += 1) {
          const at = axis === 'rows' ? pane.y(i) : pane.x(i);
          const size = axis === 'rows' ? sheet.rowHeight(i) : sheet.columnWidth(i);
          const box = pane.box && (axis === 'rows' ? { bottom: pane.box.bottom } : { right: pane.box.right });
          const clip = axis === 'rows' ? this.clipFor(box, 0, at, 1, size) : this.clipFor(box, at, 0, size, 1);
          if (clip !== null) out.push([i, at, clip, Boolean(pane.name)]);
        }
      }
      return out;
    };

    let index = 0;
    for (const [col, at, clip, fixed] of heads('cols', firstCol, lastCol)) {
      const node = this.headerNode('columnPool', this.columnHeader, index);
      index += 1;
      node.textContent = columnName(col);
      node.dataset.col = String(col);
      node.style.transform = `translateX(${at}px)${this.flip}`;
      node.style.width = `${sheet.columnWidth(col)}px`;
      node.style.clipPath = clip;
      node.classList.toggle('frozen', fixed);
      if (sheet.columnWidth(col) === 0) { node.hidden = true; continue; }
      node.classList.toggle('in-selection', col >= selection.left && col <= selection.right);
      this.markHeader(node, 'cols', col);
      node.hidden = false;
    }
    for (let i = index; i < this.columnPool.length; i += 1) this.columnPool[i].hidden = true;

    index = 0;
    for (const [row, at, clip, fixed] of heads('rows', firstRow, lastRow)) {
      const node = this.headerNode('rowPool', this.rowHeader, index);
      index += 1;
      node.textContent = String(row + 1);
      node.dataset.row = String(row);
      node.style.transform = `translateY(${at}px)${this.flip}`;
      node.style.height = `${sheet.rowHeight(row)}px`;
      node.style.clipPath = clip;
      node.classList.toggle('frozen', fixed);
      node.classList.toggle('filtered', sheet.filtered.has(row));
      if (sheet.rowHeight(row) === 0) { node.hidden = true; continue; }
      node.classList.toggle('in-selection', row >= selection.top && row <= selection.bottom);
      this.markHeader(node, 'rows', row);
      node.hidden = false;
    }
    for (let i = index; i < this.rowPool.length; i += 1) this.rowPool[i].hidden = true;
  }

  /**
   * Marks a header for the outline and for hidden lines: a bracket beside grouped lines, the button that shows or hides
   * a group on the line just after it, as Calc puts it, and a mark where hidden lines were taken out.
   */
  markHeader(node, axis, index) {
    const sheet = this.sheet.sheet;
    const groups = sheet.groups?.[axis] ?? [];
    node.classList.toggle('grouped', groups.some((g) => index >= g.start && index <= g.end));
    const ending = groups.filter((g) => g.end + 1 === index).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
    if (ending) {
      const button = node.ownerDocument.createElement('button');
      button.type = 'button';
      button.className = 'outline-toggle';
      button.dataset.axis = axis;
      button.dataset.start = String(ending.start);
      button.dataset.end = String(ending.end);
      button.textContent = ending.hidden ? '+' : '−';
      button.title = ending.hidden ? 'Show Details' : 'Hide Details';
      button.setAttribute('aria-label', button.title);
      node.append(button);
    }
    const line = axis === 'rows' ? 'row' : 'col';
    node.classList.toggle('after-hidden', Boolean(this.sheet.view.hiddenMarks) && index > 0 && sheet.isHidden(line, index - 1) && !sheet.filtered.has(index - 1));
  }

  /** A cell element from the pool, made if the pool is not big enough yet. */
  cellNode(index) {
    let node = this.pool[index];
    if (!node) {
      node = this.body.ownerDocument.createElement('div');
      node.className = 'cell';
      this.body.append(node);
      this.pool[index] = node;
    }
    return node;
  }

  headerNode(poolName, host, index) {
    let node = this[poolName][index];
    if (!node) {
      node = host.ownerDocument.createElement('div');
      node.className = poolName === 'columnPool' ? 'column-head' : 'row-head';
      host.append(node);
      this[poolName][index] = node;
    }
    return node;
  }

  /** Scrolls until the active cell is inside the viewport. */
  revealActive() {
    const { row, col } = this.sheet.active;
    const top = this.offsets.rows[row];
    const bottom = this.offsets.rows[row + 1] ?? top + DEFAULT_ROW_HEIGHT;
    const left = this.offsets.cols[col];
    const right = this.offsets.cols[col + 1] ?? left + DEFAULT_COLUMN_WIDTH;

    const { scrollTop, scrollLeft, clientHeight, clientWidth } = this.container;
    const split = this.split;
    const inBand = (axis, index, first, size) => {
      if (!size) return false;
      const [from, to] = this.bandLines(axis, first, size);
      return index >= from && index <= to;
    };
    const { x, y } = this.shift;

    // In the scrolled content, a cell sits a header further along than its
    // offset within the body, and a split's panes further still.
    const contentTop = top + this.headOffset.top;
    const contentBottom = bottom + this.headOffset.top + y;
    const contentLeft = left + this.headOffset.left;
    const contentRight = right + this.headOffset.left + x;

    if (inBand('rows', row, split?.top, y)) {
      // The top pane shows it.
    } else if (contentTop < scrollTop + this.headOffset.top) {
      this.container.scrollTop = contentTop - this.headOffset.top;
    } else if (contentBottom > scrollTop + clientHeight) {
      this.container.scrollTop = contentBottom - clientHeight;
    }

    if (inBand('cols', col, split?.left, x)) {
      // The left pane shows it.
    } else if (contentLeft < scrollLeft + this.headOffset.left) {
      this.container.scrollLeft = contentLeft - this.headOffset.left;
    } else if (contentRight > scrollLeft + clientWidth) {
      this.container.scrollLeft = contentRight - clientWidth;
    }
  }
}

/** The small arrow a filter's header or a cell with a list of choices shows. */
function cornerButton(node, kind, col, on) {
  const button = node.ownerDocument.createElement('span');
  button.className = `${kind}${on ? ' on' : ''}`;
  button.dataset.col = String(col);
  button.setAttribute('role', 'button');
  button.setAttribute('aria-label', kind === 'filter-button' ? 'Filter this column' : 'Choose from the list');
  return button;
}

/** The frozen lines first, then the ones in view after them. */
function lines(frozen, first, last) {
  const out = [];
  for (let i = 0; i < frozen; i += 1) out.push(i);
  for (let i = Math.max(first, frozen); i <= last; i += 1) out.push(i);
  return out;
}

/** Puts a cell's style on its element: font, colours, alignment, wrapping and borders. */
export function applyLook(node, style, value) {
  node.style.textAlign = style.align ?? alignmentFor(value);
  node.style.fontWeight = style.bold ? '700' : '';
  node.style.fontStyle = style.italic ? 'italic' : '';
  const lines = [style.underline || style.double ? 'underline' : '', style.strike ? 'line-through' : '', style.overline ? 'overline' : ''].filter(Boolean).join(' ');
  node.style.textDecorationLine = lines;
  node.style.textDecorationStyle = style.double ? 'double' : '';
  node.style.textShadow = style.shadow ? '0.06em 0.06em 0 rgba(0, 0, 0, 0.35)' : '';
  node.style.webkitTextStroke = style.outline ? '0.04em currentColor' : '';
  node.style.webkitTextFillColor = style.outline ? 'transparent' : '';
  node.style.color = style.color ?? '';
  node.style.backgroundColor = style.bg ?? '';
  node.style.fontFamily = style.font ?? '';
  node.style.fontSize = style.size ? `${style.size}pt` : '';
  node.style.whiteSpace = style.wrap ? 'pre-wrap' : '';
  node.style.lineHeight = style.wrap ? '1.25' : '';
  node.style.hyphens = style.hyphenate ? 'auto' : '';
  node.style.webkitHyphens = style.hyphenate ? 'auto' : '';
  node.style.alignContent = style.valign === 'top' ? 'start' : style.valign === 'middle' ? 'center' : style.valign === 'bottom' ? 'end' : '';
  node.style.paddingLeft = style.indent ? `${5 + style.indent * 10}px` : '';
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const border = style.borders?.[side];
    const name = `border${side[0].toUpperCase()}${side.slice(1)}`;
    node.style[name] = border ? `${border.width ?? 1}px ${border.style ?? 'solid'} ${border.color ?? '#000000'}` : '';
  }
  if (style.bar) {
    node.style.backgroundImage = `linear-gradient(to right, ${style.bar.color} ${Math.round(style.bar.fraction * 100)}%, transparent ${Math.round(style.bar.fraction * 100)}%)`;
  } else node.style.backgroundImage = '';
}

