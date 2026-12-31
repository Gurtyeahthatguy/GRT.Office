/** The only bridge between the interface and the filesystem. */

import { writeOver, overwriteHeader } from './core/disk-changed.js';
import { OFFERED_DRAWING_EXTENSIONS } from './core/formats/old-drawings.js';
import { PICTURE_EXTENSIONS } from './core/images/picture-file.js';
import { PICTURE_EXPORTS } from './core/images/picture-export.js';
const { invoke } = window.__TAURI__.core;

const GRT_FILTER = [{ name: 'GRT document', extensions: ['grt'] }];
const SVG_FILTER = [{ name: 'SVG image', extensions: ['svg'] }];
const PNG_FILTER = [{ name: 'PNG image', extensions: ['png'] }];
const JSON_FILTER = [{ name: 'JSON', extensions: ['json'] }];
const PDF_FILTER = [{ name: 'PDF document', extensions: ['pdf'] }];

export const FILTERS = {
  grt: GRT_FILTER, svg: SVG_FILTER, png: PNG_FILTER, json: JSON_FILTER, pdf: PDF_FILTER,
  odg: [{ name: 'OpenDocument drawing', extensions: ['odg'] }],
  fodg: [{ name: 'Flat OpenDocument drawing', extensions: ['fodg'] }],
  otg: [{ name: 'OpenDocument drawing template', extensions: ['otg'] }],
  canvas: [{ name: 'JSON Canvas', extensions: ['canvas'] }],
  image: [{ name: 'Image', extensions: PICTURE_EXTENSIONS }],
  savedImage: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
  certificate: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }],
  diagrams: [
    { name: 'Diagrams', extensions: ['grt', 'odg', 'fodg', 'otg', 'canvas', 'json', ...OFFERED_DRAWING_EXTENSIONS, ...PICTURE_EXTENSIONS, 'mov'] },
    { name: 'GRT document', extensions: ['grt'] },
    { name: 'OpenDocument drawing', extensions: ['odg', 'fodg'] },
    { name: 'JSON Canvas', extensions: ['canvas'] },
    { name: 'JSON', extensions: ['json'] },
    { name: 'Older formats', extensions: OFFERED_DRAWING_EXTENSIONS },
    { name: 'Pictures', extensions: PICTURE_EXTENSIONS },
    { name: 'QuickTime film', extensions: ['mov'] },
  ],
};

// A filter for each picture format a drawing is exported as.
for (const [extension, name] of Object.entries(PICTURE_EXPORTS)) FILTERS[extension] ??= [{ name: `${name} image`, extensions: [extension] }];

function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') return result.path;
  return null;
}

export async function pickToOpen(filters = GRT_FILTER, title = 'Open') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters },
  }));
}

/** A folder, such as an Obsidian vault. */
export async function pickFolder(title = 'Choose a folder') {
  return toPath(await invoke('plugin:dialog|open', { options: { title, multiple: false, directory: true } }));
}

/** The Markdown notes of a folder and the titles their links name. */
export async function readMarkdownLinks(root) {
  return invoke('read_markdown_links', { root });
}

export async function pickToSave(defaultPath, filters = GRT_FILTER, title = 'Save') {
  return toPath(await invoke('plugin:dialog|save', {
    options: { title, defaultPath, filters },
  }));
}

/** Reads a `.grt` document: a map of archive path to text. */
export async function readDocument(path, password = null) {
  return invoke('read_grt', { path, password });
}

/** Writes a `.grt` document. */
export async function writeDocument(path, parts, password = null) {
  return writeOver(path, (overwrite) => invoke('write_grt', { path, parts, password, overwrite }));
}

/** Writes any text file, for the SVG and JSON exports. */
export async function writeText(path, text) {
  const bytes = new TextEncoder().encode(text);
  await writeOver(path, (overwrite) => invoke('write_file_atomic', bytes, {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

/** Writes raw bytes, for the PNG export. */
export async function writeBytes(path, bytes) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', bytes, {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

/** Reads a file's bytes. */
export async function readBytes(path) {
  return new Uint8Array(await invoke('read_file', { path }));
}

/** Reads a plain text file. */
export async function readText(path) {
  const buffer = await invoke('read_file', { path });
  return new TextDecoder().decode(new Uint8Array(buffer));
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
    const paths = (event?.payload?.paths ?? []).filter((p) => /\.(grt|json)$/i.test(p));
    if (paths.length > 0) handler(paths);
  });
}

export function baseName(path) {
  if (!path) return null;
  return path.split(/[\\/]/).pop() || null;
}

export function withExtension(path, extension) {
  if (!path) return `diagram.${extension}`;
  return path.replace(/\.[^.\\/]*$/, '') + `.${extension}`;
}
