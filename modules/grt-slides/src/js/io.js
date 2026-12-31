/** The only bridge between the interface and the filesystem. */

import { drawable, NOT_DRAWN } from './core/images.js';
import { writeOver, overwriteHeader } from './core/disk-changed.js';
import { PICTURE_EXTENSIONS } from './core/images/picture-file.js';
import { PICTURE_EXPORTS } from './core/images/picture-export.js';
import { readMetafile, metafileKind } from './core/images/metafile-read.js';

const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  grt: [{ name: 'GRT document', extensions: ['grt'] }],
  html: [{ name: 'Web page', extensions: ['html'] }],
  pdf: [{ name: 'PDF document', extensions: ['pdf'] }],
  svg: [{ name: 'SVG image', extensions: ['svg'] }],
  png: [{ name: 'PNG image', extensions: ['png'] }],
  image: [{ name: 'Image', extensions: PICTURE_EXTENSIONS }],
  media: [{ name: 'Sound or film', extensions: ['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'mp4', 'm4v', 'webm', 'ogv', 'mkv', 'mov', 'avi', 'mpg', 'mpeg', 'wmv'] }],
  certificate: [{ name: 'Certificate', extensions: ['pem', 'crt', 'cer', 'der'] }],
  pptx: [{ name: 'PowerPoint presentation', extensions: ['pptx'] }],
  ppt: [{ name: 'PowerPoint 97-2003 presentation', extensions: ['ppt'] }],
  pps: [{ name: 'PowerPoint 97-2003 show', extensions: ['pps'] }],
  pot: [{ name: 'PowerPoint 97-2003 template', extensions: ['pot'] }],
  odp: [{ name: 'OpenDocument presentation', extensions: ['odp'] }],
  fodp: [{ name: 'Flat OpenDocument presentation', extensions: ['fodp'] }],
  otp: [{ name: 'OpenDocument presentation template', extensions: ['otp'] }],
  potx: [{ name: 'PowerPoint template', extensions: ['potx'] }],
  presentations: [
    { name: 'Presentations', extensions: ['grt', 'odp', 'fodp', 'pptx', 'otp', 'potx', 'potm', 'ppt', 'pps', 'pot', 'dps', 'dpt', 'sxi', 'sti', 'sxd', 'std'] },
    { name: 'GRT document', extensions: ['grt'] },
    { name: 'OpenDocument presentation', extensions: ['odp', 'fodp'] },
    { name: 'PowerPoint presentation', extensions: ['pptx', 'ppt', 'pps'] },
    { name: 'Templates', extensions: ['otp', 'potx', 'potm', 'pot', 'dpt'] },
    { name: 'Older formats', extensions: ['sxi', 'sti', 'sxd', 'std'] },
  ],
  font: [{ name: 'Font', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
};

// A filter for each picture format a slide is exported as.
for (const [extension, name] of Object.entries(PICTURE_EXPORTS)) FILTERS[extension] ??= [{ name: `${name} image`, extensions: [extension] }];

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

/** Reads the text parts of a document, plus the names of its resources. */
export async function readDocument(path, password = null) {
  return invoke('read_grt', { path, password });
}

/** Reads one resource as raw bytes. */
export async function readResource(path, name, password = null) {
  return new Uint8Array(await invoke('read_resource', { path, name, password }));
}

/** Holds a binary part for the next save. */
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
  if (!path) return `presentation.${extension}`;
  return `${path.replace(/\.[^.\\/]*$/, '')}.${extension}`;
}

/**
 * Guesses a media type from a file name, for the data URLs the HTML export
 * needs.
 */
export function mediaTypeFor(name) {
  const extension = String(name).toLowerCase().split('.').pop();
  return {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  }[extension] ?? 'application/octet-stream';
}

/** A picture's URL for showing: a Windows metafile is kept as it came and shown as GRT draws it. */
export async function pictureUrl(bytes, name) {
  if (metafileKind(bytes)) {
    try { return toDataUrl(new TextEncoder().encode((await readMetafile(bytes)).svg), 'picture.svg'); } catch { return NOT_DRAWN; }
  }
  return toDataUrl(bytes, name);
}

/** Bytes to a data URL, for inlining an image into the exported HTML. */
export function toDataUrl(bytes, name) {
  if (!drawable(bytes)) return NOT_DRAWN;
  let binary = '';
  // Chunked: a single spread of a multi-megabyte array overflows the stack.
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return `data:${mediaTypeFor(name)};base64,${btoa(binary)}`;
}
