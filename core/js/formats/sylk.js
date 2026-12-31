/** SYLK, the symbolic link format: one sheet as records of a letter and fields split by `;`. */

import { Losses } from '../losses.js';
import { fromOpenFormula, toOpenFormula } from './formulas.js';
import { r1c1ToA1 } from './spreadsheet-2003.js';
import { ROWS, COLS, MAX_CELLS, ERRORS, decodeLegacy, firstSheet, oneSheet } from './flat-sheet.js';

// A line break inside a text, as Excel and LibreOffice write it.
const LF = '\x1b :';
const isBoolean = (code) => /^(BOOLEAN|"TRUE";"TRUE";"FALSE")$/i.test(code ?? '');

/** A record's fields, `;;` standing for a `;` inside one. */
function fields(line) {
  const out = [];
  let current = '';
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] !== ';') { current += line[i]; continue; }
    if (line[i + 1] === ';') { current += ';'; i += 1; continue; }
    out.push(current);
    current = '';
  }
  out.push(current);
  return out;
}

/** Skips a string in formula text, giving the index of its closing quote. */
function stringEnd(text, at) {
  let j = at + 1;
  while (j < text.length && !(text[j] === '"' && text[j + 1] !== '"')) j += text[j] === '"' ? 2 : 1;
  return j;
}

const NAME = String.raw`'(?:[^']|'')*'|[A-Za-z_]\w*`;
const SHEET_REF = new RegExp(String.raw`^\$?(${NAME})\.(\$?[A-Za-z]{1,3}\$?\d+)(?::(?:\$?(${NAME})\.)?(\$?[A-Za-z]{1,3}\$?\d+))?(?![\w(])`);

/** Calc's own formula text, `SUM($Sheet2.A1:B2;C3)`, in Grid's syntax. */
export function fromCalcFormula(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '"') {
      const j = stringEnd(text, i);
      out += text.slice(i, j + 1);
      i = j;
      continue;
    }
    const m = /[\w.$'\]]/.test(text[i - 1] ?? '') ? null : SHEET_REF.exec(text.slice(i));
    if (m) {
      out += `[$${m[1]}.${m[2]}${m[4] ? `:${m[3] ? `$${m[3]}` : ''}.${m[4]}` : ''}]`;
      i += m[0].length - 1;
      continue;
    }
    out += text[i];
  }
  return fromOpenFormula(`of:=${out}`).formula;
}

/** Grid's formula as Calc writes it in SYLK, its references out of their brackets and its functions by their plain names. */
export function toCalcFormula(formula) {
  const odf = toOpenFormula(formula).replace(/^of:=/, '');
  let out = '';
  for (let i = 0; i < odf.length; i += 1) {
    if (odf[i] === '"') {
      const j = stringEnd(odf, i);
      out += odf.slice(i, j + 1);
      i = j;
      continue;
    }
    if (odf[i] !== '[') { out += odf[i]; continue; }
    let j = i + 1;
    let quote = false;
    const parts = [''];
    for (; j < odf.length && (quote || odf[j] !== ']'); j += 1) {
      if (odf[j] === "'") quote = !quote;
      if (odf[j] === ':' && !quote) parts.push('');
      else parts[parts.length - 1] += odf[j];
    }
    out += parts.map((part) => (part.startsWith('.') ? part.slice(1) : part)).join(':');
    i = j;
  }
  return out.replace(/(^|[^\w.])(?:COM\.MICROSOFT|ORG\.OPENOFFICE|ORG\.LIBREOFFICE|LEGACY)\.(?=[A-Z])/gi, '$1');
}

/** A K field's value: quoted text, a truth value, an error or a number. */
function valueOf(text, calc) {
  if (text.startsWith('"')) {
    let s = text.slice(1, text.length > 1 && text.endsWith('"') ? -1 : undefined);
    if (!calc) s = s.replace(/""/g, '"');
    s = s.split(LF).join('\n');
    return s === '' ? null : s;
  }
  const t = text.trim();
  if (/^(TRUE|FALSE)$/i.test(t)) return t.toUpperCase() === 'TRUE';
  if (ERRORS.has(t.toUpperCase())) return t.toUpperCase();
  if (t === '') return null;
  return Number.isFinite(Number(t)) ? Number(t) : t;
}

// The old one-letter number formats of F;F, and the alignments that end them.
const OLD_FORMATS = { F: (d) => (d > 0 ? `0.${'0'.repeat(d)}` : '0'), $: (d) => (d > 0 ? `#,##0.${'0'.repeat(d)}` : '#,##0'), '%': (d) => (d > 0 ? `0.${'0'.repeat(d)}%` : '0%'), E: (d) => `0.${'0'.repeat(Math.max(1, d))}E+00`, I: () => '0' };
const ALIGN = { L: 'left', C: 'center', R: 'right' };

/** Reads a SYLK file into one sheet. */
export function readSylk(bytes, { name = 'Sheet1' } = {}) {
  const text = typeof bytes === 'string' ? bytes : decodeLegacy(bytes);
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (!/^ID;/.test(lines[0] ?? '')) throw new Error('This is not a SYLK file');
  const losses = new Losses();
  const program = fields(lines[0]).find((f) => f[0] === 'P')?.slice(1) ?? '';
  // Calc writes its own formula syntax and marks it so; everyone else writes Excel's R1C1.
  const calc = /^(CALCOOO32|SCALC3)$/.test(program);
  const cells = {};
  const cols = {};
  const styles = {};
  const styleNames = new Map();
  const formats = [];
  const booleans = new Set();
  let row = 0;
  let col = 0;
  let count = 0;
  const inside = () => row >= 0 && row < ROWS && col >= 0 && col < COLS;
  const styleOf = (look) => {
    const key = JSON.stringify(look);
    if (!styleNames.has(key)) {
      const id = `sylk-${styleNames.size + 1}`;
      styleNames.set(key, id);
      styles[id] = look;
    }
    return styleNames.get(key);
  };

  for (const line of lines.slice(1)) {
    const [type, ...rest] = fields(line);
    if (type === 'E') break;
    if (type === 'P') {
      const code = rest.find((f) => f[0] === 'P');
      if (code !== undefined) formats.push(code.slice(1).replace(/\x1b/g, ''));
      continue;
    }
    if (type === 'NN') { losses.add('Names defined in SYLK, left out'); continue; }
    if (type === 'C') {
      let value;
      let formula;
      for (const f of rest) {
        const key = f[0];
        const body = f.slice(1);
        if (key === 'X') col = Number(body) - 1;
        else if (key === 'Y') row = Number(body) - 1;
        else if (key === 'K') value = body;
        else if (key === 'E') formula = body;
        else if (key === 'M') { formula = body; losses.add('Array formulas, kept as plain formulas'); }
        else if (key === 'S') losses.add('Formulas shared from another cell, kept as their results');
      }
      if (!inside() || (value === undefined && !formula)) continue;
      if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); break; }
      const out = (cells[`${row},${col}`] ??= {});
      const v = value === undefined ? null : valueOf(value, calc);
      if (v !== null) out.v = v;
      if (formula) out.f = calc ? fromCalcFormula(formula) : r1c1ToA1(formula, row, col);
      continue;
    }
    if (type !== 'F') continue;
    const look = {};
    let scope = 'cell';
    for (const f of rest) {
      const key = f[0];
      const body = f.slice(1);
      if (key === 'X') col = Number(body) - 1;
      else if (key === 'Y') row = Number(body) - 1;
      else if (key === 'R' || key === 'C' || key === 'D') scope = 'other';
      else if (key === 'P') look.format = formats[Number(body)] ?? null;
      else if (key === 'F' && body.length >= 3) {
        const made = OLD_FORMATS[body[0]]?.(Number(body.slice(1, -1)) || 0);
        if (made) look.format ??= made;
        if (ALIGN[body.at(-1)]) look.align = ALIGN[body.at(-1)];
      } else if (key === 'S') {
        const letters = body.replace(/M\d+/g, '');
        if (letters.includes('D')) look.bold = true;
        if (letters.includes('I')) look.italic = true;
        const sides = { T: 'top', L: 'left', B: 'bottom', R: 'right' };
        for (const [letter, side] of Object.entries(sides)) if (letters.includes(letter)) (look.borders ??= {})[side] = { width: 1, color: '#000000' };
        if (letters.includes('S')) look.bg = '#c0c0c0';
      } else if (key === 'W') {
        const [first, last, width] = body.trim().split(/\s+/).map(Number);
        for (let c = first - 1; c < Math.min(last, COLS) && c >= 0; c += 1) if (width > 0) cols[c] = { w: Math.round(width * 7 + 5) };
      }
    }
    if (scope !== 'cell' || !inside()) continue;
    if (!look.format || /^general$/i.test(look.format)) delete look.format;
    if (isBoolean(look.format)) { booleans.add(`${row},${col}`); delete look.format; }
    if (Object.keys(look).length) (cells[`${row},${col}`] ??= {}).s = styleOf(look);
  }
  for (const at of booleans) if (cells[at] && (cells[at].v === 0 || cells[at].v === 1)) cells[at].v = cells[at].v === 1;
  return { document: oneSheet(name, cells, styles, Object.keys(cols).length ? { cols } : {}), losses };
}

/** Writes the first sheet as Calc writes SYLK, with its number formats and column widths, which Calc reads back. */
export function writeSylk(document) {
  const losses = new Losses();
  const { rows, cols, at, sheet, formatOf } = firstSheet(document, losses, 'SYLK');
  const codes = [];
  const indexOf = (code) => {
    if (!codes.includes(code)) codes.push(code);
    return codes.indexOf(code);
  };
  const escape = (s) => s.replace(/;/g, ';;');
  const body = [];
  let looks = 0;
  let notes = 0;
  let arrays = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cell = at(r, c);
      if (!cell) continue;
      const v = cell.v;
      let k;
      if (typeof v === 'number' && Number.isFinite(v)) k = String(v);
      else if (typeof v === 'boolean') k = v ? '1' : '0';
      else if (v !== null && v !== undefined && v !== '') k = `"${escape(String(v)).replace(/\r\n|\r|\n/g, LF)}"`;
      else if (cell.f) k = '""';
      if (k !== undefined) body.push(`C;X${c + 1};Y${r + 1};K${k}${cell.f ? `;E${escape(toCalcFormula(cell.f))}` : ''}`);
      const code = typeof v === 'boolean' ? 'BOOLEAN' : formatOf(cell);
      if (code && !/^general$/i.test(code)) body.push(`F;P${indexOf(code)};X${c + 1};Y${r + 1}`);
      const style = document.styles?.[cell.s];
      if (style && Object.keys(style).some((key) => key !== 'format' && key !== 'parent')) looks += 1;
      if (cell.n) notes += 1;
      if (cell.a) arrays += 1;
    }
  }
  const widths = Object.entries(sheet.cols ?? {}).filter(([, e]) => e?.w)
    .map(([c, e]) => `F;W${Number(c) + 1} ${Number(c) + 1} ${Math.max(1, Math.round((e.w - 5) / 7))}`);
  losses.add('Cell looks other than number formats, which SYLK as Calc writes it does not keep', looks);
  losses.add('Comments, which SYLK does not keep', notes);
  losses.add('Array formulas, written as plain formulas', arrays);
  if ((sheet.merges ?? []).length) losses.add('Merged cells, which SYLK does not keep');
  const text = ['ID;PCALCOOO32', ...codes.map((code) => `P;P${escape(code)}`), ...widths, ...body, 'E', ''].join('\r\n');
  return { text, losses };
}
