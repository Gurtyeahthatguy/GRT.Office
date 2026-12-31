/** Working on a block of data: sorting, filtering, duplicates, splitting text, subtotals, series. */

import { compare, isError, isBlank } from './engine/values.js';
import { key } from './references.js';
import { formatValue } from './format.js';
import { criterion } from './functions/criteria.js';

/** The block of data around a cell: every row and column reached through cells that are not empty. */
export function currentRegion(sheet, row, col) {
  const filled = (r, c) => r >= 0 && c >= 0 && !isBlank(sheet.valueAt(r, c));
  let area = { top: row, left: col, bottom: row, right: col };
  for (let grown = true; grown;) {
    grown = false;
    const { top, left, bottom, right } = area;
    const scan = (r0, r1, c0, c1) => {
      for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) if (filled(r, c)) return true;
      return false;
    };
    if (top > 0 && scan(top - 1, top - 1, left - 1, right + 1)) { area = { ...area, top: top - 1 }; grown = true; }
    if (scan(bottom + 1, bottom + 1, left - 1, right + 1)) { area = { ...area, bottom: bottom + 1 }; grown = true; }
    if (left > 0 && scan(area.top, area.bottom, left - 1, left - 1)) { area = { ...area, left: left - 1 }; grown = true; }
    if (scan(area.top, area.bottom, right + 1, right + 1)) { area = { ...area, right: right + 1 }; grown = true; }
    if (area.bottom - area.top > 1_048_575 || area.right - area.left > 16_383) break;
  }
  return area;
}

/** Whether the first row reads as column names: text over at least one column that holds numbers below. */
export function looksLikeHeader(sheet, area) {
  if (area.bottom === area.top) return false;
  let text = 0;
  let numbersBelow = false;
  for (let c = area.left; c <= area.right; c += 1) {
    const first = sheet.valueAt(area.top, c);
    const second = sheet.valueAt(area.top + 1, c);
    if (typeof first === 'string' && !isError(first)) text += 1;
    if (typeof second === 'number' || (typeof second === 'string' && typeof first === 'string' && first !== second)) numbersBelow = true;
  }
  return text === area.right - area.left + 1 && numbersBelow;
}

/** Orders two values for a sort: blanks always last, otherwise as the spreadsheet compares them. */
function sortOrder(a, b, order, caseSensitive) {
  const blankA = isBlank(a);
  const blankB = isBlank(b);
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  if (caseSensitive && typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()) {
    return order * (a < b ? 1 : a > b ? -1 : 0);
  }
  let result = compare(a, b);
  if (isError(result)) result = isError(a) ? (isError(b) ? 0 : 1) : -1;
  return order * Math.sign(result);
}

/**
 * The rows (or columns) of a block in their new order, as the indices they came from.
 * @param {{keys: {index: number, order: 1|-1}[], header?: boolean, byColumns?: boolean, caseSensitive?: boolean}} plan
 */
export function sortPermutation(sheet, area, plan) {
  const byColumns = Boolean(plan.byColumns);
  const first = (byColumns ? area.left : area.top) + (plan.header ? 1 : 0);
  const last = byColumns ? area.right : area.bottom;
  const lines = [];
  for (let i = first; i <= last; i += 1) lines.push(i);
  // A key's index counts from the block's first column, or first row when sorting columns.
  const value = (line, at) => (byColumns ? sheet.valueAt(area.top + at, line) : sheet.valueAt(line, area.left + at));
  return lines.slice().sort((a, b) => {
    for (const k of plan.keys) {
      const result = sortOrder(value(a, k.index), value(b, k.index), k.order, plan.caseSensitive);
      if (result !== 0) return result;
    }
    return a - b;
  }).map((from, i) => ({ from, to: first + i }));
}

/** What each column of a filter lets through, and whether a row passes all of them. */
export function filterTest(sheet, filter, styles = null) {
  const tests = [];
  for (const [offset, rule] of Object.entries(filter.columns ?? {})) {
    const col = filter.area.left + Number(offset);
    if (rule.values) {
      const allowed = new Set(rule.values);
      // The values are as the cells show, formatted, as the filter's list offers them.
      tests.push((row) => allowed.has(shownText(sheet, row, col, styles)));
    }
    if (rule.conditions?.length) {
      const checks = rule.conditions.map((c) => conditionTest(c));
      tests.push((row) => {
        const value = sheet.valueAt(row, col);
        return rule.join === 'or' ? checks.some((t) => t(value)) : checks.every((t) => t(value));
      });
    }
    if (rule.top) {
      const values = [];
      for (let r = filter.area.top + 1; r <= filter.area.bottom; r += 1) {
        const v = sheet.valueAt(r, col);
        if (typeof v === 'number') values.push(v);
      }
      values.sort((a, b) => (rule.top.largest === false ? a - b : b - a));
      const count = rule.top.percent ? Math.ceil(values.length * rule.top.count / 100) : rule.top.count;
      const limit = values[Math.min(values.length, Math.max(1, count)) - 1];
      tests.push((row) => {
        const v = sheet.valueAt(row, col);
        return typeof v === 'number' && limit !== undefined && (rule.top.largest === false ? v <= limit : v >= limit);
      });
    }
  }
  return (row) => tests.every((test) => test(row));
}

/** How a cell shows, which is what the filter's list of values offers. */
export function shownText(sheet, row, col, styles = null) {
  const cell = sheet.cell(row, col);
  const value = sheet.valueAt(row, col);
  const format = styles && cell?.s ? styles[cell.s]?.format : undefined;
  return isBlank(value) ? '' : formatValue(value, format);
}

/** One condition of a standard filter: an operator and a value. */
export function conditionTest({ op, value }) {
  const text = String(value ?? '');
  switch (op) {
    case 'contains': return (v) => !isBlank(v) && String(v).toLowerCase().includes(text.toLowerCase());
    case 'not-contains': return (v) => isBlank(v) || !String(v).toLowerCase().includes(text.toLowerCase());
    case 'begins': return (v) => !isBlank(v) && String(v).toLowerCase().startsWith(text.toLowerCase());
    case 'ends': return (v) => !isBlank(v) && String(v).toLowerCase().endsWith(text.toLowerCase());
    case 'empty': return (v) => isBlank(v);
    case 'not-empty': return (v) => !isBlank(v);
    default: {
      const symbol = { '=': '=', '<>': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }[op] ?? '=';
      const test = criterion(`${symbol}${text}`);
      return isError(test) ? () => false : test;
    }
  }
}

/** The rows a filter hides; an advanced filter reads its criteria from a range, on another sheet when it names one. */
export function filteredRows(sheet, filter, sheetNamed = () => null, styles = null) {
  const hidden = new Set();
  if (!filter) return hidden;
  let passes = filterTest(sheet, filter, styles);
  if (filter.advanced) {
    const source = filter.advanced.sheet ? sheetNamed(filter.advanced.sheet) : sheet;
    try {
      const own = passes;
      const advanced = source ? criteriaTest(sheet, filter.area, source, filter.advanced.criteria, filter.advanced) : () => true;
      passes = (row) => own(row) && advanced(row);
    } catch {
      // Criteria that no longer name the data's columns hide nothing.
    }
  }
  const seen = new Set();
  for (let row = filter.area.top + 1; row <= filter.area.bottom; row += 1) {
    if (!passes(row)) { hidden.add(row); continue; }
    if (!filter.advanced?.unique) continue;
    const line = rowKey(sheet, row, filter.area);
    if (seen.has(line)) hidden.add(row); else seen.add(line);
  }
  return hidden;
}

const rowKey = (sheet, row, area) => {
  const values = [];
  for (let col = area.left; col <= area.right; col += 1) values.push(JSON.stringify(sheet.valueAt(row, col)));
  return values.join('\u0000');
};

/**
 * Data › More Filters › Advanced Filter's test: the criteria's labels name the data's columns,
 * the conditions on one row of criteria all hold, and any row of them may.
 */
export function criteriaTest(sheet, area, source, criteria, { caseSensitive = false } = {}) {
  const label = (s, r, c) => String(s.valueAt(r, c) ?? '').trim().toLowerCase();
  const columns = new Map();
  for (let col = area.left; col <= area.right; col += 1) if (!columns.has(label(sheet, area.top, col))) columns.set(label(sheet, area.top, col), col);
  const named = [];
  for (let col = criteria.left; col <= criteria.right; col += 1) {
    const name = label(source, criteria.top, col);
    if (name && !columns.has(name)) throw new Error(`No column of the data is called ${source.valueAt(criteria.top, col)}`);
    named.push(name ? columns.get(name) : null);
  }
  const rows = [];
  for (let row = criteria.top + 1; row <= criteria.bottom; row += 1) {
    const conditions = [];
    named.forEach((col, i) => {
      if (col === null) return;
      const raw = source.valueAt(row, criteria.left + i);
      if (isBlank(raw)) return;
      const text = typeof raw === 'number' || typeof raw === 'boolean' ? `=${raw}` : String(raw);
      const plain = /^=?([^<>=*?~][^*?~]*)$/.exec(text);
      if (caseSensitive && plain && !Number.isFinite(Number(plain[1]))) {
        conditions.push([col, (v) => typeof v === 'string' && v === plain[1]]);
        return;
      }
      const test = criterion(text);
      if (!isError(test)) conditions.push([col, test]);
    });
    if (conditions.length) rows.push(conditions);
  }
  if (!rows.length) return () => true;
  return (row) => rows.some((conditions) => conditions.every(([col, test]) => test(sheet.valueAt(row, col))));
}

/** The rows of a block that repeat an earlier one in the chosen columns. */
export function duplicateRows(sheet, area, { header = false, columns = null } = {}) {
  const cols = columns ?? Array.from({ length: area.right - area.left + 1 }, (_, i) => area.left + i);
  const seen = new Set();
  const repeated = [];
  for (let row = area.top + (header ? 1 : 0); row <= area.bottom; row += 1) {
    const signature = JSON.stringify(cols.map((c) => {
      const v = sheet.valueAt(row, c);
      return typeof v === 'string' ? v.toLowerCase() : v;
    }));
    if (seen.has(signature)) repeated.push(row);
    else seen.add(signature);
  }
  return repeated;
}

/** Text split at a separator, quotes respected, as Text to Columns does it. */
export function splitText(text, { separators = [','], merge = false, quote = '"' } = {}) {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote && c === quote) {
      if (quoted && text[i + 1] === quote) { field += quote; i += 1; } else quoted = !quoted;
    } else if (!quoted && separators.includes(c)) {
      out.push(field);
      field = '';
      if (merge) while (separators.includes(text[i + 1])) i += 1;
    } else field += c;
  }
  out.push(field);
  return out;
}

/** The values a series fills in, from a start and a step: linear, growth, or dates by day, month or year. */
export function seriesValues(start, count, { type = 'linear', step = 1, unit = 'day', stop = null } = {}) {
  const out = [];
  const slack = Math.abs(step) * 1e-9;
  for (let i = 0; i < count; i += 1) {
    // Each value is worked out from the first, so a short month or a rounding does not carry on to the next ones.
    const value = i === 0 ? start
      : type === 'growth' ? start * step ** i
        : type === 'date' && unit !== 'day' ? addDateStep(start, unit, step * i)
          : Number((start + step * i).toPrecision(15));
    if (stop !== null && (step >= 0 ? value > stop + slack : value < stop - slack)) break;
    out.push(value);
  }
  return out;
}

function addDateStep(serial, unit, step) {
  const date = new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000);
  if (unit === 'month' || unit === 'year') {
    // The 31st of a month without one is its last day.
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + Math.trunc(step) * (unit === 'year' ? 12 : 1));
    date.setUTCDate(Math.min(day, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
  } else if (unit === 'weekday') {
    let left = Math.abs(Math.trunc(step));
    while (left > 0) {
      date.setUTCDate(date.getUTCDate() + Math.sign(step));
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) left -= 1;
    }
  }
  return Math.round((date.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
}

/** The rows where a subtotal goes: after each run of equal values in the grouping column. */
export function groupBreaks(sheet, area, groupCol) {
  const breaks = [];
  let previous;
  for (let row = area.top + 1; row <= area.bottom; row += 1) {
    const v = sheet.valueAt(row, groupCol);
    if (row > area.top + 1 && compare(v, previous) !== 0) breaks.push(row);
    previous = v;
  }
  breaks.push(area.bottom + 1);
  return breaks;
}

export { key };
