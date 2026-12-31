/** Apple Numbers documents of 2008 and 2009, an XML index of tables read one to a sheet as LibreOffice reads them. */

import { parseXml, kids, kid, attr } from '../xml.js';
import { fromExcelFormula, columnIndex, columnLetters } from './formulas.js';
import { borderFromXlsx } from './cell-look.js';

const SF = 'http://developer.apple.com/namespaces/sf';
const SFA = 'http://developer.apple.com/namespaces/sfa';
const LS = 'http://developer.apple.com/namespaces/ls';
const MAX_ROWS = 65_536;
const MAX_COLS = 256;
const MAX_CELLS = 2_000_000;
const MAX_STYLE_ONLY = 100_000;
const PX_PER_PT = 96 / 72;
const DEFAULT_WIDTH = 96;
const DEFAULT_HEIGHT = 24;
const DAY = 86400;
const UNREAD = 'Formulas with parts GRT does not read, kept as their values';
const CONTROLS = 'Checkboxes, sliders, steppers, pop-up menus and star ratings, kept as their values';

export const CURRENCY_SYMBOLS = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', CNY: '¥', INR: '₹', KRW: '₩', RUB: '₽', CHF: 'CHF', BRL: 'R$', AUD: 'A$', CAD: 'C$' };

/** A date pattern of Unicode's kind as one of Grid's formats. */
export function dateFormat(pattern, losses) {
  const tokens = { yyyy: 'yyyy', yy: 'yy', y: 'yyyy', MMMM: 'mmmm', MMM: 'mmm', MM: 'mm', M: 'm', LLLL: 'mmmm', dd: 'dd', d: 'd', EEEE: 'dddd', EEE: 'ddd',
    HH: 'hh', H: 'h', hh: 'hh', h: 'h', mm: 'mm', m: 'm', ss: 'ss', s: 's' };
  let out = '';
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i];
    if (c === "'") {
      const end = pattern.indexOf("'", i + 1);
      const text = pattern.slice(i + 1, end < 0 ? undefined : end);
      out += text ? `"${text.replace(/"/g, '')}"` : "\\'";
      i = end < 0 ? pattern.length : end + 1;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let run = c;
      while (pattern[i + run.length] === c) run += c;
      i += run.length;
      if (tokens[run.slice(0, 4)] !== undefined) out += tokens[run.slice(0, 4)];
      else if (c === 'a') losses.add('Times with AM and PM, shown on 24 hours');
      else losses.add('Parts of dates Grid does not show, left out');
      continue;
    }
    out += /[\s/\-:.,]/.test(c) ? c : `\\${c}`;
    i += 1;
  }
  return out.trim().replace(/\s{2,}/g, ' ') || 'yyyy-mm-dd';
}

/** A number format with its sign shown as Numbers' negative style asks. */
export function signedFormat(body, negative) {
  if (negative === 1) return `${body};[RED]-${body}`;
  if (negative === 2) return `${body};(${body})`;
  if (negative === 3) return `${body};[RED](${body})`;
  return body;
}

const sf = (el, name) => attr(el, SF, name);
const int = (value, fallback = 0) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};

/** `2008-01-01T12:30:00` as a serial day, or null. */
function serialOf(text) {
  const m = /^(-?\d{1,6})-(\d{1,2})-(\d{1,2})(?:T(\d{1,2}):(\d{1,2}):(\d{1,2}(?:\.\d*)?))?/.exec(text ?? '');
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), 0) + Number(m[6] ?? 0) * 1000;
  return Number.isFinite(ms) ? ms / 86_400_000 + 25569 : null;
}

function colorOf(el) {
  if (!el || el.localName !== 'color') return null;
  if (Number(attr(el, SFA, 'a') ?? 1) < 0.05) return null;
  const read = (name) => Number(attr(el, SFA, name) ?? 0) || 0;
  let channels;
  if (attr(el, SFA, 'w') !== null) channels = [read('w'), read('w'), read('w')];
  else if (attr(el, SFA, 'c') !== null) channels = ['c', 'm', 'y'].map((name) => (1 - read(name)) * (1 - read('k')));
  else channels = [read('r'), read('g'), read('b')];
  return `#${channels.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Every element by its ID, and named styles by the names their children give as parents. */
function indexOf(doc) {
  const byId = new Map();
  const byIdent = new Map();
  for (const el of doc.getElementsByTagNameNS('*', '*')) {
    const id = attr(el, SFA, 'ID');
    if (id !== null && !byId.has(id)) byId.set(id, el);
    const ident = attr(el, SF, 'ident');
    if (ident !== null && !byIdent.has(ident)) byIdent.set(ident, el);
  }
  return { byId, byIdent };
}

/** Reads the document a Numbers 2008 or 2009 bundle keeps in `index.xml`. */
export function readNumbersXml(text, losses) {
  const doc = parseXml(text, 'The Numbers document');
  const root = doc.documentElement;
  if (root.namespaceURI !== LS || root.localName !== 'document') throw new Error('This is not a Numbers document GRT can read');
  const { byId, byIdent } = indexOf(doc);

  const deref = (el) => (el && el.localName.endsWith('-ref') ? byId.get(attr(el, SFA, 'IDREF')) ?? null : el);
  // A style's own property, or the nearest parent's; an explicit null stops the search.
  const prop = (style, name) => {
    let at = deref(style);
    for (let depth = 0; at && depth < 32; depth += 1) {
      const p = kid(kid(at, SF, 'property-map'), SF, name);
      if (p?.firstElementChild) return p.firstElementChild.localName === 'null' ? null : deref(p.firstElementChild);
      const parent = attr(at, SF, 'parent-ident');
      at = parent ? byIdent.get(parent) ?? null : null;
    }
    return null;
  };
  const numberOf = (el) => {
    const v = Number(attr(el, SFA, 'number'));
    return el && Number.isFinite(v) ? v : null;
  };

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

  const lookCache = new Map();
  const lookOf = (style) => {
    if (!style) return {};
    if (lookCache.has(style)) return lookCache.get(style);
    const look = {};
    const bg = colorOf(prop(style, 'fill'));
    if (bg) look.bg = bg;
    if (numberOf(prop(style, 'SFTCellTextWrapProperty'))) look.wrap = true;
    const para = prop(style, 'SFTCellStylePropertyParagraphStyle');
    if (para) {
      const font = attr(prop(para, 'fontName'), SFA, 'string');
      if (font) look.font = font;
      const size = numberOf(prop(para, 'fontSize'));
      if (size && size > 0 && size < 1000) look.size = size;
      if (numberOf(prop(para, 'bold'))) look.bold = true;
      if (numberOf(prop(para, 'italic'))) look.italic = true;
      if (numberOf(prop(para, 'underline'))) look.underline = true;
      if (numberOf(prop(para, 'strikethru'))) look.strike = true;
      const color = colorOf(prop(para, 'fontColor'));
      if (color && color !== '#000000') look.color = color;
      const align = ['left', 'right', 'center', 'justify'][numberOf(prop(para, 'alignment'))];
      if (align) look.align = align;
    }
    const valign = ['top', 'center', 'bottom'][numberOf(prop(prop(style, 'SFTCellStylePropertyLayoutStyle'), 'verticalAlignment'))];
    if (valign) look.valign = valign;
    lookCache.set(style, look);
    return look;
  };

  const numberFormat = (style) => {
    const f = prop(style, 'SFTCellStylePropertyNumberFormat');
    if (!f) return null;
    const type = int(sf(f, 'format-type'));
    const places = int(sf(f, 'format-decimal-places'));
    const decimals = places > 0 && places < 30 ? `.${'0'.repeat(places)}` : '';
    const grouped = sf(f, 'format-show-thousands-separator') === 'true' ? '#,##0' : '0';
    const negative = int(sf(f, 'format-negative-style'));
    if (type === 1) {
      const code = sf(f, 'format-currency-code') ?? 'USD';
      return signedFormat(`[$${CURRENCY_SYMBOLS[code] ?? code}]${grouped}${decimals}`, negative);
    }
    if (type === 2) return signedFormat(`${grouped}${decimals}%`, negative);
    if (type === 3) return `0${decimals}E+00`;
    if (type === 4 || type === 5) return signedFormat(`${grouped}${decimals}`, negative);
    return null;
  };
  const dateFormatOf = (style) => {
    const pattern = sf(prop(style, 'SFTCellStylePropertyDateTimeFormat'), 'fmt');
    return pattern ? dateFormat(pattern, losses) : 'yyyy-mm-dd';
  };
  const durationFormatOf = (style) => {
    const pattern = sf(prop(style, 'SFTCellStylePropertyDurationFormat'), 'fmt') ?? 'h:m:s';
    if (/[wd]/.test(pattern)) losses.add('Durations counted in weeks or days, shown in hours');
    return /s/.test(pattern) ? '[h]:mm:ss' : '[h]:mm';
  };

  // A line of the grid, from its vector style up the chain of parents.
  const lineOf = (style) => {
    const stroke = prop(style, 'SFTStrokeProperty');
    if (!stroke || stroke.localName !== 'stroke') return null;
    const width = Number(sf(stroke, 'width') ?? 1);
    const pattern = sf(kid(stroke, SF, 'pattern'), 'type') ?? 'solid';
    if (!(width > 0) || pattern === 'empty' || pattern === 'none') return null;
    const name = pattern !== 'solid' ? 'dashed' : width <= 1 ? 'thin' : width <= 2.5 ? 'medium' : 'thick';
    return borderFromXlsx(name, colorOf(kid(stroke, SF, 'color')) ?? '#000000');
  };

  // Tables, named after their sheet as LibreOffice names them, and found by their ID.
  const tables = [];
  const names = new Set();
  for (const workspace of kids(kid(root, LS, 'workspace-array'), LS, 'workspace')) {
    const sheetName = attr(workspace, LS, 'workspace-name') ?? 'Sheet';
    for (const layer of kids(kid(kid(workspace, LS, 'page-info'), SF, 'layers'), SF, 'layer')) {
      for (const drawable of kids(kid(layer, SF, 'drawables'))) {
        const model = drawable.localName === 'tabular-info' ? kid(drawable, SF, 'tabular-model') : null;
        if (!model) {
          if (!/^(sticky-note|cell-comment-drawable-info)$/.test(drawable.localName)) losses.add('Charts, pictures and shapes of Numbers files, left out');
          continue;
        }
        const tableName = sf(model, 'name') ?? 'Table';
        let name = `${sheetName}_${tableName}`;
        for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${sheetName}_${tableName} ${n}`;
        names.add(name.toLowerCase());
        tables.push({ name, model, id: (sf(model, 'id') ?? '').toUpperCase() });
      }
    }
  }
  const tableById = new Map(tables.map((t) => [t.id, t]));
  for (const t of tables) {
    const rowCount = Math.min(MAX_ROWS, Math.max(1, int(sf(kid(t.model, SF, 'grid'), 'numrows'), 1)));
    const headerRows = Math.min(rowCount, int(sf(t.model, 'num-header-rows')));
    t.bodyRows = [headerRows + 1, Math.max(headerRows + 1, rowCount - Math.min(rowCount - headerRows, int(sf(t.model, 'num-footer-rows'))))];
  }

  const state = { cells: 0, styleOnly: 0 };
  const sheets = tables.map((table) => readTable(table, {
    losses, deref, prop, lookOf, numberFormat, dateFormatOf, durationFormatOf, lineOf, styleName, byId, tableById, state,
  }));
  return { sheets, styles };
}

/** One table, as a sheet of its own. */
function readTable(table, ctx) {
  const { model } = table;
  const grid = kid(model, SF, 'grid');
  const colCount = Math.min(MAX_COLS, Math.max(1, int(sf(grid, 'numcols'), 1)));
  const rowCount = Math.min(MAX_ROWS, Math.max(1, int(sf(grid, 'numrows'), 1)));
  const headerRows = Math.min(rowCount, int(sf(model, 'num-header-rows')));
  const headerCols = Math.min(colCount, int(sf(model, 'num-header-columns')));

  const cols = {};
  kids(kid(grid, SF, 'columns'), SF, 'grid-column').slice(0, colCount).forEach((el, c) => {
    const px = Math.round(Number(sf(el, 'width')) * PX_PER_PT);
    if (Number.isFinite(px) && px > 0 && Math.abs(px - DEFAULT_WIDTH) > 1) cols[c] = { w: Math.min(px, 4000) };
  });
  const rows = {};
  kids(kid(grid, SF, 'rows'), SF, 'grid-row').slice(0, rowCount).forEach((el, r) => {
    const px = Math.round(Number(sf(el, 'height')) * PX_PER_PT);
    if (Number.isFinite(px) && px > 0 && Math.abs(px - DEFAULT_HEIGHT) > 1) rows[r] = { h: Math.min(px, 4000) };
  });

  // Lines between cells, each run a stretch of one line of the grid.
  const lines = new Map();
  const drawLines = (field, horizontal) => {
    for (const run of kids(kid(grid, SF, field), SF, 'style-run')) {
      const index = int(sf(run, 'gridline-index'), -1);
      if (index < 0 || index > (horizontal ? rowCount : colCount)) continue;
      for (const ref of kids(run, SF, 'vector-style-ref')) {
        const line = ctx.lineOf(ctx.deref(ref));
        const from = Math.max(0, int(sf(ref, 'start-index')));
        const to = Math.min(horizontal ? colCount : rowCount, int(sf(ref, 'stop-index')));
        for (let k = from; k < to && lines.size < MAX_STYLE_ONLY; k += 1) {
          // A line belongs to the cell before it, or to the first cell's top or left.
          const [r, c, side] = horizontal
            ? (index === 0 ? [0, k, 'top'] : [index - 1, k, 'bottom'])
            : (index === 0 ? [k, 0, 'left'] : [k, index - 1, 'right']);
          const sides = lines.get(`${r},${c}`) ?? {};
          if (line) sides[side] = line;
          else delete sides[side];
          lines.set(`${r},${c}`, sides);
        }
      }
    }
  };
  drawLines('horizontal-gridline-styles', true);
  drawLines('vertical-gridline-styles', false);

  // The table's own style for each part, worn by cells that name none.
  const footerRows = Math.min(rowCount - headerRows, int(sf(model, 'num-footer-rows')));
  const tableStyle = ctx.deref(kid(model, SF, 'tabular-style-ref') ?? kid(model, SF, 'tabular-style'));
  const parts = ['HeaderRow', 'HeaderColumn', 'FooterRow', 'Body'].map((part) => ctx.prop(tableStyle, `SFTDefault${part}CellStyleProperty`));
  const partOf = (r, c) => {
    if (r < headerRows) return parts[0];
    if (c < headerCols) return parts[1];
    if (r >= rowCount - footerRows) return parts[2];
    return parts[3];
  };
  const seen = new Set();

  const cells = {};
  const merges = [];
  let row = 0;
  let col = 0;
  for (const el of kids(kid(grid, SF, 'datasource'))) {
    const kind = el.localName;
    const generic = /^(number|text|date|bool|formula|span|generic)-cell$/.test(kind);
    if (!generic && !/^(cb|d|du|f|g|grouping|n|o|pm|s|sl|st|t)$/.test(kind)) continue;
    if (generic) {
      col = int(sf(el, 'col'), -1);
      row = int(sf(el, 'row'), -1);
    } else if (sf(el, 'ct') !== null) {
      col += int(sf(el, 'ct'));
      row += Math.floor(col / 256);
      col %= 256;
    } else {
      col += 1;
      if (col === colCount) {
        col = 0;
        row += 1;
      }
    }
    if (row < 0 || col < 0 || row >= rowCount || col >= colCount) {
      ctx.losses.add('The end of a damaged table, left out');
      break;
    }
    if (kind === 'o' || kind === 's' || kind === 'span-cell') continue;
    if (ctx.state.cells >= MAX_CELLS) {
      ctx.losses.add('Cells past the two millionth, left out');
      break;
    }

    const styleRef = sf(el, 's') ?? attr(kid(el, SF, 'cell-style-ref'), SFA, 'IDREF');
    const style = (styleRef ? ctx.byId.get(styleRef) : null) ?? partOf(row, col);
    seen.add(`${row},${col}`);
    const look = { ...ctx.lookOf(style) };
    const out = {};
    const value = readValue(el, kind, style, look, row, col, table, ctx, out);
    if (value !== null && value !== undefined) out.v = value;

    const colSpan = int(sf(el, 'col-span'), 1);
    const rowSpan = int(sf(el, 'row-span'), 1);
    if (colSpan > 1 || rowSpan > 1) {
      merges.push({ top: row, left: col, bottom: Math.min(rowCount, row + rowSpan) - 1, right: Math.min(colCount, col + colSpan) - 1 });
    }
    const drawn = lines.get(`${row},${col}`);
    if (drawn && Object.keys(drawn).length) look.borders = { ...drawn };
    lines.delete(`${row},${col}`);
    if (Object.keys(look).length) out.s = ctx.styleName(look);
    if (out.v === undefined && !out.f && (!out.s || (!look.bg && !look.borders))) continue;
    cells[`${row},${col}`] = out;
    ctx.state.cells += 1;
  }

  // Cells the table holds nothing for, with the fill of their part or a line.
  for (let r = 0; r < rowCount && ctx.state.styleOnly < MAX_STYLE_ONLY; r += 1) {
    for (let c = 0; c < colCount && ctx.state.styleOnly < MAX_STYLE_ONLY; c += 1) {
      if (seen.has(`${r},${c}`)) continue;
      const look = { ...ctx.lookOf(partOf(r, c)) };
      const drawn = lines.get(`${r},${c}`);
      if (drawn && Object.keys(drawn).length) look.borders = { ...drawn };
      if (!look.bg && !look.borders) continue;
      cells[`${r},${c}`] = { s: ctx.styleName(look) };
      ctx.state.styleOnly += 1;
    }
  }

  const frozenRows = sf(model, 'header-rows-frozen') === 'true' ? headerRows : 0;
  const frozenCols = sf(model, 'header-columns-frozen') === 'true' ? headerCols : 0;
  const sheet = { name: table.name, cells, cols, rows, frozen: frozenRows || frozenCols ? { rows: frozenRows, cols: frozenCols } : null };
  if (merges.length) sheet.merges = merges;
  return sheet;
}

/** The text a cell shows: a plain attribute, or the paragraphs of its text storage. */
function cellText(ct) {
  if (!ct) return null;
  const plain = attr(ct, SFA, 's') ?? attr(ct, SFA, 'string');
  if (plain !== null) return plain;
  const paragraphs = [...ct.getElementsByTagNameNS(SF, 'p')].map((p) => p.textContent);
  return paragraphs.length ? paragraphs.join('\n') : ct.textContent || null;
}

/** A cell's value, its format set on its look, its formula set on `out`. */
function readValue(el, kind, style, look, row, col, table, ctx, out) {
  switch (kind) {
    case 'n': case 'number-cell': {
      const v = Number(sf(el, 'v') ?? sf(el, 'value'));
      const format = ctx.numberFormat(style);
      if (format) look.format = format;
      return Number.isFinite(v) ? v : null;
    }
    case 't': case 'text-cell':
      return cellText(kid(el, SF, kind === 't' ? 'ct' : 'cell-text'));
    case 'd': case 'date-cell': {
      const serial = serialOf(sf(el, 'cell-date'));
      if (serial !== null) look.format = ctx.dateFormatOf(style);
      return serial;
    }
    case 'du': {
      const seconds = Number(sf(el, 'du'));
      if (!Number.isFinite(seconds)) return null;
      look.format = ctx.durationFormatOf(style);
      return seconds / DAY;
    }
    case 'cb': case 'bool-cell':
      ctx.losses.add(CONTROLS);
      return Number(sf(el, 'v') ?? sf(el, 'value') ?? 0) !== 0;
    case 'sl': case 'st': {
      ctx.losses.add(CONTROLS);
      const v = Number(sf(el, 'v'));
      return Number.isFinite(v) ? v : null;
    }
    case 'pm':
      ctx.losses.add(CONTROLS);
      return null;
    case 'f': case 'formula-cell':
      return readFormula(el, style, look, row, col, table, ctx, out);
    default:
      return null;
  }
}

/** A formula cell: its last result, and its formula where GRT reads it. */
function readFormula(el, style, look, row, col, table, ctx, out) {
  let value = null;
  const result = kid(el, SF, 'r') ?? kid(el, SF, 'result-cell');
  const shown = result?.firstElementChild;
  if (shown) {
    if (/^(rn|result-number-cell)$/.test(shown.localName)) {
      const v = Number(sf(shown, 'v') ?? sf(shown, 'value'));
      value = Number.isFinite(v) ? v : null;
      const format = ctx.numberFormat(style);
      if (format) look.format = format;
    } else if (/^(rt|result-text-cell)$/.test(shown.localName)) value = cellText(kid(shown, SF, 'ct') ?? kid(shown, SF, 'cell-text')) ?? '';
    else if (/^(rb|result-bool-cell)$/.test(shown.localName)) value = Number(sf(shown, 'v') ?? sf(shown, 'value') ?? 0) !== 0;
    else if (/^(rd|result-date-cell)$/.test(shown.localName)) {
      value = serialOf(sf(shown, 'cell-date'));
      if (value !== null) look.format = ctx.dateFormatOf(style);
    }
  }

  // A formula written once, its other cells naming it with the cell it was written in.
  let fo = kid(el, SF, 'fo') ?? ctx.deref(kid(el, SF, 'fo-ref'));
  if (!fo) {
    const shared = kid(el, SF, 'of');
    fo = shared ? ctx.byId.get(attr(kid(shared, SF, 'mf-ref'), SFA, 'IDREF')) ?? null : null;
  }
  const text = sf(fo, 'fs');
  if (!text) {
    if (kid(el, SF, 'formula')) ctx.losses.add(UNREAD);
    return value;
  }
  const host = int(sf(fo, 'hc'), row * 256 + col);
  try {
    out.f = fromExcelFormula(`${moveFormula(text.replace(/^=/, ''), row - Math.floor(host / 256), col - (host % 256), table, ctx.tableById)}`);
    out.i = 1;
  } catch {
    ctx.losses.add(UNREAD);
  }
  return value;
}

const TABLE_REF = /^SFTGlobalID_([0-9A-Fa-f]+)\s*::\s*/;
const quoteSheet = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/**
 * Numbers' own references in Excel's spelling: a lone column is its body rows,
 * another table is its sheet, and relative parts move with the cell.
 */
function moveFormula(text, dRow, dCol, table, tableById) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw new Error(UNREAD);
      out += text.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    let target = table;
    let prefix = '';
    const other = TABLE_REF.exec(text.slice(i));
    if (other) {
      target = tableById.get(other[1].toUpperCase());
      if (!target) throw new Error(UNREAD);
      prefix = `${quoteSheet(target.name)}!`;
      i += other[0].length;
    }
    const ref = /^(\$?)([A-Za-z]{1,2})(\$?)(\d{1,5})?(?![A-Za-z0-9_(])/.exec(text.slice(i));
    const before = out.at(-1) ?? '';
    if (ref && !/[A-Za-z0-9_.]/.test(before) && !/^(TRUE|FALSE)$/i.test(ref[2])) {
      const [whole, absCol, letters, absRow, digits] = ref;
      const column = absCol ? letters.toUpperCase() : columnLetters(columnIndex(letters) + dCol);
      if (!column) throw new Error(UNREAD);
      if (digits === undefined) {
        // A whole column of a table means the rows between its headers and its footers.
        const [top, bottom] = target.bodyRows;
        const span = /^:(\$?)([A-Za-z]{1,2})(?![A-Za-z0-9_(])/.exec(text.slice(i + whole.length));
        let last = column;
        let lastAbs = absCol;
        if (span) {
          lastAbs = span[1];
          last = lastAbs ? span[2].toUpperCase() : columnLetters(columnIndex(span[2]) + dCol);
          if (!last) throw new Error(UNREAD);
          i += span[0].length;
        }
        out += `${prefix}${absCol}${column}$${top}:${lastAbs}${last}$${bottom}`;
      } else {
        const r = absRow ? Number(digits) : Number(digits) + dRow;
        if (r < 1) throw new Error(UNREAD);
        out += `${prefix}${absCol}${column}${absRow}${r}`;
      }
      i += whole.length;
      continue;
    }
    if (other) throw new Error(UNREAD);
    out += c;
    i += 1;
  }
  return out;
}
