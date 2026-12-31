/** Quattro Pro notebooks, read only: those for Windows (.wb1, .wb2) with their pages as sheets, values, labels, looks and the results of formulas, those for DOS (.wq1, .wq2) through the Lotus reader. */

import { Losses } from '../losses.js';
import { columnLetters } from './formulas.js';
import { ROWS, COLS, MAX_CELLS, decodeWith } from './flat-sheet.js';
import { lotusKind, readLotus } from './lotus.js';

export const QUATTRO_EXTENSIONS = ['wb1', 'wb2', 'wq1', 'wq2'];

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_RECORDS = 4_000_000;
const MAX_SHEETS = 256;
const NOT_QUATTRO = 'This is not a Quattro Pro notebook';

const HORIZONTAL = { 1: 'left', 2: 'center', 3: 'right', 4: 'justify' };
const VERTICAL = { 0x08: 'middle', 0x10: 'top' };

/** Text in Windows Western, up to its NUL. */
function text(data, from, to = data.length) {
  let end = from;
  while (end < to && data[end] !== 0) end += 1;
  return decodeWith(data.subarray(from, end), 'windows-1252');
}

/** Reads a Quattro Pro notebook into a Grid document; a DOS one goes to the Lotus reader, whose records it keeps. */
export function readQuattro(bytes, { name = 'Sheet1' } = {}) {
  if (bytes.length > MAX_BYTES) throw new Error('This file is too large to be a Quattro Pro notebook');
  if (lotusKind(bytes)) return readLotus(bytes, { name });
  if (bytes.length < 6 || bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 2 || bytes[3] !== 0) throw new Error(NOT_QUATTRO);
  const losses = new Losses();
  const sheets = [];
  const styles = {};
  const attributes = [null];
  const fonts = [null];
  let sheet = null;
  let count = 0;
  let formulas = 0;
  let records = 0;
  let complete = false;
  let full = false;

  const styleOf = (index) => {
    const id = `qpro-${index}`;
    if (styles[id] !== undefined) return styles[id] ? id : null;
    const attribute = attributes[index];
    const look = {};
    if (attribute) {
      if (HORIZONTAL[attribute.align & 7]) look.align = HORIZONTAL[attribute.align & 7];
      if (VERTICAL[attribute.align & 0x18]) look.valign = VERTICAL[attribute.align & 0x18];
      if (attribute.align & 0x80) look.wrap = true;
      const font = fonts[attribute.font];
      if (font) {
        if (font.flags & 1) look.bold = true;
        if (font.flags & 2) look.italic = true;
        if (font.flags & 4) look.underline = true;
        if (font.flags & 0x20) look.strike = true;
        if (font.size > 0 && font.size < 410) look.size = font.size;
        if (font.name) look.font = font.name;
      }
    }
    styles[id] = Object.keys(look).length ? look : null;
    return styles[id] ? id : null;
  };

  let at = 0;
  while (at + 4 <= bytes.length) {
    const op = bytes[at] | (bytes[at + 1] << 8);
    const length = bytes[at + 2] | (bytes[at + 3] << 8);
    if (at + 4 + length > bytes.length) break;
    if ((records += 1) > MAX_RECORDS) throw new Error('This notebook has too many records to open');
    const data = bytes.subarray(at + 4, at + 4 + length);
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
    at += 4 + length;
    if (op === 0x0001) { complete = true; break; }
    if (op === 0x00ce && data.length >= 5) attributes.push({ align: data[1], font: data[4] });
    else if (op === 0x00cf && data.length >= 4) fonts.push({ size: v.getUint16(0, true), flags: v.getUint16(2, true), name: text(data, 4, Math.min(data.length, 36)).trim() });
    else if (op === 0x00ca) {
      if (sheets.length >= MAX_SHEETS) { losses.add('Pages past 256, left out'); sheet = null; continue; }
      sheet = { name: columnLetters(sheets.length), cells: {}, cols: {}, rows: {} };
      sheets.push(sheet);
    } else if (op === 0x00cb) sheet = null;
    else if (sheet && op >= 0x000c && op <= 0x0010 && data.length >= 6) {
      const col = data[0];
      const row = v.getUint16(2, true);
      if (row >= ROWS || col >= COLS) continue;
      const key = `${row},${col}`;
      if (!sheet.cells[key]) {
        if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); full = true; break; }
        sheet.cells[key] = {};
      }
      const cell = sheet.cells[key];
      const style = styleOf(v.getUint16(4, true) >> 3);
      if (style) cell.s = style;
      if (op === 0x000d && data.length >= 8) cell.v = v.getInt16(6, true);
      else if (op === 0x000e && data.length >= 14 && Number.isFinite(v.getFloat64(6, true))) cell.v = v.getFloat64(6, true);
      else if (op === 0x000f && data.length >= 7) {
        const value = text(data, 7);
        if (value !== '') cell.v = value;
      } else if (op === 0x0010 && data.length >= 14) {
        if (Number.isFinite(v.getFloat64(6, true))) cell.v = v.getFloat64(6, true);
        formulas += 1;
      }
    }
  }
  if (!sheets.length) throw new Error(NOT_QUATTRO);
  if (!complete && !full) losses.add('The end of the file is missing; what comes before it is kept');
  losses.add('Quattro Pro formulas, kept as their results', formulas);
  for (const id of Object.keys(styles)) if (!styles[id]) delete styles[id];
  if (sheets.length === 1) sheets[0].name = name;
  return { document: { version: 1, type: 'grid', sheets, styles, charts: [] }, losses };
}
