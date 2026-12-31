/** Data Interchange Format: one table of values, a header of topics, then each row as numbers and texts. */

import { Losses } from '../losses.js';
import { ROWS, COLS, MAX_CELLS, ERRORS, decodeLegacy, encodeAnsi, firstSheet, oneSheet, serialOf } from './flat-sheet.js';

const unquote = (s) => (/^".*"$/s.test(s) ? s.slice(1, -1).replace(/""/g, '"') : s);

/** A number as DIF writes it, with a point or, as LibreOffice does in some languages, a comma. */
function numberOf(text) {
  const t = text.trim();
  if (t !== '' && Number.isFinite(Number(t))) return Number(t);
  if (/^[-+]?\d+,\d+(?:[eE][-+]?\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  return null;
}

// Calc writes a number field as the cell is typed in its language, so truth values come in several.
const TRUTH = { TRUE: true, FALSE: false, VERO: true, FALSO: false, WAHR: true, FALSCH: false, VRAI: true, FAUX: false, VERDADERO: true, WAAR: true, ONWAAR: false, VERDADEIRO: true };
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:[.,]\d+)?))?$/;
const STYLES = { date: { format: 'YYYY-MM-DD' }, datetime: { format: 'YYYY-MM-DD HH:MM:SS' }, time: { format: 'HH:MM:SS' }, percent: { format: '0.00%' } };

const fullYear = (y) => (y < 100 ? (y < 30 ? 2000 + y : 1900 + y) : y);
const dayPart = (h, m, s) => ((Number(h) || 0) * 3600 + (Number(m) || 0) * 60 + (Number(String(s ?? 0).replace(',', '.')) || 0)) / 86400;

/** A number field written as a typed cell: a date, a time, a percentage or a truth value, with the look it needs. */
function typedValue(text, order) {
  const t = text.trim();
  const upper = t.toUpperCase();
  if (Object.hasOwn(TRUTH, upper)) return { v: TRUTH[upper] };
  let m = ISO.exec(t);
  const date = (y, mo, d, h, mi, se) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const v = serialOf(y, mo, d) + dayPart(h, mi, se);
    return { v, style: h !== undefined ? 'datetime' : 'date' };
  };
  if (m) return date(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  m = SLASHED.exec(t);
  if (m && order) return order === 'dmy' ? date(fullYear(+m[3]), +m[2], +m[1], m[4], m[5], m[6]) : date(fullYear(+m[3]), +m[1], +m[2], m[4], m[5], m[6]);
  m = TIME.exec(t);
  if (m) return { v: dayPart(m[1], m[2], m[3]), style: 'time' };
  m = /^(-?\d+(?:[.,]\d+)?)\s?%$/.exec(t);
  if (m) return { v: Number(m[1].replace(',', '.')) / 100, style: 'percent' };
  return null;
}

/** Reads a DIF file into a sheet. */
export function readDif(bytes) {
  const text = typeof bytes === 'string' ? bytes : decodeLegacy(bytes);
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (!/^TABLE$/i.test(lines[0]?.trim() ?? '')) throw new Error('This is not a DIF file');
  const losses = new Losses();
  let at = 0;
  let title = '';
  // The header: a topic, its numbers, its text, until DATA.
  for (;;) {
    const topic = lines[at]?.trim().toUpperCase();
    if (topic === undefined) throw new Error('This DIF file has no data');
    const words = unquote(lines[at + 2] ?? '');
    at += 3;
    if (topic === 'TABLE') title = words;
    if (topic === 'DATA') break;
  }
  const cells = {};
  const typed = [];
  let row = -1;
  let col = 0;
  let count = 0;
  while (at + 1 < lines.length) {
    const head = lines[at];
    const body = lines[at + 1];
    at += 2;
    const comma = head.indexOf(',');
    const type = Number(head.slice(0, comma < 0 ? undefined : comma));
    const number = comma < 0 ? '' : head.slice(comma + 1);
    if (type === -1) {
      const word = body.trim().toUpperCase();
      if (word === 'EOD') break;
      if (word === 'BOT') { row += 1; col = 0; }
      continue;
    }
    if (row < 0 || row >= ROWS) continue;
    let value = null;
    if (type === 0) {
      const indicator = body.trim().toUpperCase();
      if (indicator === 'TRUE') value = true;
      else if (indicator === 'FALSE') value = false;
      else if (indicator === 'NA') value = '#N/A';
      else if (indicator === 'ERROR') value = '#VALUE!';
      else {
        value = numberOf(number);
        if (value === null && number.trim()) {
          value = number.trim();
          typed.push(`${row},${col}`);
        }
      }
    } else if (type === 1) {
      value = unquote(body);
    }
    if (value !== null && value !== '' && col < COLS) {
      if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); break; }
      cells[`${row},${col}`] = { v: value };
    }
    col += 1;
  }
  // The order of day and month, told by a date that can be read only one way.
  let order = null;
  for (const key of typed) {
    const m = SLASHED.exec(cells[key]?.v ?? '');
    if (m && +m[1] > 12 && +m[2] <= 12) order ??= 'dmy';
    if (m && +m[2] > 12 && +m[1] <= 12) order ??= 'mdy';
  }
  const styles = {};
  let unread = 0;
  for (const key of typed) {
    if (!cells[key]) continue;
    const read = typedValue(cells[key].v, order);
    if (!read) { unread += SLASHED.test(cells[key].v) ? 1 : 0; continue; }
    cells[key] = { v: read.v };
    if (read.style) {
      styles[`dif-${read.style}`] = STYLES[read.style];
      cells[key].s = `dif-${read.style}`;
    }
  }
  losses.add('Dates whose order of day and month cannot be told, kept as text', unread);
  return { document: oneSheet(title.trim().slice(0, 100) || 'Sheet1', cells, styles), losses };
}

/**
 * A number every DIF reader takes alike: whole numbers plainly, others with an exponent and no decimal point,
 * which Calc in a language with a decimal comma reads too, where `1.5` makes it stop.
 */
export function numberText(v) {
  if (Number.isInteger(v) && Math.abs(v) < 1e21) return String(v);
  const [mantissa, exponent = '0'] = String(Math.abs(v)).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const power = Number(exponent) - fraction.length;
  return `${v < 0 ? '-' : ''}${digits}${power ? `E${power}` : ''}`;
}

/** Writes the first sheet as DIF in Windows-1252, as LibreOffice reads and writes it, each value as it is now. */
export function writeDif(document) {
  const losses = new Losses();
  const { rows, cols, at, sheet } = firstSheet(document, losses, 'DIF');
  const quote = (s) => `"${String(s).replace(/"/g, '""').replace(/\r\n|\r|\n/g, ' ')}"`;
  const out = ['TABLE', '0,1', quote(sheet.name ?? ''), 'VECTORS', `0,${cols}`, '""', 'TUPLES', `0,${rows}`, '""', 'DATA', '0,0', '""'];
  let formulas = 0;
  let looks = 0;
  for (let r = 0; r < rows; r += 1) {
    out.push('-1,0', 'BOT');
    for (let c = 0; c < cols; c += 1) {
      const cell = at(r, c);
      if (cell?.f) formulas += 1;
      if (cell?.s) looks += 1;
      const v = cell?.v;
      if (typeof v === 'number' && Number.isFinite(v)) out.push(`0,${numberText(v)}`, 'V');
      else if (typeof v === 'boolean') out.push(`0,${v ? 1 : 0}`, v ? 'TRUE' : 'FALSE');
      else if (typeof v === 'string' && ERRORS.has(v)) out.push('0,0', v === '#N/A' ? 'NA' : 'ERROR');
      else out.push('1,0', quote(v ?? ''));
    }
  }
  out.push('-1,0', 'EOD');
  losses.add('Formulas, which DIF keeps as their results', formulas);
  losses.add('Cell looks and number formats, which DIF does not keep', looks);
  if ((sheet.merges ?? []).length) losses.add('Merged cells, which DIF does not keep');
  const { bytes, missing } = encodeAnsi(`${out.join('\r\n')}\r\n`);
  losses.add('Characters Windows-1252 has no place for, written as ?', missing);
  return { bytes, losses };
}
