/** The only bridge between the interface and the filesystem. */

import { fromParts, toParts, fromMarkdown, toMarkdown } from './note.js';
import { writeOver, overwriteHeader } from './core/disk-changed.js';

const { invoke } = window.__TAURI__.core;

export const FILTERS = {
  grt: [{ name: 'GRT note', extensions: ['grt'] }],
  md: [{ name: 'Markdown', extensions: ['md'] }],
  pdf: [{ name: 'PDF', extensions: ['pdf', 'PDF'] }],
};

function toPath(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) return toPath(result[0]);
  if (typeof result === 'object' && typeof result.path === 'string') return result.path;
  return null;
}

export async function pickToOpen(title = 'Open note') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: FILTERS.grt },
  }));
}

export async function pickPdf(title = 'Choose a PDF') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: false, filters: FILTERS.pdf },
  }));
}

export async function pickToSave(defaultPath, filters = FILTERS.md, title = 'Export') {
  return toPath(await invoke('plugin:dialog|save', { options: { title, defaultPath, filters } }));
}

export async function pickDirectory(title = 'Choose the archive folder') {
  return toPath(await invoke('plugin:dialog|open', {
    options: { title, multiple: false, directory: true },
  }));
}

export async function confirm(message, title = 'GRT Notes') {
  try {
    return await invoke('plugin:dialog|message', { message, title, kind: 'warning', buttons: 'YesNo' }) === 'Yes';
  } catch {
    return false;
  }
}

export async function notify(message, title = 'GRT Notes') {
  try {
    await invoke('plugin:dialog|message', { message, title });
  } catch {
    // A dialog that will not open must not stop the program.
  }
}

// The archive

export async function readArchive(root = null) {
  return invoke('read_archive', { root });
}

export async function createFolder(path) {
  return invoke('create_folder', { path });
}

export async function renameEntry(from, to) {
  return invoke('rename_entry', { from, to });
}

export async function deleteEntry(path) {
  return invoke('delete_entry', { path });
}

// Notes

const isMarkdown = (path) => /\.md$/i.test(path);
const stem = (path) => String(path).split(/[/\\]/).pop().replace(/\.md$/i, '');

export async function readNote(path, password = null) {
  if (isMarkdown(path)) return fromMarkdown(await readText(path), stem(path));
  const { parts } = await invoke('read_grt', { path, password });
  return fromParts(parts);
}

export async function writeNote(path, note, password = null) {
  if (isMarkdown(path)) return writeText(path, toMarkdown(note));
  return writeOver(path, (overwrite) => invoke('write_grt', { path, parts: toParts(note), password, overwrite }));
}

/** Writes a new note, never over a file that has the name already; false when one has. */
export async function createNote(path, note, password = null) {
  try {
    if (isMarkdown(path)) {
      await invoke('write_file_atomic', new TextEncoder().encode(toMarkdown(note)), { headers: { 'x-grt-path': encodeURIComponent(path), 'x-grt-new': '1' } });
    } else await invoke('write_grt', { path, parts: toParts(note), password, new: true });
    return true;
  } catch (error) {
    if (String(error?.message ?? error).startsWith('grt:name-taken')) return false;
    throw error;
  }
}

/** Opens the marker of a protected notebook, which only the right password does. */
export async function readMarker(path, password) {
  return invoke('read_grt', { path, password });
}

export async function writeMarker(path, parts, password) {
  return writeOver(path, (overwrite) => invoke('write_grt', { path, parts, password, overwrite }));
}

/** Puts text on the clipboard: through the program, else through the page; false when neither can. */
export async function copyText(text) {
  try {
    await invoke('clipboard_write', { text });
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}

export async function readBytes(path) {
  return new Uint8Array(await invoke('read_file', { path }));
}

export async function readText(path) {
  const bytes = new Uint8Array(await invoke('read_file', { path }));
  return decodeText(bytes);
}

/** A file's text: UTF-8, or the older encodings a note may come in, which are saved as UTF-8; text damaged past telling is refused. */
export function decodeText(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le', { ignoreBOM: true }).decode(bytes);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be', { ignoreBOM: true }).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    // Some accents read as UTF-8 and some bytes do not: neither encoding is right, and saving would spoil it.
    const loose = new TextDecoder('utf-8').decode(bytes);
    if (/[\u0080-\ufffc]/.test(loose)) throw new Error('its text is damaged: part of it is UTF-8 and part is not');
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

// A vault

/** Says whether a folder may be opened as a vault, and why not when it may not. */
export async function checkVault(path) {
  return invoke('check_vault', { path });
}

export async function readVault(root) {
  return invoke('read_vault', { root });
}

export async function writeText(path, text) {
  await writeOver(path, (overwrite) => invoke('write_file_atomic', new TextEncoder().encode(text), {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

// The index

export async function indexState() {
  return invoke('index_state');
}

export async function indexUpsert({ path, title, tags, body, modified }) {
  return invoke('index_upsert', { path, title, tags, body, modified });
}

export async function indexRemove(path) {
  return invoke('index_remove', { path });
}

export async function indexPurge() {
  return invoke('index_purge');
}

export async function indexSearch(query, limit = 60) {
  return invoke('index_search', { query, limit });
}

export async function indexDump() {
  return invoke('index_dump');
}

export async function indexForget() {
  return invoke('index_forget');
}

// Settings and startup

export async function runtimeInfo() {
  try {
    return await invoke('runtime_info');
  } catch {
    return { ephemeral: false, version: '0.0.0', defaultRoot: null };
  }
}

export async function readSettings() {
  try {
    return await invoke('read_settings');
  } catch {
    return {};
  }
}

export async function writeSettings(settings) {
  try {
    return await invoke('write_settings', { settings });
  } catch {
    return false;
  }
}

export async function forgetSettings() {
  try {
    await invoke('forget_settings');
    await invoke('everywhere_forget');
    return true;
  } catch {
    return false;
  }
}

// Earlier versions of notes, kept only for notebooks that ask for them.

/** A path's key in the history: a hash, so no title or folder name is written there. */
export async function historyKey(kind, path) {
  const bytes = new TextEncoder().encode(`${kind}\0${path}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function historySave(keys, note, password = null, force = false) {
  return invoke('history_save', { notebook: keys[0], note: keys[1], parts: toParts(note), password, force });
}

export async function historyList(keys) {
  return invoke('history_list', { notebook: keys[0], note: keys[1] });
}

export async function historyRead(keys, id, password = null) {
  const { parts } = await invoke('history_read', { notebook: keys[0], note: keys[1], id, password });
  return fromParts(parts);
}

export async function historyMove(from, to) {
  return invoke('history_move', { from, to });
}

/** Forgets the versions of every notebook but those whose keys are given; returns how many notebooks had some. */
export async function historyPrune(keep) {
  return invoke('history_prune', { keep });
}

export async function historyForget(notebookKey = null) {
  return invoke('history_forget', { notebook: notebookKey });
}
