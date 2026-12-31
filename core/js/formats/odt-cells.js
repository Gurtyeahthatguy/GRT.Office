/** A text table's numbers in OpenDocument, as Writer keeps them: the value and its kind on the cell, the formula, and a data style for the format. */

import { NS, kids, attr, tag } from '../xml.js';
import { cleanCellFormat } from '../editor/table-cells.js';

const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 86400000;
const VALUE_TYPES = { number: 'float', percent: 'percentage', currency: 'currency', scientific: 'float', date: 'date', time: 'time', boolean: 'boolean' };
const CURRENCIES = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY' };

/** The data style for a format, as an element named as given. */
export function dataStyleElement(name, f) {
  const number = (extra = {}) => tag('number:number', { 'number:decimal-places': String(f.decimals ?? 2), 'number:min-decimal-places': String(f.decimals ?? 2), 'number:min-integer-digits': '1', 'number:grouping': f.thousands ? 'true' : null, ...extra });
  switch (f.kind) {
    // A number with no format of its own is LibreOffice's General, which a cell needs for its value to count.
    case 'general': return tag('number:number-style', { 'style:name': name }, tag('number:number', { 'number:min-integer-digits': '1' }));
    case 'number': return tag('number:number-style', { 'style:name': name }, number());
    case 'percent': return tag('number:percentage-style', { 'style:name': name }, number(), tag('number:text', {}, '%'));
    case 'currency': return tag('number:currency-style', { 'style:name': name }, tag('number:currency-symbol', {}, f.symbol ?? '€'), number());
    case 'scientific': return tag('number:number-style', { 'style:name': name }, tag('number:scientific-number', { 'number:decimal-places': String(f.decimals ?? 2), 'number:min-integer-digits': '1', 'number:min-exponent-digits': '2' }));
    case 'date': return tag('number:date-style', { 'style:name': name }, tag('number:year', { 'number:style': 'long' }), tag('number:text', {}, '-'), tag('number:month', { 'number:style': 'long' }), tag('number:text', {}, '-'), tag('number:day', { 'number:style': 'long' }));
    case 'time': return tag('number:time-style', { 'style:name': name }, tag('number:hours', { 'number:style': 'long' }), tag('number:text', {}, ':'), tag('number:minutes', { 'number:style': 'long' }), tag('number:text', {}, ':'), tag('number:seconds', { 'number:style': 'long' }));
    case 'boolean': return tag('number:boolean-style', { 'style:name': name }, tag('number:boolean', {}));
    case 'text': return tag('number:text-style', { 'style:name': name }, tag('number:text-content', {}));
    default: return null;
  }
}

/** The attributes of a cell holding a number, and its formula as Writer writes one. */
export function valueAttributes(cell) {
  const out = { 'office:value-type': 'string' };
  if (cell.formula) out['table:formula'] = `ooow:${cell.formula}`;
  if (!Number.isFinite(cell.value) || cell.format?.kind === 'text') return out;
  const kind = VALUE_TYPES[cell.format?.kind] ?? 'float';
  out['office:value-type'] = kind;
  if (kind === 'date') out['office:date-value'] = new Date(EPOCH + Math.floor(cell.value) * DAY).toISOString().slice(0, 10);
  else if (kind === 'time') {
    const s = Math.round((((cell.value % 1) + 1) % 1) * 86400);
    out['office:time-value'] = `PT${Math.floor(s / 3600)}H${Math.floor(s / 60) % 60}M${s % 60}S`;
  } else if (kind === 'boolean') out['office:boolean-value'] = cell.value ? 'true' : 'false';
  else {
    out['office:value'] = String(cell.value);
    if (kind === 'currency') out['office:currency'] = CURRENCIES[cell.format.symbol] ?? 'EUR';
  }
  return out;
}

/** A cell's number, formula and format read back from its attributes and data style. */
export function readCellNumber(cell, dataStyle) {
  const out = {};
  const formula = attr(cell, NS.table, 'formula');
  if (formula) out.formula = formula.replace(/^(ooow|of|oooc):/, '').replace(/^=/, '');
  const type = attr(cell, NS.office, 'value-type');
  if (type === 'date') {
    const day = Date.parse(`${(attr(cell, NS.office, 'date-value') ?? '').slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(day)) out.value = Math.round((day - EPOCH) / DAY);
  } else if (type === 'time') {
    const m = /^PT(\d+)H(\d+)M(\d+(?:\.\d+)?)S$/.exec(attr(cell, NS.office, 'time-value') ?? '');
    if (m) out.value = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / 86400;
  } else if (type === 'boolean') out.value = attr(cell, NS.office, 'boolean-value') === 'true' ? 1 : 0;
  else if (['float', 'percentage', 'currency'].includes(type)) {
    const value = Number(attr(cell, NS.office, 'value'));
    if (Number.isFinite(value)) out.value = value;
  }
  const format = dataStyle ? formatOf(dataStyle) : null;
  if (format) out.format = format;
  return out;
}

/** The format a data style shows numbers in, as near as a cell's format comes. */
function formatOf(element) {
  const number = kids(element, NS.number, 'number')[0];
  const decimals = Number(attr(number, NS.number, 'decimal-places') ?? 2);
  const thousands = attr(number, NS.number, 'grouping') === 'true';
  switch (element.localName) {
    case 'percentage-style': return cleanCellFormat({ kind: 'percent', decimals });
    case 'currency-style': return cleanCellFormat({ kind: 'currency', decimals, thousands, symbol: kids(element, NS.number, 'currency-symbol')[0]?.textContent });
    case 'date-style': return { kind: 'date' };
    case 'time-style': return { kind: 'time' };
    case 'boolean-style': return { kind: 'boolean' };
    case 'text-style': return { kind: 'text' };
    case 'number-style': {
      const sci = kids(element, NS.number, 'scientific-number')[0];
      if (sci) return cleanCellFormat({ kind: 'scientific', decimals: Number(attr(sci, NS.number, 'decimal-places') ?? 2) });
      // No decimal places given is the General format, which a cell's format leaves out.
      return number && attr(number, NS.number, 'decimal-places') !== null ? cleanCellFormat({ kind: 'number', decimals, thousands }) : null;
    }
    default: return null;
  }
}
