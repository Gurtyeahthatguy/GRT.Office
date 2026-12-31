/** dBASE tables: a header of fields, then fixed-width records, read into one sheet with the field names on top. */

import { Losses } from '../losses.js';
import { decodeLegacy, decodeWith, encodeWith, firstSheet, oneSheet, isDateFormat, serialOf, dateOf, ROWS } from './flat-sheet.js';

// The code page each language driver byte names, as LibreOffice's dBASE driver reads it.
const CODE_PAGES = {
  0x01: 'ibm437', 0x02: 'ibm850', 0x03: 'windows-1252', 0x04: 'macintosh', 0x57: 'windows-1252', 0x58: 'windows-1252', 0x59: 'windows-1252',
  0x65: 'ibm866', 0x7a: 'gbk', 0x7b: 'shift_jis', 0x7c: 'windows-874', 0x7d: 'windows-1255', 0x7e: 'windows-1256', 0x78: 'big5', 0x79: 'euc-kr',
  0x96: 'x-mac-cyrillic', 0xc8: 'windows-1250', 0xc9: 'windows-1251', 0xca: 'windows-1254', 0xcb: 'windows-1253', 0xcc: 'windows-1257',
};
const DATE_FORMAT = 'YYYY-MM-DD';
const DATE_TIME_FORMAT = 'YYYY-MM-DD HH:MM:SS';
const JULIAN_1899_12_30 = 2415019;
const MAX_FIELDS = 255;

/** dBASE 7's sortable eight bytes back to a double: the sign bit set for positives, every bit turned for negatives. */
function sortableDouble(bytes) {
  const b = Uint8Array.from(bytes);
  if (b[0] & 0x80) b[0] &= 0x7f;
  else for (let i = 0; i < 8; i += 1) b[i] = ~b[i] & 0xff;
  return new DataView(b.buffer).getFloat64(0, false);
}

/** Reads a dBASE or FoxPro table. */
export function readDbase(bytes, { name = 'Sheet1' } = {}) {
  if (bytes.length < 33) throw new Error('This is not a dBASE table');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[0];
  const level7 = (version & 0x07) === 4;
  const fox = [0x30, 0x31, 0x32, 0xf5, 0xfb].includes(version);
  const records = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);
  if (headerLength < 33 || recordLength < 1 || headerLength > bytes.length) throw new Error('This is not a dBASE table');
  const label = CODE_PAGES[bytes[29]] ?? null;
  const decode = (slice) => (label ? decodeWith(slice, label) : decodeLegacy(slice, 'ibm850'));
  const losses = new Losses();

  // The field descriptors, 32 bytes each, or 48 in dBASE 7, up to the 0x0D that ends them.
  const fields = [];
  const size = level7 ? 48 : 32;
  let offset = 1;
  for (let at = level7 ? 68 : 32; at + size <= headerLength && bytes[at] !== 0x0d; at += size) {
    const nameBytes = bytes.subarray(at, at + (level7 ? 32 : 11));
    const end = nameBytes.indexOf(0);
    const field = {
      name: decode(nameBytes.subarray(0, end < 0 ? nameBytes.length : end)).trim(),
      type: String.fromCharCode(bytes[at + (level7 ? 32 : 11)]),
      length: bytes[at + (level7 ? 33 : 16)],
      decimals: bytes[at + (level7 ? 34 : 17)],
      flags: level7 ? 0 : bytes[at + 18],
      offset,
    };
    // FoxPro's character fields longer than 255 keep the high byte of their length in the decimals.
    if (field.type === 'C' && !level7 && fox) field.length += field.decimals * 256;
    offset += field.length;
    fields.push(field);
  }
  if (!fields.length) throw new Error('This dBASE table has no fields');
  const shown = fields.filter((f) => f.type !== '0' && !(f.flags & 0x01));
  if (shown.length > MAX_FIELDS) losses.add('Fields past the 255th', shown.length - MAX_FIELDS);
  const kept = shown.slice(0, MAX_FIELDS);

  const cells = {};
  const styles = {};
  // The field names head the columns with their types, as Calc shows them, so the table is written back the same.
  const spec = (f) => ({ C: `,C,${f.length}`, N: `,N,${f.length},${f.decimals}`, F: `,F,${f.length},${f.decimals}`, D: ',D', L: ',L' }[f.type] ?? '');
  kept.forEach((f, c) => { cells[`0,${c}`] = { v: `${f.name}${spec(f)}` }; });
  const dateStyle = () => { styles['dbase-date'] = { format: DATE_FORMAT }; return 'dbase-date'; };
  const timeStyle = () => { styles['dbase-time'] = { format: DATE_TIME_FORMAT }; return 'dbase-time'; };
  let row = 1;
  let deleted = 0;
  const count = Math.min(records, Math.floor((bytes.length - headerLength) / recordLength));
  if (count < records) losses.add('Records past the end of the file, which was cut short');
  for (let r = 0; r < count; r += 1) {
    const start = headerLength + r * recordLength;
    if (bytes[start] === 0x2a) { deleted += 1; continue; }
    if (row >= ROWS) { losses.add('Records past the last row'); break; }
    kept.forEach((f, c) => {
      const raw = bytes.subarray(start + f.offset, start + f.offset + f.length);
      const text = () => decode(raw);
      const cell = {};
      switch (f.type) {
        case 'C': case 'V': case 'W': { const s = text().replace(/[\s\0]+$/, ''); if (s) cell.v = s; break; }
        case 'N': case 'F': {
          const s = text().trim();
          if (s && Number.isFinite(Number(s))) cell.v = Number(s);
          break;
        }
        case 'L': { const s = text().trim().toUpperCase(); if ('TY'.includes(s) && s) cell.v = true; else if ('FN'.includes(s) && s) cell.v = false; break; }
        case 'D': {
          const m = /^(\d{4})(\d{2})(\d{2})$/.exec(text().trim());
          if (m && Number(m[1]) > 0) { cell.v = serialOf(+m[1], +m[2], +m[3]); cell.s = dateStyle(); }
          break;
        }
        case 'I': if (f.length === 4) cell.v = new DataView(raw.buffer, raw.byteOffset, 4).getInt32(0, true); break;
        case '+': if (f.length === 4) cell.v = (new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, false) ^ 0x80000000) | 0; break;
        case 'Y': if (f.length === 8) cell.v = Number(new DataView(raw.buffer, raw.byteOffset, 8).getBigInt64(0, true)) / 10000; break;
        case 'B': case 'O':
          if (f.length === 8 && (fox || f.type === 'O')) cell.v = f.type === 'O' ? sortableDouble(raw) : new DataView(raw.buffer, raw.byteOffset, 8).getFloat64(0, true);
          else losses.add('Memo fields, kept in a separate file that was not read');
          break;
        case 'T': case '@': {
          if (f.length !== 8) break;
          const dv = new DataView(raw.buffer, raw.byteOffset, 8);
          if (f.type === 'T') {
            const day = dv.getInt32(0, true);
            if (day > 0) { cell.v = day - JULIAN_1899_12_30 + dv.getInt32(4, true) / 86400000; cell.s = timeStyle(); }
          } else {
            const ms = sortableDouble(raw);
            if (ms > 0) { cell.v = ms / 86400000 - JULIAN_1899_12_30; cell.s = timeStyle(); }
          }
          break;
        }
        case 'M': if (text().trim()) losses.add('Memo fields, kept in a separate file that was not read'); break;
        default: losses.add(`Fields of type ${f.type}, left out`);
      }
      if (typeof cell.v === 'number' && !Number.isFinite(cell.v)) delete cell.v;
      if ('v' in cell) cells[`${row},${c}`] = cell;
    });
    row += 1;
  }
  losses.add('Records marked as deleted, left out', deleted);
  return { document: oneSheet(name, cells, styles), losses };
}

/** Decimals a number needs, to fifteen significant digits. */
function decimalsOf(v) {
  const text = String(Number(v.toPrecision(15)));
  if (/e-/.test(text)) return 15;
  return text.includes('.') ? text.split('.')[1].length : 0;
}

/** Writes the first sheet as a dBASE III table: the first row names the fields, the rows under it are the records. */
export function writeDbase(document) {
  const losses = new Losses();
  const { rows, cols, at, formatOf } = firstSheet(document, losses, 'dBASE');
  const width = Math.min(cols, MAX_FIELDS);
  if (cols > MAX_FIELDS) losses.add('Columns past the 255th, which a dBASE table cannot hold', cols - MAX_FIELDS);
  const values = (c) => Array.from({ length: Math.max(0, rows - 1) }, (_, i) => at(i + 1, c));
  // Text goes out in DOS code page 850, which Calc reads and writes unless told otherwise, or in UTF-8 when it does not fit.
  let utf8 = false;
  for (let r = 0; r < rows && !utf8; r += 1) for (let c = 0; c < width && !utf8; c += 1) {
    const v = at(r, c)?.v;
    if (typeof v === 'string' && encodeWith(v, 'ibm850').missing) utf8 = true;
  }
  const encode = (s) => (utf8 ? new TextEncoder().encode(s) : encodeWith(s, 'ibm850').bytes);
  if (utf8) losses.add('Text outside DOS code page 850, written as UTF-8, which Calc and older dBASE programs read only when told');

  const used = new Set();
  let formulas = 0;
  const fields = [];
  for (let c = 0; c < width; c += 1) {
    const head = at(0, c)?.v;
    // Calc's way of naming a field's type in its header, NAME,N,12,3, is followed.
    const typed = typeof head === 'string' ? /^(.+?),([CNDLF])(?:,(\d+)(?:,(\d+))?)?$/i.exec(head.trim()) : null;
    let name = String(typed ? typed[1] : head ?? '').toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 10);
    if (!/^[A-Z]/.test(name)) name = `F${c + 1}${name}`.slice(0, 10);
    for (let n = 2; used.has(name); n += 1) name = `${name.slice(0, 10 - String(n).length - 1)}_${n}`;
    used.add(name);
    const column = values(c);
    for (const cell of column) if (cell?.f) formulas += 1;
    const present = column.filter((cell) => cell && cell.v !== null && cell.v !== undefined && cell.v !== '');
    let type = 'C';
    if (typed) type = typed[2].toUpperCase();
    else if (present.length && present.every((cell) => typeof cell.v === 'boolean')) type = 'L';
    else if (present.length && present.every((cell) => typeof cell.v === 'number' && Number.isFinite(cell.v) && isDateFormat(formatOf(cell)))) type = 'D';
    else if (present.length && present.every((cell) => typeof cell.v === 'number' && Number.isFinite(cell.v))) type = 'N';
    let length = 1;
    let decimals = 0;
    if (type === 'L') length = 1;
    else if (type === 'D') length = 8;
    else if (type === 'N' || type === 'F') {
      decimals = typed?.[4] !== undefined ? Number(typed[4]) : Math.min(15, Math.max(0, ...present.map((cell) => decimalsOf(cell.v))));
      length = typed?.[3] ? Number(typed[3]) : Math.max(1, ...present.map((cell) => cell.v.toFixed(decimals).length));
      if (length > 20) {
        type = 'C';
        decimals = 0;
        losses.add('Numbers too long for a dBASE number field, written as text');
      }
    }
    if (type === 'C') {
      const longest = Math.max(1, ...present.map((cell) => encode(String(cell.v)).length));
      length = typed?.[3] ? Number(typed[3]) : Math.min(254, longest);
      if (longest > length) losses.add('Text longer than its dBASE field, cut short');
    }
    fields.push({ name, type, length: Math.min(254, Math.max(1, length)), decimals, column });
  }
  if (!fields.length) fields.push({ name: 'F1', type: 'C', length: 1, decimals: 0, column: values(0) });

  const recordLength = 1 + fields.reduce((sum, f) => sum + f.length, 0);
  const headerLength = 32 + 32 * fields.length + 1;
  const count = Math.max(0, rows - 1);
  const out = new Uint8Array(headerLength + count * recordLength + 1);
  const view = new DataView(out.buffer);
  out[0] = 0x03;
  // GRT writes no date of its own: the header's date of last change is 1 January 1970.
  out.set([70, 1, 1], 1);
  view.setUint32(4, count, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  out[29] = utf8 ? 0x00 : 0x02;
  fields.forEach((f, i) => {
    const at = 32 + 32 * i;
    out.set(new TextEncoder().encode(f.name), at);
    out[at + 11] = f.type.charCodeAt(0);
    out[at + 16] = f.length;
    out[at + 17] = f.decimals;
  });
  out[headerLength - 1] = 0x0d;
  out.fill(0x20, headerLength, headerLength + count * recordLength);
  let tooLong = 0;
  for (let r = 0; r < count; r += 1) {
    let at = headerLength + r * recordLength + 1;
    for (const f of fields) {
      const v = f.column[r]?.v;
      let text = '';
      if (v !== null && v !== undefined && v !== '') {
        if (f.type === 'L') text = v === true || v === 1 ? 'T' : v === false || v === 0 ? 'F' : '?';
        else if (f.type === 'D' && typeof v === 'number') text = dateOf(v).map((n, k) => String(n).padStart(k ? 2 : 4, '0')).join('');
        else if ((f.type === 'N' || f.type === 'F') && typeof v === 'number') {
          text = v.toFixed(f.decimals).padStart(f.length, ' ');
          if (text.length > f.length) { text = ''; tooLong += 1; }
        }
        else text = String(v);
      }
      const whole = encode(text);
      let end = Math.min(whole.length, f.length);
      // A UTF-8 character is never cut in half.
      if (utf8 && end < whole.length) while (end > 0 && (whole[end] & 0xc0) === 0x80) end -= 1;
      out.set(whole.subarray(0, end), at);
      at += f.length;
    }
  }
  out[out.length - 1] = 0x1a;
  losses.add('Numbers too long for the field their header names, left out', tooLong);
  losses.add('Formulas, which a dBASE table keeps as their results', formulas);
  return { bytes: out, losses };
}
