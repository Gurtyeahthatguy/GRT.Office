/** JSON, plain XML and ADO rowsets read into one sheet as LibreOffice's JSON and XML Document filters lay them out: a header row, then a row per record. */

import { parseXml } from '../xml.js';
import { Losses } from '../losses.js';
import { ROWS, COLS, MAX_CELLS, serialOf } from './flat-sheet.js';

/** Longer than this, in characters, a data file is refused. */
const MAX_LENGTH = 256 * 1024 * 1024;
/** Deeper than this a value is kept as its JSON text. */
const MAX_DEPTH = 32;

export const DATA_STYLES = { 'data-date': { format: 'yyyy-mm-dd' }, 'data-datetime': { format: 'yyyy-mm-dd hh:mm:ss' }, 'data-time': { format: 'hh:mm:ss' } };

/** What kind of spreadsheet an .xml file holds, read from its first lines. */
export function xmlKind(text) {
  const head = String(text).slice(0, 8192);
  if (/urn:schemas-microsoft-com:office:spreadsheet/.test(head) && /<(?:\w+:)?Workbook[\s>]/.test(head)) return 'excel2003';
  if (/urn:schemas-microsoft-com:rowset/.test(head)) return 'ado';
  if (/<office:document[\s>]/.test(head)) return 'odf';
  return 'data';
}

/**
 * Lays records out as a sheet: the names of their fields across the top, a record on each row below.
 * Each record is a list of [path, name, value, style] in the order its fields come.
 */
export function tabulate(records, name, losses) {
  const columns = new Map();
  const titles = new Set();
  const cells = {};
  let count = 0;
  let row = 1;
  for (const fields of records) {
    if (row >= ROWS) { losses.add('Records past the last row of a sheet'); break; }
    for (const [path, title, value, style] of fields) {
      if (!columns.has(path)) {
        if (columns.size >= COLS) { losses.add('Fields past the last column of a sheet'); continue; }
        const label = titles.has(title) ? path : title;
        titles.add(label);
        columns.set(path, columns.size);
        cells[`0,${columns.get(path)}`] = { v: label };
      }
      if (value === null || value === undefined || value === '') continue;
      if ((count += 1) > MAX_CELLS) { losses.add('Cells past two million'); return { cells, styles: usedStyles(cells) }; }
      cells[`${row},${columns.get(path)}`] = style ? { v: value, s: style } : { v: value };
    }
    row += 1;
  }
  return { cells, styles: usedStyles(cells) };
}

function usedStyles(cells) {
  const used = {};
  for (const cell of Object.values(cells)) if (cell.s) used[cell.s] = DATA_STYLES[cell.s];
  return used;
}

export function sheetOf(name, laid) {
  return { version: 1, type: 'grid', sheets: [{ name, cells: laid.cells, cols: {}, rows: {}, frozen: { rows: 1, cols: 0 } }], styles: laid.styles, charts: [] };
}

// JSON

/** The list of records a JSON value holds: itself when it is a list, else the longest list of objects inside it. */
function recordsOf(data) {
  if (Array.isArray(data)) return data;
  let best = null;
  const seek = (value, depth) => {
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      if (value.some((item) => item !== null && typeof item === 'object') && (!best || value.length > best.length)) best = value;
      for (const item of value.slice(0, 1)) seek(item, depth + 1);
      return;
    }
    for (const inner of Object.values(value)) seek(inner, depth + 1);
  };
  seek(data, 0);
  return best ?? [data];
}

/** A JSON value's fields: objects opened into their keys, lists of values into field 0, field 1 and on, as LibreOffice names them. */
function jsonFields(value, path, title, out, depth) {
  if (value === null || value === undefined) {
    out.push([path, title, null]);
    return;
  }
  if (typeof value !== 'object') {
    out.push([path, title, typeof value === 'number' && !Number.isFinite(value) ? null : value]);
    return;
  }
  if (depth > MAX_DEPTH) {
    out.push([path, title, JSON.stringify(value)]);
    return;
  }
  if (Array.isArray(value)) {
    value.slice(0, 1024).forEach((item, i) => jsonFields(item, `${path}/${i}`, `field ${i}`, out, depth + 1));
    return;
  }
  for (const [key, inner] of Object.entries(value)) jsonFields(inner, `${path}/${key}`, key, out, depth + 1);
}

/**
 * @param {string} text a JSON file, or JSON Lines with a value on each line
 * @param {{name?: string}} [options]
 * @returns {{document: Object, losses: Losses}}
 */
export function readJsonDocument(text, { name = 'Sheet1' } = {}) {
  if (text.length > MAX_LENGTH) throw new Error('The file is too large to open');
  const source = text.replace(/^\uFEFF/, '');
  let data;
  try {
    data = JSON.parse(source);
  } catch {
    const lines = source.split(/\r?\n/).filter((line) => line.trim());
    try {
      data = lines.map((line) => JSON.parse(line));
    } catch {
      throw new Error('This is not a JSON file');
    }
    if (!data.length) throw new Error('This is not a JSON file');
  }
  const losses = new Losses();
  const records = recordsOf(data).map((record) => {
    const out = [];
    jsonFields(record, '', 'value', out, 0);
    return out;
  });
  return { document: sheetOf(name, tabulate(records, name, losses)), losses };
}

// XML

/** Text as a number, a date or a moment when it is plainly one, else as text. */
function typed(textValue) {
  const value = textValue.trim();
  if (/^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value))) return [Number(value), null];
  const date = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(value);
  if (date) {
    const [, y, m, d, hh, mm, ss] = date.map(Number);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const day = serialOf(y, m, d);
      if (date[4] === undefined) return [day, 'data-date'];
      if (hh < 24 && mm < 60 && (ss || 0) < 60) return [day + (hh * 3600 + mm * 60 + (ss || 0)) / 86400, 'data-datetime'];
    }
  }
  return [textValue, null];
}

const elementsOf = (element) => {
  const out = [];
  for (let node = element?.firstElementChild; node; node = node.nextElementSibling) out.push(node);
  return out;
};

/** The records: the children of one name that repeat nearest the top, the most numerous at that depth. */
function repeating(root) {
  let level = [root];
  for (let depth = 0; level.length && depth <= MAX_DEPTH; depth += 1) {
    let best = null;
    const next = [];
    for (const element of level) {
      const counts = new Map();
      for (const node of elementsOf(element)) {
        counts.set(node.localName, (counts.get(node.localName) ?? 0) + 1);
        if (next.length < 1_000_000) next.push(node);
      }
      for (const [local, n] of counts) if (n > 1 && (!best || n > best.count)) best = { parent: element, local, count: n };
    }
    if (best) return best;
    level = next;
  }
  return null;
}

/** An element's fields: its attributes, then each child, a child holding only text being one field. */
function xmlFields(element, path, out, depth) {
  for (const attribute of element.attributes) {
    if (attribute.name === 'xmlns' || attribute.prefix === 'xmlns') continue;
    out.push([`${path}@${attribute.name}`, attribute.localName, ...typed(attribute.value)]);
  }
  const nodes = elementsOf(element);
  if (!nodes.length) {
    if (element.textContent.trim()) out.push([path || '/', element.localName, ...typed(element.textContent)]);
    return;
  }
  if (depth > MAX_DEPTH) return;
  const seen = new Map();
  for (const node of nodes) {
    const n = (seen.get(node.localName) ?? 0) + 1;
    seen.set(node.localName, n);
    xmlFields(node, `${path}/${node.localName}${n > 1 ? `[${n}]` : ''}`, out, depth + 1);
  }
}

/**
 * @param {string} text an XML file of records
 * @param {{name?: string}} [options]
 * @returns {{document: Object, losses: Losses}}
 */
export function readXmlDocument(text, { name = 'Sheet1' } = {}) {
  const doc = parseXml(text, 'The XML file');
  const losses = new Losses();
  const found = repeating(doc.documentElement);
  const records = found ? elementsOf(found.parent).filter((node) => node.localName === found.local) : [doc.documentElement];
  if (found && found.count < elementsOf(found.parent).length) losses.add('Elements beside the repeated records');
  const rows = records.map((record) => {
    const out = [];
    xmlFields(record, '', out, 0);
    return out;
  });
  return { document: sheetOf(name, tabulate(rows, name, losses)), losses };
}

// ADO rowsets

const ADO = {
  s: 'uuid:BDC6E3F0-6DA3-11d1-A2A3-00AA00C14882',
  dt: 'uuid:C2F41010-65B3-11d1-A29F-00AA00C14882',
  rs: 'urn:schemas-microsoft-com:rowset',
};
const NUMBERS = /^(int|i[1248]|ui[1248]|r[48]|float|number|fixed\.14\.4|decimal|numeric)$/i;

/** An ADO field's text as its declared type gives it. */
function adoValue(textValue, type) {
  if (NUMBERS.test(type)) {
    const number = Number(textValue);
    return Number.isFinite(number) ? [number, null] : [textValue, null];
  }
  if (/^boolean$/i.test(type)) return [/^(true|1|-1)$/i.test(textValue.trim()), null];
  if (/^(date|datetime|datetime\.tz|time|time\.tz)$/i.test(type)) {
    const [value, style] = typed(/^time/i.test(type) ? `1899-12-30T${textValue}` : textValue.replace(/(?:Z|[+-]\d{2}:\d{2})$/, ''));
    if (typeof value !== 'number') return [textValue, null];
    if (/^time/i.test(type)) return [value, 'data-time'];
    return [value, /^date$/i.test(type) ? 'data-date' : style];
  }
  return [textValue, null];
}

/**
 * @param {string} text an ADO rowset saved as XML
 * @param {{name?: string}} [options]
 * @returns {{document: Object, losses: Losses}}
 */
export function readAdoRowset(text, { name = 'Sheet1' } = {}) {
  const doc = parseXml(text, 'The rowset');
  const losses = new Losses();
  const fields = [...doc.getElementsByTagNameNS(ADO.s, 'AttributeType')].map((attribute, i) => {
    const datatype = attribute.getElementsByTagNameNS(ADO.s, 'datatype')[0];
    return {
      key: attribute.getAttribute('name'),
      title: attribute.getAttributeNS(ADO.rs, 'name') || attribute.getAttribute('name'),
      order: Number(attribute.getAttributeNS(ADO.rs, 'number')) || i + 1,
      type: datatype?.getAttributeNS(ADO.dt, 'type') ?? attribute.getAttributeNS(ADO.dt, 'type') ?? 'string',
    };
  }).filter((field) => field.key).sort((a, b) => a.order - b.order);
  const data = doc.getElementsByTagNameNS(ADO.rs, 'data')[0];
  if (!data && !fields.length) throw new Error('This is not an ADO rowset');
  const rows = [...(data?.getElementsByTagName('*') ?? [])].filter((node) => node.localName === 'row').map((row) => fields.map((field) => {
    const raw = row.getAttribute(field.key);
    return [field.key, field.title, ...(raw === null ? [null, null] : adoValue(raw, field.type))];
  }));
  if (!rows.length) rows.push(fields.map((field) => [field.key, field.title, null, null]));
  return { document: sheetOf(name, tabulate(rows, name, losses)), losses };
}
