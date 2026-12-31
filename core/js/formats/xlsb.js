/** Excel's binary workbook, .xlsb: the parts of an .xlsx with records in place of XML, read as LibreOffice reads them. */

import { Losses } from '../losses.js';
import { relationships, mainPart, relIs } from './ooxml.js';
import { readTheme, documentTheme, gridStyle, tinted, groupsFromLevels, INDEXED, BUILT_IN, DAYS_1904, showsDay } from './xlsx.js';
import { FUNCTIONS, errorText, columnName } from './xls-formulas.js';
import { fromExcelFormula } from './formulas.js';
import { borderFromXlsx } from './cell-look.js';
import { clearSpilled } from './spills.js';
import { declareExternal } from './external.js';

const ROWS = 1_048_576;
const COLS = 16_384;
const MAX_RECORDS = 5_000_000;
const MAX_STYLE_ONLY = 100_000;
const NOTE_LIMIT = 100_000;
const DEFAULT_WIDTH = 96;
const DEFAULT_HEIGHT = 24;
const PX_PER_PT = 96 / 72;

/** Functions Excel 2007 numbers past Excel 97's, with how many arguments a fixed one takes; -1 for a variable count. */
const MORE_FUNCTIONS = {
  368: ['BAHTTEXT', 1], 369: ['THAIDAYOFWEEK', 1], 370: ['THAIDIGIT', 1], 371: ['THAIMONTHOFYEAR', 1], 372: ['THAINUMSOUND', 1],
  373: ['THAINUMSTRING', 1], 374: ['THAISTRINGLENGTH', 1], 375: ['ISTHAIDIGIT', 1], 376: ['ROUNDBAHTDOWN', 1], 377: ['ROUNDBAHTUP', 1],
  378: ['THAIYEAR', 1], 379: ['RTD', -1], 380: ['CUBEVALUE', -1], 381: ['CUBEMEMBER', -1], 382: ['CUBEMEMBERPROPERTY', -1],
  383: ['CUBERANKEDMEMBER', -1], 384: ['HEX2BIN', -1], 385: ['HEX2DEC', 1], 386: ['HEX2OCT', -1], 387: ['DEC2BIN', -1], 388: ['DEC2HEX', -1],
  389: ['DEC2OCT', -1], 390: ['OCT2BIN', -1], 391: ['OCT2HEX', -1], 392: ['OCT2DEC', 1], 393: ['BIN2DEC', 1], 394: ['BIN2OCT', -1],
  395: ['BIN2HEX', -1], 396: ['IMSUB', 2], 397: ['IMDIV', 2], 398: ['IMPOWER', 2], 399: ['IMABS', 1], 400: ['IMSQRT', 1], 401: ['IMLN', 1],
  402: ['IMLOG2', 1], 403: ['IMLOG10', 1], 404: ['IMSIN', 1], 405: ['IMCOS', 1], 406: ['IMEXP', 1], 407: ['IMARGUMENT', 1],
  408: ['IMCONJUGATE', 1], 409: ['IMAGINARY', 1], 410: ['IMREAL', 1], 411: ['COMPLEX', -1], 412: ['IMSUM', -1], 413: ['IMPRODUCT', -1],
  414: ['SERIESSUM', 4], 415: ['FACTDOUBLE', 1], 416: ['SQRTPI', 1], 417: ['QUOTIENT', 2], 418: ['DELTA', -1], 419: ['GESTEP', -1],
  420: ['ISEVEN', 1], 421: ['ISODD', 1], 422: ['MROUND', 2], 423: ['ERF', -1], 424: ['ERFC', 1], 425: ['BESSELJ', 2], 426: ['BESSELK', 2],
  427: ['BESSELY', 2], 428: ['BESSELI', 2], 429: ['XIRR', -1], 430: ['XNPV', 3], 431: ['PRICEMAT', -1], 432: ['YIELDMAT', -1],
  433: ['INTRATE', -1], 434: ['RECEIVED', -1], 435: ['DISC', -1], 436: ['PRICEDISC', -1], 437: ['YIELDDISC', -1], 438: ['TBILLEQ', 3],
  439: ['TBILLPRICE', 3], 440: ['TBILLYIELD', 3], 441: ['PRICE', -1], 442: ['YIELD', -1], 443: ['DOLLARDE', 2], 444: ['DOLLARFR', 2],
  445: ['NOMINAL', 2], 446: ['EFFECT', 2], 447: ['CUMPRINC', 6], 448: ['CUMIPMT', 6], 449: ['EDATE', 2], 450: ['EOMONTH', 2],
  451: ['YEARFRAC', -1], 452: ['COUPDAYBS', -1], 453: ['COUPDAYS', -1], 454: ['COUPDAYSNC', -1], 455: ['COUPNCD', -1], 456: ['COUPNUM', -1],
  457: ['COUPPCD', -1], 458: ['DURATION', -1], 459: ['MDURATION', -1], 460: ['ODDLPRICE', -1], 461: ['ODDLYIELD', -1], 462: ['ODDFPRICE', -1],
  463: ['ODDFYIELD', -1], 464: ['RANDBETWEEN', 2], 465: ['WEEKNUM', -1], 466: ['AMORDEGRC', -1], 467: ['AMORLINC', -1], 468: ['CONVERT', 3],
  470: ['ACCRINT', -1], 471: ['ACCRINTM', -1], 472: ['WORKDAY', -1], 473: ['NETWORKDAYS', -1], 474: ['GCD', -1], 475: ['MULTINOMIAL', -1],
  476: ['LCM', -1], 477: ['FVSCHEDULE', 2], 478: ['CUBEKPIMEMBER', -1], 479: ['CUBESET', -1], 480: ['CUBESETCOUNT', 1], 481: ['IFERROR', 2],
  482: ['COUNTIFS', -1], 483: ['SUMIFS', -1], 484: ['AVERAGEIF', -1], 485: ['AVERAGEIFS', -1],
};
const functionOf = (index) => FUNCTIONS[index] ?? MORE_FUNCTIONS[index] ?? null;

const BINARY = { 0x03: '+', 0x04: '-', 0x05: '*', 0x06: '/', 0x07: '^', 0x08: '&', 0x09: '<', 0x0a: '<=', 0x0b: '=', 0x0c: '>=', 0x0d: '>', 0x0e: '<>' };
const BORDERS = [null, 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];
const ALIGN = [null, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
const VALIGN = ['top', 'center', 'bottom', 'justify', 'distributed'];

// Records

/** A part's records, each its type and its bytes, both lengths written in groups of seven bits. */
function* records(bytes, losses) {
  let at = 0;
  let count = 0;
  while (at < bytes.length) {
    if ((count += 1) > MAX_RECORDS) {
      losses.add('Records past five million, left out');
      return;
    }
    let type = bytes[at++];
    if (type & 0x80) {
      if (at >= bytes.length) return;
      type = (type & 0x7f) | ((bytes[at++] & 0x7f) << 7);
    }
    let size = 0;
    for (let i = 0; i < 4; i += 1) {
      if (at >= bytes.length) return;
      const b = bytes[at++];
      size += (b & 0x7f) * 2 ** (7 * i);
      if (!(b & 0x80)) break;
    }
    if (at + size > bytes.length) {
      losses.add('The end of a damaged part, left out');
      return;
    }
    yield [type, bytes.subarray(at, at + size)];
    at += size;
  }
}

const SHORT = new Error('A record is shorter than its fields');
// A byte-order mark inside a cell's text is kept, as Excel and LibreOffice keep it.
const utf16 = new TextDecoder('utf-16le', { ignoreBOM: true });

/** A record's fields read in turn, each checked against its end. */
class Fields {
  constructor(data) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.at = 0;
  }

  need(n) {
    if (n < 0 || this.at + n > this.data.length) throw SHORT;
  }

  skip(n) { this.need(n); this.at += n; }
  u8() { this.need(1); return this.data[this.at++]; }
  u16() { this.need(2); const v = this.view.getUint16(this.at, true); this.at += 2; return v; }
  i16() { this.need(2); const v = this.view.getInt16(this.at, true); this.at += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.at, true); this.at += 4; return v; }
  i32() { this.need(4); const v = this.view.getInt32(this.at, true); this.at += 4; return v; }
  f64() { this.need(8); const v = this.view.getFloat64(this.at, true); this.at += 8; return v; }

  bytes(n) {
    this.need(n);
    const v = this.data.subarray(this.at, this.at + n);
    this.at += n;
    return v;
  }

  /** A count of UTF-16 units and the units; null for the count that means none. */
  text() {
    const n = this.u32();
    if (n === 0xffffffff) return null;
    return utf16.decode(this.bytes(n * 2));
  }

  /** A parsed formula: its tokens, then the data some tokens keep after them. */
  formula() {
    const tokens = this.bytes(this.u32());
    const extra = this.bytes(this.u32());
    return { tokens, extra };
  }
}

/** An RK number: thirty bits of an integer, or of a double's top, and whether it was a hundred times larger. */
function rk(value) {
  let n;
  if (value & 2) n = (value | 0) >> 2;
  else {
    const view = new DataView(new ArrayBuffer(8));
    view.setUint32(4, value & 0xfffffffc, true);
    n = view.getFloat64(0, true);
  }
  return value & 1 ? n / 100 : n;
}

/** A colour of eight bytes: automatic, from the old palette, as red, green and blue, or from the theme, with its tint. */
function colorOf(f, theme) {
  const kind = f.u8() >> 1;
  const index = f.u8();
  const tint = f.i16() / 32767;
  const rgb = [f.u8(), f.u8(), f.u8()];
  f.u8();
  let hex = null;
  if (kind === 2) hex = rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
  else if (kind === 3) hex = theme[index] ?? null;
  else if (kind === 1) hex = INDEXED[index] ?? null;
  if (!/^[0-9a-f]{6}$/i.test(hex ?? '')) return null;
  return `#${(tint ? tinted(hex, tint) : hex).toLowerCase()}`;
}

// Formulas

const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^R\d*C\d*$/i.test(name) ? name : `'${String(name).replace(/'/g, "''")}'`);
const numberText = (n) => String(n).replace('e+', 'E+').replace('e-', 'E-');
const BAD = new Error('A formula GRT cannot read');
const ELSEWHERE = new Error('A formula that reads another file');
const UNREAD = 'Formulas with parts GRT does not read, kept as their values';
const OTHER_FILE = 'References to other files, kept as their values';

/**
 * A formula's tokens as Excel writes the formula, without its "="; a shared formula's place, or why it cannot be read.
 * @param {{tokens: Uint8Array, extra: Uint8Array}} formula
 * @param {{row: number, col: number, relative?: boolean, sheetName: (ixti) => ?string|false, name: (index) => ?string, externName: (ixti, index) => ?string|false}} ctx
 * @returns {string|{row: number, col: number}|{lost: string}}
 */
export function formulaText({ tokens, extra }, ctx) {
  try {
    return readFormula(tokens, extra, ctx);
  } catch (error) {
    if (error === ELSEWHERE) return { lost: OTHER_FILE };
    if (error === BAD || error === SHORT) return { lost: UNREAD };
    throw error;
  }
}

function readFormula(tokens, extraBytes, ctx) {
  const t = new Fields(tokens);
  const extra = new Fields(extraBytes);
  const stack = [];
  const pop = () => {
    if (!stack.length) throw BAD;
    return stack.pop();
  };
  const ref = (row, colField, relative) => {
    const rowRel = (colField & 0x8000) !== 0;
    const colRel = (colField & 0x4000) !== 0;
    let col = colField & 0x3fff;
    let r = row;
    if (relative) {
      // A shared formula keeps its references as steps from the cell it is in.
      if (rowRel) r = (((ctx.row + (row | 0)) % ROWS) + ROWS) % ROWS;
      if (colRel) col = (((ctx.col + ((col << 18) >> 18)) % COLS) + COLS) % COLS;
    }
    if (r >= ROWS || col >= COLS) throw BAD;
    return `${colRel ? '' : '$'}${columnName(col)}${rowRel ? '' : '$'}${r + 1}`;
  };
  const sheetOf = (ixti) => {
    const sheet = ctx.sheetName(ixti);
    if (sheet === false) throw ELSEWHERE;
    if (sheet === undefined) throw BAD;
    return sheet === null ? null : `${sheet}!`;
  };
  while (t.at < tokens.length) {
    const token = t.u8();
    const base = token < 0x20 ? token : (token & 0x1f) | 0x20;
    if (BINARY[token]) {
      const b = pop();
      const a = pop();
      stack.push(`${a}${BINARY[token]}${b}`);
      continue;
    }
    switch (token) {
      case 0x01: {
        // The shared or array formula this cell belongs to: its first row here, its column after the tokens.
        const row = t.u32();
        return { row, col: extra.u32() };
      }
      case 0x0f: { const b = pop(); const a = pop(); stack.push(`${a} ${b}`); continue; }
      case 0x10: { const b = pop(); const a = pop(); stack.push(`${a},${b}`); continue; }
      case 0x11: { const b = pop(); const a = pop(); stack.push(`${a}:${b}`); continue; }
      case 0x12: stack.push(`+${pop()}`); continue;
      case 0x13: stack.push(`-${pop()}`); continue;
      case 0x14: stack.push(`${pop()}%`); continue;
      case 0x15: stack.push(`(${pop()})`); continue;
      case 0x16: stack.push(''); continue;
      case 0x17: {
        const n = t.u16();
        stack.push(`"${utf16.decode(t.bytes(n * 2)).replace(/"/g, '""')}"`);
        continue;
      }
      case 0x19: {
        const kind = t.u8();
        if (kind & 0x04) t.skip((t.u16() + 1) * 2);
        else t.skip(2);
        if (kind & 0x10) stack.push(`SUM(${pop()})`);
        continue;
      }
      case 0x1c: stack.push(errorText(t.u8())); continue;
      case 0x1d: stack.push(t.u8() ? 'TRUE' : 'FALSE'); continue;
      case 0x1e: stack.push(String(t.u16())); continue;
      case 0x1f: stack.push(numberText(t.f64())); continue;
      default:
        break;
    }
    if (base === 0x20) {
      // A constant array: its values wait after the tokens.
      t.skip(14);
      const rows = extra.u32();
      const cols = extra.u32();
      if (rows * cols > 65_536) throw BAD;
      const lines = [];
      for (let r = 0; r < rows; r += 1) {
        const items = [];
        for (let c = 0; c < cols; c += 1) {
          const kind = extra.u8();
          if (kind === 0) items.push(numberText(extra.f64()));
          else if (kind === 1) items.push(`"${utf16.decode(extra.bytes(extra.u16() * 2)).replace(/"/g, '""')}"`);
          else if (kind === 2) items.push(extra.u8() ? 'TRUE' : 'FALSE');
          else if (kind === 4) { items.push(errorText(extra.u8())); extra.skip(3); } else throw BAD;
        }
        lines.push(items.join(','));
      }
      stack.push(`{${lines.join(';')}}`);
    } else if (base === 0x21 || base === 0x22) {
      let count;
      let index;
      if (base === 0x21) {
        index = t.u16();
        count = functionOf(index)?.[1] ?? -1;
        if (count < 0) throw BAD;
      } else {
        count = t.u8();
        index = t.u16() & 0x7fff;
      }
      const args = [];
      for (let i = 0; i < count; i += 1) args.unshift(pop());
      if (index === 255) {
        // A function by name: an add-in's, or one newer than the file's numbers, written as _xlfn.
        const name = args.shift();
        if (!/^[A-Za-z_][\w.]*$/.test(name ?? '')) throw BAD;
        stack.push(`${name}(${args.join(',')})`);
      } else {
        const known = functionOf(index);
        if (!known) throw BAD;
        stack.push(`${known[0]}(${args.join(',')})`);
      }
    } else if (base === 0x23) {
      const name = ctx.name(t.u32() - 1);
      if (!name) throw BAD;
      stack.push(name);
    } else if (base === 0x24 || base === 0x2c) {
      const row = t.u32();
      stack.push(ref(row, t.u16(), base === 0x2c));
    } else if (base === 0x25 || base === 0x2d) {
      const r1 = t.u32(); const r2 = t.u32(); const c1 = t.u16(); const c2 = t.u16();
      stack.push(`${ref(r1, c1, base === 0x2d)}:${ref(r2, c2, base === 0x2d)}`);
    } else if (base === 0x26) {
      // An area worked out by the tokens after it, with its cache after the tokens.
      t.skip(6);
      extra.skip(extra.u32() * 16);
    } else if (base === 0x27 || base === 0x28) t.skip(6);
    else if (base === 0x29 || base === 0x2e || base === 0x2f) t.skip(2);
    else if (base === 0x2a) { t.skip(6); stack.push('#REF!'); } else if (base === 0x2b) { t.skip(12); stack.push('#REF!'); } else if (base === 0x39) {
      const ixti = t.u16();
      const name = ctx.externName(ixti, t.u32() - 1);
      if (name === false) throw ELSEWHERE;
      if (!name) throw BAD;
      stack.push(name);
    } else if (base === 0x3a || base === 0x3c) {
      const ixti = t.u16(); const row = t.u32(); const col = t.u16();
      const sheet = sheetOf(ixti);
      stack.push(base === 0x3c || sheet === null ? '#REF!' : `${sheet}${ref(row, col, ctx.relative)}`);
    } else if (base === 0x3b || base === 0x3d) {
      const ixti = t.u16(); const r1 = t.u32(); const r2 = t.u32(); const c1 = t.u16(); const c2 = t.u16();
      const sheet = sheetOf(ixti);
      stack.push(base === 0x3d || sheet === null ? '#REF!' : `${sheet}${ref(r1, c1, ctx.relative)}:${ref(r2, c2, ctx.relative)}`);
    } else throw BAD;
  }
  if (stack.length !== 1) throw BAD;
  return stack[0];
}

// Styles

function readStyles(bytes, theme, losses) {
  const formats = new Map();
  const fonts = [];
  const fills = [];
  const borders = [];
  const cellXfs = [];
  const styleXfs = [];
  const named = new Map();
  let inCells = false;
  for (const [type, data] of bytes ? records(bytes, losses) : []) {
    const f = new Fields(data);
    try {
      if (type === 44) {
        const id = f.u16();
        formats.set(id, f.text());
      } else if (type === 43) {
        const height = f.u16();
        const flags = f.u16();
        const weight = f.u16();
        f.u16();
        const underline = f.u8();
        f.skip(3);
        const color = colorOf(f, theme);
        f.u8();
        fonts.push({
          bold: weight >= 600, italic: !!(flags & 2), strike: !!(flags & 8), outline: !!(flags & 0x10), shadow: !!(flags & 0x20),
          underline: underline === 1 || underline === 0x21, double: underline === 2 || underline === 0x22,
          color, size: height / 20 || null, font: f.text(),
        });
      } else if (type === 45) {
        const pattern = f.u32();
        const fore = colorOf(f, theme);
        fills.push(pattern === 1 ? fore : null);
      } else if (type === 46) {
        f.u8();
        const sides = {};
        for (const side of ['top', 'bottom', 'left', 'right']) {
          const style = f.u8();
          f.u8();
          const found = borderFromXlsx(BORDERS[style], colorOf(f, theme));
          if (found) sides[side] = found;
        }
        borders.push(sides);
      } else if (type === 47) {
        const parent = f.u16(); const format = f.u16(); const font = f.u16(); const fill = f.u16(); const border = f.u16();
        const rotate = f.u8();
        const indent = f.u8();
        const flags = f.u16();
        (inCells ? cellXfs : styleXfs).push({
          parentIndex: parent, format: formats.get(format) ?? BUILT_IN[format] ?? null, font: fonts[font] ?? {}, fill: fills[fill] ?? null,
          borders: borders[border] ?? {}, align: ALIGN[flags & 7], valign: VALIGN[(flags >> 3) & 7], wrap: !!(flags & 0x40),
          indent, rotate, unlocked: !(flags & 0x1000), hideFormula: !!(flags & 0x2000),
        });
      } else if (type === 48) {
        const xf = f.u32();
        const flags = f.u16();
        const builtIn = f.u8();
        f.u8();
        const name = f.text();
        // Normal is every cell's style, not one a cell names.
        if (!(flags & 1 && builtIn === 0) && name) named.set(xf, name);
      } else if (type === 617) inCells = true;
      else if (type === 618) inCells = false;
    } catch (error) {
      if (error !== SHORT) throw error;
      losses.add('Styles too short to read, left out');
    }
  }
  const xfs = cellXfs.map(({ parentIndex, ...xf }) => ({
    ...xf, parent: named.has(parentIndex) && styleXfs[parentIndex] ? { name: named.get(parentIndex), look: styleXfs[parentIndex] } : null,
  }));
  return { xfs, defaultFont: fonts[0] ?? {}, dxfs: [], theme };
}

function readStrings(bytes, losses) {
  const out = [];
  for (const [type, data] of bytes ? records(bytes, losses) : []) {
    if (type !== 19) continue;
    try {
      const f = new Fields(data);
      f.u8();
      out.push(f.text() ?? '');
    } catch {
      out.push('');
    }
  }
  return out;
}

// Sheets

const LOSSES = {
  161: 'Filters, which GRT reads from ODS and XLSX files only',
  461: 'Conditional formats of .xlsb files, kept as plain cells',
  573: 'Validity rules of .xlsb files, left out',
  550: 'Pictures, charts and shapes of .xlsb files, left out',
  661: 'Excel tables, kept as plain cells',
  665: 'Excel tables, kept as plain cells',
};

function readSheet(bytes, name, ctx, rels, pkg) {
  const { losses, reader } = ctx;
  const cells = {};
  const cols = {};
  const rows = {};
  const merges = [];
  const rowLevels = new Map();
  const colLevels = new Map();
  const shared = new Map();
  const arrays = new Map();
  const pending = [];
  const links = [];
  let frozen = null;
  let protection = null;
  let rightToLeft = false;
  let row = -1;
  let lastCol = -1;
  const put = (col, style, value, formula) => {
    lastCol = col;
    if (row < 0 || row >= ROWS || col >= COLS) return;
    const out = {};
    const named = gridStyle(style, reader);
    if (typeof value === 'number' && reader.date1904 && named && showsDay(reader.gridStyles.get(named)?.format)) value += DAYS_1904;
    if (value !== null && value !== undefined && value !== '') out.v = value;
    if (named) out.s = named;
    const at = `${row},${col}`;
    let waiting = false;
    if (formula) {
      const text = formulaText(formula, { ...ctx.tokens, row, col });
      if (typeof text === 'string') {
        out.f = fromExcelFormula(text);
        out.i = 1;
      } else if (text.lost) losses.add(text.lost);
      else {
        pending.push({ at, row, col, master: text });
        waiting = true;
      }
    }
    if (out.v === undefined && out.f === undefined && !waiting) {
      if (!named || (reader.styleOnly ?? 0) >= MAX_STYLE_ONLY) return;
      reader.styleOnly = (reader.styleOnly ?? 0) + 1;
    }
    cells[at] = out;
  };
  for (const [type, data] of records(bytes, losses)) {
    const f = new Fields(data);
    try {
      switch (type) {
        case 0: {
          row = f.u32();
          lastCol = -1;
          f.u32();
          const height = f.u16();
          f.u8();
          const flags = f.u8();
          if (row >= ROWS) break;
          const level = flags & 7;
          if (level > 0 && rowLevels.size < ROWS) rowLevels.set(row, { level, hidden: !!(flags & 0x10) });
          if (flags & 0x10) rows[row] = { ...(rows[row] ?? {}), hidden: true };
          if (flags & 0x20) {
            const px = Math.round((height / 20) * PX_PER_PT);
            if (Math.abs(px - DEFAULT_HEIGHT) > 1) rows[row] = { ...(rows[row] ?? {}), h: px };
          }
          break;
        }
        case 1: { const col = f.u32(); put(col, f.u32() & 0xffffff, null); break; }
        case 2: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, rk(f.u32())); break; }
        case 3: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, errorText(f.u8())); break; }
        case 4: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, f.u8() !== 0); break; }
        case 5: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, finite(f.f64())); break; }
        case 6: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, f.text() ?? ''); break; }
        case 7: { const col = f.u32(); const style = f.u32() & 0xffffff; put(col, style, reader.strings[f.u32()] ?? null); break; }
        case 62: { const col = f.u32(); const style = f.u32() & 0xffffff; f.u8(); put(col, style, f.text() ?? ''); break; }
        // Excel 2010's short cells leave out the column: the one after the cell before.
        case 12: put(lastCol + 1, f.u32() & 0xffffff, null); break;
        case 13: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, rk(f.u32())); break; }
        case 14: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, errorText(f.u8())); break; }
        case 15: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, f.u8() !== 0); break; }
        case 16: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, finite(f.f64())); break; }
        case 17: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, f.text() ?? ''); break; }
        case 18: { const style = f.u32() & 0xffffff; put(lastCol + 1, style, reader.strings[f.u32()] ?? null); break; }
        case 8: case 9: case 10: case 11: {
          const col = f.u32();
          const style = f.u32() & 0xffffff;
          const value = type === 8 ? f.text() ?? '' : type === 9 ? finite(f.f64()) : type === 10 ? f.u8() !== 0 : errorText(f.u8());
          f.u16();
          put(col, style, value, f.formula());
          break;
        }
        case 426: case 427: {
          const top = f.u32(); const bottom = f.u32(); const left = f.u32(); const right = f.u32();
          if (type === 426) f.u8();
          (type === 426 ? arrays : shared).set(`${top},${left}`, { top, bottom, left, right, formula: f.formula() });
          break;
        }
        case 60: {
          const first = f.u32();
          const last = Math.min(f.u32(), first + 1023, COLS - 1);
          const width = f.u32() / 256;
          f.u32();
          const flags = f.u16();
          const px = Math.round(width * 7 + 5);
          const level = (flags >> 8) & 7;
          for (let c = first; c <= last; c += 1) {
            if (flags & 1) cols[c] = { ...(cols[c] ?? {}), hidden: true };
            if (Math.abs(px - DEFAULT_WIDTH) > 1 && !(flags & 1)) cols[c] = { ...(cols[c] ?? {}), w: px };
            if (level > 0) colLevels.set(c, { level, hidden: !!(flags & 1) });
          }
          break;
        }
        case 137: rightToLeft = (f.u16() & 0x20) !== 0; break;
        case 151: {
          const x = f.f64();
          const y = f.f64();
          f.skip(12);
          if (f.u8() & 1) frozen = { rows: Math.max(0, Math.round(y)), cols: Math.max(0, Math.round(x)) };
          break;
        }
        case 176: {
          const top = f.u32(); const bottom = f.u32(); const left = f.u32(); const right = f.u32();
          if (bottom < ROWS && right < COLS && merges.length < 65_536) merges.push({ top, left, bottom, right });
          break;
        }
        case 494: {
          const top = f.u32(); const bottom = f.u32(); const left = f.u32(); const right = f.u32();
          const rel = f.text();
          const location = f.text();
          links.push({ top, bottom, left, right, rel, location });
          break;
        }
        case 535: {
          const hash = f.u16();
          const [locked, , , formatCells, formatColumns, formatRows, insertColumns, insertRows, insertLinks, deleteColumns, deleteRows, selectLocked, sort, autoFilter, pivotTables, selectUnlocked] = Array.from({ length: 16 }, () => f.u32());
          if (!locked) break;
          const allow = { selectLocked: !selectLocked, selectUnlocked: !selectUnlocked };
          Object.assign(allow, {
            formatCells: !formatCells, formatColumns: !formatColumns, formatRows: !formatRows, insertColumns: !insertColumns, insertRows: !insertRows,
            insertLinks: !insertLinks, deleteColumns: !deleteColumns, deleteRows: !deleteRows, sort: !sort, autoFilter: !autoFilter, pivotTables: !pivotTables,
          });
          protection = { lock: hash ? { legacy: hash.toString(16).toUpperCase().padStart(4, '0') } : {}, allow };
          break;
        }
        default:
          if (LOSSES[type]) losses.add(LOSSES[type]);
      }
    } catch (error) {
      if (error !== SHORT) throw error;
      losses.add('Records too short to read, left out');
    }
  }

  // Cells of a shared or array formula learn it once the sheet is read, since its record comes after the first of them.
  for (const { at, row: r, col: c, master } of pending) {
    const key = `${master.row},${master.col}`;
    const array = arrays.get(key);
    const common = shared.get(key);
    let text = { lost: UNREAD };
    if (array) {
      if (r === array.top && c === array.left) {
        text = formulaText(array.formula, { ...ctx.tokens, row: r, col: c });
        if (typeof text === 'string') cells[at].a = [array.bottom - array.top + 1, array.right - array.left + 1];
      } else continue;
    } else if (common && r >= common.top && r <= common.bottom && c >= common.left && c <= common.right) {
      text = formulaText(common.formula, { ...ctx.tokens, row: r, col: c, relative: true });
    }
    if (typeof text === 'string') {
      cells[at].f = fromExcelFormula(text);
      if (!array) cells[at].i = 1;
    } else losses.add(text.lost ?? UNREAD);
  }
  clearSpilled(cells);

  for (const link of links.slice(0, 65_530)) {
    const target = link.rel ? rels.get(link.rel) : null;
    const href = target?.external ? target.target : link.location ? `#${link.location}` : null;
    if (!href) continue;
    let count = 0;
    for (let r = link.top; r <= Math.min(link.bottom, ROWS - 1) && count < 10_000; r += 1) {
      for (let c = link.left; c <= Math.min(link.right, COLS - 1) && count < 10_000; c += 1, count += 1) {
        const at = `${r},${c}`;
        if (cells[at]?.v !== undefined) cells[at] = { ...cells[at], l: href.slice(0, 2048) };
      }
    }
  }
  readNotes(pkg, rels, cells, losses);
  const groups = { rows: groupsFromLevels(rowLevels), cols: groupsFromLevels(colLevels) };
  return {
    ...(groups.rows.length || groups.cols.length ? { groups } : {}),
    name, cells, cols, rows, frozen, ...(merges.length ? { merges } : {}), ...(protection ? { protection } : {}), ...(rightToLeft ? { rightToLeft } : {}),
  };
}

const finite = (n) => (Number.isFinite(n) ? n : null);

/** Comments on cells, kept as notes: the text of each, not who wrote it. */
function readNotes(pkg, rels, cells, losses) {
  for (const rel of rels.values()) {
    if (!rel.type.endsWith('/comments') || rel.external) continue;
    const bytes = pkg.bytes(rel.target);
    if (!bytes) continue;
    let place = null;
    for (const [type, data] of records(bytes, losses)) {
      const f = new Fields(data);
      try {
        if (type === 632 && f.text()) losses.add('Names and dates on comments, left out');
        else if (type === 635) {
          f.u32();
          const row = f.u32();
          f.u32();
          const col = f.u32();
          place = row < ROWS && col < COLS ? `${row},${col}` : null;
        } else if (type === 637 && place) {
          f.u8();
          const text = (f.text() ?? '').slice(0, NOTE_LIMIT);
          if (text.trim() !== '') cells[place] = { ...(cells[place] ?? {}), n: text };
          place = null;
        }
      } catch (error) {
        if (error !== SHORT) throw error;
      }
    }
  }
}

// The workbook

/**
 * @param {import('../package.js').Package} pkg
 * @returns {{document: object, losses: Losses}}
 */
export function readXlsb(pkg) {
  const main = mainPart(pkg);
  const bytes = main ? pkg.bytes(main) : null;
  if (!bytes || !/\.bin$/i.test(main)) throw new Error('This is not an Excel binary workbook');
  const losses = new Losses();
  if (pkg.damage) losses.add('The file was damaged, and only what could still be read was opened');
  declareExternal(pkg, losses);
  const rels = relationships(pkg, main);
  const partOf = (type) => [...rels.values()].find((rel) => relIs(rel.type, type) && !rel.external)?.target ?? null;
  const theme = readTheme(pkg, partOf('theme'));
  const strings = readStrings(partOf('sharedStrings') ? pkg.bytes(partOf('sharedStrings')) : null, losses);
  const styles = readStyles(partOf('styles') ? pkg.bytes(partOf('styles')) : null, theme, losses);

  let date1904 = false;
  const bundles = [];
  const names = [];
  const books = [];
  const externs = [];
  for (const [type, data] of records(bytes, losses)) {
    const f = new Fields(data);
    try {
      if (type === 153) date1904 = (f.u32() & 1) !== 0;
      else if (type === 156) {
        let state = f.u32();
        if (f.u32() === 0) {
          // Excel 2007's beta wrote eight bytes no one has explained before the sheet's number.
          f.u32();
          state = 0;
        }
        const rel = f.text();
        bundles.push({ state, rel, name: f.text() ?? `Sheet${bundles.length + 1}` });
      } else if (type === 39) {
        const flags = f.u32();
        f.u8();
        const sheet = f.u32();
        const name = f.text() ?? '';
        names.push({ name, builtIn: !!(flags & 0x20), hidden: !!(flags & 1), sheet: sheet === 0xffffffff ? null : sheet, formula: f.formula() });
      } else if (type === 355) books.push({ kind: 'external', names: [] });
      else if (type === 357) books.push({ kind: 'self', names: [] });
      else if (type === 358) books.push({ kind: 'same', names: [] });
      else if (type === 667) books.push({ kind: 'addin', names: [] });
      else if (type === 361 && books.length) books[books.length - 1].names.push(f.text());
      else if (type === 362) {
        const count = Math.min(f.u32(), 65_536);
        for (let i = 0; i < count; i += 1) externs.push({ book: f.u32(), first: f.i32(), last: f.i32() });
      }
    } catch (error) {
      if (error !== SHORT) throw error;
      losses.add('Records too short to read, left out');
    }
  }

  const sheetName = (ixti) => {
    const x = externs[ixti];
    const book = books[x?.book];
    if (!x || !book) return undefined;
    if (book.kind === 'external') return false;
    if (book.kind !== 'self') return undefined;
    if (x.first < 0) return null;
    // A reference across several sheets is one Grid has no way to write.
    if (x.last !== x.first) return undefined;
    const name = bundles[x.first]?.name;
    return name === undefined ? undefined : quoteSheet(name);
  };
  const tokens = {
    sheetName,
    name: (index) => {
      const found = names[index];
      return found && found.name ? found.name : null;
    },
    externName: (ixti, index) => {
      const book = books[externs[ixti]?.book];
      if (book?.kind === 'external') return false;
      return book?.kind === 'addin' || book?.kind === 'self' ? book.names[index] ?? null : null;
    },
  };
  const reader = { losses, strings, styles, date1904, gridStyles: new Map(), styleNames: new Map() };
  const ctx = { losses, reader, tokens };

  const definedNames = {};
  for (const name of names) {
    // A name with no range stands for a function of an add-in, which is no name of a range.
    if (name.builtIn || name.hidden || /^_xl(nm|fn|ws)\./i.test(name.name) || !name.name || !name.formula.tokens.length) continue;
    const text = formulaText(name.formula, { ...tokens, row: 0, col: 0 });
    if (typeof text !== 'string') {
      losses.add('Names whose ranges GRT does not read, left out');
      continue;
    }
    if (name.sheet !== null) losses.add('Names that belong to one sheet, kept for the whole document');
    definedNames[name.name.toUpperCase()] = fromExcelFormula(text);
  }

  const sheets = [];
  const read = new Set();
  for (const bundle of bundles) {
    const rel = rels.get(bundle.rel);
    if (!rel || rel.external) {
      losses.add('Sheets that could not be read, left out');
      continue;
    }
    if (!/\/(worksheet|xlMacrosheet|xlIntlMacrosheet)$/i.test(rel.type)) {
      losses.add('Chart sheets and dialog sheets');
      continue;
    }
    if (read.has(rel.target)) {
      losses.add('Sheets that name a part already read, left out');
      continue;
    }
    read.add(rel.target);
    const part = pkg.bytes(rel.target);
    if (!part) continue;
    const sheetRels = relationships(pkg, rel.target);
    const sheet = readSheet(part, bundle.name, ctx, sheetRels, pkg);
    if (bundle.state === 1 || bundle.state === 2) sheet.hidden = true;
    sheets.push(sheet);
  }
  if (sheets.length === 0) {
    // As LibreOffice does, a workbook whose sheets cannot be read opens on an empty one.
    losses.add('Sheets that could not be read, left out');
    sheets.push({ name: bundles[0]?.name ?? 'Sheet1', cells: {}, cols: {}, rows: {}, frozen: null });
  }
  if (pkg.names?.some?.((n) => /^xl\/(pivotTables|pivotCache)\//i.test(n))) losses.add('Pivot tables of .xlsb files, kept as their values');
  return {
    document: {
      version: 1, type: 'grid', sheets, styles: Object.fromEntries(reader.gridStyles), charts: [],
      ...(Object.keys(definedNames).length ? { names: definedNames } : {}), ...(documentTheme(theme) ? { theme: documentTheme(theme) } : {}),
    },
    losses,
  };
}
