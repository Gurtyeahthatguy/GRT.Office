/** The only bridge between the interface and the filesystem. */

import { writeOver, overwriteHeader } from './core/disk-changed.js';
import { OFFERED_SHEET_EXTENSIONS } from './core/formats/old-sheets.js';
const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  grt: [{ name: 'GRT spreadsheet', extensions: ['grt'] }],
  ods: [{ name: 'OpenDocument spreadsheet', extensions: ['ods'] }],
  fods: [{ name: 'Flat OpenDocument spreadsheet', extensions: ['fods'] }],
  xlsx: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
  xls: [{ name: 'Excel 97-2003 workbook', extensions: ['xls'] }],
  xlt: [{ name: 'Excel 97-2003 template', extensions: ['xlt'] }],
  xml: [{ name: 'Excel 2003 XML workbook', extensions: ['xml'] }],
  ots: [{ name: 'OpenDocument spreadsheet template', extensions: ['ots'] }],
  xltx: [{ name: 'Excel template', extensions: ['xltx'] }],
  xlsm: [{ name: 'Excel workbook with macros', extensions: ['xlsm'] }],
  dif: [{ name: 'Data Interchange Format', extensions: ['dif'] }],
  slk: [{ name: 'SYLK', extensions: ['slk', 'sylk'] }],
  dbf: [{ name: 'dBASE table', extensions: ['dbf'] }],
  spreadsheets: [
    { name: 'Spreadsheets', extensions: ['grt', 'ods', 'fods', 'xlsx', 'xlsm', 'ots', 'xltx', 'xltm', 'xls', 'xlt', 'xlw', 'ett', 'xml', 'dif', 'slk', 'sylk', 'dbf', 'gnumeric', 'json', 'parquet', 'xlsb', 'numbers', ...OFFERED_SHEET_EXTENSIONS] },
    { name: 'GRT spreadsheet', extensions: ['grt'] },
    { name: 'OpenDocument spreadsheet', extensions: ['ods', 'fods'] },
    { name: 'Excel workbook', extensions: ['xlsx', 'xlsm', 'xlsb', 'xls', 'xlw', 'xml'] },
    { name: 'Templates', extensions: ['ots', 'xltx', 'xltm', 'xlt', 'ett'] },
    { name: 'Gnumeric workbooks', extensions: ['gnumeric'] },
    { name: 'Apple Numbers', extensions: ['numbers'] },
    { name: 'Data files', extensions: ['dif', 'slk', 'sylk', 'dbf', 'json', 'xml', 'parquet'] },
    { name: 'Older formats', extensions: OFFERED_SHEET_EXTENSIONS },
  ],
  csv: [{ name: 'Comma-separated values', extensions: ['csv', 'tsv', 'txt'] }],
  pdf: [{ name: 'PDF', extensions: ['pdf'] }],
  png: [{ name: 'PNG picture', extensions: ['png'] }],
  jpeg: [{ name: 'JPEG picture', extensions: ['jpg', 'jpeg'] }],
  webp: [{ name: 'WebP picture', extensions: ['webp'] }],
  svg: [{ name: 'SVG picture', extensions: ['svg'] }],
  image: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
  certificate: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }],
};

/** A file the person chose, as bytes. */
export async function readBytes(path) {
  return new Uint8Array(await invoke('read_file', { path }));
}

function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') return result.path;
  return null;
}

export async function pickToOpen(filters = FILTERS.grt, title = 'Open') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters },
  }));
}

/** Several files at once, for the Document Converter. */
export async function pickManyToOpen(filters, title) {
  const result = await invoke('plugin:dialog|open', { options: { title, multiple: true, directory: false, filters } });
  return (Array.isArray(result) ? result : result ? [result] : []).map(toPath).filter(Boolean);
}

export async function pickFolder(title) {
  return toPath(await invoke('plugin:dialog|open', { options: { title, multiple: false, directory: true } }));
}

export async function pickToSave(defaultPath, filters = FILTERS.grt, title = 'Save') {
  return toPath(await invoke('plugin:dialog|save', { options: { title, defaultPath, filters } }));
}

export async function confirm(message, title = 'GRT Grid') {
  try {
    return await invoke('plugin:dialog|message', { message, title, kind: 'warning', buttons: 'YesNo' }) === 'Yes';
  } catch {
    return false;
  }
}

export async function notify(message, title = 'GRT Grid') {
  try {
    await invoke('plugin:dialog|message', { message, title });
  } catch { /** a dialog that will not open must not stop the program. */ }
}

export async function readDocument(path, password = null) {
  const { parts } = await invoke('read_grt', { path, password });
  const raw = parts['content/main.json'];
  if (!raw) throw new Error('That file has no spreadsheet in it');
  return JSON.parse(raw);
}

/** What every .grt says about itself: docs/grt-format.md. */
const MANIFEST = { kind: 'grid', format_version: 1, parts: [{ path: 'content/main.json', media_type: 'application/json' }], links: [] };

export async function writeDocument(path, document, password = null) {
  return writeOver(path, (overwrite) => invoke('write_grt', {
    path,
    overwrite,
    parts: {
      'manifest.json': `${JSON.stringify(MANIFEST, null, 2)}\n`,
      'content/main.json': `${JSON.stringify(document, null, 2)}\n`,
    },
    password,
  }));
}

export async function readText(path) {
  const bytes = new Uint8Array(await invoke('read_file', { path }));
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export async function writeText(path, text) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', new TextEncoder().encode(text), {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

export async function writeBytes(path, bytes) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', bytes, {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

export async function fileExists(path) {
  return invoke('file_exists', { path });
}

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

export function baseName(path) {
  return String(path ?? '').split(/[/\\]/).pop() ?? '';
}

export function withExtension(path, extension) {
  return path.endsWith(`.${extension}`) ? path : `${path}.${extension}`;
}
