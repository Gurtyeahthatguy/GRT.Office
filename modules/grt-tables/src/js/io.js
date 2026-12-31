/** The only bridge between the interface and the backend. */

import { writeOver, overwriteHeader } from './core/disk-changed.js';
const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  sqlite: [{ name: 'Database', extensions: ['sqlite', 'db', 'sqlite3'] }],
  openable: [
    { name: 'Databases', extensions: ['sqlite', 'db', 'sqlite3', 'odb'] },
    { name: 'LibreOffice Base database', extensions: ['odb'] },
  ],
  odb: [{ name: 'LibreOffice Base database', extensions: ['odb'] }],
  certificate: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }],
  odt: [{ name: 'OpenDocument text', extensions: ['odt'] }],
  grt: [{ name: 'GRT archive', extensions: ['grt'] }],
  csv: [{ name: 'Comma-separated values', extensions: ['csv', 'tsv', 'txt'] }],
  ods: [{ name: 'OpenDocument spreadsheet', extensions: ['ods'] }],
  xlsx: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
  importable: [
    { name: 'Tables to import', extensions: ['csv', 'tsv', 'txt', 'ods', 'fods', 'xlsx'] },
    { name: 'Comma-separated values', extensions: ['csv', 'tsv', 'txt'] },
    { name: 'Spreadsheets', extensions: ['ods', 'fods', 'xlsx'] },
  ],
};

function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') return result.path;
  return null;
}

export async function pickToOpen(filters = FILTERS.sqlite, title = 'Open') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters },
  }));
}

export async function pickToSave(defaultPath, filters = FILTERS.sqlite, title = 'Save') {
  return toPath(await invoke('plugin:dialog|save', { options: { title, defaultPath, filters } }));
}

export async function confirm(message, title = 'GRT Tables') {
  try {
    return await invoke('plugin:dialog|message', { message, title, kind: 'warning', buttons: 'YesNo' }) === 'Yes';
  } catch {
    return false;
  }
}

export async function notify(message, title = 'GRT Tables') {
  try {
    await invoke('plugin:dialog|message', { message, title });
  } catch { /** a dialog that will not open must not stop the program. */ }
}

// The database

export const createDatabase = (path = null) => invoke('create_database', { path });
export const openDatabase = (path) => invoke('open_database', { path });
export const unlockDatabase = () => invoke('unlock_database');
export const closeDatabase = () => invoke('close_database');
export const databaseInfo = () => invoke('database_info');

export const tableSchema = (table) => invoke('table_schema', { table });

export const tablePage = ({
  table, limit, offset, orderBy, descending, filterColumn, filterValue,
}) => invoke('table_page', {
  table, limit, offset, orderBy, descending, filterColumn, filterValue,
});

export const insertRow = (table, values) => invoke('insert_row', { table, values });
export const importRows = (create, table, columns, rows) => invoke('import_rows', { create, table, columns, rows });
export const updateRow = (table, rowid, values) => invoke('update_row', { table, rowid, values });
export const deleteRow = (table, rowid) => invoke('delete_row', { table, rowid });

export const runSchema = (sql) => invoke('run_schema', { sql });
export const inspectSql = (sql) => invoke('inspect_sql', { sql });
export const runQuery = (sql, params = []) => invoke('run_query', { sql, params });

export const undo = () => invoke('undo');
export const undoDepth = () => invoke('undo_depth');
export const prepareForSharing = () => invoke('prepare_for_sharing');

export const allRowsOf = (table) => invoke('all_rows', { table });
export const importSql = (schema, data, into = null) => invoke('import_sql', { schema, data, into });
export const exportGrt = (path, password = null) => invoke('export_grt', { path, password });
export const importGrt = (archive, into = null, password = null) => invoke('import_grt', { archive, into, password });

// Files

export async function readText(path) {
  const bytes = new Uint8Array(await invoke('read_file', { path }));
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export async function writeText(path, text) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', new TextEncoder().encode(text), {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

export const fileExists = (path) => invoke('file_exists', { path });

/** A file's bytes, such as a certificate to trust. */
export async function readBytes(path) {
  return new Uint8Array(await invoke('read_file', { path }));
}

/** Brings a tab of the window to the front. */
export const tabShow = (label) => invoke('tab_show', { label }).catch(() => {});

// Settings and startup

export async function runtimeInfo() {
  try {
    return await invoke('runtime_info');
  } catch {
    return { ephemeral: false, version: '0.0.0', initialFile: null };
  }
}

export async function readSettings() {
  try { return await invoke('read_settings'); } catch { return {}; }
}

export async function writeSettings(settings) {
  try { return await invoke('write_settings', { settings }); } catch { return false; }
}

/** Removes the settings file, so the next start is as the first. */
export async function forgetSettings() {
  try {
    await invoke('forget_settings');
    return true;
  } catch {
    return false;
  }
}

export function baseName(path) {
  return String(path ?? '').split(/[/\\]/).pop() ?? '';
}

export function withExtension(path, extension) {
  return path.endsWith(`.${extension}`) ? path : `${path}.${extension}`;
}
