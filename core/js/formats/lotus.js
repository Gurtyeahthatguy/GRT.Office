/**
 * Lotus 1-2-3 worksheets, read only: Release 1A and 2 (.wks, .wk1) with formulas, formats and widths,
 * Release 3 and later (.wk3, .wk4, .123) with their sheets, values and the results of their formulas.
 * Quattro Pro for DOS keeps Release 2's records, so its .wq1 and .wq2 come here too.
 */

import { Losses } from '../losses.js';
import { quoteSheet, columnLetters } from './formulas.js';
import { ROWS, COLS, MAX_CELLS, decodeWith } from './flat-sheet.js';

export const LOTUS_EXTENSIONS = ['wks', 'wk1', 'wk3', 'wk4', '123'];

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_RECORDS = 4_000_000;
const MAX_FORMULA = 8192;
const NOT_LOTUS = 'This is not a Lotus 1-2-3 worksheet';
const LOCKED = 'This worksheet is protected with a password, which GRT cannot open';

// The first record's version: Release 1A, Symphony, Release 2, and Quattro Pro for DOS 1 to 5.
const CLASSIC = new Map([[0x0404, 'wks'], [0x0405, 'wrk'], [0x0406, 'wk1'], [0x5120, 'wq1'], [0x5121, 'wq2'], [0x5122, 'wq2'], [0x5123, 'wq2']]);

/** The kind of Lotus file the bytes hold, or null. */
export function lotusKind(bytes) {
  if (bytes.length < 6 || bytes[0] !== 0 || bytes[1] !== 0) return null;
  const length = bytes[2] | (bytes[3] << 8);
  const version = bytes[4] | (bytes[5] << 8);
  if (length === 2 && CLASSIC.has(version)) return CLASSIC.get(version);
  if (length === 26 && version >= 0x1000 && version <= 0x1005) return 'wk3';
  return null;
}

/** The records of the file, each its opcode and its bytes; a record cut short ends the walk. */
function walk(bytes, visit) {
  let at = 0;
  let count = 0;
  while (at + 4 <= bytes.length) {
    const op = bytes[at] | (bytes[at + 1] << 8);
    const length = bytes[at + 2] | (bytes[at + 3] << 8);
    if (at + 4 + length > bytes.length) return false;
    if ((count += 1) > MAX_RECORDS) throw new Error('This worksheet has too many records to open');
    if (visit(op, bytes.subarray(at + 4, at + 4 + length)) === false) return true;
    at += 4 + length;
  }
  return false;
}

const view = (data) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** Text up to its NUL; 1-2-3 Release 2 keeps the Lotus character set, which matches Latin-1 for the letters. */
function classicText(data, from = 0) {
  let end = from;
  while (end < data.length && data[end] !== 0) end += 1;
  return decodeWith(data.subarray(from, end), 'windows-1252');
}

/** Text in Lotus' multi-byte set: a byte above 127 is code page 850, group 0x14 a UTF-16 character. */
function lmbcsText(data, from, losses) {
  let out = '';
  for (let i = from; i < data.length && data[i] !== 0; i += 1) {
    const b = data[i];
    if (b >= 0x20 && b < 0x80) out += String.fromCharCode(b);
    else if (b >= 0x80) out += decodeWith(Uint8Array.of(b), 'ibm850');
    else if (b === 0x01 && i + 1 < data.length && data[i + 1] >= 0x80) out += decodeWith(Uint8Array.of(data[(i += 1)]), 'ibm850');
    else if (b === 0x14 && i + 2 < data.length) { out += String.fromCharCode((data[i + 1] << 8) | data[i + 2]); i += 2; }
    else if (b < 0x20 && b >= 0x02 && i + 1 < data.length) { out += '?'; i += b >= 0x10 && b <= 0x13 ? 2 : 1; losses.add('Characters in sets GRT does not decode, shown as ?'); }
  }
  return out;
}

/** A ten-byte extended float as a number, or NaN for 1-2-3's error and missing values. */
export function extendedFloat(data, at) {
  const v = view(data);
  const low = v.getUint32(at, true);
  const high = v.getUint32(at + 4, true);
  const top = v.getUint16(at + 8, true);
  const exponent = top & 0x7fff;
  if (exponent === 0x7fff) return NaN;
  if (high === 0 && low === 0) return 0;
  const value = ((high * 2 ** 32 + low) / 2 ** 63) * 2 ** (exponent - 16383);
  return top & 0x8000 ? -value : value;
}

// Two bytes standing for a number: an integer, or a multiple of one of eight factors.
const SMALL_FACTORS = [5000, 500, 0.05, 0.005, 0.0005, 0.00005, 0.0625, 0.015625];
export function smallNumber(word) {
  const signed = word << 16 >> 16;
  return signed & 1 ? SMALL_FACTORS[(signed >> 1) & 7] * (signed >> 4) : signed >> 1;
}

const DATES = { 2: 'dd-mmm-yy', 3: 'dd-mmm', 4: 'mmm-yy', 9: 'mm/dd/yy', 10: 'mm/dd', 7: 'hh:mm:ss', 8: 'hh:mm', 11: 'hh:mm:ss', 12: 'hh:mm' };

/** A cell's format byte as Grid's look: the number format, and whether the cell is left unprotected. */
function lookOf(byte, losses) {
  const look = {};
  if (!(byte & 0x80)) look.unlocked = true;
  const kind = (byte >> 4) & 7;
  const places = byte & 15;
  const decimals = places ? `.${'0'.repeat(places)}` : '';
  if (kind === 0) look.format = `0${decimals}`;
  else if (kind === 1) look.format = `0${decimals}E+00`;
  else if (kind === 2) look.format = `"$"#,##0${decimals};("$"#,##0${decimals})`;
  else if (kind === 3) look.format = `0${decimals}%`;
  else if (kind === 4) look.format = `#,##0${decimals};(#,##0${decimals})`;
  else if (kind === 7) {
    if (DATES[places]) look.format = DATES[places];
    if (places === 7 || places === 8) losses.add('Times shown in 24 hours, where 1-2-3 showed AM and PM');
    if (places === 6) look.format = ';;;';
    if (places === 0) losses.add('Bar formats (+/-), shown as numbers');
    if (places === 5) losses.add('Cells set to show their formula, shown with their value');
  }
  return look;
}

const ALIGN = { '"': 'right', '^': 'center' };

/** A label's text without its prefix, and the alignment the prefix asks for. */
function label(text, losses) {
  const prefix = text[0];
  if (prefix === '\\') losses.add('Labels repeated to fill their cell, kept once');
  if (!["'", '"', '^', '\\', '|'].includes(prefix)) return { text, align: null };
  return { text: text.slice(1), align: ALIGN[prefix] ?? null };
}

// ---- Formulas of Release 1A and 2, kept in reverse Polish order. ----

const atom = (text) => ({ text, prec: 9 });
const wrap = (item, prec) => (item.prec >= prec ? item.text : `(${item.text})`);
const negate = (item) => ({ text: `-${wrap(item, 8)}`, prec: 8 });
const call = (name, args) => atom(`${name}(${args.map((a) => a.text).join(',')})`);
const plusOne = (item) => (/^\d+$/.test(item.text) ? atom(String(Number(item.text) + 1)) : { text: `${wrap(item, 5)}+1`, prec: 5 });
const named = (name) => (args) => call(name, args);
const database = (name) => ([input, offset, criteria]) => call(name, [input, plusOne(offset), criteria]);

const OPERATORS = {
  0x09: ['+', 5], 0x0a: ['-', 5], 0x0b: ['*', 6], 0x0c: ['/', 6], 0x0d: ['^', 7],
  0x0e: ['=', 3], 0x0f: ['<>', 3], 0x10: ['<=', 3], 0x11: ['>=', 3], 0x12: ['<', 3], 0x13: ['>', 3], 0x18: ['&', 4],
};

// Each function's arguments (-1 when a count follows it) and its Grid form; 1-2-3 counts offsets from 0.
const FUNCTIONS = {
  0x1f: [0, () => atom('NA()')],
  0x21: [1, named('ABS')], 0x22: [1, named('TRUNC')], 0x23: [1, named('SQRT')], 0x24: [1, named('LOG10')], 0x25: [1, named('LN')],
  0x26: [0, () => atom('PI()')], 0x27: [1, named('SIN')], 0x28: [1, named('COS')], 0x29: [1, named('TAN')], 0x2a: [2, named('ATAN2')],
  0x2b: [1, named('ATAN')], 0x2c: [1, named('ASIN')], 0x2d: [1, named('ACOS')], 0x2e: [1, named('EXP')], 0x2f: [2, named('MOD')],
  0x30: [-1, ([x, ...rest]) => call('CHOOSE', [plusOne(x), ...rest])],
  0x31: [1, named('ISNA')], 0x32: [1, named('ISERROR')], 0x33: [0, () => atom('FALSE()')], 0x34: [0, () => atom('TRUE()')],
  0x35: [0, () => atom('RAND()')], 0x36: [3, named('DATE')], 0x37: [0, (_, kind) => atom(kind === 'wks' ? 'TODAY()' : 'NOW()')],
  0x38: [3, ([principal, rate, term]) => call('PMT', [rate, term, negate(principal)])],
  0x39: [3, ([payment, rate, term]) => call('PV', [rate, term, negate(payment)])],
  0x3a: [3, ([payment, rate, term]) => call('FV', [rate, term, negate(payment)])],
  0x3b: [3, named('IF')], 0x3c: [1, named('DAY')], 0x3d: [1, named('MONTH')],
  0x3e: [1, ([date]) => ({ text: `YEAR(${date.text})-1900`, prec: 5 })],
  0x3f: [2, named('ROUND')], 0x40: [3, named('TIME')], 0x41: [1, named('HOUR')], 0x42: [1, named('MINUTE')], 0x43: [1, named('SECOND')],
  0x44: [1, named('ISNUMBER')], 0x45: [1, named('ISTEXT')], 0x46: [1, named('LEN')], 0x47: [1, named('VALUE')],
  0x48: [2, ([number, places]) => call('FIXED', [number, places, atom('TRUE()')])],
  0x49: [3, ([text, start, count]) => call('MID', [text, plusOne(start), count])],
  0x4a: [1, named('CHAR')], 0x4b: [1, named('CODE')],
  0x4c: [3, ([find, text, start]) => ({ text: `FIND(${find.text},${text.text},${plusOne(start).text})-1`, prec: 5 })],
  0x4d: [1, named('DATEVALUE')], 0x4e: [1, named('TIMEVALUE')],
  0x50: [-1, named('SUM')], 0x51: [-1, named('AVERAGEA')], 0x52: [-1, named('COUNTA')], 0x53: [-1, named('MINA')], 0x54: [-1, named('MAXA')],
  0x55: [3, ([value, range, offset]) => call('VLOOKUP', [value, range, plusOne(offset)])],
  0x56: [2, named('NPV')], 0x57: [-1, named('VARPA')], 0x58: [-1, named('STDEVPA')],
  0x59: [2, ([guess, range]) => call('IRR', [range, guess])],
  0x5a: [3, ([value, range, offset]) => call('HLOOKUP', [value, range, plusOne(offset)])],
  0x5b: [3, database('DSUM')], 0x5c: [3, database('DAVERAGE')], 0x5d: [3, database('DCOUNTA')], 0x5e: [3, database('DMIN')],
  0x5f: [3, database('DMAX')], 0x60: [3, database('DVARP')], 0x61: [3, database('DSTDEVP')],
  0x62: [3, ([range, column, row]) => call('INDEX', [range, plusOne(row), plusOne(column)])],
  0x63: [1, named('COLUMNS')], 0x64: [1, named('ROWS')], 0x65: [2, named('REPT')], 0x66: [1, named('UPPER')], 0x67: [1, named('LOWER')],
  0x68: [2, named('LEFT')], 0x69: [2, named('RIGHT')],
  0x6a: [4, ([text, start, count, by]) => call('REPLACE', [text, plusOne(start), count, by])],
  0x6b: [1, named('PROPER')], 0x6d: [1, named('TRIM')], 0x6e: [1, named('CLEAN')], 0x6f: [1, named('T')], 0x70: [1, named('N')],
  0x71: [2, named('EXACT')], 0x73: [1, named('INDIRECT')],
  0x74: [3, ([future, present, term]) => call('RATE', [term, atom('0'), negate(present), future])],
  0x75: [3, ([payment, rate, future]) => call('NPER', [rate, negate(payment), atom('0'), future])],
  0x76: [3, ([rate, future, present]) => call('NPER', [rate, atom('0'), negate(present), future])],
  0x77: [3, named('SLN')], 0x78: [4, named('SYD')], 0x79: [4, named('DDB')],
};

/** One end of a reference: an offset from the cell when its high bit is set, else the place itself. */
function place(word, current, kind, column) {
  if (column) {
    if (!(word & 0x8000)) return { index: word & 0xff, absolute: true };
    const offset = (word & 0xff) << 24 >> 24;
    return { index: (((current + offset) % 256) + 256) % 256, absolute: false };
  }
  const mask = kind === 'wks' ? 0x1fff : 0x3fff;
  if (!(word & 0x8000)) return { index: word & mask, absolute: true };
  let offset = word & mask;
  if (offset & ((mask + 1) >> 1)) offset -= mask + 1;
  return { index: current + offset, absolute: false };
}

function cellText(v, at, cell, kind) {
  const col = place(v.getUint16(at, true), cell.col, kind, true);
  const row = place(v.getUint16(at + 2, true), cell.row, kind, false);
  if (row.index < 0 || row.index >= ROWS) return null;
  return `${col.absolute ? '$' : ''}${columnLetters(col.index)}${row.absolute ? '$' : ''}${row.index + 1}`;
}

/** A formula's code as Grid's formula text, or null when it holds what Grid cannot say. */
export function lotusFormula(code, cell, kind) {
  const v = view(code);
  const stack = [];
  let at = 0;
  while (at < code.length) {
    const op = code[at];
    at += 1;
    if (op === 0x03) return stack.length === 1 && stack[0].text.length <= MAX_FORMULA ? `=${stack[0].text}` : null;
    if (stack.length > 512) return null;
    if (op === 0x00) {
      if (at + 8 > code.length) return null;
      const n = v.getFloat64(at, true);
      at += 8;
      if (!Number.isFinite(n)) return null;
      stack.push({ text: String(n), prec: n < 0 ? 8 : 9 });
    } else if (op === 0x01 || op === 0x02) {
      const size = op === 0x01 ? 4 : 8;
      if (at + size > code.length) return null;
      const first = cellText(v, at, cell, kind);
      const last = op === 0x02 ? cellText(v, at + 4, cell, kind) : '';
      at += size;
      if (first === null || last === null) return null;
      stack.push(atom(op === 0x02 ? `${first}:${last}` : first));
    } else if (op === 0x04) {
      const top = stack.pop();
      if (!top) return null;
      stack.push(atom(`(${top.text})`));
    } else if (op === 0x05) {
      if (at + 2 > code.length) return null;
      const n = v.getInt16(at, true);
      at += 2;
      stack.push({ text: String(n), prec: n < 0 ? 8 : 9 });
    } else if (op === 0x06) {
      let end = at;
      while (end < code.length && code[end] !== 0) end += 1;
      if (end >= code.length) return null;
      stack.push(atom(`"${classicText(code.subarray(at, end)).replace(/"/g, '""')}"`));
      at = end + 1;
    } else if (op === 0x08 || op === 0x17) {
      const top = stack.pop();
      if (!top) return null;
      stack.push(op === 0x08 ? negate(top) : top);
    } else if (OPERATORS[op]) {
      const right = stack.pop();
      const left = stack.pop();
      if (!left || !right) return null;
      const [sign, prec] = OPERATORS[op];
      stack.push({ text: `${wrap(left, prec)}${sign}${wrap(right, prec + 1)}`, prec });
    } else if (op === 0x14 || op === 0x15) {
      const right = stack.pop();
      const left = stack.pop();
      if (!left || !right) return null;
      stack.push(call(op === 0x14 ? 'AND' : 'OR', [left, right]));
    } else if (op === 0x16) {
      const top = stack.pop();
      if (!top) return null;
      stack.push(call('NOT', [top]));
    } else if (FUNCTIONS[op]) {
      let [count, make] = FUNCTIONS[op];
      if (count < 0) {
        if (at >= code.length) return null;
        count = code[at];
        at += 1;
      }
      if (count > stack.length || (op === 0x30 && count < 1)) return null;
      const args = stack.splice(stack.length - count, count);
      stack.push(make(args, kind));
    } else return null;
  }
  return null;
}

// ---- The files. ----

/** The workbook being filled: sheets, cells, their looks shared as styles. */
function book(name, losses) {
  const sheets = [];
  const styles = {};
  const styleNames = new Map();
  let count = 0;
  // One sheet takes the file's name; Release 3's sheets are lettered from A, as 1-2-3 shows them.
  const sheet = (index) => {
    while (sheets.length <= index) sheets.push({ name: name ?? columnLetters(sheets.length), cells: {}, cols: {}, rows: {} });
    return sheets[index];
  };
  return {
    sheets,
    styles,
    sheet,
    cell(index, row, col) {
      if (row < 0 || row >= ROWS || col < 0 || col >= COLS) return null;
      const cells = sheet(index).cells;
      const key = `${row},${col}`;
      if (!cells[key]) {
        if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); return null; }
        cells[key] = {};
      }
      return cells[key];
    },
    style(look) {
      if (!Object.keys(look).length) return null;
      const key = JSON.stringify(look);
      if (!styleNames.has(key)) {
        const id = `lotus-${styleNames.size + 1}`;
        styleNames.set(key, id);
        styles[id] = look;
      }
      return styleNames.get(key);
    },
  };
}

const ALLOW_NONE = { selectLocked: true, selectUnlocked: true, insertColumns: false, insertRows: false, deleteColumns: false, deleteRows: false };

function readClassic(bytes, kind, name, losses) {
  const work = book(name, losses);
  const sheet = work.sheet(0);
  const formulas = kind === 'wks' || kind === 'wk1';
  const names = {};
  let last = null;
  let protect = false;
  const cellAt = (data, look) => {
    if (data.length < 5) return null;
    const v = view(data);
    const out = work.cell(0, v.getUint16(3, true), v.getUint16(1, true));
    if (!out) return null;
    const style = work.style({ ...lookOf(data[0], losses), ...look });
    if (style) out.s = style;
    return out;
  };
  const complete = walk(bytes, (op, data) => {
    const v = view(data);
    switch (op) {
      case 0x0001: return false;
      case 0x0037: throw new Error(LOCKED);
      case 0x0008:
        if (data.length >= 3 && data[2] > 0) sheet.cols[v.getUint16(0, true)] = { ...sheet.cols[v.getUint16(0, true)], w: Math.round(data[2] * 7 + 5) };
        break;
      case 0x0064:
        for (let c = 0; c < Math.min(256, data.length * 8); c += 1) if (data[c >> 3] & (1 << (c & 7))) sheet.cols[c] = { ...sheet.cols[c], hidden: true };
        break;
      case 0x000b: {
        if (data.length < 24) break;
        const text = classicText(data.subarray(0, 16)).trim();
        const ends = [0, 2, 4, 6].map((i) => v.getUint16(16 + i, true));
        if (!/^[A-Za-z_][\w.]*$/.test(text) || /^[A-Za-z]{1,3}\d+$/.test(text) || ends[0] >= 256 || ends[2] >= 256) { losses.add('Range names Grid cannot hold, left out'); break; }
        const at = (c, r) => `$${columnLetters(c)}$${r + 1}`;
        const range = ends[0] === ends[2] && ends[1] === ends[3] ? at(ends[0], ends[1]) : `${at(ends[0], ends[1])}:${at(ends[2], ends[3])}`;
        names[text.toUpperCase()] = `=${quoteSheet(sheet.name)}!${range}`;
        break;
      }
      case 0x000c: cellAt(data, {}); break;
      case 0x000d: { const out = data.length >= 7 && cellAt(data, {}); if (out) out.v = v.getInt16(5, true); break; }
      case 0x000e: { const out = data.length >= 13 && cellAt(data, {}); if (out && Number.isFinite(v.getFloat64(5, true))) out.v = v.getFloat64(5, true); break; }
      case 0x000f: {
        if (data.length < 6) break;
        const { text, align } = label(classicText(data, 5), losses);
        const out = cellAt(data, align ? { align } : {});
        if (out && text !== '') out.v = text;
        break;
      }
      case 0x0010: {
        if (data.length < 15) break;
        const out = cellAt(data, {});
        if (!out) break;
        const result = v.getFloat64(5, true);
        if (Number.isFinite(result)) out.v = result;
        const size = Math.min(v.getUint16(13, true), data.length - 15);
        const cell = { row: v.getUint16(3, true), col: v.getUint16(1, true) };
        const formula = formulas ? lotusFormula(data.subarray(15, 15 + size), cell, kind) : null;
        if (formula) out.f = formula;
        else losses.add(formulas ? 'Formulas GRT cannot read, kept as their results' : 'Quattro Pro formulas, kept as their results');
        last = out;
        break;
      }
      case 0x0033:
        if (last && data.length >= 5) last.v = classicText(data, 5);
        break;
      case 0x0024: protect = data[0] === 1; break;
      case 0x0025: case 0x0026: if (data.length && classicText(data).trim()) losses.add('Print headers and footers, left out'); break;
      case 0x002d: case 0x002e: case 0x0040: case 0x0041: losses.add('Graphs, left out'); break;
      default: break;
    }
    // A formula's text result comes in the record right after it.
    if (op !== 0x0010) last = null;
    return true;
  });
  if (!complete) losses.add('The end of the file is missing; what comes before it is kept');
  if (protect) sheet.protection = { lock: {}, allow: { ...ALLOW_NONE } };
  return { work, names };
}

function readModern(bytes, losses) {
  const work = book(null, losses);
  let formulas = 0;
  const address = (data) => {
    if (data.length < 4) return null;
    return work.cell(data[2], data[0] | (data[1] << 8), data[3]);
  };
  const complete = walk(bytes, (op, data) => {
    switch (op) {
      case 0x0001: return false;
      case 0x0002: throw new Error(LOCKED);
      case 0x0007: {
        if (data.length < 4 || data[1] !== 0) break;
        const cols = work.sheet(data[0]).cols;
        for (let i = 4; i + 1 < data.length; i += 2) if (data[i + 1] > 0) cols[data[i]] = { ...cols[data[i]], w: Math.round(data[i + 1] * 7 + 5) };
        break;
      }
      case 0x0014: { const out = address(data); if (out) out.v = '#VALUE!'; break; }
      case 0x0015: { const out = address(data); if (out) out.v = '#N/A'; break; }
      case 0x0016: {
        if (data.length < 5) break;
        const out = address(data);
        const align = ALIGN[String.fromCharCode(data[4])];
        if (data[4] === 0x5c) losses.add('Labels repeated to fill their cell, kept once');
        const text = lmbcsText(data, 5, losses);
        if (out && text !== '') out.v = text;
        if (out && align) out.s = work.style({ align });
        break;
      }
      case 0x0017: { const out = data.length >= 14 && address(data); const n = out && extendedFloat(data, 4); if (out && Number.isFinite(n)) out.v = n; break; }
      case 0x0018: { const out = data.length >= 6 && address(data); if (out) out.v = smallNumber(data[4] | (data[5] << 8)); break; }
      case 0x0019: {
        const out = data.length >= 14 && address(data);
        const n = out && extendedFloat(data, 4);
        if (out && Number.isFinite(n)) out.v = n;
        if (out) formulas += 1;
        break;
      }
      case 0x001b: {
        if (data.length < 4 || (data[0] | (data[1] << 8)) !== 14000) break;
        const index = data[2] | (data[3] << 8);
        const text = lmbcsText(data, 4, losses).trim();
        if (index < 256 && text) work.sheet(index).name = text;
        break;
      }
      default: break;
    }
    return true;
  });
  if (!complete) losses.add('The end of the file is missing; what comes before it is kept');
  losses.add('Formulas of 1-2-3 Release 3 and later, kept as their results', formulas);
  if (work.sheets.some((s) => Object.keys(s.cells).length)) losses.add('Number formats and looks of 1-2-3 Release 3 and later, left out');
  return { work, names: {} };
}

/** Reads a Lotus 1-2-3 worksheet into a Grid document. */
export function readLotus(bytes, { name = 'Sheet1' } = {}) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a Lotus 1-2-3 worksheet');
  const kind = lotusKind(bytes);
  if (!kind) throw new Error(NOT_LOTUS);
  const losses = new Losses();
  const { work, names } = kind === 'wk3' ? readModern(bytes, losses) : readClassic(bytes, kind, name, losses);
  const sheets = work.sheets.length ? work.sheets : [work.sheet(0)];
  const seen = new Set();
  for (const sheet of sheets) {
    while (seen.has(sheet.name.toUpperCase())) sheet.name = `${sheet.name}_`;
    seen.add(sheet.name.toUpperCase());
  }
  const document = { version: 1, type: 'grid', sheets, styles: work.styles, charts: [], ...(Object.keys(names).length ? { names } : {}) };
  return { document, losses };
}
