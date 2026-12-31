/** File › Save As: a database written out as the SQL that rebuilds it, so the backend can make the same database in another file. */

import { quoteIdent, closed } from './schema.js';

const SHADOW = /_(data|idx|content|docsize|config|segments|segdir|stat)$/;

/** A value as a SQLite literal that gives back the same value: text stays text, whatever it looks like. */
export function exactLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (value instanceof Uint8Array) return `X'${[...value].map((b) => b.toString(16).padStart(2, '0')).join('')}'`;
  if (typeof value.number === 'string') return /Infinity/.test(value.number) ? exactLiteral(Number(value.number)) : value.number;
  if (typeof value.text === 'string') return `CAST(X'${value.text}' AS TEXT)`;
  // SQL has no word for infinity, and a number too large to hold is read as one.
  if (typeof value === 'number') return Number.isNaN(value) ? 'NULL' : Number.isFinite(value) ? String(value) : value < 0 ? '-9e999' : '9e999';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? '1' : '0';
  // A zero would end the statement where it stands.
  if (String(value).includes('\0')) return `CAST(X'${[...new TextEncoder().encode(value)].map((b) => b.toString(16).padStart(2, '0')).join('')}' AS TEXT)`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * The SQL that rebuilds a database: its tables first, then the rows, the counters, and last the indexes, views and triggers, so no trigger fires on the copied rows.
 * @param {{type: string, name: string, tbl_name: string, sql: ?string}[]} objects the schema in the order it was made
 * @param {Map<string, {columns: string[], rows: any[][]}>} data each table's rows, files as bytes
 * @param {[string, number][]} counters the AUTOINCREMENT counters
 * @returns {{schema: string, data: string, skipped: string[]}}
 */
export function dumpSql(objects, data, counters = []) {
  const virtual = objects.filter((o) => o.type === 'table' && /^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(o.sql ?? '')).map((o) => o.name);
  const shadowOf = (name) => virtual.some((v) => name.startsWith(`${v}_`) && SHADOW.test(name.slice(v.length)));
  const skipped = [...virtual];
  const tables = objects.filter((o) => o.type === 'table' && o.sql && !virtual.includes(o.name) && !shadowOf(o.name) && !/^sqlite_/i.test(o.name));
  const schema = tables.map((t) => closed(t.sql));
  const out = [];
  for (const table of tables) {
    const rows = data.get(table.name);
    if (!rows?.rows.length) continue;
    const names = rows.columns.map(quoteIdent).join(', ');
    for (const row of rows.rows) out.push(`INSERT INTO ${quoteIdent(table.name)} (${names}) VALUES (${row.map(exactLiteral).join(', ')});`);
  }
  const counted = counters.filter(([name]) => tables.some((t) => t.name === name));
  if (counted.length) out.push(`DELETE FROM sqlite_sequence;`, ...counted.map(([name, seq]) => `INSERT INTO sqlite_sequence (name, seq) VALUES (${exactLiteral(name)}, ${/^-?\d+$/.test(String(seq)) ? seq : 'NULL'});`));
  for (const kind of ['index', 'view', 'trigger']) {
    for (const o of objects) {
      if (o.type !== kind || !o.sql) continue;
      if (virtual.includes(o.tbl_name) || shadowOf(o.tbl_name)) continue;
      out.push(closed(o.sql));
    }
  }
  return { schema: schema.join('\n'), data: out.join('\n'), skipped };
}

/** Files read from the backend as {hex} back to bytes. */
export const fromHexRows = (rows) => rows.map((row) => row.map((v) => {
  if (!v || typeof v !== 'object' || typeof v.hex !== 'string') return v;
  const out = new Uint8Array(v.hex.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(v.hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}));
