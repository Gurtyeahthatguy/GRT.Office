/** The sheet, sparsely. */

import { cleanVersions } from './core/formats/odf-versions.js';
import { toBase64 } from './core/formats/odf.js';
import { cleanSparklines } from './sparklines.js';
import { cleanScenarios } from './scenarios.js';
import { cleanSlicers } from './slicers.js';
import { cleanSheetViews, cleanActiveView } from './sheet-views.js';
import { cleanChanges } from './changes.js';
import { cleanTheme } from './themes.js';
import { key, parseKey, columnName } from './references.js';
import { SHEET_PRINT_DEFAULTS } from './core/formats/sheet-print.js';
import { cleanSheetDrawings } from './core/formats/sheet-drawings.js';

export const FORMAT_VERSION = 1;

export const DEFAULT_COLUMN_WIDTH = 96;
export const DEFAULT_ROW_HEIGHT = 24;

export const DEFAULT_STYLES = {
  normal: { name: 'Default' },
  header: { name: 'Heading', bold: true, bg: '#eeeeee' },
  currency: { name: 'Currency', format: '#,##0.00' },
  percent: { name: 'Percent', format: '0.00%' },
  date: { name: 'Date', format: 'yyyy-mm-dd' },
  // LibreOffice's own cell styles, with its colours, so a sheet styled there looks the same here.
  accent: { name: 'Accent', bold: true },
  accent1: { name: 'Accent 1', bold: true, color: '#ffffff', bg: '#000000' },
  accent2: { name: 'Accent 2', bold: true, color: '#ffffff', bg: '#808080' },
  accent3: { name: 'Accent 3', bold: true, bg: '#dddddd' },
  heading1: { name: 'Heading 1', bold: true, size: 18 },
  heading2: { name: 'Heading 2', bold: true, size: 12 },
  good: { name: 'Good', color: '#006600', bg: '#ccffcc' },
  bad: { name: 'Bad', color: '#cc0000', bg: '#ffcccc' },
  neutral: { name: 'Neutral', color: '#996600', bg: '#ffffcc' },
  error: { name: 'Error', bold: true, color: '#ffffff', bg: '#cc0000' },
  warning: { name: 'Warning', color: '#cc0000' },
  footnote: { name: 'Footnote', italic: true, color: '#808080', size: 10 },
  note: { name: 'Note', color: '#333333', bg: '#ffffcc', borders: { top: { style: 'solid', width: 1, color: '#808080' }, bottom: { style: 'solid', width: 1, color: '#808080' }, left: { style: 'solid', width: 1, color: '#808080' }, right: { style: 'solid', width: 1, color: '#808080' } } },
};

/** A sheet's forms made safe: unique names, and a block of cells for the records when one is given. */
export function cleanForms(list) {
  const out = [];
  for (const f of Array.isArray(list) ? list.slice(0, 100) : []) {
    const name = typeof f?.name === 'string' ? f.name.trim().slice(0, 200) : '';
    if (!name || out.some((x) => x.name === name)) continue;
    const source = typeof f.source === 'string' && /^(?:(?:'[^']{1,100}'|[A-Za-z0-9_. ]{1,100})!)?[A-Z]{1,3}\d{1,7}:[A-Z]{1,3}\d{1,7}$/.test(f.source) ? f.source : null;
    out.push({ name, ...(source ? { source } : {}) });
  }
  return out;
}

/** How a sheet prints, when nothing has been chosen; files read and write the same. */
export const PRINT_DEFAULTS = SHEET_PRINT_DEFAULTS;

const index = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

/** Whether something is a block of cells: top, left, bottom and right, in order. */
export const isArea = (a) => Boolean(a) && [a.top, a.left, a.bottom, a.right].every((v) => index(v) !== null)
  && a.bottom >= a.top && a.right >= a.left;

/** A sheet's print settings, every field present and sane. */
export function normalisePrint(raw = {}) {
  const out = { ...PRINT_DEFAULTS, rowBreaks: [], colBreaks: [] };
  if (!raw || typeof raw !== 'object') return out;
  if (typeof raw.size === 'string') out.size = raw.size;
  if (raw.size === 'custom') {
    if (raw.width > 0 && raw.height > 0) Object.assign(out, { width: raw.width, height: raw.height });
    else out.size = PRINT_DEFAULTS.size;
  }
  if (raw.orientation === 'landscape') out.orientation = 'landscape';
  if (Number.isFinite(raw.margin)) out.margin = Math.min(50, Math.max(0, raw.margin));
  for (const flag of ['fitWidth', 'gridlines', 'labels']) if (typeof raw[flag] === 'boolean') out[flag] = raw[flag];
  const area = raw.area;
  if (area && [area.top, area.left, area.bottom, area.right].every((v) => index(v) !== null)
    && area.bottom >= area.top && area.right >= area.left) {
    out.area = { top: area.top, left: area.left, bottom: area.bottom, right: area.right };
  }
  const repeat = raw.repeatRows;
  if (repeat && index(repeat.top) !== null && index(repeat.bottom) !== null && repeat.bottom >= repeat.top) {
    out.repeatRows = { top: repeat.top, bottom: repeat.bottom };
  }
  for (const list of ['rowBreaks', 'colBreaks']) {
    if (Array.isArray(raw[list])) {
      out[list] = [...new Set(raw[list].filter((v) => index(v) !== null && v > 0))].sort((a, b) => a - b);
    }
  }
  return out;
}

/** The print settings that differ from the defaults. */
function printJson(print) {
  const out = {};
  for (const [name, value] of Object.entries(print)) {
    if (JSON.stringify(value) !== JSON.stringify(PRINT_DEFAULTS[name])) out[name] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Where a row or column ends up when some are inserted or removed; null when it was removed. */
export function shiftIndex(at, change) {
  if (change.count > 0) return at < change.at ? at : at + change.count;
  const removed = -change.count;
  if (at < change.at) return at;
  return at < change.at + removed ? null : at - removed;
}

/** A span of rows or columns after the same, or null when all of it went. */
function shiftSpan(low, high, change) {
  if (change.count > 0) {
    return [low < change.at ? low : low + change.count, high < change.at ? high : high + change.count];
  }
  const removed = -change.count;
  const end = change.at + removed;
  const from = low < change.at ? low : low < end ? change.at : low - removed;
  const to = high < change.at ? high : high < end ? change.at - 1 : high - removed;
  return to >= from ? [from, to] : null;
}

/** A block of cells after the same, or null when all of it went. */
function shiftBlock(area, change) {
  const [low, high] = change.axis === 'row' ? ['top', 'bottom'] : ['left', 'right'];
  const span = shiftSpan(area[low], area[high], change);
  return span ? { ...area, [low]: span[0], [high]: span[1] } : null;
}

/** Where a column counted from the left of a block ends up counted from the left of the block after the same. */
function shiftOffset(offset, before, after, change) {
  if (change.axis === 'row') return offset;
  const at = shiftIndex(before.left + offset, change);
  return at === null ? null : at - after.left;
}

/** A filter after the same, each column's rule still on its column. */
function shiftFilter(filter, change) {
  const area = filter && shiftBlock(filter.area, change);
  if (!area) return null;
  const columns = {};
  for (const [offset, rule] of Object.entries(filter.columns)) {
    const to = shiftOffset(Number(offset), filter.area, area, change);
    if (to !== null) columns[to] = rule;
  }
  const { advanced, ...rest } = filter;
  const criteria = advanced && (advanced.sheet ? advanced.criteria : shiftBlock(advanced.criteria, change));
  return { ...rest, area, columns, ...(criteria ? { advanced: { ...advanced, criteria } } : {}) };
}

/** A view's sort after the same, or null when nothing is left to sort by. */
function shiftSort(sort, change) {
  const area = sort && shiftBlock(sort.area, change);
  if (!area) return null;
  const keys = sort.keys.map((k) => ({ ...k, index: shiftOffset(k.index, sort.area, area, change) })).filter((k) => k.index !== null);
  return keys.length ? { ...sort, area, keys } : null;
}

let counter = 0;
const nextId = (prefix) => {
  counter += 1;
  return `${prefix}${counter}`;
};

/** Keeps the ids still to be given out past those a document came with, which another session counted. */
function countPast(things) {
  for (const { id } of things ?? []) {
    const at = /^(?:sh|chart|d)(\d{1,9})$/.exec(id ?? '');
    if (at) counter = Math.max(counter, Number(at[1]));
  }
}

/** A split of the window as a sheet keeps it, or null when it splits nothing. */
export function cleanSplit(split) {
  if (!split || typeof split !== 'object') return null;
  const size = (v) => (Number.isFinite(v) && v >= 1 ? Math.min(Math.round(v), 20_000) : 0);
  const index = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, 1_048_575) : 0);
  const out = { x: size(split.x), y: size(split.y), top: index(split.top), left: index(split.left) };
  if (!out.x) out.left = 0;
  if (!out.y) out.top = 0;
  return out.x || out.y ? out : null;
}

/** A plain object's entries as a Map, without the pairs Object.entries makes: a large sheet has a million cells. */
function mapOf(object) {
  const map = new Map();
  const keys = Object.keys(object ?? {});
  for (let i = 0; i < keys.length; i += 1) map.set(keys[i], object[keys[i]]);
  return map;
}

/** One sheet. `cells` maps `"row,col"` to `{v, f, s}`, `i` on a formula that intersects instead of spilling, and `n` a comment. */
export class Sheet {
  constructor(spec = {}) {
    // A sheet straight from a reader may carry its cells as a Map, taken as it is rather than copied.
    const adopted = spec.grtCells instanceof Map ? spec.grtCells : null;
    if (adopted) spec.grtCells = null;
    const cells = adopted ?? spec.cells ?? {};
    const {
      id = null, name = 'Sheet1', cols = {}, rows = {}, frozen = null, split = null, print = null,
      merges = [], filter = null, conditions = [], validations = [], pivots = [], hidden = false, tab = null, protection = null, groups = null, databases = [], sparklines = [], scenarios = [], rightToLeft = false, forms = [], slicers = [], sheetViews = [], activeSheetView = null,
    } = spec;
    this.id = id ?? nextId('sh');
    this.name = name;
    this.hidden = Boolean(hidden);
    /** The colour of the sheet's tab, as `#rrggbb`, or null. */
    this.tab = /^#[0-9a-f]{6}$/i.test(tab ?? '') ? tab.toLowerCase() : null;
    /** Sheet › Right-To-Left: column A on the right, the columns running leftwards. */
    this.rightToLeft = rightToLeft === true;
    /** Form › Form Properties: the sheet's forms, each a name and the cells its records come from. */
    this.forms = cleanForms(forms);
    this.cells = cells instanceof Map ? cells : mapOf(cells);
    this.cols = new Map(Object.entries(cols).map(([k, v]) => [Number(k), v]));
    this.rows = new Map(Object.entries(rows).map(([k, v]) => [Number(k), v]));
    this.frozen = frozen ? { rows: frozen.rows ?? 0, cols: frozen.cols ?? 0 } : { rows: 0, cols: 0 };
    /** View › Split Window: the sizes of the top and left panes in pixels, and the first row and column each shows. */
    this.split = cleanSplit(split);
    this.print = normalisePrint(print ?? {});
    /** Blocks shown as one cell, the top-left one holding the content. */
    this.merges = (merges ?? []).filter(isArea).map((area) => ({ ...area }));
    /** The autofilter: the area it covers and, by column offset, what each column lets through. */
    this.filter = filter && isArea(filter.area) ? { area: { ...filter.area }, columns: { ...(filter.columns ?? {}) }, ...cleanAdvanced(filter.advanced) } : null;
    /** Named database ranges, from Data, Define Range, each with whether its first row holds the labels. */
    this.databases = cleanDatabases(databases);
    /** Insert › Sparkline: groups of small charts in cells, each drawing a row or column of values. */
    this.sparklines = cleanSparklines(sparklines);
    /** Tools › Scenarios: named sets of values for some cells, the one shown marked active. */
    this.scenarios = cleanScenarios(scenarios);
    /** Insert › Slicer and Timeline: boxes of buttons that filter the sheet's table or a pivot table. */
    this.slicers = cleanSlicers(slicers);
    /** View › Sheet Views: filters and sorting kept under a name, and the one shown with how to go back to Default. */
    this.sheetViews = cleanSheetViews(sheetViews);
    this.activeSheetView = cleanActiveView(activeSheetView, this.sheetViews);
    /** Rows the filter hides, worked out again from the filter rather than saved. */
    this.filtered = new Set();
    /** Formatting that depends on a cell's value, in the order it is tried. */
    this.conditions = structuredClone(conditions ?? []);
    /** Rules on what cells accept. */
    this.validations = structuredClone(validations ?? []);
    /** Pivot tables whose results sit on this sheet, each with the area it last filled. */
    this.pivots = structuredClone(pivots ?? []).filter((p) => p && typeof p.source === 'string' && (!p.area || isArea(p.area)));
    /** Rows and columns grouped for the outline, each group with whether its details are hidden. */
    this.groups = cleanGroups(groups);
    /** Whether the sheet is protected: the lock on it, and what may still be done. */
    this.protection = cleanProtection(protection);
    /** Values a formula spills into the cells beside it, worked out again rather than saved. */
    this.spills = new Map();
    /** The cells whose formula spills, with the size of the block. */
    this.anchors = new Map();
  }

  /**
   * Moves what belongs to rows or columns, other than cells, when some are inserted or removed:
   * their sizes, the frozen panes and the print settings.
   * @param {{axis: 'row'|'col', at: number, count: number}} change
   */
  shiftAxis(change) {
    const sizes = change.axis === 'row' ? this.rows : this.cols;
    const moved = new Map();
    for (const [at, size] of sizes) {
      const to = shiftIndex(at, change);
      if (to !== null) moved.set(to, size);
    }
    if (change.axis === 'row') this.rows = moved;
    else this.cols = moved;

    const frozen = change.axis === 'row' ? 'rows' : 'cols';
    const first = change.axis === 'row' ? 'top' : 'left';
    if (this.split?.[first] > 0) this.split = { ...this.split, [first]: shiftIndex(this.split[first], change) ?? change.at };
    if (this.frozen[frozen] > 0) {
      const span = shiftSpan(0, this.frozen[frozen] - 1, change);
      this.frozen = { ...this.frozen, [frozen]: span ? span[1] + 1 : 0 };
    }

    const print = { ...this.print };
    const [low, high] = change.axis === 'row' ? ['top', 'bottom'] : ['left', 'right'];
    if (print.area) {
      const span = shiftSpan(print.area[low], print.area[high], change);
      print.area = span ? { ...print.area, [low]: span[0], [high]: span[1] } : null;
    }
    if (change.axis === 'row' && print.repeatRows) {
      const span = shiftSpan(print.repeatRows.top, print.repeatRows.bottom, change);
      print.repeatRows = span ? { top: span[0], bottom: span[1] } : null;
    }
    // Merged blocks, the filter and the areas of conditions and rules move with their cells.
    const shiftArea = (area) => shiftBlock(area, change);
    this.merges = this.merges.map(shiftArea).filter(Boolean);
    this.filter = shiftFilter(this.filter, change);
    if (change.axis === 'row') this.filtered = new Set([...this.filtered].map((row) => shiftIndex(row, change)).filter((row) => row !== null));
    // Views keep their filters and sorts on the same rows; rows put in or taken out while a view is sorted keep its order.
    for (const view of this.sheetViews) {
      view.filter = shiftFilter(view.filter, change);
      view.sort = shiftSort(view.sort, change);
    }
    if (this.activeSheetView) {
      const orders = change.axis === 'row' ? [] : this.activeSheetView.orders.map((order) => {
        const span = shiftSpan(order.left, order.right, change);
        return span ? { ...order, left: span[0], right: span[1] } : null;
      }).filter(Boolean);
      this.activeSheetView = { ...this.activeSheetView, base: shiftFilter(this.activeSheetView.base, change), orders };
    }
    for (const list of ['conditions', 'validations']) {
      this[list] = this[list].map((rule) => ({ ...rule, area: shiftArea(rule.area) })).filter((rule) => rule.area);
    }
    for (const pivot of this.pivots) if (pivot.area) pivot.area = shiftArea(pivot.area) ?? pivot.area;
    this.databases = this.databases.map((d) => ({ ...d, area: shiftArea(d.area) })).filter((d) => d.area);
    // A sparkline moves with its cell and goes with it; the data it draws on this sheet moves too.
    const index = change.axis === 'row' ? 'row' : 'col';
    this.sparklines = this.sparklines.map((group) => ({
      ...group,
      items: group.items.map((item) => {
        const at = shiftIndex(item[index], change);
        const area = item.sheet ? item.area : shiftArea(item.area);
        return at === null || !area ? null : { ...item, [index]: at, area };
      }).filter(Boolean),
    })).filter((group) => group.items.length);
    // A scenario's cells move with the sheet's, and those removed leave it.
    this.scenarios = this.scenarios.map((scenario) => {
      const areas = scenario.areas.map(shiftArea).filter(Boolean);
      const cells = {};
      for (const [at, cell] of Object.entries(scenario.cells)) {
        const [row, col] = at.split(',').map(Number);
        const moved = change.axis === 'row' ? [shiftIndex(row, change), col] : [row, shiftIndex(col, change)];
        if (moved[0] !== null && moved[1] !== null) cells[`${moved[0]},${moved[1]}`] = cell;
      }
      return areas.length ? { ...scenario, areas, cells } : null;
    }).filter(Boolean);
    // A slicer stays by its cell, or by the line where its cell was.
    this.slicers = this.slicers.map((slicer) => {
      const anchor = { ...slicer.anchor };
      const key = change.axis === 'row' ? 'row' : 'col';
      anchor[key] = shiftIndex(anchor[key], change) ?? change.at;
      return { ...slicer, anchor };
    });


    const axisGroups = change.axis === 'row' ? 'rows' : 'cols';
    this.groups[axisGroups] = this.groups[axisGroups].map((g) => {
      const span = shiftSpan(g.start, g.end, change);
      return span ? { ...g, start: span[0], end: span[1] } : null;
    }).filter(Boolean);

    const breaks = change.axis === 'row' ? 'rowBreaks' : 'colBreaks';
    print[breaks] = print[breaks].map((at) => shiftIndex(at, change)).filter((at) => at !== null && at > 0);
    this.print = normalisePrint(print);
  }

  /** Moves what this sheet keeps of another sheet's cells when rows or columns are put in or taken out there. */
  shiftElsewhere(name, change) {
    this.sparklines = this.sparklines.map((group) => ({
      ...group,
      items: group.items.map((item) => {
        if (item.sheet !== name) return item;
        const area = shiftBlock(item.area, change);
        return area ? { ...item, area } : null;
      }).filter(Boolean),
    })).filter((group) => group.items.length);
    for (const filter of this.filters()) {
      if (filter.advanced?.sheet !== name) continue;
      const criteria = shiftBlock(filter.advanced.criteria, change);
      if (criteria) filter.advanced = { ...filter.advanced, criteria };
      else delete filter.advanced;
    }
  }

  /** Every filter the sheet keeps: the one shown, Default's while a view is shown, and the views'. */
  filters() {
    return [this.filter, this.activeSheetView?.base, ...this.sheetViews.map((view) => view.filter)].filter(Boolean);
  }

  cell(row, col) {
    return this.cells.get(key(row, col)) ?? null;
  }

  /** The stored value of a cell. */
  valueAt(row, col) {
    const at = key(row, col);
    const cell = this.cells.get(at);
    if (cell !== undefined && (cell.v !== undefined || cell.f !== undefined)) return cell.v ?? null;
    return this.spills.has(at) ? this.spills.get(at) : null;
  }

  formulaAt(row, col) {
    return this.cells.get(key(row, col))?.f ?? null;
  }

  styleAt(row, col) {
    return this.cells.get(key(row, col))?.s ?? null;
  }

  /** Writes a cell; null for everything removes it. */
  set(row, col, { v = undefined, f = undefined, s = undefined, sp = undefined, n = undefined, ns = undefined, l = undefined, rd = undefined } = {}) {
    const at = key(row, col);
    const existing = this.cells.get(at);
    const cell = { ...(existing ?? {}) };

    if (v !== undefined) { if (v === null) delete cell.v; else cell.v = v; }
    if (f !== undefined) { if (f === null) { delete cell.f; delete cell.i; } else cell.f = f; }
    if (s !== undefined) { if (s === null) delete cell.s; else cell.s = s; }
    // Marks a formula that spills, so it runs again when the document opens.
    if (sp !== undefined) { if (sp === null) delete cell.sp; else cell.sp = sp; }
    // A comment, as text, and whether it is always shown.
    if (n !== undefined) { if (n === null || n === '') { delete cell.n; delete cell.ns; } else cell.n = String(n); }
    if (ns !== undefined) { if (ns && cell.n) cell.ns = 1; else delete cell.ns; }
    // A link, kept as written; nothing follows it without asking.
    if (l !== undefined) { if (l === null || l === '') delete cell.l; else cell.l = String(l).slice(0, 2048); }
    // A cell marked to be covered in a redacted copy.
    if (rd !== undefined) { if (rd) cell.rd = 1; else delete cell.rd; }

    if (Object.keys(cell).length === 0) this.cells.delete(at);
    else this.cells.set(at, cell);

    return cell;
  }

  clear(row, col) {
    this.cells.delete(key(row, col));
  }

  columnWidth(col) {
    const column = this.cols.get(col);
    return column?.hidden ? 0 : column?.w ?? DEFAULT_COLUMN_WIDTH;
  }

  rowHeight(row) {
    const line = this.rows.get(row);
    if (line?.hidden || this.filtered.has(row)) return 0;
    return line?.h ?? DEFAULT_ROW_HEIGHT;
  }

  /** Whether a row or column is out of sight, hidden by hand or by the filter. */
  isHidden(axis, index) {
    if (axis === 'row') return Boolean(this.rows.get(index)?.hidden) || this.filtered.has(index);
    return Boolean(this.cols.get(index)?.hidden);
  }

  setHidden(axis, index, hidden) {
    const map = axis === 'row' ? this.rows : this.cols;
    const line = { ...(map.get(index) ?? {}) };
    if (hidden) line.hidden = true; else delete line.hidden;
    if (Object.keys(line).length === 0) map.delete(index); else map.set(index, line);
  }

  /** The merged block a cell belongs to, or null. */
  mergeAt(row, col) {
    return this.merges.find((m) => row >= m.top && row <= m.bottom && col >= m.left && col <= m.right) ?? null;
  }

  setColumnWidth(col, width) {
    this.cols.set(col, { ...(this.cols.get(col) ?? {}), w: Math.max(24, Math.round(width)) });
  }

  setRowHeight(row, height) {
    this.rows.set(row, { ...(this.rows.get(row) ?? {}), h: Math.max(14, Math.round(height)) });
  }

  /** Where the content stops. */
  usedBounds() {
    let top = Infinity;
    let left = Infinity;
    let bottom = -Infinity;
    let right = -Infinity;

    for (const [at, cell] of this.cells) {
      // A cell with formatting alone holds nothing.
      if (cell.f === undefined && (cell.v === undefined || cell.v === null || cell.v === '')) continue;
      // The key read in place: a large sheet has a million of them.
      const comma = at.indexOf(',');
      const row = +at.slice(0, comma);
      const col = +at.slice(comma + 1);
      if (row < top) top = row;
      if (col < left) left = col;
      if (row > bottom) bottom = row;
      if (col > right) right = col;
    }

    for (const [at, anchor] of this.anchors) {
      if (anchor.blocked) continue;
      const { row, col } = parseKey(at);
      top = Math.min(top, row);
      left = Math.min(left, col);
      bottom = Math.max(bottom, row + anchor.rows - 1);
      right = Math.max(right, col + anchor.cols - 1);
    }

    return top === Infinity ? null : { top, left, bottom, right };
  }

  /** Every cell that holds a formula, as `[key, text]`. */
  *formulas() {
    for (const [at, cell] of this.cells) {
      if (cell.f) yield [at, cell.f];
    }
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      cells: Object.fromEntries([...this.cells.entries()].sort(compareKeys)),
      cols: Object.fromEntries([...this.cols.entries()].sort((a, b) => a[0] - b[0])),
      rows: Object.fromEntries([...this.rows.entries()].sort((a, b) => a[0] - b[0])),
      frozen: this.frozen,
      ...(this.split ? { split: { ...this.split } } : {}),
      ...(this.hidden ? { hidden: true } : {}),
      ...(this.tab ? { tab: this.tab } : {}),
      ...(this.rightToLeft ? { rightToLeft: true } : {}),
      ...(this.forms.length ? { forms: structuredClone(this.forms) } : {}),
      ...(printJson(this.print) ? { print: printJson(this.print) } : {}),
      ...(this.merges.length > 0 ? { merges: this.merges.map((m) => ({ ...m })) } : {}),
      ...(this.filter ? { filter: structuredClone(this.filter) } : {}),
      ...(this.conditions.length > 0 ? { conditions: structuredClone(this.conditions) } : {}),
      ...(this.validations.length > 0 ? { validations: structuredClone(this.validations) } : {}),
      ...(this.pivots.length > 0 ? { pivots: structuredClone(this.pivots) } : {}),
      ...(this.protection ? { protection: structuredClone(this.protection) } : {}),
      ...(this.groups.rows.length || this.groups.cols.length ? { groups: structuredClone(this.groups) } : {}),
      ...(this.databases.length ? { databases: structuredClone(this.databases) } : {}),
      ...(this.sparklines.length ? { sparklines: structuredClone(this.sparklines) } : {}),
      ...(this.slicers.length ? { slicers: structuredClone(this.slicers) } : {}),
      ...(this.sheetViews.length ? { sheetViews: structuredClone(this.sheetViews) } : {}),
      ...(this.activeSheetView ? { activeSheetView: structuredClone(this.activeSheetView) } : {}),
      ...(this.scenarios.length ? { scenarios: structuredClone(this.scenarios) } : {}),
    };
  }
}

/** Cell keys sort by row then column, numerically. */
function compareKeys([a], [b]) {
  const left = parseKey(a);
  const right = parseKey(b);
  return left.row - right.row || left.col - right.col;
}

/** A whole document: sheets and the styles they share. */
export class GridModel {
  constructor(document = null) {
    this.sheets = [];
    this.styles = structuredClone(DEFAULT_STYLES);
    this.charts = [];
    /** Shapes, pictures and text boxes on the sheets, each anchored to a cell or to the page. */
    this.drawings = [];
    /** Defined names: upper-case name to the text of what it stands for, such as `=Sheet1!$A$1:$A$9`. */
    this.names = {};
    /** The lock on the order, names and number of sheets, or null. */
    this.structure = null;
    /** Tools › Language › For All Text: the document's language, as `it-IT`, or null for the program's own. */
    this.language = null;
    /** Edit › Track Changes: whether changes are recorded, and those waiting to be accepted or rejected. */
    this.changes = cleanChanges(null);
    /** Format › Theme: the document's twelve colours, or null for LibreOffice's own. */
    this.theme = null;
    /** Form › Open in Design Mode and Automatic Control Focus. */
    this.formOptions = { openInDesign: false, autoFocus: false };
    // File › Versions: whole earlier states kept in the file, left out of undo for their size.
    this.versions = [];
    this.path = null;
    this.dirty = false;
    this.activeSheetId = null;

    if (document) this.load(document);
    if (this.sheets.length === 0) this.addSheet('Sheet1');
    this.activeSheetId ??= this.sheets[0].id;
    this.dirty = false;
  }

  load(document) {
    countPast(document.sheets);
    countPast(document.charts);
    countPast(document.drawings);
    const given = new Set();
    this.sheets = (document.sheets ?? []).map((spec) => {
      const sheet = new Sheet(spec);
      if (given.has(sheet.id)) sheet.id = nextId('sh');
      given.add(sheet.id);
      return sheet;
    });
    this.styles = { ...structuredClone(DEFAULT_STYLES), ...(document.styles ?? {}) };
    // A chart read from a file names its sheet by position.
    this.charts = structuredClone(document.charts ?? []).map((chart) => (typeof chart.sheet === 'number'
      ? { ...chart, sheet: this.sheets[chart.sheet]?.id ?? this.sheets[0]?.id } : chart));
    this.names = { ...(document.names ?? {}) };
    this.structure = cleanLock(document.structure);
    this.language = cleanLanguage(document.language);
    // A file names a change's sheet by its place, as `#0`; the document by the sheet's id.
    const byPlace = (id) => (typeof id === 'string' && /^#\d+$/.test(id) ? this.sheets[Number(id.slice(1))]?.id ?? null : id);
    this.changes = cleanChanges(document.changes ? { ...document.changes, items: (document.changes.items ?? []).map((c) => ({ ...c, sheet: byPlace(c.sheet) })) } : null);
    this.theme = cleanTheme(document.theme);
    this.formOptions = { openInDesign: document.formOptions?.openInDesign === true, autoFocus: document.formOptions?.autoFocus === true };
    this.versions = cleanVersions(document.versions);
    this.drawings = cleanSheetDrawings(document.drawings, this.sheets);
    // One sheet at least stays in view.
    if (this.sheets.length && this.sheets.every((s) => s.hidden)) this.sheets[0].hidden = false;
    this.activeSheetId = this.sheets.find((s) => !s.hidden)?.id ?? this.sheets[0]?.id ?? null;
  }

  get sheet() {
    return this.sheets.find((s) => s.id === this.activeSheetId) ?? this.sheets[0];
  }

  sheetNamed(name) {
    const wanted = String(name ?? '').toLowerCase();
    return this.sheets.find((s) => s.name.toLowerCase() === wanted) ?? null;
  }

  sheetById(id) {
    return this.sheets.find((s) => s.id === id) ?? null;
  }

  addSheet(name = null) {
    const taken = new Set(this.sheets.map((s) => s.name.toLowerCase()));
    let chosen = name ?? `Sheet${this.sheets.length + 1}`;
    let n = 2;
    while (taken.has(chosen.toLowerCase())) {
      chosen = `${name ?? 'Sheet'}${n}`;
      n += 1;
    }

    const sheet = new Sheet({ name: chosen });
    this.sheets.push(sheet);
    this.dirty = true;
    return sheet;
  }

  removeSheet(id) {
    if (this.sheets.length <= 1) return null;
    const index = this.sheets.findIndex((s) => s.id === id);
    if (index === -1) return null;

    const [removed] = this.sheets.splice(index, 1);
    if (this.sheets.every((s) => s.hidden)) this.sheets[0].hidden = false;
    this.charts = this.charts.filter((chart) => chart.sheet !== id);
    this.drawings = this.drawings.filter((o) => o.sheet !== id);
    if (this.activeSheetId === id) this.activeSheetId = this.nearestShown(index);
    this.dirty = true;
    return removed;
  }

  /** The id of the shown sheet nearest a position, looking forward first. */
  nearestShown(index) {
    const after = this.sheets.slice(index).find((s) => !s.hidden);
    const before = this.sheets.slice(0, index).reverse().find((s) => !s.hidden);
    return (after ?? before ?? this.sheets[0]).id;
  }

  /** Hides or shows a sheet; the last one shown is not hidden. */
  setSheetHidden(id, hidden) {
    const sheet = this.sheetById(id);
    if (!sheet || sheet.hidden === hidden) return false;
    if (hidden && this.sheets.filter((s) => !s.hidden).length <= 1) return false;
    sheet.hidden = hidden;
    if (hidden && this.activeSheetId === id) this.activeSheetId = this.nearestShown(this.sheets.indexOf(sheet));
    this.dirty = true;
    return true;
  }

  /** Moves a sheet to a position among the sheets. */
  moveSheet(id, to) {
    const from = this.sheets.findIndex((s) => s.id === id);
    if (from === -1) return false;
    const at = Math.max(0, Math.min(this.sheets.length - 1, to));
    if (at === from) return false;
    const [sheet] = this.sheets.splice(from, 1);
    this.sheets.splice(at, 0, sheet);
    this.dirty = true;
    return true;
  }

  /** A copy of a sheet, with its charts, put at a position under a free name. */
  copySheet(id, to = null, name = null) {
    const source = this.sheetById(id);
    if (!source) return null;
    const { id: _id, name: _name, ...rest } = source.toJSON();
    const taken = new Set(this.sheets.map((s) => s.name.toLowerCase()));
    const base = name ?? `${source.name}_2`;
    let chosen = base;
    for (let n = 2; taken.has(chosen.toLowerCase()); n += 1) chosen = `${name ?? source.name}_${n}`;
    // Pivot tables stay with the sheet they were made on.
    const copy = new Sheet({ ...rest, name: chosen, hidden: false, pivots: [] });
    this.sheets.splice(to ?? this.sheets.indexOf(source) + 1, 0, copy);
    for (const chart of this.charts.filter((c) => c.sheet === id)) {
      this.charts.push({ ...structuredClone(chart), id: nextId('chart'), sheet: copy.id });
    }
    for (const o of this.drawings.filter((d) => d.sheet === id)) {
      this.drawings.push({ ...structuredClone(o), id: nextId('d'), sheet: copy.id });
    }
    this.dirty = true;
    return copy;
  }

  /** Sets the colour of a sheet's tab; null takes it away. */
  setTabColour(id, colour) {
    const sheet = this.sheetById(id);
    if (!sheet) return false;
    sheet.tab = /^#[0-9a-f]{6}$/i.test(colour ?? '') ? colour.toLowerCase() : null;
    this.dirty = true;
    return true;
  }

  renameSheet(id, name) {
    const sheet = this.sheetById(id);
    if (!sheet) return false;
    const cleaned = String(name ?? '').trim();
    if (!cleaned || this.sheets.some((s) => s !== sheet && s.name.toLowerCase() === cleaned.toLowerCase())) {
      return false;
    }
    const before = sheet.name;
    sheet.name = cleaned;
    // Sparklines drawing this sheet's data and filters with their criteria on it follow the new name.
    for (const other of this.sheets) {
      for (const group of other.sparklines) for (const item of group.items) if (item.sheet === before) item.sheet = cleaned;
      for (const filter of other.filters()) if (filter.advanced?.sheet === before) filter.advanced.sheet = cleaned;
    }
    this.dirty = true;
    return true;
  }

  // Undo

  snapshot() {
    return {
      sheets: this.sheets.map((sheet) => sheet.toJSON()),
      styles: structuredClone(this.styles),
      charts: structuredClone(this.charts),
      drawings: structuredClone(this.drawings),
      names: { ...this.names },
      structure: structuredClone(this.structure),
      language: this.language,
      changes: structuredClone(this.changes),
      theme: structuredClone(this.theme),
      formOptions: { ...this.formOptions },
      activeSheetId: this.activeSheetId,
      dirty: this.dirty,
    };
  }

  restore(state) {
    this.sheets = state.sheets.map((sheet) => new Sheet(sheet));
    this.styles = structuredClone(state.styles);
    this.charts = structuredClone(state.charts);
    this.drawings = structuredClone(state.drawings ?? []);
    this.names = { ...(state.names ?? {}) };
    this.structure = structuredClone(state.structure ?? null);
    this.language = state.language ?? null;
    this.changes = cleanChanges(state.changes);
    this.theme = cleanTheme(state.theme);
    this.formOptions = { ...(state.formOptions ?? { openInDesign: false, autoFocus: false }) };
    this.activeSheetId = state.activeSheetId;
    this.dirty = state.dirty;
  }

  /** The document as other programs' formats take it: spilled values written out, block formulas marked with their size. */
  exportJSON() {
    const json = this.toJSON();
    json.sheets.forEach((out, i) => {
      const sheet = this.sheets[i];
      const cells = { ...out.cells };
      for (const [at, cell] of Object.entries(cells)) {
        if (cell.sp) {
          const { sp, ...rest } = cell;
          cells[at] = rest;
        }
      }
      // A blocked one is marked as a block of one cell, so it is read back as a formula that spills.
      for (const [at, anchor] of sheet.anchors) {
        if (cells[at]) cells[at] = { ...cells[at], a: anchor.blocked ? [1, 1] : [anchor.rows, anchor.cols] };
      }
      for (const [at, value] of sheet.spills) {
        if (value !== null && value !== undefined) cells[at] = { ...(cells[at] ?? {}), v: value };
      }
      out.cells = cells;
      if (sheet.filtered.size > 0) out.filteredRows = [...sheet.filtered].sort((x, y) => x - y);
    });
    return json;
  }

  toJSON() {
    return {
      version: FORMAT_VERSION,
      type: 'grid',
      sheets: this.sheets.map((sheet) => sheet.toJSON()),
      styles: this.styles,
      charts: this.charts,
      ...(this.drawings.length ? { drawings: this.drawings } : {}),
      ...(Object.keys(this.names).length > 0 ? { names: Object.fromEntries(Object.entries(this.names).sort()) } : {}),
      ...(this.structure ? { structure: this.structure } : {}),
      ...(this.language ? { language: this.language } : {}),
      ...(this.changes.record || this.changes.items.length || this.changes.lock ? { changes: structuredClone(this.changes) } : {}),
      ...(this.theme ? { theme: structuredClone(this.theme) } : {}),
      ...(this.formOptions.openInDesign || this.formOptions.autoFocus ? { formOptions: { ...this.formOptions } } : {}),
      ...(this.versions.length ? { versions: this.versions.map((v) => ({ comment: v.comment, data: toBase64(v.data) })) } : {}),
    };
  }
}

/** A language tag as `it-IT`, `la` or `zxx` for no checking, or null. */
export function cleanLanguage(tag) {
  return typeof tag === 'string' && /^([a-z]{2,3}(-[A-Z]{2})?|zxx)$/.test(tag) ? tag : null;
}

/** A database range's name: a letter or underscore, then letters, digits, underscores and dots. */
export const DATABASE_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,254}$/;

/** Named database ranges, each name once, with where its data came from when it was imported. */
export function cleanDatabases(list) {
  const seen = new Set();
  const out = [];
  for (const d of Array.isArray(list) ? list.slice(0, 256) : []) {
    if (!d || !DATABASE_NAME.test(String(d.name ?? '')) || !isArea(d.area) || seen.has(d.name.toUpperCase())) continue;
    seen.add(d.name.toUpperCase());
    const provider = d.provider && ['csv', 'json', 'xml', 'html'].includes(d.provider.kind)
      ? {
        kind: d.provider.kind, name: String(d.provider.name ?? '').slice(0, 255),
        ...(typeof d.provider.element === 'string' && d.provider.element ? { element: d.provider.element.slice(0, 1024) } : {}),
        ...(Number.isInteger(d.provider.table) && d.provider.table > 0 ? { table: Math.min(d.provider.table, 500) } : {}),
      } : null;
    out.push({ name: d.name, area: { top: d.area.top, left: d.area.left, bottom: d.area.bottom, right: d.area.right }, header: d.header !== false, ...(provider ? { provider } : {}) });
  }
  return out;
}

/** An advanced filter's criteria: their range, on this sheet or a named one, and its options. */
export function cleanAdvanced(advanced) {
  if (!advanced || !isArea(advanced.criteria)) return {};
  return { advanced: {
    criteria: { top: advanced.criteria.top, left: advanced.criteria.left, bottom: advanced.criteria.bottom, right: advanced.criteria.right },
    ...(typeof advanced.sheet === 'string' && advanced.sheet ? { sheet: advanced.sheet.slice(0, 255) } : {}),
    ...(advanced.caseSensitive ? { caseSensitive: true } : {}),
    ...(advanced.unique ? { unique: true } : {}),
  } };
}

/** The outline's groups, each a run of rows or columns, at most seven deep as Calc and Excel allow. */
export function cleanGroups(groups) {
  const clean = (list) => (Array.isArray(list) ? list : [])
    .filter((g) => Number.isInteger(g?.start) && Number.isInteger(g?.end) && g.start >= 0 && g.end >= g.start && g.end < 1_048_576)
    .slice(0, 10_000)
    .map((g) => ({ start: g.start, end: g.end, ...(g.hidden ? { hidden: true } : {}) }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  return { rows: clean(groups?.rows), cols: clean(groups?.cols) };
}

/** How deep each group sits: 1 for one inside no other. */
export function groupDepth(list, group) {
  return list.filter((g) => g.start <= group.start && g.end >= group.end).length;
}

/** What a protected sheet still lets anyone do, as Calc and Excel name it; selecting is allowed unless said otherwise. */
export const PROTECTION_ALLOWS = ['selectLocked', 'selectUnlocked', 'formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertLinks', 'deleteColumns', 'deleteRows', 'sort', 'autoFilter', 'pivotTables'];

const text = (value, most = 4096) => (typeof value === 'string' && value.length <= most ? value : null);

/** A lock as kept in the document: only hashes, never a password, each of a sane size. */
export function cleanLock(lock) {
  if (!lock || typeof lock !== 'object') return null;
  const out = {};
  if (text(lock.odf?.key, 512)) out.odf = { key: lock.odf.key, algorithm: text(lock.odf.algorithm, 200) ?? '' };
  if (text(lock.office?.hash, 512)) {
    out.office = { hash: lock.office.hash, algorithm: text(lock.office.algorithm, 40) ?? 'SHA-512', salt: text(lock.office.salt, 512) ?? '', spins: Math.max(0, Math.min(1_000_000, Math.floor(Number(lock.office.spins) || 0))) };
  }
  if (/^[0-9a-f]{1,4}$/i.test(lock.legacy ?? '')) out.legacy = lock.legacy.toUpperCase();
  return out;
}

function cleanProtection(protection) {
  if (!protection || typeof protection !== 'object') return null;
  const allow = {};
  for (const name of PROTECTION_ALLOWS) {
    const given = protection.allow?.[name];
    allow[name] = typeof given === 'boolean' ? given : name.startsWith('select');
  }
  return { lock: cleanLock(protection.lock) ?? {}, allow };
}

/** `A1` style label for a column header. */
export { columnName };
