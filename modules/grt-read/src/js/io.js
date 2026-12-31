/** The only bridge between the interface and the filesystem. */

import { writeOver, overwriteHeader } from './core/disk-changed.js';
const { invoke } = window.__TAURI__.core;

const PDF_FILTER = [{ name: 'PDF document', extensions: ['pdf'] }];
/** Books open to read only, beside the PDFs this program edits. */
const BOOKS = ['epub', 'xps', 'oxps', 'cbz'];
const OPEN_FILTERS = [
  { name: 'PDF, EPUB, XPS and CBZ', extensions: ['pdf', ...BOOKS] },
  ...PDF_FILTER,
  { name: 'EPUB, XPS and CBZ, to read', extensions: BOOKS },
];

/** Dialog results have changed shape between Tauri releases. */
function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') {
    return result.path;
  }
  return null;
}

/** A picture to place, such as a signature: PNG or JPEG. */
export async function pickImageToOpen(title = 'Choose a picture') {
  const result = await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: [{ name: 'Picture', extensions: ['png', 'jpg', 'jpeg'] }] },
  });
  return toPath(result);
}

/** A certificate to trust, in PEM or DER. */
export async function pickCertificateToOpen(title = 'Trust a certificate') {
  const result = await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }] },
  });
  return toPath(result);
}

/** Native "open file" dialog. */
export async function pickPdfToOpen(title = 'Open PDF') {
  const result = await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: PDF_FILTER },
  });
  return toPath(result);
}

/** Native "open file" dialog for anything this program opens: a PDF, or a book to read. */
export async function pickDocumentToOpen(title = 'Open') {
  const result = await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: OPEN_FILTERS },
  });
  return toPath(result);
}

/** Native folder picker, for operations that write several files. */
export async function pickDirectory(title = 'Choose a folder') {
  const result = await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: true },
  });
  return toPath(result);
}

/** Native "save as" dialog. */
export async function pickPdfToSave(defaultPath, title = 'Save PDF') {
  const result = await invoke('plugin:dialog|save', {
    options: { title, defaultPath, filters: PDF_FILTER },
  });
  return toPath(result);
}

/** Reads a file as raw bytes. */
export async function readFileBytes(path) {
  const buffer = await invoke('read_file', { path });
  return new Uint8Array(buffer);
}

/** Reads a PDF in the clear, opened with the password when it has one. */
export async function readPdf(path, password = null) {
  return new Uint8Array(await invoke('read_pdf', { path, password }));
}

/** Writes a PDF atomically, sealed with AES-256 when a password is given. */
export async function writePdf(bytes, path, password = null) {
  const headers = { 'x-grt-path': encodeURIComponent(path) };
  if (password) headers['x-grt-password'] = encodeURIComponent(password);
  await writeOver(path, (overwrite) => invoke('write_pdf', bytes, { headers: { ...headers, ...overwriteHeader(overwrite) } }));
}

/** Writes a whole file atomically, as raw bytes. */
export async function writeFileBytes(bytes, path) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', bytes, {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

export async function fileExists(path) {
  return invoke('file_exists', { path });
}

/** Startup facts from the backend. */
export async function runtimeInfo() {
  try {
    return await invoke('runtime_info');
  } catch {
    return { ephemeral: false, version: '0.0.0' };
  }
}

/** Files dropped onto the window. */
export async function onFilesDropped(handler) {
  const { listen } = window.__TAURI__.event;
  await listen('tauri://drag-drop', (event) => {
    const paths = event?.payload?.paths ?? [];
    const opened = paths.filter((p) => /\.(pdf|epub|xps|oxps|cbz|cbr|cb7)$/i.test(p));
    if (opened.length > 0) handler(opened);
  });
}

/** Last path component, used for window titles and default file names. */
export function baseName(path) {
  if (!path) return null;
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || null;
}

/** Joins a directory and a file name. */
export function joinPath(directory, name) {
  const separator = directory.includes('\\') && !directory.includes('/') ? '\\' : '/';
  const trimmed = directory.replace(/[\\/]+$/, '');
  return `${trimmed}${separator}${name}`;
}

/**
 * Builds a sibling path with a suffix: /a/b.pdf + "-extract" →
 * /a/b-extract.pdf.
 */
export function withSuffix(path, suffix) {
  if (!path) return `document${suffix}.pdf`;
  return path.replace(/(\.pdf)?$/i, `${suffix}.pdf`);
}
