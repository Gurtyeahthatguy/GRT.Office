/** Apple Numbers documents of version 3 and later, their tables read one to a sheet as LibreOffice reads them. */

import { Losses } from '../losses.js';
import { gunzip, MAX_UNPACKED } from './codecs.js';
import { Proto, readObjects as readArchive } from './iwa.js';
import { readNumbersXml, dateFormat, signedFormat, CURRENCY_SYMBOLS } from './numbers-xml.js';
import { columnName } from './xls-formulas.js';
import { fromExcelFormula } from './formulas.js';
import { borderFromXlsx } from './cell-look.js';

const ROWS = 1_048_576;
const COLS = 16_384;
const MAX_STYLE_ONLY = 100_000;
const NOTE_LIMIT = 100_000;
const DEFAULT_WIDTH = 96;
const DEFAULT_HEIGHT = 24;
const PX_PER_PT = 96 / 72;
// Numbers counts time in seconds from the first day of 2001, day 36892 of a spreadsheet's count.
const EPOCH_2001 = 36892;
const DAY = 86400;

const damaged = (what) => new Error(`This Numbers file's ${what} is damaged`);
const utf8 = new TextDecoder();

// Values

/** An IEEE 754 decimal of 128 bits, as Numbers keeps its numbers. */
function decimal128(b, at) {
  const exponent = (((b[at + 15] & 0x7f) << 7) | (b[at + 14] >> 1)) - 0x1820;
  let mantissa = BigInt(b[at + 14] & 1);
  for (let i = 13; i >= 0; i -= 1) mantissa = mantissa * 256n + BigInt(b[at + i]);
  const sign = b[at + 15] & 0x80 ? '-' : '';
  return Number(`${sign}${mantissa}e${exponent}`);
}

/** A cell's stored bytes: its kind, its value and the numbers of the lists that say more. */
function readCell(b) {
  if (b.length < 12 || b[0] !== 5) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.length);
  const flags = view.getUint32(8, true);
  const cell = { type: b[1] };
  let at = 12;
  const need = (n) => { if (at + n > b.length) throw damaged('cells'); };
  if (flags & 0x1) { need(16); cell.decimal = decimal128(b, at); at += 16; }
  if (flags & 0x2) { need(8); cell.double = view.getFloat64(at, true); at += 8; }
  if (flags & 0x4) { need(8); cell.seconds = view.getFloat64(at, true); at += 8; }
  const ids = ['string', 'rich', 'cellStyle', 'textStyle', 'condStyle', 'condRule', 'formula', 'control', 'formulaError', 'suggest',
    'numberFormat', 'currencyFormat', 'dateFormat', 'durationFormat', 'textFormat', 'boolFormat', 'comment'];
  ids.forEach((name, i) => {
    if (!(flags & (0x8 << i))) return;
    need(4);
    cell[name] = view.getInt32(at, true);
    at += 4;
  });
  return cell;
}

/** A number format as Numbers keeps it, as one of Grid's. */
function formatOf(f, losses) {
  if (!f) return null;
  const type = f.int(1);
  const places = f.has(2) ? f.int(2) : 2;
  const auto = places === 253 || places > 30;
  const decimals = auto ? '' : places > 0 ? `.${'0'.repeat(places)}` : '';
  const grouped = f.bool(5) ? '#,##0' : '0';
  const signed = (body) => signedFormat(body, f.int(4));
  switch (type) {
    case 256: return auto && !f.bool(5) && !f.int(4) ? null : signed(`${grouped}${auto ? '.##########' : decimals}`.replace(/\.#+$/, (m) => (auto && f.bool(5) ? '' : m)));
    case 257: {
      const code = f.str(3, 'USD');
      const symbol = CURRENCY_SYMBOLS[code] ?? code;
      return signed(`[$${symbol}]${grouped}${auto ? '.00' : decimals}`);
    }
    case 258: return signed(`${grouped}${decimals}%`);
    case 259: return `0${decimals}E+00`;
    case 260: return '@';
    case 261: return dateFormat(f.str(14, 'yyyy-MM-dd'), losses);
    case 268: {
      const largest = f.int(15, 4);
      const smallest = f.int(16, 16);
      if (largest && largest <= 2) losses.add('Durations counted in weeks or days, shown in hours');
      if (largest === 8) return smallest <= 8 ? '[mm]' : '[mm]:ss';
      if (largest === 16 || largest === 32) return '[ss]';
      return smallest <= 4 ? '[h]' : smallest <= 8 ? '[h]:mm' : '[h]:mm:ss';
    }
    case 262: losses.add('Numbers shown as fractions, shown as decimals'); return null;
    case 269: losses.add('Numbers shown in other bases, shown in base ten'); return null;
    case 263: case 264: case 265: case 266: case 267:
      losses.add('Checkboxes, sliders, steppers, pop-up menus and star ratings, kept as their values');
      return null;
    case 1: return null;
    default:
      if (type >= 270) losses.add('Custom formats of Numbers files, shown as plain numbers');
      return null;
  }
}

// Formulas

const FUNCTIONS = `- ABS ACCRINT ACCRINTM ACOS ACOSH ADDRESS AND AREAS ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGE AVERAGEA CEILING CHAR CHOOSE CLEAN CODE
COLUMN COLUMNS COMBIN CONCATENATE CONFIDENCE CORREL COS COSH COUNT COUNTA COUNTBLANK COUNTIF COUPDAYBS COUPDAYS COUPDAYSNC COUPNUM COVAR
DATE DATEDIF DAY DB DDB DEGREES DISC DOLLAR EDATE EVEN EXACT EXP FACT FALSE FIND FIXED FLOOR FORECAST FV GCD HLOOKUP HOUR HYPERLINK IF INDEX
INDIRECT INT INTERCEPT IPMT IRR ISBLANK ISERROR ISEVEN ISODD ISPMT LARGE LCM LEFT LEN LN LOG LOG10 LOOKUP LOWER MATCH MAX MAXA MEDIAN MID
MIN MINA MINUTE MIRR MOD MODE MONTH MROUND NOT NOW NPER NPV ODD OFFSET OR PERCENTILE PI PMT POISSON POWER PPMT PRICE PRICEDISC PRICEMAT PROB
PRODUCT PROPER PV QUOTIENT RADIANS RAND RANDBETWEEN RANK RATE REPLACE REPT RIGHT ROMAN ROUND ROUNDDOWN ROUNDUP ROW ROWS SEARCH SECOND SIGN
SIN SINH SLN SLOPE SMALL SQRT STDEV STDEVA STDEVP STDEVPA SUBSTITUTE SUMIF SUMPRODUCT SUMSQ SYD T TAN TANH TIME TIMEVALUE TODAY TRIM TRUE
TRUNC UPPER VALUE VAR VARA VARP VARPA VDB VLOOKUP WEEKDAY YEAR SUM - - - - - - - - - - - - - - - - EFFECT NOMINAL NORMDIST NORMSDIST NORMINV
NORMSINV YIELD YIELDDISC YIELDMAT BONDDURATION BONDMDURATION ERF ERFC STANDARDIZE INTRATE RECEIVED CUMIPMT CUMPRINC EOMONTH WORKDAY
MONTHNAME WEEKNUM DUR2HOURS DUR2MINUTES DUR2SECONDS DUR2DAYS DUR2WEEKS DURATION EXPONDIST YEARFRAC ZTEST SUMX2MY2 SUMX2PY2 SUMXMY2 SQRTPI
TRANSPOSE DEVSQ FREQUENCY DELTA FACTDOUBLE GESTEP PERCENTRANK GAMMALN DATEVALUE GAMMADIST GAMMAINV SUMIFS AVERAGEIFS COUNTIFS AVERAGEIF
IFERROR DAYNAME BESSELJ BESSELY LOGNORMDIST LOGINV TDIST BINOMDIST NEGBINOMDIST FDIST PERMUT CHIDIST CHITEST TTEST QUARTILE MULTINOMIAL
CRITBINOM BASETONUM NUMTOBASE TINV CONVERT CHIINV FINV BETADIST BETAINV NETWORKDAYS DAYS360 HARMEAN GEOMEAN DEC2HEX DEC2BIN DEC2OCT BIN2HEX
BIN2DEC BIN2OCT OCT2BIN OCT2DEC OCT2HEX HEX2BIN HEX2DEC HEX2OCT LINEST DUR2MILLISECONDS STRIPDURATION - INTERSECT.RANGES - - - -
UNION.RANGES SERIESSUM POLYNOMIAL WEIBULL CONFIDENCE.T COVARIANCE.S MODE.MULT PERCENTILE.EXC PERCENTRANK.EXC QUARTILE.EXC RANK.AVG
FIND.CASEINSENSITIVE PLAINTEXT STOCK STOCKH CURRENCY CURRENCYH CURRENCYCONVERT CURRENCYCODE ISNUMBER ISTEXT ISDATE - - MAXIFS MINIFS XIRR
XNPV IFS XLOOKUP XMATCH SUBTOTAL COUNTMATCHES TEXTBEFORE TEXTBETWEEN TEXTAFTER REGEX REFERENCE.NAME FORMULATEXT REGEX.EXTRACT GETPIVOTDATA -
- TEXTJOIN CONCAT BITAND BITOR BITXOR BITLSHIFT BITRSHIFT ISOWEEKNUM SWITCH - SEQUENCE - - ARRAYTOTEXT FILTER SORT SORTBY UNIQUE RANDARRAY
TEXTSPLIT TOCOL TOROW TAKE DROP EXPAND CHOOSEROWS CHOOSECOLS HSTACK VSTACK WRAPCOLS WRAPROWS MDETERM MINVERSE MMULT MUNIT LET LAMBDA
MAKEARRAY MAP REDUCE SCAN BYROW BYCOL ISOMITTED LAMBDA.APPLY ISNUMBERORDATE ACOT ACOTH COT COTH CSC CSCH SEC SECH XOR COMBINA GAMMA - FISHER
FISHERINV PERMUTATIONA DAYS PEARSON RSQ`.split(/\s+/);

const BINARY = { 1: '+', 2: '-', 3: '*', 4: '/', 5: '^', 6: '&', 7: '>', 8: '>=', 9: '<', 10: '<=', 11: '=', 12: '<>' };
const IGNORED = new Set([32, 33, 34, 35]);
const UNREAD = 'Formulas with parts GRT does not read, kept as their values';
const OTHER_TABLE = 'References to tables GRT could not find, kept as their values';
const DURATION_DAYS = { 1: 7, 2: 1, 4: 1 / 24, 8: 1 / 1440, 16: 1 / DAY, 32: 1 / (DAY * 1000) };
const UNSET_ROW = 0x7fffffff;
const UNSET_COL = 0x7fff;

const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const numberText = (n) => String(n).replace('e+', 'E+').replace('e-', 'E-');

/** A formula's nodes as Excel writes the formula, without its "=", or why it cannot be read. */
function formulaText(nodes, row, col, ctx) {
  const stack = [];
  const pop = () => {
    if (!stack.length) throw UNREAD;
    return stack.pop();
  };
  const popn = (n) => {
    if (n > stack.length || n > 10_000) throw UNREAD;
    return stack.splice(stack.length - n, n);
  };
  const place = (r, c, rAbs, cAbs) => {
    if (r === null) return `${cAbs ? '$' : ''}${columnName(c)}`;
    if (c === null) return `${rAbs ? '$' : ''}${r + 1}`;
    return `${cAbs ? '$' : ''}${columnName(c)}${rAbs ? '$' : ''}${r + 1}`;
  };
  const check = (r, c) => {
    if ((r !== null && (r < 0 || r >= ROWS)) || (c !== null && (c < 0 || c >= COLS))) throw UNREAD;
  };
  for (const node of nodes) {
    const type = node.int(1);
    if (BINARY[type]) {
      const [a, b] = popn(2);
      stack.push(`${a}${BINARY[type]}${b}`);
      continue;
    }
    if (IGNORED.has(type)) continue;
    switch (type) {
      case 13: stack.push(`-${pop()}`); break;
      case 14: stack.push(`+${pop()}`); break;
      case 15: stack.push(`${pop()}%`); break;
      case 16: {
        const name = FUNCTIONS[node.int(2)];
        if (!name || name === '-') throw UNREAD;
        stack.push(`${name}(${popn(node.int(3)).join(',')})`);
        break;
      }
      case 17:
        if (node.has(43) && node.big(43) === 0x3040000000000000n) stack.push(String(node.big(42)));
        else stack.push(numberText(node.float(4)));
        break;
      case 18: stack.push(node.bool(5) ? 'TRUE' : 'FALSE'); break;
      case 19: stack.push(`"${node.str(6).replace(/"/g, '""')}"`); break;
      case 20: {
        const serial = EPOCH_2001 + node.float(7) / DAY;
        const date = new Date(Math.round((serial - 25569) * DAY) * 1000);
        const day = `DATE(${date.getUTCFullYear()},${date.getUTCMonth() + 1},${date.getUTCDate()})`;
        const time = serial - Math.floor(serial);
        stack.push(time > 1e-9 ? `(${day}+TIME(${date.getUTCHours()},${date.getUTCMinutes()},${date.getUTCSeconds()}))` : day);
        break;
      }
      case 21: stack.push(numberText(node.float(8) * (DURATION_DAYS[node.int(9)] ?? 1))); break;
      case 22: stack.push(''); break;
      case 23: stack.push(node.bool(10) ? 'TRUE' : 'FALSE'); break;
      case 24: {
        const cols = node.int(11);
        const rows = node.int(12);
        const items = popn(rows * cols);
        const lines = [];
        for (let r = 0; r < rows; r += 1) lines.push(items.slice(r * cols, r * cols + cols).join(','));
        stack.push(`{${lines.join(';')}}`);
        break;
      }
      case 25: stack.push(`(${popn(node.int(13)).join(',')})`); break;
      case 29: {
        const [a, b] = popn(2);
        const sheet = /^('(?:[^']|'')*'|[^'!]+)!/.exec(a)?.[0];
        stack.push(sheet && b.startsWith(sheet) ? `${a}:${b.slice(sheet.length)}` : `${a}:${b}`);
        break;
      }
      case 30: case 46: stack.push('#REF!'); break;
      case 31: {
        const name = node.str(17);
        if (!/^[A-Za-z_][\w.]*$/.test(name)) throw UNREAD;
        stack.push(`${name}(${popn(node.int(18)).join(',')})`);
        break;
      }
      case 36: {
        let sheet = '';
        if (node.has(28)) {
          const target = ctx.tableByUuid(cfUuid(node.msg(28).msg(1)));
          if (!target) throw OTHER_TABLE;
          if (target !== ctx.sheetName) sheet = `${quoteSheet(target)}!`;
        }
        const tract = node.msg(40);
        if (tract) {
          const sticky = node.msg(33);
          const bound = (abs, absList, relList, offset, unset, end) => {
            const a = absList[0];
            const r = relList[0];
            const pick = (m) => (m ? (end && m.has(2) ? m.sint(2) : m.sint(1)) : null);
            const pickAbs = (m) => (m ? (end && m.has(2) ? m.int(2) : m.int(1)) : null);
            if (abs) return pickAbs(a);
            if (!r && pickAbs(a) === unset) return null;
            if (!r) return pickAbs(a);
            return offset + pick(r);
          };
          const rows = [tract.msgs(4), tract.msgs(2)];
          const cols = [tract.msgs(3), tract.msgs(1)];
          const r1 = bound(sticky?.bool(1), ...rows, row, UNSET_ROW, false);
          const r2 = bound(sticky?.bool(3), ...rows, row, UNSET_ROW, true);
          const c1 = bound(sticky?.bool(2), ...cols, col, UNSET_COL, false);
          const c2 = bound(sticky?.bool(4), ...cols, col, UNSET_COL, true);
          const r1n = r1 === UNSET_ROW ? null : r1;
          const r2n = r2 === UNSET_ROW ? null : r2;
          const c1n = c1 === UNSET_COL ? null : c1;
          const c2n = c2 === UNSET_COL ? null : c2;
          if (r1n === null && c1n === null) throw UNREAD;
          check(r1n, c1n);
          check(r2n, c2n);
          const from = place(r1n, c1n, sticky?.bool(1), sticky?.bool(2));
          const to = place(r2n, c2n, sticky?.bool(3), sticky?.bool(4));
          stack.push(from === to && r1n !== null && c1n !== null ? `${sheet}${from}` : `${sheet}${from}:${to}`);
          break;
        }
        const rowPart = node.msg(27);
        const colPart = node.msg(26);
        if (!rowPart && !colPart) throw UNREAD;
        const r = rowPart ? (rowPart.bool(2) ? rowPart.sint(1) : row + rowPart.sint(1)) : null;
        const c = colPart ? (colPart.bool(2) ? colPart.sint(1) : col + colPart.sint(1)) : null;
        check(r, c);
        const at = place(r, c, rowPart?.bool(2), colPart?.bool(2));
        stack.push(r === null || c === null ? `${sheet}${at}:${at}` : `${sheet}${at}`);
        break;
      }
      default: throw UNREAD;
    }
  }
  if (stack.length !== 1) throw UNREAD;
  return stack[0];
}

/** A table's number as Numbers writes it in references, whichever of its two layouts it has. */
function cfUuid(m) {
  if (!m) return null;
  const raw = m.raw(1);
  if (raw && raw.length === 16) {
    let n = 0n;
    for (let i = 15; i >= 0; i -= 1) n = (n << 8n) | BigInt(raw[i]);
    return n.toString(16);
  }
  return ((BigInt(m.int(5)) << 96n) | (BigInt(m.int(4)) << 64n) | (BigInt(m.int(3)) << 32n) | BigInt(m.int(2))).toString(16);
}

/** An int32 field, which protocol buffers write as ten bytes when it is negative. */
const signed32 = (v) => (v >= 2 ** 31 ? -1 : v);

const uuidOf = (m) => (m ? ((m.big(2) << 64n) | m.big(1)).toString(16) : null);

// Looks

const ALIGN = ['left', 'right', 'center', 'justify'];
const VALIGN = ['top', 'center', 'bottom'];

function colorOf(m) {
  if (!m) return null;
  let r; let g; let b;
  if (m.int(1) === 3) r = g = b = m.float(11);
  else if (m.int(1) === 2) {
    const k = m.float(10);
    [r, g, b] = [m.float(7), m.float(8), m.float(9)].map((v) => (1 - v) * (1 - k));
  } else [r, g, b] = [m.float(3), m.float(4), m.float(5)];
  if (m.has(6) && m.float(6) < 0.05) return null;
  return `#${[r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

function strokeOf(m) {
  if (!m || !m.has(2)) return null;
  const width = m.float(2);
  if (width <= 0) return null;
  // A pattern of dashes, a solid line, or none.
  const pattern = m.msg(6)?.int(1) ?? 1;
  if (pattern === 2) return null;
  const style = pattern === 0 ? 'dashed' : width <= 1 ? 'thin' : width <= 2.5 ? 'medium' : 'thick';
  return borderFromXlsx(style, colorOf(m.msg(1)) ?? '#000000');
}

// The document

/**
 * @param {import('../package.js').Package} pkg
 * @returns {Promise<{document: object, losses: Losses}>}
 */
export async function readNumbers(pkg) {
  if (pkg.names.some((n) => /^\.iwpv2$|\.iwph$/i.test(n))) throw new Error('This Numbers file is protected with a password, which GRT does not open');
  const losses = new Losses();
  if (pkg.damage) losses.add('The file was damaged, and only what could still be read was opened');
  if (!pkg.names.some((n) => /^Index\/Document\.iwa$/i.test(n))) {
    if (pkg.has('Index.zip')) throw new Error('This Numbers file keeps its tables in a way GRT does not read yet');
    // Numbers 2008 and 2009 kept the document as XML, sometimes compressed.
    const xml = pkg.has('index.xml') ? pkg.bytes('index.xml') : pkg.has('index.xml.gz') ? await gunzip(pkg.bytes('index.xml.gz'), MAX_UNPACKED) : null;
    if (!xml) throw new Error('This is not a Numbers document GRT can read');
    const { sheets, styles } = readNumbersXml(new TextDecoder('utf-8').decode(xml), losses);
    if (sheets.length === 0) {
      losses.add('Sheets with no tables, left out');
      sheets.push({ name: 'Sheet 1', cells: {}, cols: {}, rows: {}, frozen: null });
    }
    return { document: { version: 1, type: 'grid', sheets, styles, charts: [] }, losses };
  }
  const objects = readArchive(pkg, 'Numbers');
  const cache = new Map();
  const get = (id, ...types) => {
    if (id === null || id === undefined) return null;
    const found = objects.get(id);
    if (!found || (types.length && !types.includes(found.type))) return null;
    if (!cache.has(id)) cache.set(id, new Proto(found.bytes));
    return cache.get(id);
  };

  const documentId = objects.get(1)?.type === 1 ? 1 : [...objects].find(([, o]) => o.type === 1)?.[0];
  const doc = get(documentId, 1);
  if (!doc) throw damaged('document');

  // Tables by the numbers their references use, through the owners Numbers ties them to.
  const ownerBase = new Map();
  for (const [id, o] of objects) {
    if (o.type !== 4008) continue;
    const dep = get(id);
    if (dep.int(3) === 35) ownerBase.set(uuidOf(dep.msg(1)), uuidOf(dep.msg(12)));
  }

  const tables = [];
  const names = new Set();
  for (const sheetId of doc.refs(1)) {
    const sheet = get(sheetId, 2);
    if (!sheet) continue;
    const sheetName = sheet.str(1, 'Sheet');
    for (const drawable of sheet.refs(2)) {
      const info = get(drawable, 6000);
      if (!info) {
        if (objects.has(drawable)) losses.add('Charts, pictures and shapes of Numbers files, left out');
        continue;
      }
      const model = get(info.ref(2), 6001);
      if (!model) continue;
      let name = `${sheetName}_${model.str(8, 'Table')}`;
      for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${sheetName}_${model.str(8, 'Table')} ${n}`;
      names.add(name.toLowerCase());
      const haunted = uuidOf(model.msg(84)?.msg(1));
      tables.push({ name, model, base: haunted ? ownerBase.get(haunted) ?? null : null, hidden: false });
    }
  }
  const tableByUuid = (uuid) => tables.find((t) => t.base && t.base === uuid)?.name ?? null;

  const looks = new Map();
  const styles = {};
  const styleName = (look) => {
    const key = JSON.stringify(look);
    if (!looks.has(key)) {
      const name = `numbers-${looks.size + 1}`;
      looks.set(key, name);
      styles[name] = look;
    }
    return looks.get(key);
  };
  const state = { styleOnly: 0 };
  const sheets = tables.map((table) => readTable(table, { get, losses, tableByUuid, styleName, state }));
  if (sheets.length === 0) {
    losses.add('Sheets with no tables, left out');
    sheets.push({ name: 'Sheet 1', cells: {}, cols: {}, rows: {}, frozen: null });
  }
  return { document: { version: 1, type: 'grid', sheets, styles, charts: [] }, losses };
}

/**
 * A table of another iWork document, Pages or Keynote, read as Numbers reads its own.
 * @param {(id: number, ...types: number[]) => Proto|null} get the document's objects
 * @param {number} infoId the table's drawable
 * @param {Losses} losses
 * @returns {{sheet: object, styles: object}|null}
 */
export function readIwaTable(get, infoId, losses) {
  const model = get(get(infoId, 6000)?.ref(2), 6001);
  if (!model) return null;
  const styles = {};
  const looks = new Map();
  const styleName = (look) => {
    const key = JSON.stringify(look);
    if (!looks.has(key)) {
      looks.set(key, `numbers-${looks.size + 1}`);
      styles[looks.get(key)] = look;
    }
    return looks.get(key);
  };
  const sheet = readTable({ name: model.str(8, 'Table'), model, base: null, hidden: false }, { get, losses, tableByUuid: () => null, styleName, state: { styleOnly: 0 } });
  return { sheet: { ...sheet, rowCount: Math.min(model.int(6), ROWS), colCount: Math.min(model.int(7), COLS), headerRows: model.int(9) }, styles };
}

/** One table, as a sheet of its own. */
function readTable(table, ctx) {
  const { get, losses } = ctx;
  const model = table.model;
  const store = model.msg(4);
  if (!store) throw damaged('table');
  const rowCount = Math.min(model.int(6), ROWS);
  const colCount = Math.min(model.int(7), COLS);
  if (model.int(6) > ROWS || model.int(7) > COLS) losses.add('Rows and columns past the last of a sheet, left out');
  const headerRows = model.int(9);
  const headerCols = model.int(10);
  const footerRows = model.int(11);

  const lists = new Map();
  const list = (field) => {
    if (lists.has(field)) return lists.get(field);
    const entries = new Map();
    const owner = get(store.ref(field), 6005, 6201);
    if (owner) {
      const add = (m) => { for (const e of m.msgs(3)) entries.set(e.int(1), e); };
      add(owner);
      for (const id of owner.refs(4)) { const segment = get(id, 6011); if (segment) add(segment); }
    }
    lists.set(field, entries);
    return entries;
  };

  // Looks: the table's own style for each part, then the cell's.
  const styleOfEntry = (key, kinds) => {
    const entry = list(5).get(key);
    const ref = entry?.ref(4);
    return ref !== null && ref !== undefined && get(ref, ...kinds) ? ref : null;
  };
  const partStyles = (r, c) => {
    if (r < headerRows) return [model.ref(19), model.ref(25)];
    if (footerRows && r >= model.int(6) - footerRows) return [model.ref(21), model.ref(27)];
    if (c < headerCols) return [model.ref(20), model.ref(26)];
    return [model.ref(18), model.ref(24)];
  };
  // Every other row of the body takes the table's band colour, under any fill of the cell's own.
  const tableProp = (id, field, depth = 0) => {
    const style = get(id, 6003);
    if (!style || depth > 32) return null;
    const props = style.msg(11);
    if (props?.has(field)) return props;
    const parent = style.msg(1)?.ref(3);
    return parent !== null && parent !== id ? tableProp(parent, field, depth + 1) : null;
  };
  const band = tableProp(model.ref(3), 1)?.bool(1) ? colorOf(tableProp(model.ref(3), 2)?.msg(2)?.msg(1)) : null;

  // Lines drawn on single cells, kept beside the table in layers, the later over the earlier.
  const lines = new Map();
  const sidecar = get(model.ref(49), 6305);
  const layers = [[6, 'top', true], [7, 'bottom', true], [4, 'left', false], [5, 'right', false]];
  const runs = [];
  for (const [field, side, isRow] of layers) {
    for (const id of sidecar?.refs(field) ?? []) {
      const layer = get(id, 6306);
      if (!layer) continue;
      const index = layer.int(1);
      for (const run of layer.msgs(2)) runs.push({ side, isRow, index, from: signed32(run.int(1)), length: Math.min(run.int(2), 65_536), stroke: run.msg(3), order: run.int(4) });
    }
  }
  runs.sort((a, b) => a.order - b.order);
  for (const run of runs) {
    const line = strokeOf(run.stroke);
    for (let k = Math.max(0, run.from); k < run.from + run.length && lines.size < MAX_STYLE_ONLY; k += 1) {
      const at = run.isRow ? `${run.index},${k}` : `${k},${run.index}`;
      const sides = lines.get(at) ?? {};
      if (line) sides[run.side] = line;
      else delete sides[run.side];
      lines.set(at, sides);
    }
  }
  const lookOf = (r, c, cell) => {
    const [cellPart, textPart] = partStyles(r, c);
    const banded = band && r >= headerRows && c >= headerCols && (r - headerRows) % 2 === 1 && !(footerRows && r >= model.int(6) - footerRows);
    const look = {
      ...cellLook(cellPart), ...(banded ? { bg: band } : {}), ...cellLook(cell?.cellStyle !== undefined ? styleOfEntry(cell.cellStyle, [6004]) : null),
      ...textLook(textPart), ...textLook(cell?.textStyle !== undefined ? styleOfEntry(cell.textStyle, [2022, 2021]) : null),
    };
    const drawn = lines.get(`${r},${c}`);
    if (drawn) look.borders = { ...(look.borders ?? {}), ...drawn };
    for (const key of Object.keys(look)) if (look[key] === null || look[key] === undefined || look[key] === false) delete look[key];
    if (look.color === '#000000') delete look.color;
    if (look.bg === '#ffffff') delete look.bg;
    return look;
  };
  const cellLook = (id) => (id === null || id === undefined ? {} : cellProps(id));
  const textLook = (id) => (id === null || id === undefined ? {} : textProps(id));
  const cellProps = (id, depth = 0) => propsOf(id, depth, 'cell');
  const textProps = (id, depth = 0) => propsOf(id, depth, 'text');
  const propsCache = new Map();
  const propsOf = (id, depth, kind) => {
    const key = `${kind}:${id}`;
    if (propsCache.has(key)) return propsCache.get(key);
    const style = kind === 'cell' ? get(id, 6004) : get(id, 2022, 2021);
    let props = {};
    if (style && depth < 32) {
      const parent = style.msg(1)?.ref(3);
      if (parent !== null && parent !== undefined && parent !== id) props = { ...propsOf(parent, depth + 1, kind) };
      if (kind === 'cell') {
        const cell = style.msg(11);
        if (cell) {
          const fill = cell.msg(1);
          if (fill) props.bg = colorOf(fill.msg(1));
          if (cell.has(3)) props.wrap = cell.bool(3);
          if (cell.has(8)) props.valign = VALIGN[cell.int(8)] ?? null;
          const borders = { ...(props.borders ?? {}) };
          [[10, 'top'], [11, 'right'], [12, 'bottom'], [13, 'left']].forEach(([n, side]) => {
            if (!cell.has(n)) return;
            const line = strokeOf(cell.msg(n));
            if (line) borders[side] = line;
            else delete borders[side];
          });
          if (Object.keys(borders).length) props.borders = borders;
          else delete props.borders;
        }
      } else {
        const chars = style.msg(11);
        if (chars) {
          if (chars.has(1)) props.bold = chars.bool(1);
          if (chars.has(2)) props.italic = chars.bool(2);
          if (chars.has(3)) props.size = Math.round(chars.float(3) * 10) / 10;
          if (chars.has(5)) props.font = chars.str(5);
          if (chars.has(7)) props.color = colorOf(chars.msg(7));
          if (chars.has(11)) props.underline = chars.int(11) === 1;
          if (chars.has(12)) props.strike = chars.int(12) === 1;
        }
        const para = style.msg(12);
        if (para?.has(1)) props.align = ALIGN[para.int(1)] ?? null;
      }
    }
    propsCache.set(key, props);
    return props;
  };

  const formats = new Map();
  const formatFor = (key) => {
    if (formats.has(key)) return formats.get(key);
    const entry = list(22).get(key) ?? list(11).get(key);
    const format = formatOf(entry?.msg(6), losses);
    formats.set(key, format);
    return format;
  };

  const cells = {};
  const put = (r, c, out) => { cells[`${r},${c}`] = out; };
  const seen = new Set();
  let preBnc = false;
  const tileStore = store.msg(3);
  const tileSize = tileStore?.int(2) || 256;
  for (const tileRef of tileStore?.msgs(1) ?? []) {
    const tile = get(tileRef.ref(2), 6002);
    if (!tile) continue;
    const base = tileRef.int(1) * tileSize;
    for (const info of tile.msgs(5)) {
      const r = base + info.int(1);
      if (r >= rowCount) continue;
      const buffer = info.raw(6);
      const offsets = info.raw(7);
      if (!buffer || !offsets) {
        if (info.raw(3)?.length) preBnc = true;
        continue;
      }
      const wide = info.bool(8);
      const view = new DataView(offsets.buffer, offsets.byteOffset, offsets.length);
      const count = Math.min(offsets.length >> 1, colCount);
      const starts = [];
      for (let c = 0; c < count; c += 1) {
        const o = view.getInt16(c * 2, true);
        starts.push(o < 0 ? -1 : wide ? o * 4 : o);
      }
      for (let c = 0; c < count; c += 1) {
        if (starts[c] < 0) continue;
        let end = buffer.length;
        for (let k = c + 1; k < (offsets.length >> 1); k += 1) {
          const o = view.getInt16(k * 2, true);
          if (o >= 0) { end = wide ? o * 4 : o; break; }
        }
        if (starts[c] >= end || end > buffer.length) continue;
        let cell;
        try {
          cell = readCell(buffer.subarray(starts[c], end));
        } catch {
          losses.add('Cells too short to read, left out');
          continue;
        }
        if (!cell) {
          losses.add('Cells of a kind GRT does not read, left out');
          continue;
        }
        seen.add(`${r},${c}`);
        put(r, c, valueOf(cell, r, c));
      }
    }
  }
  if (preBnc) losses.add('Tables saved by Numbers before version 6, left empty');

  function valueOf(cell, r, c) {
    const out = {};
    let format = null;
    switch (cell.type) {
      case 2: out.v = cell.decimal ?? cell.double ?? 0; if (cell.numberFormat !== undefined) format = formatFor(cell.numberFormat); break;
      case 10: out.v = cell.decimal ?? cell.double ?? 0; format = cell.currencyFormat !== undefined ? formatFor(cell.currencyFormat) : '[$$]#,##0.00'; break;
      case 3: out.v = list(4).get(cell.string)?.str(3) ?? ''; break;
      case 5: {
        out.v = EPOCH_2001 + (cell.seconds ?? 0) / DAY;
        format = cell.dateFormat !== undefined ? formatFor(cell.dateFormat) : null;
        if (!format) format = Number.isInteger(Math.round(out.v * DAY) / DAY) ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss';
        break;
      }
      case 6: out.v = (cell.double ?? 0) > 0; break;
      case 7: out.v = (cell.double ?? 0) / DAY; format = (cell.durationFormat !== undefined ? formatFor(cell.durationFormat) : null) ?? '[h]:mm:ss'; break;
      case 8: out.v = '#VALUE!'; break;
      case 9: out.v = richText(cell.rich); break;
      default: break;
    }
    if (typeof out.v === 'number' && !Number.isFinite(out.v)) out.v = '#NUM!';
    if (out.v === '') delete out.v;
    if (cell.formula !== undefined) {
      const entry = list(6).get(cell.formula);
      const nodes = entry?.msg(5)?.msg(1)?.msgs(1);
      if (!nodes) losses.add(UNREAD);
      else {
        try {
          out.f = fromExcelFormula(formulaText(nodes, r, c, { tableByUuid: ctx.tableByUuid, sheetName: table.name }));
          out.i = 1;
        } catch (why) {
          if (typeof why !== 'string') throw why;
          losses.add(why);
        }
      }
    }
    if (cell.comment !== undefined) {
      const note = get(list(19).get(cell.comment)?.ref(10), 3056);
      const text = note?.str(1).replace(/\n+$/, '').slice(0, NOTE_LIMIT);
      if (text) {
        out.n = text;
        if (note.has(3)) losses.add('Names and dates on comments, left out');
      }
    }
    const look = lookOf(r, c, cell);
    if (format) look.format = format;
    if (Object.keys(look).length) out.s = ctx.styleName(look);
    return out;
  }

  function richText(key) {
    const payload = get(list(17).get(key)?.ref(9), 6218);
    const storage = get(payload?.ref(1), 2001, 2005);
    if (!storage) return '';
    const text = storage.msgs(3).length ? storage.fields.get(3).map(([, s, e]) => utf8.decode(storage.bytes.subarray(s, e))).join('') : '';
    return text.replace(/\u2029/g, '\n').replace(/[\ufffc\u2028]/g, (m) => (m === '\u2028' ? '\n' : '')).replace(/\n+$/, '');
  }

  // Empty cells take the table's looks where those show, a fill or a line; the body only when it has one.
  const showing = (look) => look.bg || look.borders;
  const body = band || showing(lookOf(headerRows, headerCols, null));
  const dress = (r, c) => {
    if (seen.has(`${r},${c}`) || ctx.state.styleOnly >= MAX_STYLE_ONLY) return;
    const look = lookOf(r, c, null);
    if (!showing(look)) return;
    put(r, c, { s: ctx.styleName(look) });
    seen.add(`${r},${c}`);
    ctx.state.styleOnly += 1;
  };
  for (const at of lines.keys()) {
    const [r, c] = at.split(',').map(Number);
    if (r < rowCount && c < colCount) dress(r, c);
  }
  for (let r = 0; r < rowCount && ctx.state.styleOnly < MAX_STYLE_ONLY; r += 1) {
    const whole = body || r < headerRows || (footerRows && r >= model.int(6) - footerRows);
    for (let c = 0; c < (whole ? colCount : Math.min(headerCols, colCount)); c += 1) dress(r, c);
  }
  for (const [at, cell] of Object.entries(cells)) if (Object.keys(cell).length === 0) delete cells[at];

  // Sizes: the table's own for every row and column, then the ones set by hand.
  const rows = {};
  const cols = {};
  const defaultHeight = Math.round(model.float(16, 20) * PX_PER_PT);
  const defaultWidth = Math.round(model.float(17, 98) * PX_PER_PT);
  const headers = (bucketIds) => {
    const out = new Map();
    for (const id of bucketIds) {
      for (const h of get(id, 6006)?.msgs(2) ?? []) out.set(h.int(1), { size: h.float(2), hidden: h.int(3) !== 0 });
    }
    return out;
  };
  const rowHeaders = headers(store.msg(1)?.refs(2) ?? []);
  const colHeaders = headers([store.ref(2)]);
  for (let r = 0; r < Math.min(rowCount, 65_536); r += 1) {
    const h = rowHeaders.get(r);
    const px = h?.size ? Math.round(h.size * PX_PER_PT) : defaultHeight;
    if (Math.abs(px - DEFAULT_HEIGHT) > 1) rows[r] = { h: px };
    if (h?.hidden) rows[r] = { ...(rows[r] ?? {}), hidden: true };
  }
  for (let c = 0; c < Math.min(colCount, 1024); c += 1) {
    const h = colHeaders.get(c);
    const px = h?.size ? Math.round(h.size * PX_PER_PT) : defaultWidth;
    if (Math.abs(px - DEFAULT_WIDTH) > 1) cols[c] = { w: px };
    if (h?.hidden) cols[c] = { ...(cols[c] ?? {}), hidden: true };
  }

  const merges = [];
  for (const range of get(store.ref(13), 6144)?.msgs(1) ?? []) {
    const origin = range.msg(1)?.int(1) ?? 0;
    const size = range.msg(2)?.int(1) ?? 0;
    const top = origin & 0xffff;
    const left = origin >>> 16;
    const bottom = top + (size & 0xffff) - 1;
    const right = left + (size >>> 16) - 1;
    if (bottom > top || right > left) merges.push({ top, left, bottom: Math.min(bottom, ROWS - 1), right: Math.min(right, COLS - 1) });
  }

  const frozenRows = model.bool(12) ? headerRows : 0;
  const frozenCols = model.bool(13) ? headerCols : 0;
  return {
    name: table.name, cells, cols, rows, frozen: frozenRows || frozenCols ? { rows: frozenRows, cols: frozenCols } : null,
    ...(merges.length ? { merges: merges.slice(0, 65_536) } : {}),
  };
}
