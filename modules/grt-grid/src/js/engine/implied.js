/** The number format a typed formula's result implies, worked out as Calc does for a cell with none of its own. */

import { NODE } from '../parser/parser.js';
import { evaluate, areaOf } from './evaluate.js';
import { ERROR, isError, isMatrix, toBoolean, toNumber, compare } from './values.js';

/** What each kind of result is shown in when no cell lends it a format. */
export const DEFAULT_IMPLIED = {
  date: 'yyyy-mm-dd',
  datetime: 'yyyy-mm-dd hh:mm',
  time: 'hh:mm:ss',
  duration: '[hh]:mm:ss',
  percent: '0.00%',
  currency: '#,##0.00 "€";[RED]-#,##0.00 "€"',
};

/** Functions whose result Calc always shows in one kind of format. */
const RESULT_KIND = {
  DATE: 'date', TODAY: 'date', EASTERSUNDAY: 'date', 'WORKDAY.INTL': 'date', DATEVALUE: 'date',
  NOW: 'datetime', TIME: 'time', TIMEVALUE: 'time',
  PV: 'currency', FV: 'currency', PMT: 'currency', NPV: 'currency', IPMT: 'currency', PPMT: 'currency', CUMIPMT: 'currency',
  CUMPRINC: 'currency', DB: 'currency', DDB: 'currency', SLN: 'currency', SYD: 'currency', VDB: 'currency',
  RATE: 'percent', IRR: 'percent', MIRR: 'percent', EFFECT: 'percent', NOMINAL: 'percent', RRI: 'percent',
};

/** DATEVALUE and TIMEVALUE alone give a plain number, as in Excel; only a sum with them is a date or a time. */
const PLAIN_ON_TOP = new Set(['DATEVALUE', 'TIMEVALUE']);

/** Functions that take the format of their first argument holding a number. */
const FIRST_ARGUMENT = new Set(['SUM', 'SUMSQ', 'PRODUCT', 'AVERAGE', 'AVERAGEA', 'MIN', 'MAX', 'MINA', 'MAXA']);

/** The SUBTOTAL and AGGREGATE codes of AVERAGE, MAX, MIN, PRODUCT and SUM. */
const FIRST_CODES = new Set([1, 4, 5, 6, 9]);

/** Kinds whose result keeps the very format it came from; a percent or a number falls back to the plain one. */
const KEEPS_FORMAT = new Set(['currency', 'date', 'time', 'datetime', 'duration']);

const NAME_DEPTH = 32;
const NUMBER = Object.freeze({ kind: 'number', format: null, ref: false });

/** The kind of value a number format shows: number, percent, currency, date, time, datetime, duration, text or logical. */
export function formatKind(pattern) {
  if (!pattern || /^\s*general\s*$/i.test(pattern)) return 'number';
  if (/^\s*boolean\s*$/i.test(pattern)) return 'logical';
  const first = firstSection(pattern);
  if (/\[\$[^\]-]+/.test(first) || /\p{Sc}/u.test(first.replace(/\[[^\]]*\]/g, ''))) return 'currency';
  const bare = first.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  if (bare.trim() === '@') return 'text';
  const plain = bare.replace(/\[[^\]]*\]/g, '');
  if (/[#0?]/.test(plain)) return plain.includes('%') ? 'percent' : 'number';
  if (/\[(h+|m+|s+)\]/i.test(bare)) return 'duration';
  const runs = plain.toLowerCase().replace(/am\/pm|a\/p/g, '').match(/([ydmhsnqwe])\1*/g) ?? [];
  let date = false;
  let time = false;
  runs.forEach((run, i) => {
    if (run[0] === 'h' || run[0] === 's') time = true;
    else if (run[0] !== 'm') date = true;
    else if (runs[i - 1]?.[0] === 'h' || runs[i + 1]?.[0] === 's') time = true;
    else date = true;
  });
  if (date && time) return 'datetime';
  if (date) return 'date';
  return time ? 'time' : 'number';
}

function firstSection(pattern) {
  let quoted = false;
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern[i] === '"') quoted = !quoted;
    else if (pattern[i] === ';' && !quoted) return pattern.slice(0, i);
  }
  return pattern;
}

/**
 * The format Calc gives a cell when this formula is typed into it, or null for none.
 * @param {Object} ast the parsed formula
 * @param {Object} context the engine's context for the formula's cell
 * @param {Object} [defaults] the format of each kind when no cell lends one
 */
export function impliedFormat(ast, context, defaults = DEFAULT_IMPLIED) {
  if (!ast) return null;
  if (ast.type === NODE.call && PLAIN_ON_TOP.has(ast.name)) return null;
  const result = describe(ast, context, 0);
  let format = null;
  if (result.ref) format = result.format;
  else if (KEEPS_FORMAT.has(result.kind)) format = result.format ?? defaults[result.kind] ?? DEFAULT_IMPLIED[result.kind];
  else if (result.kind === 'percent') format = defaults.percent ?? DEFAULT_IMPLIED.percent;
  if (!format || /^\s*general\s*$/i.test(format)) return null;
  const kind = formatKind(format);
  return kind === 'text' || kind === 'logical' ? null : format;
}

/** A node's result: the kind of format it implies, the format itself when one cell gives it, and whether it names a cell. */
function describe(node, context, depth) {
  if (!node || depth > NAME_DEPTH) return NUMBER;
  switch (node.type) {
    case NODE.ref:
    case NODE.range:
    case NODE.spill: {
      const area = areaOf(node, context);
      return area ? cellOf(area.sheetId, area.top, area.left, context, true) : NUMBER;
    }
    case NODE.name: {
      if (context.scope?.has(node.name)) return NUMBER;
      const ast = context.nameAst?.(node.name);
      return ast && ast !== node ? describe(ast, context, depth + 1) : NUMBER;
    }
    case NODE.unary: {
      const operand = describe(node.operand, context, depth + 1);
      if (node.op === '+') return operand;
      // Calc keeps the kind of what it negates, unless that is a cell, whose format it drops.
      return operand.ref ? NUMBER : { kind: operand.kind, format: null, ref: false };
    }
    case NODE.percent: return { kind: 'percent', format: null, ref: false };
    case NODE.binary: return binary(node, context, depth);
    case NODE.call: return call(node, context, depth);
    default: return NUMBER;
  }
}

/** A cell's format, as a result that names it or as a value a function took from it. */
function cellOf(sheetId, row, col, context, ref) {
  const format = context.formatAt?.(sheetId, row, col) ?? null;
  return { kind: formatKind(format), format, ref };
}

/** What an operator sees of an operand: a cell's own format, or only the kind of a worked-out value. */
function operand(result) {
  return result.ref ? result : { kind: result.kind, format: null, ref: false };
}

const TIMES = new Set(['date', 'time', 'datetime', 'duration']);

function binary(node, context, depth) {
  const left = operand(describe(node.left, context, depth + 1));
  const right = operand(describe(node.right, context, depth + 1));
  const result = (kind, format = null) => ({ kind, format, ref: false });
  switch (node.op) {
    case '+':
    case '-': {
      if (left.kind === 'currency') return result('currency', left.format);
      if (right.kind === 'currency') return result('currency', right.format);
      const kind = dateSum(left.kind, right.kind);
      if (kind === 'number' && (left.kind === 'percent' || right.kind === 'percent')) return result('percent');
      return result(kind);
    }
    case '*':
      if (left.kind === 'currency') return result('currency', left.format);
      if (right.kind === 'currency') return result('currency', right.format);
      return NUMBER;
    case '/':
      // A price over a price is a ratio, and kilograms over a price are not a price.
      return left.kind === 'currency' && right.kind !== 'currency' ? result('currency', left.format) : NUMBER;
    default: return NUMBER;
  }
}

/** Calc's kind of a sum or difference of dates and times: two dates make days, two times a duration, a date and a time a moment. */
function dateSum(a, b) {
  const one = TIMES.has(a) ? (a === 'duration' ? 'time' : a) : null;
  const two = TIMES.has(b) ? (b === 'duration' ? 'time' : b) : null;
  if (!one && !two) return 'number';
  if (one === two) return one === 'date' ? 'number' : 'duration';
  if (!one) return two;
  if (!two) return one;
  const dated = [one, two].some((k) => k === 'date' || k === 'datetime');
  return dated && (one === 'time' || two === 'time') ? 'datetime' : 'number';
}

const single = (value) => (isMatrix(value) ? value.first : value);
const valueOf = (node, context) => single(evaluate(node, context));
const given = (node) => node && node.type !== NODE.missing;

function call(node, context, depth) {
  const args = node.args ?? [];
  const next = (arg) => (given(arg) ? describe(arg, context, depth + 1) : NUMBER);
  switch (node.name) {
    case 'IF': {
      const flag = toBoolean(valueOf(args[0], context));
      if (isError(flag)) return NUMBER;
      return next(flag ? args[1] : args[2]);
    }
    case 'IFS':
      for (let i = 0; i + 1 < args.length; i += 2) {
        const flag = toBoolean(valueOf(args[i], context));
        if (isError(flag)) return NUMBER;
        if (flag) return next(args[i + 1]);
      }
      return NUMBER;
    case 'IFERROR':
      return next(isError(valueOf(args[0], context)) ? args[1] : args[0]);
    case 'IFNA':
      return next(valueOf(args[0], context) === ERROR.na ? args[1] : args[0]);
    case 'CHOOSE': {
      const index = toNumber(valueOf(args[0], context));
      const at = isError(index) ? 0 : Math.trunc(index);
      return at >= 1 && at < args.length ? next(args[at]) : NUMBER;
    }
    case 'SWITCH': {
      const value = valueOf(args[0], context);
      if (isError(value)) return NUMBER;
      let i = 1;
      for (; i + 1 < args.length; i += 2) if (compare(value, valueOf(args[i], context)) === 0) return next(args[i + 1]);
      return i < args.length ? next(args[i]) : NUMBER;
    }
    case 'SINGLE': return next(args[0]);
    case 'OFFSET':
    case 'INDIRECT': {
      const area = areaOf(node, context);
      return area ? cellOf(area.sheetId, area.top, area.left, context, true) : NUMBER;
    }
    case 'INDEX': return indexed(args, context);
    case 'SUBTOTAL': {
      const code = toNumber(valueOf(args[0], context));
      return !isError(code) && FIRST_CODES.has(Math.trunc(code) % 100) ? firstArgument(args.slice(1), context, false) : NUMBER;
    }
    case 'AGGREGATE': {
      const code = toNumber(valueOf(args[0], context));
      return !isError(code) && FIRST_CODES.has(Math.trunc(code)) ? firstArgument(args.slice(2), context, false) : NUMBER;
    }
    default:
      if (FIRST_ARGUMENT.has(node.name)) return firstArgument(args, context, node.name === 'SUM');
      return RESULT_KIND[node.name] ? { kind: RESULT_KIND[node.name], format: null, ref: false } : NUMBER;
  }
}

/** The cell INDEX names, which lends its format as a reference does. */
function indexed(args, context) {
  const area = areaOf(args[0], context);
  if (!area) return NUMBER;
  const rows = area.bottom - area.top + 1;
  const cols = area.right - area.left + 1;
  const number = (arg) => (given(arg) ? toNumber(valueOf(arg, context)) : null);
  let row = number(args[1]);
  let col = number(args[2]);
  if (isError(row) || isError(col)) return NUMBER;
  // A single row read with one index counts along it.
  if (col === null && rows === 1 && cols > 1) [row, col] = [1, row];
  row = Math.trunc(row ?? 1);
  col = Math.trunc(col ?? 1);
  if (row < 1 || col < 1 || row > rows || col > cols) return NUMBER;
  return cellOf(area.sheetId, area.top + row - 1, area.left + col - 1, context, true);
}

/**
 * The format SUM, AVERAGE, MIN, MAX and their kin take: that of the first argument holding a number,
 * from the first number in a range, or for SUM from the range's last cell, as Calc's quick sum reads it.
 */
function firstArgument(args, context, lastCell) {
  for (const arg of args) {
    if (!given(arg)) continue;
    const area = areaOf(arg, context);
    if (!area) return NUMBER;
    const { sheetId } = area;
    if (area.top === area.bottom && area.left === area.right) {
      if (typeof context.valueAt(sheetId, area.top, area.left) === 'number') return cellOf(sheetId, area.top, area.left, context, false);
      continue;
    }
    if (lastCell) return cellOf(sheetId, area.bottom, area.right, context, false);
    const used = context.boundsOf?.(sheetId);
    if (!used) continue;
    const bottom = Math.min(area.bottom, used.bottom);
    const right = Math.min(area.right, used.right);
    for (let col = area.left; col <= right; col += 1) {
      for (let row = area.top; row <= bottom; row += 1) {
        if (typeof context.valueAt(sheetId, row, col) === 'number') return cellOf(sheetId, row, col, context, false);
      }
    }
  }
  return NUMBER;
}
