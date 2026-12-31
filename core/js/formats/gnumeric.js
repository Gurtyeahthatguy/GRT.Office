/** Gnumeric's workbook, gzipped XML, read as LibreOffice reads it: values, formulas, looks, widths, merges and names. */

import { parseXml } from '../xml.js';
import { Losses } from '../losses.js';
import { cleanLook } from './cell-look.js';
import { fromExcelFormula, shiftFormula, columnIndex } from './formulas.js';
import { ROWS, COLS, MAX_CELLS } from './flat-sheet.js';
import { gunzip } from './codecs.js';

const PT = 96 / 72;
/** Empty cells a fill or a border reaches are drawn up to this many; beyond, only cells with content keep their look. */
const MAX_STYLED_EMPTY = 200_000;

const child = (element, local) => {
  for (let node = element?.firstElementChild; node; node = node.nextElementSibling) if (node.localName === local) return node;
  return null;
};
const children = (element, local) => {
  const out = [];
  for (let node = element?.firstElementChild; node; node = node.nextElementSibling) if (node.localName === local) out.push(node);
  return out;
};
const text = (element) => element?.textContent ?? null;
const attrNumber = (element, name) => {
  const value = element?.getAttribute(name);
  return value === null || value === undefined || value === '' ? null : Number(value);
};

/** Gnumeric's colour, three 16-bit channels in hex, as #rrggbb. */
function colour(value) {
  const parts = String(value ?? '').split(':');
  if (parts.length !== 3) return null;
  const bytes = parts.map((p) => Math.max(0, Math.min(255, parseInt(p, 16) >> 8)));
  return bytes.some((b) => Number.isNaN(b)) ? null : `#${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const H_ALIGN = { 2: 'left', 4: 'right', 8: 'center', 16: 'left', 32: 'justify', 64: 'center', 128: 'justify' };
const H_ALIGN_NAMES = { GNM_HALIGN_LEFT: 'left', GNM_HALIGN_RIGHT: 'right', GNM_HALIGN_CENTER: 'center', GNM_HALIGN_FILL: 'left', GNM_HALIGN_JUSTIFY: 'justify', GNM_HALIGN_CENTER_ACROSS_SELECTION: 'center', GNM_HALIGN_DISTRIBUTED: 'justify' };
const V_ALIGN = { 1: 'top', 4: 'middle', GNM_VALIGN_TOP: 'top', GNM_VALIGN_CENTER: 'middle', GNM_VALIGN_JUSTIFY: 'middle', GNM_VALIGN_DISTRIBUTED: 'middle' };
/** Gnumeric's border styles as Grid draws them. */
const BORDERS = {
  1: { style: 'solid', width: 1 }, 2: { style: 'solid', width: 2 }, 3: { style: 'dashed', width: 1 }, 4: { style: 'dotted', width: 1 },
  5: { style: 'solid', width: 3 }, 6: { style: 'double', width: 3 }, 7: { style: 'dotted', width: 1 }, 8: { style: 'dashed', width: 2 },
  9: { style: 'dashed', width: 1 }, 10: { style: 'dashed', width: 2 }, 11: { style: 'dotted', width: 1 }, 12: { style: 'dotted', width: 2 },
  13: { style: 'dashed', width: 2 },
};
const SIDE_NAMES = { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' };

/** A Style element as Grid's look, its defaults left out. */
function lookOf(style, losses) {
  const look = {};
  const halign = style.getAttribute('HAlign');
  const align = H_ALIGN_NAMES[halign] ?? H_ALIGN[halign];
  if (align) look.align = align;
  const valign = V_ALIGN[style.getAttribute('VAlign')];
  if (valign) look.valign = valign;
  if (style.getAttribute('WrapText') === '1') look.wrap = true;
  const rotation = attrNumber(style, 'Rotation');
  if (rotation && rotation > 0 && rotation <= 360) look.rotate = rotation > 180 ? rotation - 360 : rotation;
  const shade = attrNumber(style, 'Shade');
  if (shade) {
    const back = colour(style.getAttribute('Back'));
    if (back) look.bg = back;
    if (shade > 1) losses.add('Patterned fills, kept as plain fills');
  }
  const fore = colour(style.getAttribute('Fore'));
  if (fore && fore !== '#000000') look.color = fore;
  const format = style.getAttribute('Format');
  if (format && format !== 'General') look.format = format;
  if (style.getAttribute('Locked') === '0') look.unlocked = true;
  if (style.getAttribute('Hidden') === '1') look.hideFormula = true;
  const font = child(style, 'Font');
  if (font) {
    if (font.getAttribute('Bold') === '1') look.bold = true;
    if (font.getAttribute('Italic') === '1') look.italic = true;
    const underline = attrNumber(font, 'Underline');
    if (underline === 2) look.double = true;
    else if (underline) look.underline = true;
    if (font.getAttribute('StrikeThrough') === '1') look.strike = true;
    const size = attrNumber(font, 'Unit');
    if (size && size !== 10 && size > 0 && size < 410) look.size = size;
    const name = text(font)?.trim();
    if (name && name !== 'Sans') look.font = name;
  }
  const borders = {};
  for (const edge of child(style, 'StyleBorder')?.children ?? []) {
    const side = SIDE_NAMES[edge.localName];
    const kind = BORDERS[attrNumber(edge, 'Style')];
    if (side && kind) borders[side] = { ...kind, color: colour(edge.getAttribute('Color')) ?? '#000000' };
    else if (edge.localName === 'Diagonal' || edge.localName === 'Rev-Diagonal') {
      if (attrNumber(edge, 'Style')) losses.add('Diagonal lines in cells');
    }
  }
  if (Object.keys(borders).length) look.borders = borders;
  if (children(style, 'Condition').length || child(style, 'Conditions')) losses.add('Conditional formats');
  if (child(style, 'Validation') || child(style, 'Validations')) losses.add('Validity rules');
  if (child(style, 'HyperLink')) losses.add('Links on cells');
  return cleanLook(look);
}

/** A1 or A1:B2 as a block. */
function area(textValue) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i.exec(String(textValue ?? '').trim());
  if (!m) return null;
  const top = Number(m[2]) - 1;
  const left = columnIndex(m[1].toUpperCase());
  const bottom = m[4] ? Number(m[4]) - 1 : top;
  const right = m[3] ? columnIndex(m[3].toUpperCase()) : left;
  return { top: Math.min(top, bottom), left: Math.min(left, right), bottom: Math.max(top, bottom), right: Math.max(left, right) };
}

/** A formula as Gnumeric writes it, which is Excel's way, as Grid's. */
const formulaOf = (source) => fromExcelFormula(String(source).replace(/^=/, ''));

/**
 * @param {Uint8Array} bytes the .gnumeric file, gzipped or plain
 * @returns {Promise<{document: Object, losses: Losses}>}
 */
export async function readGnumeric(bytes) {
  const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(bytes) : bytes;
  const doc = parseXml(new TextDecoder('utf-8').decode(plain), 'The workbook');
  const workbook = doc.documentElement;
  if (workbook.localName !== 'Workbook') throw new Error('This is not a Gnumeric workbook');
  const losses = new Losses();
  const styles = {};
  const styleIds = new Map();
  const styleFor = (look) => {
    if (!Object.keys(look).length) return null;
    const key = JSON.stringify(look);
    if (!styleIds.has(key)) {
      const id = `imported-${styleIds.size + 1}`;
      styleIds.set(key, id);
      styles[id] = look;
    }
    return styleIds.get(key);
  };
  const date1904 = /1904/.test(text(child(workbook, 'DateConvention')) ?? '')
    || children(child(workbook, 'Attributes'), 'Attribute').some((a) => /date_convention_1904/.test(text(child(a, 'name')) ?? '') && /true|1/i.test(text(child(a, 'value')) ?? ''));
  if (date1904) losses.add('Dates counted from 1904, kept as numbers from 1904');

  const names = {};
  const addNames = (element) => {
    for (const named of children(element, 'Name')) {
      const name = text(child(named, 'name'))?.trim();
      const value = text(child(named, 'value'))?.trim();
      if (!name || !value || /^Print_Area$|^Sheet_Title$/i.test(name) || names[name.toUpperCase()]) continue;
      if (/^#/.test(value)) continue;
      names[name.toUpperCase()] = formulaOf(value);
    }
  };
  addNames(child(workbook, 'Names'));

  let count = 0;
  let styledEmpty = 0;
  const sheets = children(child(workbook, 'Sheets'), 'Sheet').slice(0, 1024).map((element, index) => {
    const name = text(child(element, 'Name'))?.trim() || `Sheet${index + 1}`;
    const cells = {};
    const cols = {};
    const rows = {};
    const merges = [];
    addNames(child(element, 'Names'));

    for (const info of children(child(element, 'Cols'), 'ColInfo')) {
      const first = attrNumber(info, 'No');
      if (!(first >= 0)) continue;
      const repeat = Math.min(attrNumber(info, 'Count') ?? 1, 1024);
      const width = attrNumber(info, 'Unit');
      for (let c = first; c < first + repeat && c < COLS; c += 1) {
        const entry = {};
        if (width > 0) entry.w = Math.round(width * PT);
        if (info.getAttribute('Hidden') === '1') entry.hidden = true;
        if (Object.keys(entry).length) cols[c] = entry;
      }
    }
    for (const info of children(child(element, 'Rows'), 'RowInfo')) {
      const first = attrNumber(info, 'No');
      if (!(first >= 0)) continue;
      const repeat = Math.min(attrNumber(info, 'Count') ?? 1, 1024);
      const height = attrNumber(info, 'Unit');
      for (let r = first; r < first + repeat && r < ROWS; r += 1) {
        const entry = {};
        if (info.getAttribute('HardSize') === '1' && height > 0) entry.h = Math.round(height * PT);
        if (info.getAttribute('Hidden') === '1') entry.hidden = true;
        if (Object.keys(entry).length) rows[r] = entry;
      }
    }

    const shared = new Map();
    for (const cell of children(child(element, 'Cells'), 'Cell')) {
      const r = attrNumber(cell, 'Row');
      const c = attrNumber(cell, 'Col');
      if (!(r >= 0 && r < ROWS && c >= 0 && c < COLS)) continue;
      if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); break; }
      const out = {};
      const content = cell.textContent;
      const id = cell.getAttribute('ExprID');
      let formula = null;
      // A formula has no value type; text that starts with = has one.
      if (content.startsWith('=') && !cell.hasAttribute('ValueType')) {
        formula = formulaOf(content);
        if (id) shared.set(id, { formula, r, c });
      } else if (id && shared.has(id) && !content) {
        const first = shared.get(id);
        formula = shiftFormula(first.formula, r - first.r, c - first.c);
      }
      if (formula) {
        out.f = formula;
        if (cell.getAttribute('Rows') || cell.getAttribute('Cols')) losses.add('Array formulas, kept as plain formulas');
        else out.i = 1;
      } else {
        const type = attrNumber(cell, 'ValueType');
        if (type === 20) out.v = /^true$/i.test(content.trim());
        else if (type === 30 || type === 40) {
          const number = Number(content);
          if (Number.isFinite(number)) out.v = number;
        } else if (type === 50) out.v = content.trim();
        else if (type === 60 || (type === null && content)) out.v = content;
        else if (type === 70 || type === 80) losses.add('Ranges and arrays stored as values');
      }
      const valueFormat = cell.getAttribute('ValueFormat');
      if (valueFormat && valueFormat !== 'General' && !valueFormat.startsWith('@[')) out.vf = valueFormat;
      if (Object.keys(out).length) cells[`${r},${c}`] = out;
    }

    // The cells with content, row by row, so a region finds its own without going through all of them.
    const byRow = new Map();
    for (const key of Object.keys(cells)) {
      const [r, c] = key.split(',').map(Number);
      if (!byRow.has(r)) byRow.set(r, []);
      byRow.get(r).push(c);
    }
    const filledRows = [...byRow.keys()].sort((a, b) => a - b);
    const firstAtOrAfter = (row) => {
      let lo = 0;
      let hi = filledRows.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (filledRows[mid] < row) lo = mid + 1; else hi = mid;
      }
      return lo;
    };
    for (const region of children(child(element, 'Styles'), 'StyleRegion')) {
      const style = child(region, 'Style');
      if (!style) continue;
      const look = lookOf(style, losses);
      if (!Object.keys(look).length) continue;
      const top = attrNumber(region, 'startRow');
      const left = attrNumber(region, 'startCol');
      const bottom = Math.min(attrNumber(region, 'endRow') ?? top, ROWS - 1);
      const right = Math.min(attrNumber(region, 'endCol') ?? left, COLS - 1);
      if (!(top >= 0 && left >= 0 && bottom >= top && right >= left)) continue;
      const visible = Boolean(look.bg || look.borders);
      const size = (bottom - top + 1) * (right - left + 1);
      const fills = visible && styledEmpty + size <= MAX_STYLED_EMPTY;
      if (visible && !fills) losses.add('Fills and borders over a large empty area, kept on the cells with content');
      if (fills) {
        styledEmpty += size;
        for (let r = top; r <= bottom; r += 1) {
          for (let c = left; c <= right; c += 1) cells[`${r},${c}`] = { ...(cells[`${r},${c}`] ?? {}), look };
        }
      } else {
        for (let i = firstAtOrAfter(top); i < filledRows.length && filledRows[i] <= bottom; i += 1) {
          const r = filledRows[i];
          for (const c of byRow.get(r)) if (c >= left && c <= right) cells[`${r},${c}`].look = look;
        }
      }
    }
    for (const [key, cell] of Object.entries(cells)) {
      const look = cell.vf ? { ...(cell.look ?? {}), format: cell.vf } : cell.look;
      delete cell.look;
      delete cell.vf;
      const s = look ? styleFor(cleanLook(look)) : null;
      if (s) cell.s = s;
      if (!Object.keys(cell).length) delete cells[key];
    }

    for (const merge of children(child(element, 'MergedRegions'), 'Merge')) {
      const block = area(text(merge));
      if (block && (block.bottom > block.top || block.right > block.left)) merges.push(block);
    }

    for (const object of child(element, 'Objects')?.children ?? []) {
      if (object.localName === 'CellComment') {
        const at = area(object.getAttribute('ObjectBound'));
        const note = (object.getAttribute('Text') ?? '').slice(0, 10000);
        if (at && note.trim()) {
          const key = `${at.top},${at.left}`;
          cells[key] = { ...(cells[key] ?? {}), n: note };
        }
      } else losses.add('Charts, pictures and controls');
    }
    if (child(element, 'Filters')) losses.add('Filters, kept as plain cells');
    if (child(element, 'Solver') || child(element, 'Scenarios')) losses.add('Solver models and scenarios');

    let frozen = null;
    const freeze = child(child(element, 'SheetLayout'), 'FreezePanes');
    if (freeze) {
      const from = area(freeze.getAttribute('FrozenTopLeft')) ?? { top: 0, left: 0 };
      const to = area(freeze.getAttribute('UnfrozenTopLeft'));
      if (to && (to.top > from.top || to.left > from.left)) frozen = { rows: to.top, cols: to.left };
    }
    const hidden = /HIDDEN/i.test(element.getAttribute('Visibility') ?? '');
    return { name, cells, cols, rows, ...(merges.length ? { merges } : {}), ...(frozen ? { frozen } : {}), ...(hidden ? { hidden: true } : {}) };
  });
  if (!sheets.length) throw new Error('This workbook has no sheets');
  return {
    document: { version: 1, type: 'grid', sheets, styles, charts: [], ...(Object.keys(names).length ? { names } : {}) },
    losses,
  };
}
