/** What the program is doing, between the window and the engine. */

import { parseCsv, sniff, coerce, toCsv } from './core/csv.js';
import { inferSchema, createTableSql, quoteIdent } from './schema.js';

export const PAGE_SIZE = 100;
export const OBJECTS = '_grt_objects';

const COMMA = /^[-+]?(\d+|\d{1,3}(\.\d{3})+),\d+$|^[-+]?\d{1,3}(\.\d{3})+$/;
const POINT = /^[-+]?(\d+|\d{1,3}(,\d{3})+)\.\d+([eE][-+]?\d+)?$|^[-+]?\d{1,3}(,\d{3})+$/;

/** How the values of a column are read into its type. The decimal mark is the one its own numbers show, the file's when they do not say. */
function reader(type, values, fallback) {
  if (type === 'BOOLEAN') return (raw) => (/^\s*(true|yes|1)\s*$/i.test(raw) ? 1 : /^\s*(false|no|0)\s*$/i.test(raw) ? 0 : raw);
  if (type !== 'INTEGER' && type !== 'REAL') return (raw) => String(raw);
  let comma = 0;
  let point = 0;
  for (const value of values) {
    const text = String(value ?? '').trim();
    const [c, p] = [COMMA.test(text), POINT.test(text)];
    if (c && !p) comma += 1;
    if (p && !c) point += 1;
  }
  const decimal = comma === point ? fallback : comma > point ? ',' : '.';
  return (raw) => {
    const text = String(raw).trim();
    // Digits past what a window counts go in as they are written, and SQLite reads them whole.
    if (/^-?\d{16,}$/.test(text)) return text;
    return coerce(text, { decimal });
  };
}

export class TablesController {
  /**
   * @param {Object} backend the io module, or a fake
   * @param {{onChange?: Function}} options
   */
  constructor(backend, options = {}) {
    this.backend = backend;
    this.onChange = options.onChange ?? (() => {});
    // Rows on a page of the grid, which Options can change.
    this.pageSize = options.pageSize ?? PAGE_SIZE;

    this.database = null;      // { path, readOnly, tables, inMemory }.
    this.table = null;         // the table being looked at.
    this.schema = null;        // its columns, keys and indexes.
    this.page = null;          // { columns, rows, total, offset, limit }.

    this.offset = 0;
    this.orderBy = null;
    this.descending = false;
    this.filterColumn = null;
    this.filterValue = '';

    this.selectedRow = null;   // rowid.
    this.queryResult = null;   // the result of a hand-written query.
    this.lastError = null;
  }

  get readOnly() {
    return this.database?.readOnly !== false;
  }

  get tables() {
    return this.database?.tables ?? [];
  }

  // Opening

  async createDatabase(path = null) {
    this.database = await this.backend.createDatabase(path);
    await this.afterSchemaChange();
    return this.database;
  }

  /** Opens a file read-only, until `unlock`. */
  async openDatabase(path) {
    this.database = await this.backend.openDatabase(path);
    await this.afterSchemaChange();
    return this.database;
  }

  async unlock() {
    await this.backend.unlockDatabase();
    if (this.database) this.database.readOnly = false;
    this.onChange({ database: true });
    return true;
  }

  async close() {
    const result = await this.backend.closeDatabase();
    this.database = null;
    this.table = null;
    this.schema = null;
    this.page = null;
    this.onChange({ database: true });
    return result;
  }

  /** Re-reads the table list and reopens whatever was being looked at. */
  async afterSchemaChange() {
    this.database = await this.backend.databaseInfo();

    const names = this.tables.map((entry) => entry.name);
    if (this.table && !names.includes(this.table)) this.table = null;
    if (!this.table) this.table = names[0] ?? null;

    if (this.table) await this.showTable(this.table);
    else {
      this.schema = null;
      this.page = null;
      this.onChange({ database: true });
    }
  }

  // Looking at a table

  async showTable(name) {
    this.table = name;
    this.offset = 0;
    this.orderBy = null;
    this.descending = false;
    this.filterColumn = null;
    this.filterValue = '';
    this.selectedRow = null;

    this.schema = await this.backend.tableSchema(name);
    await this.loadPage();
  }

  /** Fetches the current page. */
  async loadPage() {
    if (!this.table) return null;

    this.page = await this.backend.tablePage({
      table: this.table,
      limit: this.pageSize,
      offset: this.offset,
      orderBy: this.orderBy,
      descending: this.descending,
      filterColumn: this.filterColumn,
      filterValue: this.filterValue || null,
    });

    this.onChange({ page: true });
    return this.page;
  }

  get pageCount() {
    if (!this.page) return 0;
    return Math.max(1, Math.ceil(this.page.total / this.pageSize));
  }

  get pageNumber() {
    return Math.floor(this.offset / this.pageSize) + 1;
  }

  async goToPage(number) {
    const wanted = Math.min(Math.max(1, number), this.pageCount);
    this.offset = (wanted - 1) * this.pageSize;
    return this.loadPage();
  }

  async nextPage() { return this.goToPage(this.pageNumber + 1); }
  async previousPage() { return this.goToPage(this.pageNumber - 1); }

  /** Sorts by a column, reversing if it is already the sort column. */
  async sortBy(column) {
    if (this.orderBy === column) this.descending = !this.descending;
    else { this.orderBy = column; this.descending = false; }
    this.offset = 0;
    return this.loadPage();
  }

  async filter(column, value) {
    this.filterColumn = column;
    this.filterValue = value ?? '';
    this.offset = 0;
    return this.loadPage();
  }

  /** The column names of the current page, without the rowid this adds. */
  get displayColumns() {
    return (this.page?.columns ?? []).slice(1);
  }

  /** One row as an object, keyed by column name. */
  rowAt(index) {
    const row = this.page?.rows?.[index];
    if (!row) return null;

    const record = { rowid: row[0] };
    this.displayColumns.forEach((name, i) => { record[name] = row[i + 1]; });
    return record;
  }

  // Changing rows

  async addRow(values) {
    this.requireWritable();
    const rowid = await this.backend.insertRow(this.table, values);
    await this.loadPage();
    this.onChange({ edited: true });
    return rowid;
  }

  async changeRow(rowid, values) {
    this.requireWritable();
    const changed = await this.backend.updateRow(this.table, rowid, values);
    await this.loadPage();
    this.onChange({ edited: true });
    return changed;
  }

  async removeRow(rowid) {
    this.requireWritable();
    const removed = await this.backend.deleteRow(this.table, rowid);
    await this.loadPage();
    this.onChange({ edited: true });
    return removed;
  }

  requireWritable() {
    if (this.readOnly) {
      throw new Error('This database is open for reading only. Unlock it first.');
    }
  }

  // The designer

  /** Creates a table from what the designer built. */
  async createTable(table) {
    this.requireWritable();
    const { sql, problems } = createTableSql(table);
    if (problems.length > 0) return { sql, problems, ran: false };

    await this.backend.runSchema(sql);
    await this.afterSchemaChange();
    await this.showTable(table.name);
    return { sql, problems: [], ran: true };
  }

  async runSchema(sql) {
    this.requireWritable();
    await this.backend.runSchema(sql);
    await this.afterSchemaChange();
    return true;
  }

  async dropTable(name) {
    this.requireWritable();
    await this.backend.runSchema(`DROP TABLE ${quoteIdent(name)};`);
    if (this.table === name) this.table = null;
    await this.afterSchemaChange();
    return true;
  }

  // Queries

  /** What a statement would do, before it does it. */
  async inspect(sql) {
    return this.backend.inspectSql(sql);
  }

  /** Rows read for a form or a report: the query tab's result is left alone and nothing is redrawn. */
  async read(sql, params = []) {
    try {
      return await this.backend.runQuery(sql, params);
    } catch {
      return null;
    }
  }

  async runQuery(sql, params = []) {
    this.lastError = null;
    try {
      this.queryResult = await this.backend.runQuery(sql, params);
      if (this.queryResult.changed > 0) await this.afterSchemaChange();
      this.onChange({ query: true });
      return this.queryResult;
    } catch (error) {
      this.lastError = String(error?.message ?? error);
      this.queryResult = null;
      this.onChange({ query: true });
      return null;
    }
  }

  // Undo

  /** Undoes the last change. */
  async undo() {
    this.requireWritable();
    const undone = await this.backend.undo();
    if (undone) await this.afterSchemaChange();
    return undone;
  }

  async undoDepth() {
    return this.backend.undoDepth();
  }

  // Sharing

  async prepareForSharing() {
    this.requireWritable();
    return this.backend.prepareForSharing();
  }

  // CSV

  /** Reads a CSV file and proposes what to do with it. */
  planCsvImport(text, { tableName = null, separator = null } = {}) {
    const guess = sniff(text);
    const chosen = separator ?? guess.separator;
    const rows = parseCsv(text, { separator: chosen });
    const { header, columns } = inferSchema(rows);

    return {
      separator: chosen,
      decimal: guess.decimal,
      confident: guess.confident,
      reason: guess.reason,
      header,
      columns,
      rowCount: Math.max(0, rows.length - (header ? 1 : 0)),
      table: { name: tableName ?? 'imported', columns },
      rows,
    };
  }

  /** The same plan for rows that come from a spreadsheet rather than a CSV file. */
  planRowsImport(rows, { tableName = null } = {}) {
    const { header, columns } = inferSchema(rows);
    return {
      separator: null,
      decimal: '.',
      confident: true,
      reason: 'Read from the sheet; formulas came in as their results.',
      header,
      columns,
      rowCount: Math.max(0, rows.length - (header ? 1 : 0)),
      table: { name: tableName ?? 'imported', columns },
      rows,
    };
  }

  /** The first values of a column as an import would store them, so a comma read the wrong way is seen before it is done. */
  previewImport(plan, index, type, header = plan.header) {
    const values = (header ? plan.rows.slice(1) : plan.rows).map((row) => row[index]);
    const read = reader(type, values, plan.decimal);
    return values.filter((value) => value !== undefined && value !== null && value !== '').slice(0, 3).map(read);
  }

  /** Carries out a plan the user has confirmed. */
  async importCsv(plan) {
    this.requireWritable();

    const { sql, problems } = createTableSql(plan.table);
    if (problems.length > 0) return { sql, problems, ran: false, imported: 0 };

    const body = plan.header ? plan.rows.slice(1) : plan.rows;
    const reading = plan.table.columns.map((column, index) => reader(column.type, body.map((row) => row[index]), plan.decimal));
    const rows = body.map((row) => reading.map((read, index) => (row[index] === undefined || row[index] === '' ? null : read(row[index]))))
      .filter((row) => row.some((value) => value !== null));
    // The table and its rows in one step: all of it comes in or nothing does, and one Undo takes it back.
    await this.backend.importRows(sql, plan.table.name, plan.table.columns.map((column) => column.name), rows);
    await this.afterSchemaChange();
    await this.showTable(plan.table.name);
    this.onChange({ edited: true });
    return { sql, problems: [], ran: true, imported: rows.length };
  }

  /** The current table, or the last query's result, as CSV. */
  async exportCsv({ fromQuery = false, separator = ',' } = {}) {
    const { columns, rows } = await this.allRows({ fromQuery });
    if (!fromQuery && !this.table) return '';
    // The digits of a large number are a number, not a text that starts like a formula.
    const counted = (value) => (typeof value === 'string' && /^-\d{16,19}$/.test(value) ? BigInt(value) : value);
    return toCsv([columns, ...rows.map((row) => row.map(counted))], { separator, neutralise: true });
  }

  /**
   * Every row of a table, or of the last query's result, as it is filtered and sorted now.
   * @returns {Promise<{name: string, columns: string[], rows: any[][], types: string[]}>}
   */
  async allRows({ fromQuery = false, table = this.table } = {}) {
    if (fromQuery) {
      if (!this.queryResult) return { name: 'Query', columns: [], rows: [], types: [] };
      return { name: 'Query', columns: this.queryResult.columns, rows: this.queryResult.rows, types: [] };
    }
    if (!table) return { name: '', columns: [], rows: [], types: [] };
    const current = table === this.table;
    const schema = current ? this.schema : await this.backend.tableSchema(table);

    // Read it a page at a time, for the same reason the grid does.
    const rows = [];
    let offset = 0;
    let columns = null;

    for (;;) {
      const page = await this.backend.tablePage({
        table,
        limit: 500,
        offset,
        orderBy: current ? this.orderBy : null,
        descending: current ? this.descending : false,
        filterColumn: current ? this.filterColumn : null,
        filterValue: current ? this.filterValue || null : null,
      });

      columns ??= page.columns.slice(1);
      for (const row of page.rows) rows.push(row.slice(1));

      offset += page.rows.length;
      if (page.rows.length === 0 || offset >= page.total) break;
    }

    const declared = new Map((schema?.columns ?? []).map((column) => [column.name, String(column.type ?? '').toUpperCase()]));
    return { name: table, columns: columns ?? [], rows, types: (columns ?? []).map((name) => declared.get(name) ?? '') };
  }

  // Saved queries, forms and reports, kept inside the database as Base keeps them inside its file.

  async objects(kind) {
    const result = await this.read(`SELECT name, body FROM ${OBJECTS} WHERE kind = ? ORDER BY name COLLATE NOCASE`, [kind]);
    return (result?.rows ?? []).map(([raw, body]) => {
      // The name is the row's own as text, whatever the stored body or a hand-made file says.
      const name = String(raw ?? '');
      try {
        const parsed = JSON.parse(body);
        return { ...(parsed && typeof parsed === 'object' ? parsed : {}), name };
      } catch {
        return { name };
      }
    });
  }

  async saveObject(kind, name, body) {
    this.requireWritable();
    await this.backend.runSchema(`CREATE TABLE IF NOT EXISTS ${OBJECTS} (kind TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (kind, name));`);
    await this.backend.runQuery(`INSERT OR REPLACE INTO ${OBJECTS} (kind, name, body) VALUES (?, ?, ?)`, [kind, String(name), JSON.stringify(body)]);
    this.database = await this.backend.databaseInfo();
    this.onChange({ objects: true });
  }

  async deleteObject(kind, name) {
    this.requireWritable();
    await this.backend.runQuery(`DELETE FROM ${OBJECTS} WHERE kind = ? AND name = ?`, [kind, name]);
    this.onChange({ objects: true });
  }

  async renameObject(kind, from, to) {
    this.requireWritable();
    await this.backend.runQuery(`UPDATE ${OBJECTS} SET name = ? WHERE kind = ? AND name = ?`, [to, kind, from]);
    this.onChange({ objects: true });
  }

  /** A database built from SQL that GRT wrote itself, such as a Base file read into SQLite. */
  async importSql(schema, data, into = null) {
    this.database = await this.backend.importSql(schema, data, into);
    this.table = null;
    await this.afterSchemaChange();
    return this.database;
  }

  // The readable archive

  async exportArchive(path, password = null) {
    return this.backend.exportGrt(path, password);
  }

  async importArchive(archive, into = null, password = null) {
    this.database = await this.backend.importGrt(archive, into, password);
    await this.afterSchemaChange();
    return this.database;
  }
}
