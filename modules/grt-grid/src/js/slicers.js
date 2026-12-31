/**
 * Insert › Slicer and Insert › Timeline: boxes on a sheet whose buttons filter a table or a pivot table with a click.
 * A slicer keeps no choice of its own: what it shows chosen is the filter of its table or pivot table.
 */

import { parse, NODE } from './parser/parser.js';
import { isBlank } from './engine/values.js';
import { shownText, filterTest } from './data.js';
import { readSource, pivotItemLabel } from './pivot.js';
import { isDateFormat, formatValue } from './format.js';

export const LEVELS = { years: 'Years', quarters: 'Quarters', months: 'Months', days: 'Days' };
export const SLICER_LIMITS = { perSheet: 200, items: 2000, periods: 4000 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SIZES = { slicer: { width: 180, height: 220 }, timeline: { width: 440, height: 124 } };
const EMPTY = '(empty)';

const whole = (v) => Number.isInteger(v) && v >= 0;
const number = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const clamp = (v, low, high) => Math.min(high, Math.max(low, Math.round(v)));

/** The slicers of a sheet as a file or the program gave them, each sound or left out. */
export function cleanSlicers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || out.length >= SLICER_LIMITS.perSheet) continue;
    const kind = raw.kind === 'timeline' ? 'timeline' : raw.kind === 'slicer' ? 'slicer' : null;
    const field = typeof raw.field === 'string' ? raw.field.slice(0, 255) : '';
    if (!kind || !field || typeof raw.id !== 'string' || !/^[\w-]{1,64}$/.test(raw.id)) continue;
    const anchor = raw.anchor && whole(raw.anchor.row) && whole(raw.anchor.col)
      ? { row: Math.min(raw.anchor.row, 1_048_575), col: Math.min(raw.anchor.col, 16_383), dx: number(raw.anchor.dx), dy: number(raw.anchor.dy) }
      : { row: 0, col: 0, dx: 0, dy: 0 };
    out.push({
      id: raw.id, kind, field, anchor,
      ...(typeof raw.pivot === 'string' && /^[\w-]{1,64}$/.test(raw.pivot) ? { pivot: raw.pivot } : {}),
      width: clamp(number(raw.width, SIZES[kind].width), 100, 2000),
      height: clamp(number(raw.height, SIZES[kind].height), 70, 2000),
      ...(kind === 'timeline' ? { level: Object.hasOwn(LEVELS, raw.level) ? raw.level : 'months' } : {}),
    });
  }
  return out;
}

/** A new slicer or timeline's box, before it is placed. */
export function newSlicer(kind, field, { pivot = null, anchor = { row: 0, col: 0 } } = {}) {
  const id = `slicer-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  return cleanSlicers([{ id, kind, field, ...(pivot ? { pivot } : {}), anchor: { ...anchor, dx: 0, dy: 0 }, ...SIZES[kind], level: 'months' }])[0];
}

const fold = (text) => String(text ?? '').trim().toLowerCase();

/** The pivot table a slicer filters, and the sheet it is on; null when it is gone. */
function pivotOf(model, id) {
  for (const sheet of model.sheets) {
    const pivot = sheet.pivots.find((p) => p.id === id);
    if (pivot) return { sheet, pivot };
  }
  return null;
}

/** The sheet and cells of a pivot table's source, for the formats of its cells. */
function sourceArea(model, pivot, sheetId) {
  const { ast } = parse(`=${pivot.source}`);
  if (!ast || (ast.type !== NODE.range && ast.type !== NODE.ref)) return null;
  const sheet = ast.sheet ? model.sheets.find((s) => fold(s.name) === fold(ast.sheet)) : model.sheets.find((s) => s.id === sheetId);
  const from = ast.range?.from ?? ast.ref ?? ast;
  return sheet && whole(from.row) && whole(from.col) ? { sheet, top: from.row, left: from.col } : null;
}

/**
 * What a slicer works on, the same way for a table and a pivot table: its fields, its records,
 * the key the filter compares for each, and the test of the filters on its other fields.
 * @returns {{error?: string, fields?: string[], index?: number, count?: number, key?: Function, value?: Function, others?: Function, isDate?: Function, chosen?: ?Set<string>, span?: ?number[]}}
 */
export function slicerTable(controller, sheet, slicer) {
  const model = controller.model;
  if (slicer.pivot) {
    const found = pivotOf(model, slicer.pivot);
    if (!found) return { error: 'The pivot table is gone' };
    const { pivot } = found;
    const source = readSource(pivot.source, controller.engine, found.sheet.id);
    if (source.error) return { error: source.error };
    const index = source.fields.findIndex((f) => fold(f) === fold(slicer.field));
    if (index === -1) return { error: `The pivot table has no field ${slicer.field}` };
    const rule = pivot.groups?.[source.fields[index]];
    const fieldIndex = (name) => source.fields.findIndex((f) => fold(f) === fold(name));
    const own = (pivot.filters ?? []).find((f) => fold(f.field) === fold(slicer.field));
    const tests = (pivot.filters ?? []).filter((f) => f !== own).map((f) => pivotFilterTest(f, fieldIndex(f.field), pivot.groups?.[f.field]));
    const area = sourceArea(model, pivot, found.sheet.id);
    const format = (r) => {
      if (!area) return null;
      const cell = area.sheet.cell(area.top + 1 + r, area.left + index);
      return cell?.s ? model.styles[cell.s]?.format ?? null : null;
    };
    return {
      fields: source.fields, index, count: source.records.length,
      key: (r) => pivotItemLabel(source.records[r][index], rule),
      // An item shows as its cell does, a date as a date, while the filter keeps the pivot table's own name for it.
      label: (r) => {
        const value = source.records[r][index];
        const pattern = rule ? null : format(r);
        return typeof value === 'number' && pattern ? formatValue(value, pattern) : pivotItemLabel(value, rule);
      },
      value: (r) => source.records[r][index],
      others: (r) => tests.every((test) => test(source.records[r])),
      isDate: (r) => typeof source.records[r][index] === 'number' && isDateFormat(format(r)),
      chosen: own?.values?.length ? new Set(own.values.map(String)) : null,
      span: own?.range ? [own.range.from, own.range.to] : null,
    };
  }
  const filter = sheet.filter;
  if (!filter) return { error: 'The table has no AutoFilter' };
  const { area } = filter;
  const styles = model.styles;
  const fields = [];
  for (let col = area.left; col <= area.right; col += 1) fields.push(shownText(sheet, area.top, col, styles));
  const index = fields.findIndex((f) => fold(f) === fold(slicer.field));
  if (index === -1) return { error: `The table has no column ${slicer.field}` };
  const col = area.left + index;
  const offset = String(index);
  const rule = filter.columns?.[offset] ?? null;
  const othersFilter = { ...filter, columns: Object.fromEntries(Object.entries(filter.columns ?? {}).filter(([k]) => k !== offset)) };
  delete othersFilter.advanced;
  const others = filterTest(sheet, othersFilter, styles);
  const row = (r) => area.top + 1 + r;
  return {
    fields, index, count: Math.max(0, area.bottom - area.top),
    key: (r) => shownText(sheet, row(r), col, styles),
    value: (r) => sheet.valueAt(row(r), col),
    others: (r) => others(row(r)),
    isDate: (r) => {
      const cell = sheet.cell(row(r), col);
      return typeof sheet.valueAt(row(r), col) === 'number' && isDateFormat(cell?.s ? styles[cell.s]?.format ?? null : null);
    },
    chosen: rule?.values ? new Set(rule.values.map(String)) : null,
    span: spanOfRule(rule),
  };
}

/** The test of one filter of a pivot table: its chosen items, or the dates of a timeline's span. */
export function pivotFilterTest(filter, index, rule) {
  if (index === -1) return () => true;
  if (filter.range) {
    const { from, to } = filter.range;
    return (record) => typeof record[index] === 'number' && record[index] >= from && record[index] < to;
  }
  if (!filter.values?.length) return () => true;
  const allowed = new Set(filter.values.map(String));
  return (record) => allowed.has(pivotItemLabel(record[index], rule));
}

/** The span of dates an AutoFilter rule set by a timeline keeps, or null. */
function spanOfRule(rule) {
  const [low, high] = rule?.conditions ?? [];
  if (rule?.conditions?.length !== 2 || rule.join === 'or' || low.op !== '>=' || high.op !== '<') return null;
  const span = [Number(low.value), Number(high.value)];
  return span.every(Number.isFinite) && span[0] < span[1] ? span : null;
}

/** The order items show in: numbers by value, then text, then the empty ones. */
function compareItems(a, b) {
  if (a.blank !== b.blank) return a.blank ? 1 : -1;
  if (typeof a.sort === 'number' && typeof b.sort === 'number') return a.sort - b.sort;
  if (typeof a.sort === 'number') return -1;
  if (typeof b.sort === 'number') return 1;
  return String(a.sort).localeCompare(String(b.sort), undefined, { numeric: true });
}

/**
 * A slicer's buttons: each item once, in order, whether the filter keeps it and whether
 * any record the other filters keep has it.
 * @returns {{error?: string, items: {key: string, label: string, chosen: boolean, empty: boolean}[], filtered: boolean}}
 */
export function slicerItems(controller, sheet, slicer) {
  const table = slicerTable(controller, sheet, slicer);
  if (table.error) return { error: table.error, items: [], filtered: false };
  const items = new Map();
  for (let r = 0; r < table.count && items.size < SLICER_LIMITS.items; r += 1) {
    const key = String(table.key(r));
    let item = items.get(key);
    if (!item) {
      const value = table.value(r);
      const shown = table.label ? String(table.label(r)) : key;
      item = { key, label: shown === '' ? EMPTY : shown, sort: typeof value === 'number' ? value : key, blank: isBlank(value) || key === EMPTY, empty: true };
      items.set(key, item);
    }
    if (item.empty && table.others(r)) item.empty = false;
  }
  const list = [...items.values()].sort(compareItems)
    .map(({ key, label, empty }) => ({ key, label, empty, chosen: !table.chosen || table.chosen.has(key) }));
  return { items: list, filtered: Boolean(table.chosen) };
}

/**
 * What a click on an item leaves chosen: that item alone, or with Ctrl that item added or taken away;
 * null when every item is chosen again, which is no filter.
 */
export function slicerChoice(items, key, { add = false } = {}) {
  const all = items.map((i) => i.key);
  const chosen = new Set(items.filter((i) => i.chosen).map((i) => i.key));
  const filtered = chosen.size < all.length;
  let next;
  if (!add || !filtered) next = new Set([key]);
  else {
    next = new Set(chosen);
    if (next.has(key)) next.delete(key); else next.add(key);
  }
  if (next.size === 0 || next.size === all.length) return null;
  return all.filter((k) => next.has(k));
}

/** The serial number of a day, as every spreadsheet counts them from 30 December 1899. */
export const serialOf = (year, month, day = 1) => Math.round((Date.UTC(year, month, day) - Date.UTC(1899, 11, 30)) / 86400000);

function partsOf(serial) {
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() };
}

/** The period a date falls in at a level: its first day, the first day after it, and its name. */
export function periodOf(serial, level) {
  const { year, month, day } = partsOf(serial);
  switch (level) {
    case 'years': return { start: serialOf(year, 0), end: serialOf(year + 1, 0), label: String(year) };
    case 'quarters': {
      const first = month - (month % 3);
      return { start: serialOf(year, first), end: serialOf(year, first + 3), label: `Q${first / 3 + 1} ${year}` };
    }
    case 'days': return { start: serialOf(year, month, day), end: serialOf(year, month, day + 1), label: `${day} ${MONTHS[month]} ${year}` };
    default: return { start: serialOf(year, month), end: serialOf(year, month + 1), label: `${MONTHS[month]} ${year}` };
  }
}

/**
 * A timeline's periods, from the first date of its field to the last, each marked when it is in the chosen span.
 * @returns {{error?: string, periods: {start: number, end: number, label: string, chosen: boolean}[], span: ?number[], label: string}}
 */
export function timelinePeriods(controller, sheet, slicer) {
  const table = slicerTable(controller, sheet, slicer);
  if (table.error) return { error: table.error, periods: [], span: null, label: '' };
  let low = Infinity;
  let high = -Infinity;
  for (let r = 0; r < table.count; r += 1) {
    if (!table.isDate(r)) continue;
    const v = table.value(r);
    if (v < low) low = v;
    if (v > high) high = v;
  }
  if (low === Infinity) return { error: `${slicer.field} holds no dates`, periods: [], span: null, label: '' };
  const level = slicer.level ?? 'months';
  const periods = [];
  for (let at = periodOf(low, level); at.start <= high && periods.length < SLICER_LIMITS.periods; at = periodOf(at.end, level)) periods.push(at);
  const span = table.span;
  const chosen = (p) => !span || (p.start < span[1] && p.end > span[0]);
  return { periods: periods.map((p) => ({ ...p, chosen: chosen(p) })), span, label: span ? spanLabel(span, level) : 'All periods' };
}

/** How a span of dates reads at a level, such as Mar 2026 - Jun 2026. */
export function spanLabel([from, to], level) {
  const first = periodOf(from, level).label;
  const last = periodOf(to - 1, level).label;
  return first === last ? first : `${first} - ${last}`;
}

/** The span a click on a period leaves chosen: that period, or with Shift from the span's start or end to it. */
export function timelineChoice(span, period, { extend = false } = {}) {
  if (!extend || !span) return [period.start, period.end];
  return [Math.min(span[0], period.start), Math.max(span[1], period.end)];
}

/** The columns of a table, or the fields of a pivot table, a slicer or a timeline can be put on. */
export function slicerFields(controller, sheet, { pivot = null, kind = 'slicer' } = {}) {
  const first = firstField(controller, sheet, pivot);
  if (first === null) return [];
  const table = slicerTable(controller, sheet, { field: first, ...(pivot ? { pivot } : {}) });
  return table.error ? [] : fieldList(controller, sheet, table.fields, pivot, kind);
}

function firstField(controller, sheet, pivot) {
  if (pivot) {
    const found = pivotOf(controller.model, pivot);
    return found ? readSource(found.pivot.source, controller.engine, found.sheet.id).fields?.[0] ?? null : null;
  }
  return sheet.filter ? shownText(sheet, sheet.filter.area.top, sheet.filter.area.left, controller.model.styles) : null;
}

function fieldList(controller, sheet, fields, pivot, kind) {
  const out = [];
  for (const field of fields) {
    if (!field || out.includes(field)) continue;
    if (kind === 'timeline') {
      const table = slicerTable(controller, sheet, { field, ...(pivot ? { pivot } : {}) });
      let dated = false;
      for (let r = 0; r < (table.count ?? 0) && !dated; r += 1) dated = table.isDate(r);
      if (!dated) continue;
    }
    out.push(field);
  }
  return out;
}
