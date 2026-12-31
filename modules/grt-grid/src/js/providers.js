/** Data › Data Provider and XML Source: a table read from a CSV, JSON, XML or HTML file, nothing in it run or fetched. */

import { parseCsv, sniff, coerce } from './core/csv.js';
import { parseXml } from './core/xml.js';

// A file from outside is hostile until read: every count has a ceiling.
export const PROVIDER_LIMITS = { bytes: 16 * 1024 * 1024, rows: 200_000, columns: 1024 };
export const PROVIDER_KINDS = { csv: 'CSV', json: 'JSON', xml: 'XML', html: 'HTML table' };

const capped = (rows) => {
  if (rows.length > PROVIDER_LIMITS.rows) throw new Error(`The file has more than ${PROVIDER_LIMITS.rows} rows`);
  return rows.map((row) => row.slice(0, PROVIDER_LIMITS.columns));
};

const scalar = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'object') return JSON.stringify(v);
  return coerce(String(v));
};

export function tableFromCsv(text) {
  const { separator, decimal } = sniff(text);
  return capped(parseCsv(text, { separator })).map((row) => row.map((field) => coerce(field, { decimal })));
}

/** An array of records, an array of rows, or an object holding one of them. */
export function tableFromJson(text) {
  let data = JSON.parse(text);
  if (data && !Array.isArray(data) && typeof data === 'object') data = Object.values(data).find(Array.isArray) ?? [data];
  if (!Array.isArray(data)) throw new Error('The JSON holds no list of records');
  if (data.every(Array.isArray)) return capped(data.map((row) => row.map(scalar)));
  const keys = [];
  for (const record of data.slice(0, 1000)) {
    if (record && typeof record === 'object') for (const k of Object.keys(record)) if (!keys.includes(k)) keys.push(k);
  }
  return capped([keys, ...data.map((record) => keys.map((k) => scalar(record?.[k])))]);
}

const pathOf = (element) => {
  const names = [];
  for (let node = element; node && node.nodeType === 1; node = node.parentNode) names.unshift(node.nodeName);
  return `/${names.join('/')}`;
};

/** The elements that repeat under one parent, the likely records, most frequent first. */
export function xmlRepeats(text) {
  const doc = parseXml(text, 'The XML file');
  const counts = new Map();
  const walk = (element, depth) => {
    if (depth > 40) return;
    const seen = new Map();
    for (let child = element.firstElementChild; child; child = child.nextElementSibling) seen.set(child.nodeName, (seen.get(child.nodeName) ?? 0) + 1);
    for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
      if (seen.get(child.nodeName) > 1) counts.set(pathOf(child), (counts.get(pathOf(child)) ?? 0) + 1);
      walk(child, depth + 1);
    }
  };
  walk(doc.documentElement, 0);
  return [...counts].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
}

/** The records at a path, a column for each attribute and child element, a child's own children as text. */
export function tableFromXml(text, path = null) {
  const doc = parseXml(text, 'The XML file');
  const wanted = path ?? xmlRepeats(text)[0]?.path;
  if (!wanted) throw new Error('No element repeats in the XML file, so there are no records to read');
  const records = [];
  const walk = (element) => {
    if (pathOf(element) === wanted) { records.push(element); return; }
    for (let child = element.firstElementChild; child; child = child.nextElementSibling) walk(child);
  };
  walk(doc.documentElement);
  const columns = [];
  const add = (name) => { if (!columns.includes(name)) columns.push(name); };
  for (const record of records.slice(0, 1000)) {
    for (const a of record.attributes) add(`@${a.name}`);
    for (let child = record.firstElementChild; child; child = child.nextElementSibling) add(child.nodeName);
    if (!record.firstElementChild && record.textContent.trim()) add('#text');
  }
  const valueOf = (record, column) => {
    if (column.startsWith('@')) return record.getAttribute(column.slice(1));
    if (column === '#text') return record.firstElementChild ? null : record.textContent.trim();
    for (let child = record.firstElementChild; child; child = child.nextElementSibling) if (child.nodeName === column) return child.textContent.trim();
    return null;
  };
  return capped([columns, ...records.map((record) => columns.map((column) => scalar(valueOf(record, column))))]);
}

/** The tables of an HTML page, read as markup only: no script runs and nothing it names is loaded. */
export function htmlTables(text) {
  const doc = new DOMParser().parseFromString(String(text), 'text/html');
  return [...doc.querySelectorAll('table')].map((table) => {
    const rows = [...table.rows].map((row) => [...row.cells].map((cell) => scalar(cell.textContent.replace(/\s+/g, ' ').trim())));
    return capped(rows);
  });
}

export function tableFromHtml(text, index = 0) {
  const tables = htmlTables(text);
  if (!tables.length) throw new Error('The page has no table');
  const table = tables[Math.max(0, Math.min(tables.length - 1, index))];
  return table;
}

/** The table a provider reads, from the file's text. */
export function readProvider(kind, text, { element = null, table = 0 } = {}) {
  if (text.length > PROVIDER_LIMITS.bytes) throw new Error('The file is too large to read');
  switch (kind) {
    case 'csv': return tableFromCsv(text);
    case 'json': return tableFromJson(text);
    case 'xml': return tableFromXml(text, element);
    case 'html': return tableFromHtml(text, table);
    default: throw new Error(`GRT Grid does not read ${kind}`);
  }
}

/** The kind a file's name says it is. */
export function kindOf(name) {
  const ext = String(name).toLowerCase().split('.').pop();
  return { csv: 'csv', tsv: 'csv', txt: 'csv', json: 'json', xml: 'xml', html: 'html', htm: 'html' }[ext] ?? null;
}
