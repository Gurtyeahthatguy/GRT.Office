/** Numbers in a text's tables, as Writer has them: a cell's number format, numbers recognised as typed, formulas worked out, and protected cells. */

import { calculate, formatResult } from './calculate.js';

export const CELL_FORMATS = ['general', 'number', 'percent', 'currency', 'scientific', 'date', 'time', 'boolean', 'text'];
export const FORMAT_LABELS = { general: 'General', number: 'Number', percent: 'Percent', currency: 'Currency', scientific: 'Scientific', date: 'Date', time: 'Time', boolean: 'Boolean Value', text: 'Text' };
const FORMULA_LIMIT = 1000;
// Day 0 of a cell's dates, as in Writer and Calc.
const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 86400000;

/** A cell's number format as stored, or null for General. */
export function cleanCellFormat(f) {
  if (!f || !CELL_FORMATS.includes(f.kind) || f.kind === 'general') return null;
  const out = { kind: f.kind };
  if (['number', 'percent', 'currency', 'scientific'].includes(f.kind)) out.decimals = Number.isFinite(Number(f.decimals)) ? Math.max(0, Math.min(10, Math.round(Number(f.decimals)))) : 2;
  if (['number', 'currency'].includes(f.kind) && f.thousands) out.thousands = true;
  if (f.kind === 'currency') out.symbol = typeof f.symbol === 'string' && f.symbol.trim() ? f.symbol.trim().slice(0, 5) : '€';
  if (['number', 'currency', 'percent'].includes(f.kind) && f.negativeRed) out.negativeRed = true;
  return out;
}

/** A cell as Writer keeps its number: protection, formula, format and value, cleaned on the cell given. */
export function cleanCellNumber(cell, out) {
  if (cell.protect === true) out.protect = true;
  if (typeof cell.formula === 'string' && cell.formula.trim()) out.formula = cell.formula.trim().replace(/^=/, '').slice(0, FORMULA_LIMIT);
  const format = cleanCellFormat(cell.format);
  if (format) out.format = format;
  if (Number.isFinite(cell.value)) out.value = cell.value;
  // The text a formula last showed, so that one typed over is known.
  if (out.formula && typeof cell.shown === 'string') out.shown = cell.shown.slice(0, 500);
  return out;
}

const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** A number shown as its cell's format says. */
export function formatCellNumber(value, format) {
  if (!Number.isFinite(value)) return '';
  const f = format ?? { kind: 'general' };
  const fixed = (v, places, thousands) => {
    const [whole, part] = Math.abs(v).toFixed(places).split('.');
    return `${v < 0 && Number(Math.abs(v).toFixed(places)) !== 0 ? '-' : ''}${thousands ? group(whole) : whole}${part ? `.${part}` : ''}`;
  };
  switch (f.kind) {
    case 'number': return fixed(value, f.decimals ?? 2, f.thousands);
    case 'percent': return `${fixed(value * 100, f.decimals ?? 2, false)}%`;
    case 'currency': {
      const text = fixed(Math.abs(value), f.decimals ?? 2, f.thousands);
      return `${value < 0 ? '-' : ''}${f.symbol ?? '€'}${text}`;
    }
    case 'scientific': return value.toExponential(f.decimals ?? 2).replace('e+', 'E+').replace('e-', 'E-');
    case 'date': {
      const day = new Date(EPOCH + Math.floor(value) * DAY);
      return day.toISOString().slice(0, 10);
    }
    case 'time': {
      const seconds = Math.round((((value % 1) + 1) % 1) * 86400);
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
    }
    case 'boolean': return value ? 'TRUE' : 'FALSE';
    default: return formatResult(value);
  }
}

/** The number a cell's text says, as Number Recognition reads it; null when it is not one. */
export function parseCellNumber(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 40) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) {
    const time = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const back = new Date(time);
    return back.getUTCMonth() === Number(iso[2]) - 1 ? Math.round((time - EPOCH) / DAY) : null;
  }
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) return (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0)) / 86400;
  if (/^(true|false)$/i.test(t)) return /^true$/i.test(t) ? 1 : 0;
  const m = /^([-+]?)\s*([$€£¥]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE]([-+]?\d+))?\s*(%?)$/.exec(t);
  if (!m) return null;
  let value = Number(m[3].replaceAll(',', '')) * (m[4] ? 10 ** Number(m[4]) : 1);
  if (m[1] === '-') value = -value;
  if (m[5]) value /= 100;
  return Number.isFinite(value) ? value : null;
}

/** The format a typed number suggests, when its cell has none: a percent, an amount, a date or a time. */
export function recognisedFormat(text) {
  const t = String(text ?? '').trim();
  if (/%$/.test(t)) return { kind: 'percent', decimals: (/\.(\d+)%$/.exec(t)?.[1].length ?? 0) };
  const symbol = /^[-+]?\s*([$€£¥])/.exec(t)?.[1];
  if (symbol) return { kind: 'currency', symbol, decimals: (/\.(\d+)$/.exec(t)?.[1].length ?? 0), ...(t.includes(',') ? { thousands: true } : {}) };
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { kind: 'date' };
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) return { kind: 'time' };
  return null;
}

/** The name Writer gives a cell: its column's letters and its row's number. */
export function cellName(row, col) {
  let letters = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
}

/** A cell name read back as its row and column. */
export function cellPlace(name) {
  const m = /^([A-Za-z]{1,3})(\d{1,5})$/.exec(name);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

/** The tables of a document by the names Writer gives them, Table1 onwards. */
export function tableNames(blocks) {
  const out = new Map();
  let n = 0;
  for (const block of blocks) if (block.kind === 'table') { n += 1; out.set(block.name ?? `Table${n}`, block); }
  return out;
}

const cellText = (cell) => (cell?.runs ?? []).map((r) => (r.object || r.del ? '' : r.text)).join('');

/** A cell's number: its value, or the number its text says. */
export function cellNumber(cell) {
  if (Number.isFinite(cell?.value)) return cell.value;
  return parseCellNumber(cellText(cell));
}

/** The parts of a reference between angle brackets: the table it names, if any, and its one or two cells. */
function referenceParts(ref) {
  const dot = ref.lastIndexOf('.');
  const [from, to] = ref.slice(dot + 1).split(':').map(cellPlace);
  return { table: dot < 0 ? null : ref.slice(0, dot).trim(), from, to: to ?? null };
}

/**
 * Keeps formulas on the cells they counted when rows or columns of a table go in (count > 0) or out (count < 0) at an index.
 * A range grows or shrinks; a reference to a cell that is gone can no longer be worked out.
 */
export function shiftReferences(blocks, block, axis, index, count) {
  const tables = tableNames(blocks);
  const end = index - count;
  const move = (n) => (n < index ? n : count > 0 || n >= end ? n + count : null);
  for (const table of tables.values()) {
    for (const row of table.rows) {
      for (const cell of row.cells) {
        if (!cell.formula) continue;
        cell.formula = cell.formula.replace(/<([\p{L}\p{N}_ .]*[A-Za-z]{1,3}\d{1,5}(?::[A-Za-z]{1,3}\d{1,5})?)>/gu, (whole, ref) => {
          const { table: name, from, to } = referenceParts(ref);
          if (!from || (name ? tables.get(name) : table) !== block) return whole;
          const [a, b] = to ? [Math.min(from[axis], to[axis]), Math.max(from[axis], to[axis])] : [from[axis], from[axis]];
          // A range that loses an end stops at the cells still there.
          const first = move(a) ?? index;
          const last = move(b) ?? index - 1;
          if (last < first || (!to && move(a) === null)) return '<#REF>';
          const lead = name ? `${name}.` : '';
          const one = { ...from, [axis]: first };
          if (!to) return `<${lead}${cellName(one.row, one.col)}>`;
          const other = axis === 'row' ? 'col' : 'row';
          return `<${lead}${cellName(...(axis === 'row' ? [first, Math.min(from[other], to[other])] : [Math.min(from[other], to[other]), first]))}:${cellName(...(axis === 'row' ? [last, Math.max(from[other], to[other])] : [Math.max(from[other], to[other]), last]))}>`;
        });
      }
    }
  }
}

/** Formulas in the order they need one another; what stands in a circle comes apart. */
function inOrder(formulas, tables) {
  const at = new Map(formulas.map((f) => [f.cell, f]));
  for (const f of formulas) {
    f.needs = new Set();
    for (const [, ref] of f.cell.formula.matchAll(/<([^<>]+)>/g)) {
      const { table: name, from, to } = referenceParts(ref);
      const table = name ? tables.get(name) : f.block;
      if (!from || !table) continue;
      const last = to ?? from;
      for (let r = Math.min(from.row, last.row); r <= Math.min(Math.max(from.row, last.row), table.rows.length - 1); r += 1) {
        for (let c = Math.min(from.col, last.col); c <= Math.min(Math.max(from.col, last.col), table.rows[r].cells.length - 1); c += 1) {
          const other = at.get(table.rows[r].cells[c]);
          // A range that takes in its own cell leaves it out; a formula of its own cell alone is a circle.
          if (other && !(other === f && to)) f.needs.add(other);
        }
      }
    }
    f.users = [];
  }
  for (const f of formulas) for (const other of f.needs) other.users.push(f);
  const ready = formulas.filter((f) => f.needs.size === 0);
  for (let i = 0; i < ready.length; i += 1) for (const user of ready[i].users) { user.needs.delete(ready[i]); if (user.needs.size === 0) ready.push(user); }
  const done = new Set(ready);
  return { ready, circular: formulas.filter((f) => !done.has(f)) };
}

/**
 * Works out every formula in the document's tables, each after the ones it uses; a circle is faulty.
 * A formula cell whose text was typed over since it was last worked out becomes a plain cell, as in Writer.
 * @returns {boolean} whether any cell changed
 */
export function recalculate(blocks) {
  const tables = tableNames(blocks);
  const formulas = [];
  for (const block of tables.values()) {
    for (const row of block.rows) {
      for (const cell of row.cells) {
        if (!cell.formula || cell.covered) continue;
        if (cell.shown !== undefined && cellText(cell) !== cell.shown) { delete cell.formula; delete cell.value; delete cell.shown; continue; }
        formulas.push({ block, cell });
      }
    }
  }
  if (!formulas.length) return false;
  let changed = false;
  const { ready, circular } = inOrder(formulas, tables);
  for (const [list, faulty] of [[ready, false], [circular, true]]) {
    for (const { block, cell } of list) {
      const resolve = (ref) => {
        const [tableName, range] = ref.includes('.') ? [ref.slice(0, ref.lastIndexOf('.')).trim(), ref.slice(ref.lastIndexOf('.') + 1)] : [null, ref];
        const table = tableName ? tables.get(tableName) : block;
        if (!table) return null;
        const [from, to] = range.split(':').map(cellPlace);
        if (!from) return null;
        if (!to) return cellNumber(table.rows[from.row]?.cells[from.col]) ?? 0;
        const values = [];
        for (let r = Math.min(from.row, to.row); r <= Math.max(from.row, to.row); r += 1) {
          for (let c = Math.min(from.col, to.col); c <= Math.max(from.col, to.col); c += 1) {
            const v = cellNumber(table.rows[r]?.cells[c]);
            if (v !== null && table.rows[r].cells[c] !== cell) values.push(v);
          }
        }
        return values;
      };
      const value = faulty ? null : calculate(cell.formula, resolve);
      const shown = value === null ? '** Expression is faulty **' : formatCellNumber(value, cell.format);
      const look = { ...(cell.runs?.[0] ?? {}) };
      delete look.text; delete look.object;
      if (cellText(cell) !== shown || cell.value !== (value ?? undefined)) {
        cell.runs = [{ ...look, text: shown }];
        if (value === null) delete cell.value; else cell.value = value;
        changed = true;
      }
      cell.shown = shown;
    }
  }
  return changed;
}

/** Number Recognition: a cell whose text is a number keeps it as its value, shown in its format, set to the right. */
export function recogniseCell(cell) {
  if (!cell || cell.formula || cell.format?.kind === 'text') return false;
  const text = cellText(cell);
  const value = parseCellNumber(text);
  if (value === null) {
    if (cell.value !== undefined) { delete cell.value; return true; }
    return false;
  }
  if (!cell.format) { const guess = recognisedFormat(text); if (guess) cell.format = cleanCellFormat(guess); }
  const shown = cell.format ? formatCellNumber(value, cell.format) : text.trim();
  const look = { ...(cell.runs?.find((run) => !run.object) ?? {}) };
  delete look.text; delete look.object;
  const same = cell.value === value && text === shown && cell.align;
  cell.value = value;
  // A note in the cell stays after the number; text with recorded changes stays as it is, to be settled.
  if (!cell.runs?.some((run) => run.ins || run.del)) {
    const first = Math.max(0, (cell.runs ?? []).findIndex((run) => !run.object));
    cell.runs = [...(cell.runs ?? []).slice(0, first), { ...look, text: shown }, ...(cell.runs ?? []).slice(first).filter((run) => run.object)];
  }
  cell.align ??= 'right';
  return !same;
}
