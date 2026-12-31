/** The only bridge between the interface and the filesystem. */

import { drawable, NOT_DRAWN } from './core/images.js';
import { writeOver, overwriteHeader } from './core/disk-changed.js';
import { OFFERED_TEXT_EXTENSIONS } from './core/formats/old-text.js';
import { PICTURE_EXTENSIONS } from './core/images/picture-file.js';
import { readMetafile, metafileKind } from './core/images/metafile-read.js';

const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  grt: [{ name: 'GRT document', extensions: ['grt'] }],
  odt: [{ name: 'OpenDocument text', extensions: ['odt'] }],
  odm: [{ name: 'OpenDocument master document', extensions: ['odm'] }],
  odp: [{ name: 'OpenDocument presentation', extensions: ['odp'] }],
  fodt: [{ name: 'Flat OpenDocument text', extensions: ['fodt'] }],
  docx: [{ name: 'Word document', extensions: ['docx'] }],
  docm: [{ name: 'Word document with macros', extensions: ['docm'] }],
  doc: [{ name: 'Word 97-2003 document', extensions: ['doc'] }],
  xml: [{ name: 'Word 2003 XML document', extensions: ['xml'] }],
  docbook: [{ name: 'DocBook', extensions: ['xml', 'dbk'] }],
  ott: [{ name: 'OpenDocument text template', extensions: ['ott'] }],
  dotx: [{ name: 'Word template', extensions: ['dotx'] }],
  dot: [{ name: 'Word 97-2003 template', extensions: ['dot'] }],
  rtf: [{ name: 'Rich Text Format', extensions: ['rtf'] }],
  documents: [
    { name: 'Documents', extensions: ['grt', 'odt', 'odm', 'fodt', 'docx', 'docm', 'ott', 'dotx', 'dotm', 'rtf', 'md', 'markdown', 'txt', 'mml', 'odf', 'doc', 'dot', 'wps', 'wpt', 'xml', 'dbk', 'fb2', 'zip', 'abw', 'zabw', 'pages', 'xxx', 'mtef', 'eqn', 'sxm', ...OFFERED_TEXT_EXTENSIONS] },
    { name: 'GRT document', extensions: ['grt'] },
    { name: 'OpenDocument text', extensions: ['odt', 'odm', 'fodt'] },
    { name: 'Word document', extensions: ['docx', 'docm', 'doc', 'xml'] },
    { name: 'Rich Text Format', extensions: ['rtf'] },
    { name: 'Markdown', extensions: ['md', 'markdown'] },
    { name: 'Text', extensions: ['txt'] },
    { name: 'E-books and other word processors', extensions: ['fb2', 'zip', 'abw', 'zabw', 'pages', 'dbk'] },
    { name: 'Older formats', extensions: OFFERED_TEXT_EXTENSIONS },
    { name: 'Templates', extensions: ['ott', 'dotx', 'dotm', 'dot', 'wpt'] },
  ],
  pdf: [{ name: 'PDF document', extensions: ['pdf'] }],
  epub: [{ name: 'EPUB book', extensions: ['epub'] }],
  png: [{ name: 'PNG image', extensions: ['png'] }],
  jpeg: [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }],
  webp: [{ name: 'WebP image', extensions: ['webp'] }],
  html: [{ name: 'Web page', extensions: ['html'] }],
  md: [{ name: 'Markdown', extensions: ['md'] }],
  txt: [{ name: 'Plain text', extensions: ['txt'] }],
  image: [{ name: 'Image', extensions: PICTURE_EXTENSIONS }],
  certificate: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }],
  font: [{ name: 'Font', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
};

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

export async function pickToSave(defaultPath, filters = FILTERS.grt, title = 'Save') {
  return toPath(await invoke('plugin:dialog|save', {
    options: { title, defaultPath, filters },
  }));
}

export async function readDocument(path, password = null) {
  return invoke('read_grt', { path, password });
}

export async function readResource(path, name, password = null) {
  return new Uint8Array(await invoke('read_resource', { path, name, password }));
}

export async function stagePart(name, bytes) {
  await invoke('stage_part', bytes, {
    headers: { 'x-grt-name': encodeURIComponent(name) },
  });
}

export async function clearStaged() {
  return invoke('clear_staged');
}

export async function writeDocument(path, parts, password = null) {
  return writeOver(path, (overwrite) => invoke('write_grt', { path, parts, password, overwrite }));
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

export async function readFileBytes(path) {
  return new Uint8Array(await invoke('read_file', { path }));
}

/** A text file, as UTF-8 without its byte-order mark. */
export async function readText(path) {
  return new TextDecoder('utf-8').decode(await readFileBytes(path)).replace(/^\uFEFF/, '');
}

export async function fileExists(path) {
  return invoke('file_exists', { path });
}

export async function runtimeInfo() {
  try {
    return await invoke('runtime_info');
  } catch {
    return { ephemeral: false, version: '0.0.0' };
  }
}

export async function onFilesDropped(handler) {
  const { listen } = window.__TAURI__.event;
  await listen('tauri://drag-drop', (event) => {
    const paths = event?.payload?.paths ?? [];
    if (paths.length > 0) handler(paths);
  });
}

export function baseName(path) {
  if (!path) return null;
  return path.split(/[\\/]/).pop() || null;
}

export function withExtension(path, extension) {
  if (!path) return `document.${extension}`;
  return `${path.replace(/\.[^.\\/]*$/, '')}.${extension}`;
}

export function mediaTypeFor(name) {
  const extension = String(name).toLowerCase().split('.').pop();
  return {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
  }[extension] ?? 'application/octet-stream';
}

/** A picture's URL for showing. */
export async function pictureUrl(bytes, name) {
  // A Windows metafile is kept as it came and shown as GRT draws it.
  if (metafileKind(bytes)) {
    try { return toDataUrl(new TextEncoder().encode((await readMetafile(bytes)).svg), 'picture.svg'); } catch { return NOT_DRAWN; }
  }
  return toDataUrl(bytes, name);
}

/** Bytes to a data URL, chunked so a large image does not overflow the stack. */
export function toDataUrl(bytes, name) {
  if (!drawable(bytes)) return NOT_DRAWN;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return `data:${mediaTypeFor(name)};base64,${btoa(binary)}`;
}
